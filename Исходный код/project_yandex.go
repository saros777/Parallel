package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

func (b *DesktopBridge) YandexProjects() ([]YandexProject, error) {
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	disk, err := b.yandexDisk(ctx)
	if err != nil {
		return nil, err
	}
	return yandexProjects(ctx, disk)
}

func yandexProjects(ctx context.Context, disk yandexDisk) ([]YandexProject, error) {
	items, err := disk.list(ctx, "app:/")
	if err != nil {
		return nil, err
	}
	projects := []YandexProject{}
	for _, item := range items {
		if name, err := yandexProjectName(item.Name); item.Type == "dir" && err == nil && name == item.Name {
			projects = append(projects, YandexProject{Name: name})
		}
	}
	sort.Slice(projects, func(i, j int) bool { return strings.ToLower(projects[i].Name) < strings.ToLower(projects[j].Name) })
	return projects, nil
}

func (b *DesktopBridge) YandexVersions(name string) ([]YandexVersion, error) {
	name, err := yandexProjectName(name)
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	disk, err := b.yandexDisk(ctx)
	if err != nil {
		return nil, err
	}
	return disk.versions(ctx, name)
}

func (b *DesktopBridge) ReadYandexProject(name, version string) (ProjectSelection, error) {
	if err := b.awaitInitialised(); err != nil {
		return ProjectSelection{}, err
	}
	name, err := yandexProjectName(name)
	if err != nil {
		return ProjectSelection{}, err
	}
	if id, _ := yandexVersionParents(version); version != "" && id == "" {
		return ProjectSelection{}, errors.New("Выберите версию облачного расписания")
	}
	b.projectMu.Lock()
	defer b.projectMu.Unlock()
	b.store.mu.Lock()
	revision := b.store.data.Revision
	b.store.mu.Unlock()
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	disk, err := b.yandexDisk(ctx)
	if err != nil {
		return ProjectSelection{}, err
	}
	if version == "" {
		_, head, err := latestYandexProject(ctx, disk, &yandexDocument{Name: name})
		if err != nil {
			return ProjectSelection{}, err
		}
		if head.File == "" {
			return ProjectSelection{}, errors.New("У расписания нет сохранённых версий")
		}
		version = head.File
	}
	pending, err := readYandexSelection(ctx, disk, name, version, revision)
	if err != nil {
		return ProjectSelection{}, err
	}
	return b.stageYandexSelection(pending), nil
}

func readYandexSelection(ctx context.Context, disk yandexDisk, name, version string, revision int) (*pendingProject, error) {
	raw, err := disk.download(ctx, "app:/"+name+"/"+version)
	if err != nil {
		return nil, err
	}
	state, err := decodeProject(raw)
	if err != nil {
		return nil, err
	}
	token, err := randomYandexValue(24)
	if err != nil {
		return nil, err
	}
	ref := &yandexDocument{Name: name, Version: version, OwnerID: disk.account.OwnerID, ClientID: disk.account.ClientID}
	return &pendingProject{token: token, state: state, revision: revision, cloud: ref}, nil
}

func (b *DesktopBridge) stageYandexSelection(pending *pendingProject) ProjectSelection {
	b.pendingProject = pending
	return ProjectSelection{Token: pending.token, Content: packWire(pending.state)}
}

func (b *DesktopBridge) RestoreYandexVersion(name, version string, expectedHeads []string) (ProjectSelection, error) {
	if err := b.awaitInitialised(); err != nil {
		return ProjectSelection{}, err
	}
	name, err := yandexProjectName(name)
	if err != nil {
		return ProjectSelection{}, err
	}
	b.projectMu.Lock()
	defer b.projectMu.Unlock()
	revision := b.projectInfoLocked().Revision
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	disk, err := b.yandexDisk(ctx)
	if err != nil {
		return ProjectSelection{}, err
	}
	file, raw, conflict, err := disk.restore(ctx, name, YandexVersion{File: version}, expectedHeads)
	if err != nil {
		return ProjectSelection{}, err
	}
	state, err := decodeProject(raw)
	if err != nil {
		return ProjectSelection{}, err
	}
	token, err := randomYandexValue(24)
	if err != nil {
		return ProjectSelection{}, err
	}
	ref := &yandexDocument{Name: name, Version: file, OwnerID: disk.account.OwnerID, ClientID: disk.account.ClientID}
	return b.stageYandexSelection(&pendingProject{token: token, state: state, revision: revision, cloud: ref, conflict: conflict}), nil
}

