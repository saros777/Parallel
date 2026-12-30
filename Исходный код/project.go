package main

import (
	"archive/zip"
	"bytes"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"time"
	"unicode"
)

const maxProjectBytes = 64 << 20

type projectSession struct {
	Cloud            *yandexDocument `json:"cloud,omitempty"`
	CloudPending     bool            `json:"cloudPending,omitempty"`
	CloudConflict    bool            `json:"cloudConflict,omitempty"`
	CloudBaseHash    string          `json:"cloudBaseHash,omitempty"`
	CloudPendingHash string          `json:"cloudPendingHash,omitempty"`
	CloudWarning     string          `json:"cloudWarning,omitempty"`
	Path             string          `json:"path"`
	SavedRevision    int             `json:"savedRevision"`
	Recent           []string        `json:"recent"`
}
type ProjectInfo struct {
	Cloud         bool     `json:"cloud,omitempty"`
	CloudProject  string   `json:"cloudProject,omitempty"`
	CloudPending  bool     `json:"cloudPending,omitempty"`
	CloudConflict bool     `json:"cloudConflict,omitempty"`
	CloudWarning  string   `json:"cloudWarning,omitempty"`
	Revision      int      `json:"revision"`
	Cancelled     bool     `json:"cancelled,omitempty"`
	Path          string   `json:"path"`
	Name          string   `json:"name"`
	Modified      bool     `json:"modified"`
	Recent        []string `json:"recent"`
}
type ProjectSelection struct {
	Token   string   `json:"token"`
	Path    string   `json:"path"`
	Content WireData `json:"content"`
}
type pendingProject struct {
	cloud       *yandexDocument
	resumeFrom  *projectSession
	conflict    bool
	token, path string
	state       json.RawMessage
	revision    int
}

// .parallel is an ordinary ZIP container with a versioned manifest and JSON.
// Original dated lessons, exceptions, directories and history remain lossless.
func encodeProject(state json.RawMessage) ([]byte, error) {
	if err := validateProjectState(state); err != nil {
		return nil, err
	}
	var out bytes.Buffer
	z := zip.NewWriter(&out)
	manifest, err := z.Create("manifest.json")
	if err != nil {
		return nil, err
	}
	if _, err = io.WriteString(manifest, `{"format":"parallel-schedule","version":1}`); err != nil {
		return nil, err
	}
	file, err := z.Create("state.json")
	if err != nil {
		return nil, err
	}
	canonical, err := json.Marshal(state)
	if err != nil {
		return nil, err
	}
	if _, err = file.Write(canonical); err != nil {
		return nil, err
	}
	if err = z.Close(); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}
