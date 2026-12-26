package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

type yandexTransport func(*http.Request) (*http.Response, error)

func (fn yandexTransport) RoundTrip(r *http.Request) (*http.Response, error) { return fn(r) }

func cloudTestResponse(status int, value any) (*http.Response, error) {
	var raw []byte
	if value != nil {
		raw, _ = json.Marshal(value)
	}
	return &http.Response{StatusCode: status, Header: http.Header{}, Body: io.NopCloser(bytes.NewReader(raw))}, nil
}

func TestYandexOAuthCallbackAndExchange(t *testing.T) {
	result := make(chan yandexCallback, 1)
	handler := yandexCallbackHandler("random-state", "127.0.0.1:42179", result)
	request := func(host, query string) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, httptest.NewRequest("GET", "http://"+host+"/oauth/callback?"+query, nil))
		return rec
	}
	if status := request("evil.invalid", "state=random-state&code=code").Code; status != 404 {
		t.Fatal(status)
	}
	if status := request("127.0.0.1:42179", "state=wrong&code=code").Code; status != 400 {
		t.Fatal(status)
	}
	rec := request("127.0.0.1:42179", "state=random-state&code=secret-code")
	if rec.Code != 200 || strings.Contains(rec.Body.String(), "secret-code") {
		t.Fatal(rec.Code, "callback exposed the code")
	}
	code := <-result
	client := &http.Client{Transport: yandexTransport(func(r *http.Request) (*http.Response, error) {
		switch r.URL.Hostname() {
		case "oauth.yandex.ru":
			if err := r.ParseForm(); err != nil || r.Method != "POST" || r.Form.Get("client_id") != "public-client-id" ||
				r.Form.Get("code") != code.code || r.Form.Get("code_verifier") != "test-verifier" || r.Form.Get("client_secret") != "" {
				t.Error("OAuth exchange did not use the expected public-client fields")
			}
			return cloudTestResponse(200, map[string]any{"access_token": "access", "refresh_token": "refresh", "expires_in": 3600})
		case "login.yandex.ru":
			if r.Header.Get("Authorization") != "OAuth access" {
				t.Error("missing profile credential")
			}
			return cloudTestResponse(200, map[string]string{"id": "owner", "login": "school"})
		}
		t.Errorf("unexpected host %s", r.URL.Hostname())
		return cloudTestResponse(404, nil)
	})}
	account := yandexAccount{ClientID: "public-client-id"}
	if err := exchangeYandexToken(t.Context(), client, &account, url.Values{"grant_type": {"authorization_code"}, "code": {code.code}, "code_verifier": {"test-verifier"}}); err != nil {
		t.Fatal(err)
	}
	if err := fetchYandexProfile(t.Context(), client, &account); err != nil || account.Login != "school" || account.OwnerID != "owner" || time.Until(account.ExpiresAt) < 50*time.Minute {
		t.Fatal("profile wasn't bound to the account", err)
	}
	for _, link := range []string{"http://uploader1d.dst.yandex.net/a", "https://disk.yandex.net.evil.invalid/a", "https://user@disk.yandex.net/a", "https://disk.yandex.net:8443/a", "https://downloader.dst.yandex.ru.evil.invalid/a", "https://fakedst.yandex.net/a", "https://downloader.dst.yandex.ru/a#fragment"} {
		p, _ := url.Parse(link)
		if yandexTransferURL(p) {
			t.Fatal("accepted unsafe transfer address", link)
		}
	}
}

type fakeYandexDisk struct {
	mu        sync.Mutex
	dirs      map[string]bool
	files     map[string][]byte
	created   map[string]time.Time
	offline   bool
	overrides chan struct{}
	entered   chan struct{}
}