func sameCloudWorkspace(a, b projectSession) bool {
	return a.Cloud == b.Cloud && a.Path == b.Path && a.SavedRevision == b.SavedRevision &&
		a.CloudPending == b.CloudPending && a.CloudConflict == b.CloudConflict && a.CloudBaseHash == b.CloudBaseHash
}

func (b *DesktopBridge) RetryYandexSave() (ProjectInfo, error) {
	if err := b.awaitInitialised(); err != nil {
		return ProjectInfo{}, err
	}
	b.projectMu.Lock()
	defer b.projectMu.Unlock()
	info, session := b.projectInfoLocked(), b.projectSession
	if session.Cloud == nil || !info.CloudPending || info.CloudConflict {
		return info, nil
	}
	b.store.mu.Lock()
	snapshot := b.store.data
	b.store.mu.Unlock()
	if snapshot.Revision != session.SavedRevision && (session.CloudPendingHash == "" ||
		cloudScheduleHash(snapshot.State) != session.CloudPendingHash) {
		return b.projectInfoLocked(), nil
	}
	raw, err := encodeProject(snapshot.State)
	if err != nil {
		return ProjectInfo{}, err
	}
	return b.syncYandexSave(session, raw, snapshot.Revision)
}

// Preferences and omitted empty collections can change during first render or navigation.
func cloudScheduleHash(raw json.RawMessage) string {
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.UseNumber()
	var content map[string]any
	if err := dec.Decode(&content); err != nil || content == nil {
		return ""
	}
	preferences, _ := content["preferences"].(map[string]any)
	delete(content, "preferences")
	// Room allocation rules affect the timetable even when no lesson was moved.
	if policy := preferences["roomPolicy"]; policy != nil {
		content["preferences"] = map[string]any{"roomPolicy": policy}
	}
	for key, value := range content {
		list, isList := value.([]any)
		record, isRecord := value.(map[string]any)
		if value == nil || isList && len(list) == 0 || isRecord && len(record) == 0 {
			delete(content, key)
		}
	}
	canonical, err := json.Marshal(content)
	if err != nil {
		return ""
	}
	return fmt.Sprintf("%x", sha256.Sum256(canonical))
}

func (b *DesktopBridge) isDefaultCloudWorkspace(state json.RawMessage) bool {
	initial, err := bundled.ReadFile("default-project.json")
	if err != nil {
		return false
	}
	hash := cloudScheduleHash(state)
	return hash != "" && hash == cloudScheduleHash(initial)
}

// Look for a newer cloud version without blocking local editing during a network request.
func (b *DesktopBridge) ResumeYandexProject() (ProjectSelection, error) {
	return b.resumeYandexProject(false)
}

func (b *DesktopBridge) ResumeLatestYandexProject() (ProjectSelection, error) {
	return b.resumeYandexProject(true)
}