func decodeProject(raw []byte) (json.RawMessage, error) {
	if len(raw) > maxProjectBytes {
		return nil, errors.New("файл расписания больше 64 МБ")
	}
	state := json.RawMessage(raw)
	if bytes.HasPrefix(raw, []byte("PK")) {
		z, err := zip.NewReader(bytes.NewReader(raw), int64(len(raw)))
		if err != nil {
			return nil, errors.New("повреждён файл расписания")
		}
		if len(z.File) != 2 {
			return nil, errors.New("неверный состав файла расписания")
		}
		files := map[string][]byte{}
		for _, f := range z.File {
			if (f.Name != "manifest.json" && f.Name != "state.json") || f.UncompressedSize64 > maxProjectBytes || (f.Name == "manifest.json" && f.UncompressedSize64 > 4096) || files[f.Name] != nil {
				return nil, errors.New("неверный или слишком большой файл расписания")
			}
			r, err := f.Open()
			if err != nil {
				return nil, err
			}
			data, err := io.ReadAll(io.LimitReader(r, maxProjectBytes+1))
			r.Close()
			if err != nil || len(data) > maxProjectBytes {
				return nil, errors.New("не удалось прочитать расписание")
			}
			files[f.Name] = data
		}
		var manifest struct {
			Format  string `json:"format"`
			Version int    `json:"version"`
		}
		if json.Unmarshal(files["manifest.json"], &manifest) != nil || manifest.Format != "parallel-schedule" || manifest.Version != 1 {
			return nil, errors.New("неподдерживаемая версия файла расписания")
		}
		state = files["state.json"]
	} else {
		// Existing JSON backups/envelopes are supported without losing the original.
		var envelope struct {
			State json.RawMessage `json:"state"`
		}
		if json.Unmarshal(raw, &envelope) == nil && len(envelope.State) > 0 {
			state = envelope.State
		}
	}
	if err := validateProjectState(state); err != nil {
		return nil, err
	}
	var compact bytes.Buffer
	if err := json.Compact(&compact, state); err != nil {
		return nil, err
	}
	return json.Marshal(json.RawMessage(compact.Bytes()))
}
func validateProjectState(raw json.RawMessage) error { return validateState(raw) }
func readProjectPath(path string) (json.RawMessage, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	raw, err := io.ReadAll(io.LimitReader(f, maxProjectBytes+1))
	if err != nil {
		return nil, err
	}
	return decodeProject(raw)
}
func projectHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Method != "POST" {
		w.WriteHeader(405)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxProjectBytes)
	var request struct {
		Data  string          `json:"data"`
		State json.RawMessage `json:"state"`
	}
	if json.NewDecoder(r.Body).Decode(&request) != nil {
		writeJSON(w, 400, map[string]string{"error": "Неверный файл расписания"})
		return
	}
	if strings.HasSuffix(r.URL.Path, "/read") {
		raw, err := base64.StdEncoding.DecodeString(request.Data)
		if err != nil {
			writeJSON(w, 400, map[string]string{"error": err.Error()})
			return
		}
		state, err := decodeProject(raw)
		if err != nil {
			writeJSON(w, 400, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, 200, map[string]json.RawMessage{"state": state})
	} else {
		raw, err := encodeProject(request.State)
		if err != nil {
			writeJSON(w, 400, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, 200, map[string]string{"data": base64.StdEncoding.EncodeToString(raw)})
	}
}

// Recovery state and its ownership are persisted in the same atomic envelope.
func (b *DesktopBridge) commitDocument(state json.RawMessage, session projectSession, expected int, replace, clean bool) error {
	b.store.mu.Lock()
	defer b.store.mu.Unlock()
	return b.commitDocumentLocked(state, session, expected, replace, clean)
}

func (b *DesktopBridge) commitDocumentLocked(state json.RawMessage, session projectSession, expected int, replace, clean bool) error {
	if b.store.data.Revision != expected {
		return errStaleProject
	}
	next := b.store.data
	if replace {
		if err := validateState(state); err != nil {
			return err
		}
		next.State = state
		next.Revision++
		next.Updated = time.Now().UTC().Format(time.RFC3339)
	}
	if clean {
		session.SavedRevision = next.Revision
	}
	session.Recent = append([]string{}, session.Recent...)
	next.Project = &session
	if err := b.store.writeLocked(next); err != nil {
		return err
	}
	b.projectSession = session
	return nil
}
func semanticStateEqual(a, b json.RawMessage) bool {
	decode := func(raw json.RawMessage) any {
		d := json.NewDecoder(bytes.NewReader(raw))
		d.UseNumber()
		var value any
		_ = d.Decode(&value)
		return value
	}
	return reflect.DeepEqual(decode(a), decode(b))
}
func (b *DesktopBridge) restoreProject() error {
	snapshot := b.store.data
	session := projectSession{SavedRevision: -1}
	migrated := snapshot.Project == nil
	if snapshot.Project != nil {
		session = *snapshot.Project
	} else {
		raw, err := os.ReadFile(filepath.Join(b.dir, "project-session.json"))
		if err != nil && !os.IsNotExist(err) {
			return err
		}
		if len(raw) > 0 && json.Unmarshal(raw, &session) != nil {
			session = projectSession{SavedRevision: -1}
		}
	}
	if session.Path != "" {
		session.Path = cleanProjectPath(session.Path)
	}
	b.projectSession = session
	if session.Cloud == nil && session.Path != "" && session.SavedRevision == snapshot.Revision {
		state, err := readProjectPath(session.Path)
		if err != nil {
			session.SavedRevision = -1
			migrated = true
		} else if !semanticStateEqual(state, snapshot.State) {
			session.CloudBaseHash = cloudScheduleHash(state)
			return b.commitDocument(state, session, snapshot.Revision, true, true)
		} else if session.CloudBaseHash == "" {
			session.CloudBaseHash = cloudScheduleHash(state)
			migrated = true
		}
	}
	if migrated {
		return b.commitDocument(nil, session, snapshot.Revision, false, false)
	}
	return nil
}
func cleanProjectPath(path string) string {
	if absolute, err := filepath.Abs(path); err == nil {
		return filepath.Clean(absolute)
	}
	return filepath.Clean(path)
}
func rememberProject(session *projectSession, path string) {
	path = cleanProjectPath(path)
	recent := []string{path}
	for _, p := range session.Recent {
		p = cleanProjectPath(p)
		if !strings.EqualFold(p, path) && len(recent) < 8 {
			recent = append(recent, p)
		}
	}
	session.Recent = recent
}
func (b *DesktopBridge) projectInfoLocked() ProjectInfo {
	b.store.mu.Lock()
	defer b.store.mu.Unlock()
	name := "Без названия.parallel"
	if b.projectSession.Path != "" {
		name = filepath.Base(b.projectSession.Path)
	}
	info := ProjectInfo{Revision: b.store.data.Revision, Path: b.projectSession.Path, Name: name, Modified: b.projectSession.SavedRevision != b.store.data.Revision, Recent: append([]string{}, b.projectSession.Recent...)}
	if ref := b.projectSession.Cloud; ref != nil {
		info.Cloud, info.CloudProject, info.Name = true, ref.Name, ref.Name+".parallel"
		info.CloudPending, info.CloudConflict = b.projectSession.CloudPending, b.projectSession.CloudConflict
		info.CloudWarning = b.projectSession.CloudWarning
	}
	return info
}
func (b *DesktopBridge) ProjectInfo() ProjectInfo {
	if b.awaitInitialised() != nil {
		return ProjectInfo{Modified: true}
	}
	b.projectMu.Lock()
	defer b.projectMu.Unlock()
	return b.projectInfoLocked()
}
func (b *DesktopBridge) queueProject(path string) {
	b.projectMu.Lock()
	defer b.projectMu.Unlock()
	b.pendingRequests = append(b.pendingRequests, cleanProjectPath(path))
}
func (b *DesktopBridge) PendingProject() (ProjectSelection, error) {
	if err := b.awaitInitialised(); err != nil {
		return ProjectSelection{}, err
	}
	b.projectMu.Lock()
	defer b.projectMu.Unlock()
	if len(b.pendingRequests) == 0 {
		return ProjectSelection{}, nil
	}
	path := b.pendingRequests[0]
	b.pendingRequests = b.pendingRequests[1:]
	return b.stageProject(path)
}
func (b *DesktopBridge) stageProject(path string) (ProjectSelection, error) {
	path = cleanProjectPath(path)
	state, err := readProjectPath(path)
	if err != nil {
		return ProjectSelection{}, err
	}
	var token [24]byte
	if _, err = rand.Read(token[:]); err != nil {
		return ProjectSelection{}, err
	}
	id := hex.EncodeToString(token[:])
	b.store.mu.Lock()
	revision := b.store.data.Revision
	b.store.mu.Unlock()
	b.pendingProject = &pendingProject{token: id, path: path, state: state, revision: revision}
	return ProjectSelection{Token: id, Path: path, Content: packWire(state)}, nil
}
func (b *DesktopBridge) ReadProject() (ProjectSelection, error) {
	if err := b.awaitInitialised(); err != nil {
		return ProjectSelection{}, err
	}
	b.projectMu.Lock()
	defer b.projectMu.Unlock()
	if b.openFile == nil {
		return ProjectSelection{}, errors.New("диалог открытия недоступен")
	}
	path, err := b.openFile("project")
	if err != nil || path == "" {
		return ProjectSelection{}, err
	}
	return b.stageProject(path)
}
func (b *DesktopBridge) ReadRecentProject(index int) (ProjectSelection, error) {
	if err := b.awaitInitialised(); err != nil {
		return ProjectSelection{}, err
	}
	b.projectMu.Lock()
	defer b.projectMu.Unlock()
	if index < 0 || index >= len(b.projectSession.Recent) {
		return ProjectSelection{}, errors.New("файл не найден в последних проектах")
	}
	return b.stageProject(b.projectSession.Recent[index])
}
func (b *DesktopBridge) replaceProjectState(state json.RawMessage) error {
	b.store.mu.Lock()
	revision := b.store.data.Revision
	b.store.mu.Unlock()
	raw, err := json.Marshal(Envelope{Revision: revision, State: state})
	if err != nil {
		return err
	}
	response := b.requestInternal("/api/state", "PUT", string(raw))
	if response.Status != 200 {
		return fmt.Errorf("не удалось сохранить рабочую копию: %s", response.Body)
	}
	return nil
}
func (b *DesktopBridge) ActivateProject(token string) (ProjectInfo, error) {
	if err := b.awaitInitialised(); err != nil {
		return ProjectInfo{}, err
	}
	b.projectMu.Lock()
	defer b.projectMu.Unlock()
	p := b.pendingProject
	if p == nil || p.token != token {
		return ProjectInfo{}, errors.New("выбор файла устарел")
	}
	if p.resumeFrom != nil && (len(b.pendingRequests) != 0 || !sameCloudWorkspace(b.projectSession, *p.resumeFrom)) {
		return ProjectInfo{}, errStaleProject
	}
	session := b.projectSession
	session.Path = p.path
	session.Cloud = p.cloud
	// A file opened on another PC can be attached to its cloud document
	// only if its original contents, before editing, match the server.
	session.CloudBaseHash = cloudScheduleHash(p.state)
	session.CloudPendingHash = ""
	session.CloudWarning = ""
	session.CloudPending, session.CloudConflict = false, p.conflict
	if p.cloud != nil {
		if err := b.activateYandexProject(p, session); err != nil {
			return ProjectInfo{}, err
		}
	} else {
		if p.path != "" {
			rememberProject(&session, p.path)
		}
		if err := b.commitDocument(p.state, session, p.revision, true, true); err != nil {
			return ProjectInfo{}, err
		}
	}
	b.pendingProject = nil

	return b.projectInfoLocked(), nil
}
func (b *DesktopBridge) NewProject(raw string) (ProjectInfo, error) {
	if err := b.awaitInitialised(); err != nil {
		return ProjectInfo{}, err
	}
	state := json.RawMessage(raw)
	if err := validateProjectState(state); err != nil {
		return ProjectInfo{}, err
	}
	b.projectMu.Lock()
	defer b.projectMu.Unlock()
	session := b.projectSession
	session.Path = ""
	session.Cloud = nil
	session.CloudBaseHash = ""
	session.CloudPendingHash = ""
	session.CloudWarning = ""
	session.CloudPending, session.CloudConflict = false, false
	session.SavedRevision = -1
	b.store.mu.Lock()
	revision := b.store.data.Revision
	b.store.mu.Unlock()
	if err := b.commitDocument(state, session, revision, true, false); err != nil {
		return ProjectInfo{}, err
	}
	b.pendingProject = nil

	return b.projectInfoLocked(), nil
}
func (b *DesktopBridge) SaveProject(saveAs bool) (ProjectInfo, error) {
	return b.saveProject(saveAs, "", "")
}

// The user has seen and explicitly accepted the displayed remote revision.
// disk.save still checks that this exact revision is the only current one.
func (b *DesktopBridge) SaveYandexRevision(name, expected string) (ProjectInfo, error) {
	if id, _ := yandexVersionParents(expected); name == "" || id == "" {
		return ProjectInfo{}, errYandexNewVersion
	}
	return b.saveProject(false, name, expected)
}

func (b *DesktopBridge) saveProject(saveAs bool, name, expected string) (ProjectInfo, error) {
	if err := b.awaitInitialised(); err != nil {
		return ProjectInfo{}, err
	}
	b.projectMu.Lock()
	defer b.projectMu.Unlock()
	session := b.projectSession
	if expected != "" {
		if session.Cloud == nil || session.Cloud.Name != name || !session.CloudConflict || !session.CloudPending {
			return ProjectInfo{}, errStaleProject
		}
		ref := *session.Cloud
		ref.Version = expected
		session.Cloud, session.CloudConflict, session.CloudBaseHash, session.CloudWarning = &ref, false, "", ""
	}
	if saveAs {
		session.Cloud, session.CloudPending, session.CloudConflict, session.CloudBaseHash = nil, false, false, ""
		session.CloudPendingHash = ""
		session.CloudWarning = ""
	}
	path := session.Path
	if saveAs || session.Cloud == nil && !strings.EqualFold(filepath.Ext(path), ".parallel") {
		if b.savePath == nil {
			return ProjectInfo{}, errors.New("диалог сохранения недоступен")
		}
		name := filepath.Base(path)
		if ref := b.projectSession.Cloud; ref != nil {
			name = ref.Name + ".parallel"
		}
		if name == "." || name == "" {
			name = "Расписание.parallel"
			var doc struct {
				Meta struct {
					ProjectName string `json:"projectName"`
				} `json:"meta"`
			}
			b.store.mu.Lock()
			_ = json.Unmarshal(b.store.data.State, &doc)
			b.store.mu.Unlock()
			if doc.Meta.ProjectName != "" {
				title := strings.Map(func(r rune) rune {
					if unicode.IsControl(r) || strings.ContainsRune(`<>:"/\|?*`, r) {
						return '-'
					}
					return r
				}, doc.Meta.ProjectName)
				runes := []rune(strings.Trim(title, ". "))
				if len(runes) > 80 {
					runes = runes[:80]
				}
				if len(runes) > 0 {
					name = "Расписание_" + string(runes) + ".parallel"
				}
			}
		}
		if !strings.EqualFold(filepath.Ext(name), ".parallel") {
			name = strings.TrimSuffix(name, filepath.Ext(name)) + ".parallel"
		}
		var err error
		path, err = b.savePath(name, "project")
		if err != nil {
			return ProjectInfo{}, err
		}
		if path == "" {
			info := b.projectInfoLocked()
			info.Cancelled = true
			return info, nil
		}
		if !strings.EqualFold(filepath.Ext(path), ".parallel") {
			path += ".parallel"
		}
	}
	b.store.mu.Lock()
	snapshot := b.store.data
	b.store.mu.Unlock()
	raw, err := encodeProject(snapshot.State)
	if err != nil {
		return ProjectInfo{}, err
	}
	if session.Cloud == nil && !saveAs {
		if ref := b.yandexTarget(path); ref != nil {
			session.Cloud = ref
		}
	}
	if path == "" {
		path, err = b.writeCloudLocalCopy(session.Cloud, raw)
	} else {
		path = cleanProjectPath(path)
		err = atomicWrite(path, raw)
	}
	if err != nil {
		return ProjectInfo{}, err
	}
	session.Path = path
	if saveAs || session.Cloud == nil {
		rememberProject(&session, path)
	}
	if session.Cloud != nil {
		hash := cloudScheduleHash(snapshot.State)
		changed := session.SavedRevision != snapshot.Revision &&
			(session.CloudBaseHash == "" || session.CloudBaseHash != hash)
		session.CloudPending = session.CloudPending || session.Cloud.Version == "" || changed
		if session.CloudPending {
			session.CloudPendingHash = hash
		}
	} else {
		session.CloudBaseHash = cloudScheduleHash(snapshot.State)
	}
	if err := b.commitProjectSave(session, snapshot.Revision); err != nil {
		return ProjectInfo{}, err
	}
	if session.CloudPending {
		return b.syncYandexSave(session, raw, snapshot.Revision)
	}
	return b.projectInfoLocked(), nil
}

func (b *DesktopBridge) commitProjectSave(session projectSession, revision int) error {
	session.SavedRevision = revision
	// A simultaneous autosave remains dirty; it is never marked as saved by an older snapshot.
	b.store.mu.Lock()
	current := b.store.data.Revision
	b.store.mu.Unlock()
	if err := b.commitDocument(nil, session, current, false, false); err != nil {
		return fmt.Errorf("файл записан, но не удалось записать состояние восстановления: %w", err)
	}
	return nil
}
