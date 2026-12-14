package main

import (
	"bytes"
	"context"
	"crypto/sha256"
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
	if !yandexVersionName.MatchString(version) {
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

// Look for a newer cloud version without blocking local editing during a network request.
func (b *DesktopBridge) ResumeYandexProject() (ProjectSelection, error) {
	if err := b.awaitInitialised(); err != nil {
		return ProjectSelection{}, err
	}
	b.projectMu.Lock()
	session, previousSelection := b.projectSession, b.pendingProject
	info := b.projectInfoLocked()
	safeToResume := len(b.pendingRequests) == 0 && !info.CloudPending && (!info.Modified || info.Revision == 0)
	b.projectMu.Unlock()
	if !safeToResume {
		return ProjectSelection{}, nil
	}

	ctx, cancel := context.WithTimeout(context.Background(), 12*time.Second)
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
		current = nil
	}
	name, head, err := latestYandexProject(ctx, disk, current)
	if err != nil || head.File == "" || current != nil && current.Version == head.File {
		return ProjectSelection{}, err
	}
	pending, err := readYandexSelection(ctx, disk, name, head.File, info.Revision)
	if err != nil {
		return ProjectSelection{}, err
	}
	if current != nil {
		pending.path = session.Path
	}
	pending.resumed = true

	b.projectMu.Lock()
	defer b.projectMu.Unlock()
	if b.pendingProject != previousSelection || len(b.pendingRequests) != 0 || b.projectSession.Cloud != session.Cloud ||
		b.projectSession.Path != session.Path || b.projectInfoLocked().Revision != info.Revision {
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
		if len(tips) > 0 && (len(latest) == 0 || tips[0].Created.After(latest[0].Created)) {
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
	session.Cloud, session.Path, session.CloudPending = ref, path, false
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
		info := b.projectInfoLocked()
		info.CloudWarning = "На компьютере сохранено. На Яндекс Диск не отправлено. " + err.Error()
		return info, nil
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
	if errors.Is(err, errYandexNewVersion) || errors.Is(err, errYandexProjectExists) {
		// An upload may have reached the Disk before a network error prevented confirmation.
		if file := disk.confirmPreviousSave(ctx, ref, raw); file != "" {
			version, err = file, nil
		}
	}
	if errors.Is(err, errYandexProjectExists) && ref.Version == "" {
		suffix, randomErr := randomYandexValue(6)
		if randomErr != nil {
			return pending(randomErr)
		}
		name := []rune(ref.Name)
		if len(name) > 65 {
			name = name[:65]
		}
		ref.Name = string(name) + " (" + suffix + ")"
		version, conflict, err = disk.save(ctx, ref.Name, "", raw)
	}
	if err != nil {
		if errors.Is(err, yandexHTTPError(http.StatusConflict)) {
			err = errYandexNewVersion
		}
		return pending(err)
	}
	ref.Version = version
	session.Cloud, session.CloudPending = &ref, false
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
		match := yandexVersionName.FindStringSubmatch(ref.Version)
		if match == nil {
			return ""
		}
		parent = match[1]
	}
	if tips[0].parent != parent {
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