func (b *DesktopBridge) resumeYandexProject(atLaunch bool) (ProjectSelection, error) {
	if err := b.awaitInitialised(); err != nil {
		return ProjectSelection{}, err
	}
	b.projectMu.Lock()
	session, previousSelection := b.projectSession, b.pendingProject
	info := b.projectInfoLocked()
	b.store.mu.Lock()
	snapshot := b.store.data
	b.store.mu.Unlock()
	noLocalFile := session.Cloud == nil && session.Path == "" && session.SavedRevision < 0
	empty := noLocalFile && b.isDefaultCloudWorkspace(snapshot.State)
	// Permit old untouched first-run snapshots, but never a named local file or a pending Save.
	empty = empty || noLocalFile && info.Revision == 0
	safeToResume := len(b.pendingRequests) == 0 && !info.CloudPending && (empty || session.Cloud != nil)
	b.projectMu.Unlock()
	if !safeToResume || snapshot.Revision != info.Revision {
		return ProjectSelection{}, nil
	}

	timeout := 15 * time.Second
	if atLaunch || session.Cloud == nil {
		timeout = 45 * time.Second
	}
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	disk, err := b.yandexDisk(ctx)
	if errors.Is(err, errYandexSignIn) {
		return ProjectSelection{}, nil
	}
	if err != nil {
		return ProjectSelection{}, err
	}
	current := session.Cloud
	if current != nil && !current.belongsTo(disk.account) {
		return ProjectSelection{}, nil
	}
	scope := current
	if atLaunch && !session.CloudConflict {
		scope = nil
	}
	name, head, err := latestYandexProject(ctx, disk, scope)
	if err != nil || head.File == "" || current != nil && current.Name == name && current.Version == head.File {
		return ProjectSelection{}, err
	}
	if current != nil && info.Modified {
		hash := cloudScheduleHash(snapshot.State)
		expected := session.CloudBaseHash
		if expected == "" || hash != expected && bytes.Contains(snapshot.State, []byte(`"roomPolicy"`)) {
			base, err := readYandexSelection(ctx, disk, current.Name, current.Version, info.Revision)
			if err != nil {
				return ProjectSelection{}, err
			}
			expected = cloudScheduleHash(base.state)
		}
		if hash == "" || hash != expected {
			return ProjectSelection{}, nil
		}
	}
	pending, err := readYandexSelection(ctx, disk, name, head.File, info.Revision)
	if err != nil {
		return ProjectSelection{}, err
	}
	if current != nil && current.Name == name {
		pending.path = session.Path
	}
	pending.resumeFrom = &session

	b.projectMu.Lock()
	defer b.projectMu.Unlock()
	if b.pendingProject != previousSelection || len(b.pendingRequests) != 0 || !sameCloudWorkspace(b.projectSession, session) ||
		b.projectInfoLocked().Revision != info.Revision {
		return ProjectSelection{}, nil
	}
	return b.stageYandexSelection(pending), nil
}

func latestYandexProject(ctx context.Context, disk yandexDisk, current *yandexDocument) (string, YandexVersion, error) {
	var projects []YandexProject
	if current != nil {
		projects = []YandexProject{{Name: current.Name}}
	} else {
		var err error
		projects, err = yandexProjects(ctx, disk)
		if err != nil {
			return "", YandexVersion{}, err
		}
	}
	var name string
	var latest []YandexVersion
	for _, project := range projects {
		versions, err := disk.versions(ctx, project.Name)
		if err != nil {
			return "", YandexVersion{}, err
		}
		tips := yandexTips(versions)
		if len(tips) > 0 && (len(latest) == 0 || newerYandexVersion(tips[0], latest[0])) {
			name, latest = project.Name, tips
		}
	}
	if len(latest) > 1 {
		return "", YandexVersion{}, errYandexNewVersion
	}
	if len(latest) == 1 {
		return name, latest[0], nil
	}
	return "", YandexVersion{}, nil
}

func newerYandexVersion(a, b YandexVersion) bool {
	if a.Created.Equal(b.Created) {
		return a.File > b.File
	}
	return a.Created.After(b.Created)
}

