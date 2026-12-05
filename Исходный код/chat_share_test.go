package main

import (
	"bytes"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"image"
	"image/color"
	"image/jpeg"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"
)

func TestPrepareChatExtension(t *testing.T) {
	appDir := t.TempDir()
	dir, err := prepareChatExtension(appDir)
	if err != nil || dir != filepath.Join(appDir, "browser-extension") {
		t.Fatalf("prepare extension: %q, %v", dir, err)
	}
	pairingPath := filepath.Join(dir, "pairing.json")
	key, err := readChatPairingKey(pairingPath)
	if err != nil {
		t.Fatal(err)
	}
	manifest := filepath.Join(dir, "manifest.json")
	if err := os.WriteFile(manifest, []byte(`{"version":"0.1.0"}`), 0600); err != nil {
		t.Fatal(err)
	}
	if updated, err := prepareChatExtension(appDir); err != nil || updated != dir {
		t.Fatalf("update extension: %q, %v", updated, err)
	}
	if reloaded, err := readChatPairingKey(pairingPath); err != nil || reloaded != key {
		t.Fatalf("preparing the extension again changed the pairing key: %v", err)
	}
	for _, name := range []string{"manifest.json", "handoff.js", "worker.js", "composer.js", "README.md"} {
		want, err := bundled.ReadFile("browser-extension/" + name)
		if err != nil {
			t.Fatal(err)
		}
		if got, err := os.ReadFile(filepath.Join(dir, name)); err != nil || !bytes.Equal(got, want) {
			t.Errorf("%s is missing or differs from bundle: %v", name, err)
		}
	}
}

func TestChatPhotoSignedSendTicket(t *testing.T) {
	draft := chatDraft{Send: true, Service: "max", URL: "https://web.max.ru/#test", Title: "Школьный чат", Name: "Расписание Классы 17-11-2026.jpg", Data: "jpeg", signingKey: [32]byte{1, 2, 3}}
	client := &http.Client{Timeout: 2 * time.Second}
	status, err := launchChatHandoff(draft, func(link string) error {
		u, err := url.Parse(link)
		if err != nil || !strings.HasPrefix(u.Path, "/parallel-photo/v2/") {
			t.Fatal("unexpected send ticket", link, err)
		}
		request := func(method, suffix, data string) *http.Response {
			req, _ := http.NewRequest(method, link+suffix, strings.NewReader(data))
			req.Header.Set("X-Parallel-Photo", "1")
			req.Header.Set("Origin", "http://"+u.Host)
			result, err := client.Do(req)
			if err != nil {
				t.Fatal(err)
			}
			return result
		}
		job := request("GET", "/job", "")
		defer job.Body.Close()
		var received chatDraft
		if job.StatusCode != http.StatusOK || json.NewDecoder(job.Body).Decode(&received) != nil || !received.Send || received.Expires <= time.Now().UnixMilli() {
			t.Fatal("invalid send job")
		}
		mac := hmac.New(sha256.New, draft.signingKey[:])
		fields := []string{link, draft.Service, draft.URL, draft.Title, draft.Name, strconv.FormatInt(received.Expires, 10), draft.Data}
		_, _ = io.WriteString(mac, strings.Join(fields, "\n"))
		if received.Signature != hex.EncodeToString(mac.Sum(nil)) {
			t.Fatal("send signature does not match its destination and payload")
		}
		result := request("POST", "/result", `{"status":"send-clicked"}`)
		defer result.Body.Close()
		if result.StatusCode != http.StatusNoContent {
			t.Fatal(result.Status)
		}
		return nil
	}, 4*time.Second)
	if err != nil || status != "send-clicked" {
		t.Fatal(status, err)
	}
}

func TestChatPhotoDestination(t *testing.T) {
	cases := []struct {
		service, address string
		accepted         bool
	}{
		{"max", "https://web.max.ru/", true},
		{"max", "https://web.max.ru/#123", true},
		{"telegram", "https://web.telegram.org/a/#-100123", true},
		{"telegram", "https://web.telegram.org/k/#@test", true},
		{"telegram", "https://web.telegram.org/a/", false},
		{"max", "https://web.max.ru.evil.invalid/", false},
		{"max", "https://login@web.max.ru/", false},
		{"max", "https://web.max.ru:443/", false},
		{"telegram", "http://web.telegram.org/a/#test", false},
		{"max", "https://web.telegram.org/a/#test", false},
		{"telegram", "https://t.me/school", false},
	}
	for _, tc := range cases {
		_, err := validateChatDestination(tc.service, tc.address, "School")
		if (err == nil) != tc.accepted {
			t.Errorf("%s: %v", tc.address, err)
		}
	}
}

func TestChatPhotoDIB(t *testing.T) {
	img := image.NewRGBA(image.Rect(3, 5, 4, 7))
	img.Set(3, 5, color.RGBA{R: 255, A: 255})
	img.Set(3, 6, color.RGBA{B: 255, A: 255})
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, img, nil); err != nil {
		t.Fatal(err)
	}
	if _, err := decodeChatPhoto(base64.StdEncoding.EncodeToString(buf.Bytes())); err != nil {
		t.Fatal(err)
	}
	data := scheduleDIB(img)
	if len(data) != 48 || data[4] != 1 || data[8] != 2 || data[14] != 24 ||
		!bytes.Equal(data[40:], []byte{255, 0, 0, 0, 0, 0, 255, 0}) {
		t.Fatalf("invalid DIB: %v", data)
	}
}