func (f *fakeYandexDisk) transport(r *http.Request) (*http.Response, error) {
	f.mu.Lock()
	offline := f.offline
	f.mu.Unlock()
	if offline {
		return nil, fmt.Errorf("connection lost")
	}
	q := r.URL.Query()
	resource, host := q.Get("path"), r.URL.Hostname()
	if host == "uploader1d.dst.yandex.net" || host == "downloader.dst.yandex.ru" {
		if r.Header.Get("Authorization") != "" {
			return nil, fmt.Errorf("token leaked to a signed link")
		}
		var raw []byte
		if r.Method == "PUT" {
			var err error
			raw, err = io.ReadAll(r.Body)
			if err != nil {
				return nil, err
			}
			if f.overrides != nil {
				f.entered <- struct{}{}
				<-f.overrides
			}
		}
		f.mu.Lock()
		defer f.mu.Unlock()
		if r.Method == "PUT" {
			if _, exists := f.files[resource]; exists {
				return cloudTestResponse(409, nil)
			}
			f.files[resource] = raw
			if f.created == nil {
				f.created = map[string]time.Time{}
			}
			f.created[resource] = time.Now()
			return cloudTestResponse(201, nil)
		}
		raw, ok := f.files[resource]
		if !ok {
			return cloudTestResponse(404, nil)
		}
		return &http.Response{StatusCode: 200, Header: http.Header{}, Body: io.NopCloser(bytes.NewReader(raw))}, nil
	}
	if host != "cloud-api.yandex.net" || r.Header.Get("Authorization") != "OAuth test-token" {
		return cloudTestResponse(401, nil)
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	switch r.URL.Path {
	case "/v1/disk/resources/upload":
		if q.Get("overwrite") != "false" {
			return nil, fmt.Errorf("the upload did not guard against overwriting a version")
		}
		return cloudTestResponse(200, map[string]string{"href": "https://uploader1d.dst.yandex.net:443/transfer?" + q.Encode(), "method": "PUT"})
	case "/v1/disk/resources/download":
		return cloudTestResponse(200, map[string]string{"href": "https://downloader.dst.yandex.ru/transfer?" + q.Encode(), "method": "GET"})
	}
	if r.Method == "PUT" {
		if f.dirs[resource] {
			return cloudTestResponse(409, nil)
		}
		f.dirs[resource] = true
		return cloudTestResponse(201, nil)
	}
	if raw, exists := f.files[resource]; exists {
		return cloudTestResponse(200, yandexItem{Type: "file", Size: int64(len(raw))})
	}
	if resource != "app:/" && !f.dirs[resource] {
		return cloudTestResponse(404, nil)
	}
	prefix := strings.TrimSuffix(resource, "/") + "/"
	var items []yandexItem
	for dir := range f.dirs {
		if name, ok := strings.CutPrefix(dir, prefix); ok && !strings.Contains(name, "/") {
			items = append(items, yandexItem{Name: name, Type: "dir"})
		}
	}
	for file := range f.files {
		if name, ok := strings.CutPrefix(file, prefix); ok && !strings.Contains(name, "/") {
			items = append(items, yandexItem{Name: name, Type: "file", Created: f.created[file]})
		}
	}
	return cloudTestResponse(200, map[string]any{"_embedded": map[string]any{"items": items, "total": len(items)}})
}

func cloudTestAccount() yandexAccount {
	return yandexAccount{ClientID: "public-client-id", AccessToken: "test-token", OwnerID: "school-15", Login: "school"}
}

func TestYandexProjectOnTwoComputers(t *testing.T) {
	service := &fakeYandexDisk{dirs: map[string]bool{}, files: map[string][]byte{}}
	pc1, pc2 := projectBridge(t), projectBridge(t)
	for _, b := range []*DesktopBridge{pc1, pc2} {
		b.yandex = yandexConnection{loaded: true, account: cloudTestAccount(), client: &http.Client{Transport: yandexTransport(service.transport)}}
	}
	if supplied := os.Getenv("PARALLEL_QA_CLOUD_PROJECT"); supplied != "" {
		work, err := readProjectPath(supplied)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = pc1.NewProject(string(work)); err != nil {
			t.Fatal(err)
		}
	}
	first, err := pc1.SaveYandexCopy("Школьное расписание")
	if err != nil || !first.Cloud || first.Modified {
		t.Fatal(first, err)
	}
	saved, err := pc2.YandexProjects()
	if err != nil || len(saved) != 1 || saved[0].Name != "Школьное расписание" {
		t.Fatal(saved, err)
	}
	versions, err := pc2.YandexVersions(saved[0].Name)
	if err != nil || len(versions) != 1 || !versions[0].Tip {
		t.Fatal(versions, err)
	}
	version, err := pc2.ReadYandexProject(saved[0].Name, versions[0].File)
	if err != nil || version.Token == "" {
		t.Fatal("could not read cloud version", err)
	}
	info, err := pc2.ActivateProject(version.Token)
	if err != nil || !info.Cloud || info.Modified || !semanticStateEqual(pc1.store.data.State, pc2.store.data.State) {
		t.Fatal(info, "different workspace after cloud open", err)
	}
	changeName := func(b *DesktopBridge, name string) {
		t.Helper()
		var state map[string]json.RawMessage
		_ = json.Unmarshal(b.store.data.State, &state)
		var meta map[string]any
		_ = json.Unmarshal(state["meta"], &meta)
		meta["projectName"] = name
		state["meta"], _ = json.Marshal(meta)
		raw, _ := json.Marshal(state)
		if err := b.replaceProjectState(raw); err != nil {
			t.Fatal(err)
		}
	}
	changeName(pc2, "Правки с ПК 2")
	if info, err = pc2.SaveProject(false); err != nil || !info.Cloud || info.Modified {
		t.Fatal(info, err)
	}
	changeName(pc1, "Правки с ПК 1")
	if info, err = pc1.SaveProject(false); err != nil || !info.CloudPending || info.Modified || !strings.Contains(info.CloudWarning, errYandexNewVersion.Error()) {
		t.Fatal("stale save should preserve the local file and report the missing cloud update", info, err)
	}
	reopened, err := newDesktopBridge(pc2.dir)
	if err != nil || !reopened.ProjectInfo().Cloud || reopened.ProjectInfo().Modified {
		t.Fatal("lost cloud linkage after restarting", err)
	}
	pc2.yandex.account.OwnerID = "another-account"
	changeName(pc2, "Правка из другого Яндекс ID")
	if info, err = pc2.SaveProject(false); err != nil || !info.CloudPending || len(service.files) != 2 {
		t.Fatal("wrote to another account", info, err)
	}
	local := filepath.Join(t.TempDir(), "offline.parallel")
	pc1.savePath = func(string, string) (string, error) { return local, nil }
	if info, err = pc1.SaveProject(true); err != nil || info.Cloud || info.Path != local {
		t.Fatal("local Save As failed", err)
	}
	localState, err := readProjectPath(local)
	if err != nil || !semanticStateEqual(localState, pc1.store.data.State) {
		t.Fatal("stale local edits were not preserved", err)
	}
}

func TestYandexSaveAndResume(t *testing.T) {
	service := &fakeYandexDisk{dirs: map[string]bool{}, files: map[string][]byte{}}
	connect := func(b *DesktopBridge) {
		b.yandex = yandexConnection{loaded: true, account: cloudTestAccount(), client: &http.Client{Transport: yandexTransport(service.transport)}}
	}
	first, second := projectBridge(t), projectBridge(t)
	connect(first)
	connect(second)
	state := first.store.data.State
	if file := os.Getenv("PARALLEL_QA_CLOUD_PROJECT"); file != "" {
		var err error
		state, err = readProjectPath(file)
		if err != nil {
			t.Fatal(err)
		}
	}
	if _, err := first.NewProject(string(state)); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(t.TempDir(), "График школы.parallel")
	first.savePath = func(string, string) (string, error) { return path, nil }
	if info, err := first.SaveProject(false); err != nil || info.Path != path || info.CloudProject != "График школы" || info.CloudPending || info.Modified {
		t.Fatal("normal Save must save both copies", info, err)
	}
	resume := func(b *DesktopBridge) ProjectInfo {
		t.Helper()
		project, err := b.ResumeYandexProject()
		if err != nil || project.Token == "" {
			t.Fatal("latest cloud version was not staged", err)
		}
		info, err := b.ActivateProject(project.Token)
		if err != nil || info.Modified || info.CloudPending {
			t.Fatal("could not adopt the saved version", info, err)
		}
		local, err := readProjectPath(info.Path)
		if err != nil || !semanticStateEqual(b.store.data.State, local) {
			t.Fatal("no local copy of the downloaded version", err)
		}
		return info
	}
	if info := resume(second); info.CloudProject != "График школы" || !semanticStateEqual(second.store.data.State, first.store.data.State) {
		t.Fatal("first sign-in did not open the school timetable", info)
	}

	var document map[string]json.RawMessage
	_ = json.Unmarshal(state, &document)
	var meta map[string]any
	_ = json.Unmarshal(document["meta"], &meta)
	meta["projectName"] = "Исправлено на первом ПК"
	document["meta"], _ = json.Marshal(meta)
	updated, _ := json.Marshal(document)
	if err := first.replaceProjectState(updated); err != nil {
		t.Fatal(err)
	}
	service.offline = true
	if info, err := first.SaveProject(false); err != nil || !info.CloudPending || info.Modified || info.CloudWarning == "" {
		t.Fatal("offline Save did not complete locally", info, err)
	}
	if local, err := readProjectPath(path); err != nil || !semanticStateEqual(local, updated) {
		t.Fatal("offline edits are missing from the file", err)
	}
	first, err := newDesktopBridge(first.dir)
	if err != nil {
		t.Fatal(err)
	}
	connect(first)
	service.offline = false
	if selected, err := first.ResumeYandexProject(); err != nil || selected.Token != "" || !first.ProjectInfo().CloudPending {
		t.Fatal("startup must keep a pending local save", err)
	}
	if info, err := first.SaveProject(false); err != nil || info.CloudPending || info.Modified || len(service.files) != 2 {
		t.Fatal("offline edits were not uploaded after retry", info, err)
	}
	second, err = newDesktopBridge(second.dir)
	if err != nil {
		t.Fatal(err)
	}
	connect(second)
	if info := resume(second); info.CloudProject != "График школы" || !semanticStateEqual(second.store.data.State, updated) {
		t.Fatal("restart did not pull the latest timetable", info)
	}
	if selected, err := second.ResumeYandexProject(); err != nil || selected.Token != "" {
		t.Fatal("no reload needed when already current", err)
	}
	third := projectBridge(t)
	connect(third)
	if _, err := third.SaveYandexCopy("Ещё более новое расписание"); err != nil {
		t.Fatal(err)
	}
	fresh := projectBridge(t)
	connect(fresh)
	if info := resume(fresh); info.CloudProject != "Ещё более новое расписание" {
		t.Fatal("a new computer should prefer the most recently saved timetable", info)
	}
	if err := second.replaceProjectState(state); err != nil {
		t.Fatal(err)
	}
	if selected, err := second.ResumeYandexProject(); err != nil || selected.Token != "" || !semanticStateEqual(second.store.data.State, state) {
		t.Fatal("cloud resume must keep unsaved edits", err)
	}
}

func TestYandexOrdinarySaveDoesNotCreateAnotherProjectWithTheSameName(t *testing.T) {
	service := &fakeYandexDisk{dirs: map[string]bool{}, files: map[string][]byte{}}
	cloud := projectBridge(t)
	local := projectBridge(t)
	for _, bridge := range []*DesktopBridge{cloud, local} {
		bridge.yandex = yandexConnection{loaded: true, account: cloudTestAccount(), client: &http.Client{Transport: yandexTransport(service.transport)}}
	}
	if _, err := cloud.SaveYandexCopy("Декабрь"); err != nil {
		t.Fatal(err)
	}
	state := bytes.Replace(local.store.data.State, []byte(`"preferences":`), []byte(`"qaDuplicateName":true,"preferences":`), 1)
	if bytes.Equal(state, local.store.data.State) {
		t.Fatal("fixture must differ from the cloud project")
	}
	if _, err := local.NewProject(string(state)); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(t.TempDir(), "Декабрь.parallel")
	local.savePath = func(string, string) (string, error) { return path, nil }
	info, err := local.SaveProject(false)
	if err != nil || !info.CloudPending || !strings.Contains(info.CloudWarning, "Одноимённое расписание") {
		t.Fatalf("expected a pending local save and an explanation, got %+v, %v", info, err)
	}
	if len(service.files) != 1 {
		t.Fatal("ordinary Save created a second cloud schedule")
	}
	if got, err := readProjectPath(path); err != nil || !semanticStateEqual(got, state) {
		t.Fatal("local changes weren't saved", err)
	}
}

func TestYandexSimultaneousSavesKeepBothVersions(t *testing.T) {
	service := &fakeYandexDisk{dirs: map[string]bool{}, files: map[string][]byte{}}
	disk := yandexDisk{client: &http.Client{Transport: yandexTransport(service.transport)}, account: cloudTestAccount()}
	root, _, err := disk.save(t.Context(), "School", "", []byte("initial"))
	if err != nil {
		t.Fatal(err)
	}
	service.overrides = make(chan struct{})
	service.entered = make(chan struct{}, 2)
	type writeResult struct {
		file string
		err  error
	}
	results := make(chan writeResult, 2)
	for _, edit := range []string{"first", "second"} {
		go func(input string) {
			file, _, err := disk.save(t.Context(), "School", root, []byte(input))
			results <- writeResult{file, err}
		}(edit)
	}
	for range 2 {
		select {
		case <-service.entered:
		case <-time.After(time.Second):
			close(service.overrides)
			t.Fatal("both clients must reach the identical base before uploading")
		}
	}
	close(service.overrides)
	for range 2 {
		if result := <-results; result.err != nil || result.file == root {
			t.Fatal(result)
		}
	}
	versions, err := disk.versions(context.Background(), "School")
	tips := yandexTips(versions)
	if err != nil || len(versions) != 3 || len(tips) != 2 || tips[0].parent != tips[1].parent {
		t.Fatal("concurrent edits were lost", versions, err)
	}
	if _, _, err = disk.save(t.Context(), "School", tips[0].File, []byte("stale")); err != errYandexNewVersion {
		t.Fatal("conflicting branches should require a separate cloud project", err)
	}
}

func TestYandexUsesDestinationProxyAndBypass(t *testing.T) {
	policy := yandexProxySettings{
		server: "http=old-proxy.example:8080;https=school-proxy.example:3128",
		bypass: "localhost;*.internal.example;<local>",
	}
	for _, tt := range []struct{ address, expected string }{
		{"https://oauth.yandex.ru/token", "http://school-proxy.example:3128"},
		{"http://oauth.yandex.ru", "http://old-proxy.example:8080"},
		{"https://class.internal.example", ""},
		{"https://localhost:42179", ""},
	} {
		req := httptest.NewRequest(http.MethodGet, tt.address, nil)
		picked, err := policy.proxy(req)
		if err != nil {
			t.Fatal(err)
		}
		if picked == nil && tt.expected == "" {
			continue
		}
		if picked == nil || picked.String() != tt.expected {
			t.Fatalf("%s: got %v, want %q", tt.address, picked, tt.expected)
		}
	}
}

func TestYandexConnectivityMessages(t *testing.T) {
	dnsError := &net.DNSError{Err: "temporary error", Name: "PRIVATE_PROXY_NAME"}
	for _, tc := range []struct {
		route string
		error error
		want  string
	}{
		{yandexTokenURL, dnsError, "DNS"},
		{yandexProfileURL, context.DeadlineExceeded, "время ожидания"},
		{"https://storage.disk.yandex.net/?signature=private_token", fmt.Errorf("proxy failure: private_token"), "сервер передачи файлов"},
	} {
		req := httptest.NewRequest(http.MethodGet, tc.route, nil)
		err := yandexNetworkError(req, tc.error)
		if !strings.Contains(err.Error(), tc.want) || strings.Contains(err.Error(), "private_token") || strings.Contains(err.Error(), "PRIVATE_PROXY_NAME") {
			t.Fatal(err)
		}
	}
	bridge := DesktopBridge{}
	bridge.yandex.client = &http.Client{Transport: yandexTransport(func(req *http.Request) (*http.Response, error) {
		if req.Header.Get("Authorization") != "" {
			t.Error("Network check supplied credentials")
		}
		if req.URL.Host == "login.yandex.ru" {
			return nil, dnsError
		}
		return cloudTestResponse(401, nil)
	})}
	results := bridge.CheckYandexNetwork()
	if len(results) != 3 || results[0].Issue != "" || !strings.Contains(results[1].Issue, "login.yandex.ru") || results[2].Issue != "" {
		t.Fatalf("Unexpected probe: %+v", results)
	}
}