func (b *DesktopBridge) SaveYandexCopy(name string) (ProjectInfo, error) {
	if err := b.awaitInitialised(); err != nil {
		return ProjectInfo{}, err
	}
	name, err := yandexProjectName(name)
	if err != nil {
		return ProjectInfo{}, err
	}
	b.projectMu.Lock()
	defer b.projectMu.Unlock()
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	disk, err := b.yandexDisk(ctx)
	if err != nil {
		return ProjectInfo{}, err
	}
	b.store.mu.Lock()
	snapshot := b.store.data
	b.store.mu.Unlock()
	raw, err := encodeProject(snapshot.State)
	if err != nil {
		return ProjectInfo{}, err
	}
	session := b.projectSession
	ref := &yandexDocument{Name: name, OwnerID: disk.account.OwnerID, ClientID: disk.account.ClientID}
	version, conflict, err := disk.save(ctx, name, "", raw)
	if err != nil {
		return ProjectInfo{}, err
	}
	ref.Version = version
	// Keep the user's existing local file as the destination of the Save button.
	var path string
	if session.Cloud == nil && strings.EqualFold(filepath.Ext(session.Path), ".parallel") {
		path = session.Path
		err = atomicWrite(path, raw)
	} else {
		path, err = b.writeCloudLocalCopy(ref, raw)
	}
	if err != nil {
		return ProjectInfo{}, fmt.Errorf("версия загружена на Яндекс Диск, но локальная копия не записана: %w", err)
	}
	session.Cloud, session.Path, session.CloudPending, session.CloudConflict = ref, path, false, conflict
	session.CloudBaseHash = cloudScheduleHash(snapshot.State)
	session.CloudPendingHash = ""
	session.CloudWarning = ""
	if err := b.commitProjectSave(session, snapshot.Revision); err != nil {
		return ProjectInfo{}, fmt.Errorf("версия загружена на Яндекс Диск, но состояние восстановления не записано: %w", err)
	}
	return b.yandexSaveInfo(conflict), nil
}

func (b *DesktopBridge) yandexTarget(path string) *yandexDocument {
	b.yandexMu.Lock()
	defer b.yandexMu.Unlock()
	b.loadYandexLocked()
	account := b.yandex.account
	if account.AccessToken == "" {
		return nil
	}
	name, err := yandexProjectName(filepath.Base(path))
	if err != nil {
		name = "Расписание"
	}
	return &yandexDocument{Name: name, OwnerID: account.OwnerID, ClientID: account.ClientID}
}

func (b *DesktopBridge) writeCloudLocalCopy(ref *yandexDocument, raw []byte) (string, error) {
	key := sha256.Sum256([]byte(ref.OwnerID + "\x00" + ref.ClientID + "\x00" + ref.Name))
	dir := filepath.Join(b.dir, "cloud-schedules", fmt.Sprintf("%x", key[:16]))
	if err := os.MkdirAll(dir, 0700); err != nil {
		return "", err
	}
	path := filepath.Join(dir, "Расписание.parallel")
	return path, atomicWrite(path, raw)
}

func (b *DesktopBridge) activateYandexProject(p *pendingProject, session projectSession) error {
	b.yandexMu.Lock()
	defer b.yandexMu.Unlock()
	if !p.cloud.belongsTo(b.yandex.account) {
		return errYandexSignIn
	}
	raw, err := encodeProject(p.state)
	if err != nil {
		return err
	}
	b.store.mu.Lock()
	defer b.store.mu.Unlock()
	if b.store.data.Revision != p.revision {
		return errStaleProject
	}
	if b.projectSession.CloudPending || b.projectSession.Cloud != nil && b.projectSession.SavedRevision != p.revision {
		snapshot, err := encodeProject(b.store.data.State)
		if err != nil {
			return err
		}
		backup := filepath.Join(b.dir, "backups", "yandex-local-"+p.token+".parallel")
		if err := os.MkdirAll(filepath.Dir(backup), 0700); err != nil {
			return err
		}
		if err := atomicWrite(backup, snapshot); err != nil {
			return err
		}
	}
	path, err := b.writeCloudLocalCopy(p.cloud, raw)
	if err != nil {
		return err
	}
	if session.Path == "" {
		session.Path = path
	}
	return b.commitDocumentLocked(p.state, session, p.revision, true, true)
}