func TestChatPhotoLoopbackTicket(t *testing.T) {
	draft := chatDraft{Service: "max", URL: "https://web.max.ru/", Title: "School", Name: "test.jpg", Data: "jpeg"}
	client := &http.Client{Timeout: 2 * time.Second}
	link := ""
	status, err := launchChatHandoff(draft, func(opened string) error {
		link = opened
		u, e := url.Parse(link)
		if e != nil {
			return e
		}
		request := func(method, suffix, host, origin, token, body string, code int) []byte {
			r, _ := http.NewRequest(method, link+suffix, strings.NewReader(body))
			if host != "" {
				r.Host = host
			}
			r.Header.Set("Origin", origin)
			r.Header.Set("X-Parallel-Photo", token)
			resp, e := client.Do(r)
			if e != nil {
				t.Fatal(e)
			}
			defer resp.Body.Close()
			if resp.StatusCode != code {
				t.Fatalf("%s %s: %d, expected %d", method, suffix, resp.StatusCode, code)
			}
			payload, e := io.ReadAll(resp.Body)
			if e != nil {
				t.Fatal(e)
			}
			return payload
		}
		request("GET", "", "", "", "", "", 200)
		request("GET", "/job", "example.invalid", "", "1", "", 404)
		request("GET", "/job", "", "https://example.invalid", "1", "", 404)
		request("GET", "/job", "", "", "", "", 404)
		body := request("GET", "/job", "", "", "1", "", 200)
		var received chatDraft
		if json.Unmarshal(body, &received) != nil || received != draft {
			t.Fatal("incorrect ticket", string(body))
		}
		request("GET", "/job", "", "", "1", "", 404)
		request("POST", "/result", "", "https://example.invalid", "1", `{"status":"attached"}`, 404)
		request("POST", "/result", "", "http://"+u.Host, "1", `{"status":"bad"}`, 400)
		request("POST", "/result", "", "http://"+u.Host, "1", `{"status":"attached"}`, 204)
		return nil
	}, 2*time.Second)
	if err != nil || status != "attached" {
		t.Fatal(status, err)
	}
	res, e := client.Get(link)
	if e == nil {
		res.Body.Close()
		t.Fatal("ticket listener remains open")
	}
	_, err = launchChatHandoff(draft, func(string) error { return errors.New("offline") }, time.Second)
	if err == nil {
		t.Fatal("open error ignored")
	}
}

func TestMAXWebPhotoKeepsClipboardFallback(t *testing.T) {
	const destination = "https://web.max.ru/#school"
	var jpegData bytes.Buffer
	if err := jpeg.Encode(&jpegData, image.NewRGBA(image.Rect(0, 0, 120, 90)), nil); err != nil {
		t.Fatal(err)
	}
	photo := base64.StdEncoding.EncodeToString(jpegData.Bytes())
	for _, tc := range []struct {
		result string
		copy   bool
	}{
		{"wrong-chat", true}, {"ambiguous", true}, {"not-paired", true}, {"no-key", true},
		{"draft-only", false}, {"unconfirmed", false}, {"busy", false}, {"send-clicked", false}, {"failed", false},
	} {
		t.Run(tc.result, func(t *testing.T) {
			bridge := &DesktopBridge{dir: t.TempDir()}
			if tc.result != "no-key" {
				if _, err := prepareChatExtension(bridge.dir); err != nil {
					t.Fatal(err)
				}
			}
			var copied, opened bool
			open := func(link string) error {
				if link == destination {
					if !copied || opened {
						t.Fatal("fallback must open the configured chat once, after copying the image")
					}
					opened = true
					return nil
				}
				if tc.result == "no-key" || !strings.Contains(link, "/parallel-photo/v2/") {
					t.Fatalf("unexpected browser address %q", link)
				}
				client := &http.Client{Timeout: 2 * time.Second}
				get, _ := http.NewRequest(http.MethodGet, link+"/job", nil)
				get.Header.Set("X-Parallel-Photo", "1")
				job, err := client.Do(get)
				if err != nil {
					return err
				}
				var draft chatDraft
				err = json.NewDecoder(job.Body).Decode(&draft)
				job.Body.Close()
				if job.StatusCode != http.StatusOK || err != nil || draft.Name != "Расписание Классы 17-11-2026.jpg" {
					t.Fatalf("photo job: status=%s name=%q error=%v", job.Status, draft.Name, err)
				}
				parsed, _ := url.Parse(link)
				post, _ := http.NewRequest(http.MethodPost, link+"/result", strings.NewReader(`{"status":`+strconv.Quote(tc.result)+`}`))
				post.Header.Set("Origin", "http://"+parsed.Host)
				post.Header.Set("X-Parallel-Photo", "1")
				response, err := client.Do(post)
				if err != nil {
					return err
				}
				response.Body.Close()
				if response.StatusCode != http.StatusNoContent {
					t.Fatal(response.Status)
				}
				return nil
			}
			copyImage := func(image image.Image) error {
				if copied || image.Bounds().Dx() != 120 || image.Bounds().Dy() != 90 {
					t.Fatal("fallback must copy the original schedule once")
				}
				copied = true
				return nil
			}
			message, err := bridge.openChatPhoto("max", destination, "Школьный чат", "classes", "2026-11-17", photo, false, true, open, copyImage)
			if err != nil || copied != tc.copy || opened != tc.copy || strings.Contains(message, "Ctrl+V") != tc.copy {
				t.Fatalf("copied=%v opened=%v message=%q err=%v", copied, opened, message, err)
			}
		})
	}
}