func (b *DesktopBridge) syncYandexSave(session projectSession, raw []byte, revision int) (ProjectInfo, error) {
	pending := func(err error) (ProjectInfo, error) {
		conflict := errors.Is(err, errYandexNewVersion) || errors.Is(err, errYandexProjectExists)
		warning := "На компьютере сохранено. На Яндекс Диск не отправлено. " + err.Error()
		if warning != session.CloudWarning || conflict && !session.CloudConflict {
			session.CloudConflict = session.CloudConflict || conflict
			session.CloudWarning = warning
			if saveErr := b.commitProjectSave(session, revision); saveErr != nil {
				return ProjectInfo{}, saveErr
			}
		}
		return b.projectInfoLocked(), nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	disk, err := b.yandexDisk(ctx)
	if err != nil {
		return pending(err)
	}
	ref := *session.Cloud
	if !ref.belongsTo(disk.account) {
		return pending(errors.New("Подключите аккаунт, которому принадлежит расписание"))
	}
	version, conflict, err := disk.save(ctx, ref.Name, ref.Version, raw)
	if errors.Is(err, errYandexProjectExists) && ref.Version == "" {
		// No cloud reference (e.g. an ordinary .parallel opened on another PC).
		// A matching name alone never authorizes replacing another document.
		_, head, lookupErr := latestYandexProject(ctx, disk, &ref)
		if lookupErr != nil {
			return pending(lookupErr)
		}
		if head.File != "" {
			remote, readErr := readYandexSelection(ctx, disk, ref.Name, head.File, revision)
			if readErr != nil {
				return pending(readErr)
			}
			base := cloudScheduleHash(remote.state)
			state, decodeErr := decodeProject(raw)
			if decodeErr != nil {
				return pending(decodeErr)
			}
			switch {
			case base != "" && base == cloudScheduleHash(state):
				version, err = head.File, nil
			case base != "" && base == session.CloudBaseHash:
				ref.Version = head.File
				version, conflict, err = disk.save(ctx, ref.Name, ref.Version, raw)
			}
		}
	}
	if errors.Is(err, errYandexNewVersion) {
		// An upload may have reached the Disk before a network error prevented confirmation.
		if file := disk.confirmPreviousSave(ctx, ref, raw); file != "" {
			version, err = file, nil
		}
	}
	if errors.Is(err, errYandexProjectExists) && ref.Version == "" {
		return pending(fmt.Errorf("Одноимённое расписание уже есть на Яндекс Диске. %w", errYandexNewVersion))
	}
	if err != nil {
		if errors.Is(err, yandexHTTPError(http.StatusConflict)) {
			err = errYandexNewVersion
		}
		return pending(err)
	}
	ref.Version = version
	session.Cloud, session.CloudPending, session.CloudConflict = &ref, false, conflict
	session.CloudPendingHash = ""
	session.CloudWarning = ""
	if state, decodeErr := decodeProject(raw); decodeErr == nil {
		session.CloudBaseHash = cloudScheduleHash(state)
	}
	if err := b.commitProjectSave(session, revision); err != nil {
		return ProjectInfo{}, fmt.Errorf("версия загружена на Яндекс Диск, но состояние восстановления не записано: %w", err)
	}
	return b.yandexSaveInfo(conflict), nil
}

func (d yandexDisk) confirmPreviousSave(ctx context.Context, ref yandexDocument, raw []byte) string {
	versions, err := d.versions(ctx, ref.Name)
	if err != nil {
		return ""
	}
	tips := yandexTips(versions)
	if len(tips) != 1 {
		return ""
	}
	parent := "root"
	if ref.Version != "" {
		parent, _ = yandexVersionParents(ref.Version)
		if parent == "" {
			return ""
		}
	}
	if len(tips[0].parents) != 1 || tips[0].parents[0] != parent {
		return ""
	}
	uploaded, err := d.download(ctx, "app:/"+ref.Name+"/"+tips[0].File)
	if err == nil && bytes.Equal(uploaded, raw) {
		return tips[0].File
	}
	return ""
}

func (b *DesktopBridge) yandexSaveInfo(conflict bool) ProjectInfo {
	info := b.projectInfoLocked()
	if conflict {
		info.CloudWarning = "Одновременно сохранена другая версия. Обе версии доступны через «Файл → Яндекс Диск»"
	}
	return info
}
