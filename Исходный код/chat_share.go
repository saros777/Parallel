package main

import (
	"bytes"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"image"
	"image/jpeg"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode"
	"unicode/utf8"
)

const chatImageLimit = 12 << 20

const (
	chatTicketReady uint32 = iota
	chatTicketClaimed
	chatTicketExpired
)

type chatDraft struct {
	Service    string `json:"service"`
	URL        string `json:"url"`
	Title      string `json:"title"`
	Name       string `json:"name"`
	Data       string `json:"data"`
	Send       bool   `json:"send,omitempty"`
	Expires    int64  `json:"expires,omitempty"`
	Signature  string `json:"signature,omitempty"`
	signingKey [32]byte
}

func validateChatDestination(service, address, title string) (chatDraft, error) {
	host := map[string]string{"max": "web.max.ru", "telegram": "web.telegram.org"}[service]
	title = strings.TrimSpace(title)
	if host == "" || title == "" || utf8.RuneCountInString(title) > 160 || strings.ContainsFunc(title, unicode.IsControl) {
		return chatDraft{}, errors.New("укажите точное название чата из его заголовка")
	}
	u, err := url.Parse(strings.TrimSpace(address))
	if err != nil || u.Scheme != "https" || u.Host != host || u.User != nil || len(address) > 2048 ||
		(service == "telegram" && ((u.Path != "/a/" && u.Path != "/k/") || u.Fragment == "")) {
		return chatDraft{}, errors.New("скопируйте адрес из открытого чата в веб-версии мессенджера")
	}
	return chatDraft{Service: service, URL: u.String(), Title: title}, nil
}

func decodeChatPhoto(data string) ([]byte, error) {
	if len(data) > base64.StdEncoding.EncodedLen(chatImageLimit) {
		return nil, errors.New("фото превышает 12 МБ")
	}
	raw, err := base64.StdEncoding.DecodeString(data)
	if err != nil || len(raw) > chatImageLimit {
		return nil, errors.New("не удалось прочитать JPEG")
	}
	cfg, err := jpeg.DecodeConfig(bytes.NewReader(raw))
	if err != nil || cfg.Width <= 0 || cfg.Height <= 0 || cfg.Width > 7680 || cfg.Height > 7680 ||
		int64(cfg.Width)*int64(cfg.Height) > 22_000_000 {
		return nil, errors.New("JPEG повреждён или слишком велик для вложения")
	}
	return raw, nil
}

func (b *DesktopBridge) ValidateChatDestination(service, address, title string) error {
	_, err := validateChatDestination(service, address, title)
	return err
}

func (b *DesktopBridge) OpenChatExtensionFolder() (string, error) {
	b.chatExtensionMu.Lock()
	defer b.chatExtensionMu.Unlock()
	dir, err := prepareChatExtension(b.dir)
	if err != nil {
		return "", err
	}
	return dir, openFolder(dir)
}

func prepareChatExtension(appDir string) (string, error) {
	const bundle = "browser-extension"
	dir := filepath.Join(appDir, bundle)
	if err := os.MkdirAll(dir, 0700); err != nil {
		return "", err
	}
	entries, err := bundled.ReadDir(bundle)
	if err != nil {
		return "", err
	}
	for _, entry := range entries {
		data, err := bundled.ReadFile(bundle + "/" + entry.Name())
		if err != nil {
			return "", err
		}
		path := filepath.Join(dir, entry.Name())
		if current, err := os.ReadFile(path); err == nil && bytes.Equal(current, data) {
			continue
		}
		if err := atomicWrite(path, data); err != nil {
			return "", err
		}
	}
	pairingPath := filepath.Join(dir, "pairing.json")
	if _, err := readChatPairingKey(pairingPath); err != nil {
		if !errors.Is(err, os.ErrNotExist) {
			return "", err
		}
		var key [32]byte
		if _, err := rand.Read(key[:]); err != nil {
			return "", err
		}
		raw, _ := json.Marshal(hex.EncodeToString(key[:]))
		if err := atomicWrite(pairingPath, raw); err != nil {
			return "", err
		}
	}
	return dir, nil
}

func readChatPairingKey(path string) ([32]byte, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return [32]byte{}, err
	}
	var key string
	if json.Unmarshal(raw, &key) != nil {
		return [32]byte{}, errors.New("повреждена настройка подключения расширения")
	}
	decoded, err := hex.DecodeString(key)
	if err != nil || len(decoded) != 32 {
		return [32]byte{}, errors.New("повреждена настройка подключения расширения")
	}
	return [32]byte(decoded), nil
}

func (b *DesktopBridge) OpenChatPhoto(service, address, title, view, date, data string, clipboard bool) (string, error) {
	return b.openChatPhoto(service, address, title, view, date, data, clipboard, false, openBrowser, putScheduleClipboard)
}

func (b *DesktopBridge) SendMAXWebPhoto(address, title, view, date, data string) (string, error) {
	return b.openChatPhoto("max", address, title, view, date, data, false, true, openBrowser, putScheduleClipboard)
}

func (b *DesktopBridge) openChatPhoto(service, address, title, view, date, data string, clipboard, send bool, open func(string) error, copyImage func(image.Image) error) (string, error) {
	draft, err := validateChatDestination(service, address, title)
	if err != nil {
		return "", err
	}
	viewLabel := map[string]string{"classes": "Классы", "teachers": "Учителя"}[view]
	day, dateErr := time.Parse("2006-01-02", date)
	if viewLabel == "" || dateErr != nil {
		return "", errors.New("выберите дату и вид расписания")
	}
	raw, err := decodeChatPhoto(data)
	if err != nil {
		return "", err
	}
	if !b.chatDraftMu.TryLock() {
		return "", errors.New("дождитесь завершения предыдущей операции с фото")
	}
	defer b.chatDraftMu.Unlock()
	if clipboard {
		return copyChatPhoto(raw, draft.URL, open, copyImage)
	}
	draft.Name = "Расписание " + viewLabel + " " + day.Format("02-01-2006") + ".jpg"
	draft.Data = data
	draft.Send = send
	if send {
		draft.signingKey, err = readChatPairingKey(filepath.Join(b.dir, "browser-extension", "pairing.json"))
		if err != nil {
			return copyChatPhoto(raw, draft.URL, open, copyImage)
		}
	}
	status, err := launchChatHandoff(draft, open, 36*time.Second)
	if err != nil {
		return "", err
	}
	if send {
		// These results are only returned before the extension attaches the photo.
		switch status {
		case "wrong-chat", "ambiguous", "not-paired", "unclaimed":
			return copyChatPhoto(raw, draft.URL, open, copyImage)
		}
	}
	return chatHandoffResult(status), nil
}

func copyChatPhoto(raw []byte, address string, open func(string) error, copyImage func(image.Image) error) (string, error) {
	photo, err := jpeg.Decode(bytes.NewReader(raw))
	if err != nil {
		return "", errors.New("не удалось декодировать JPEG")
	}
	if err = copyImage(photo); err != nil {
		return "", err
	}
	if err = open(address); err != nil {
		return "", errors.New("фото в буфере. Откройте чат в браузере вручную")
	}
	return "Фото в буфере. В нужном диалоге нажмите Ctrl+V, проверьте фото и отправьте.", nil
}

const chatHandoffPage = `<!doctype html><html lang="ru"><meta charset="utf-8">
<meta name="viewport" content="width=device-width"><title>Параллель · Фото для чата</title>
<style>body{font:16px system-ui,sans-serif;margin:10vh auto;width:min(90%,36rem);line-height:1.55}h1{font-size:1.65rem}</style>
<h1>Фото для чата</h1><p id="status" role="status">Ожидаю расширение «Параллель — Фото для чата».</p>
<p>Если вкладка остаётся на этой странице, проверьте расширение в профиле браузера по умолчанию. При истечении времени закройте вкладку и повторите действие или выберите копирование фото в окне печати «Параллели».</p></html>`

func launchChatHandoff(draft chatDraft, open func(string) error, timeout time.Duration) (string, error) {
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		return "", errors.New("не удалось открыть временный канал с браузером")
	}
	defer listener.Close()
	var token [24]byte
	if _, err = rand.Read(token[:]); err != nil {
		return "", err
	}
	host := listener.Addr().String()
	protocol := "v1"
	if draft.Send {
		protocol = "v2"
		draft.Expires = time.Now().Add(timeout - time.Second).UnixMilli()
	}
	path := "/parallel-photo/" + protocol + "/" + hex.EncodeToString(token[:])
	origin := "http://" + host
	if draft.Send {
		mac := hmac.New(sha256.New, draft.signingKey[:])
		for _, field := range []string{origin + path, draft.Service, draft.URL, draft.Title, draft.Name, strconv.FormatInt(draft.Expires, 10)} {
			_, _ = mac.Write([]byte(field + "\n"))
		}
		_, _ = mac.Write([]byte(draft.Data))
		draft.Signature = hex.EncodeToString(mac.Sum(nil))
	}
	results := make(chan string, 1)
	var ticket atomic.Uint32
	server := &http.Server{
		Handler:           chatHandoffHandler(host, path, draft, results, &ticket),
		ReadHeaderTimeout: 3 * time.Second, ReadTimeout: 8 * time.Second, WriteTimeout: 20 * time.Second,
		MaxHeaderBytes: 8 << 10,
	}
	go func() { _ = server.Serve(listener) }()
	defer server.Close()
	if err = open(origin + path); err != nil {
		return "", errors.New("не удалось открыть браузер по умолчанию")
	}
	timer := time.NewTimer(timeout)
	defer timer.Stop()
	select {
	case result := <-results:
		return result, nil
	case <-timer.C:
		if draft.Send {
			if ticket.CompareAndSwap(chatTicketReady, chatTicketExpired) {
				return "unclaimed", nil
			}
			return "", errors.New("нет ответа об отправке. Проверьте чат перед повтором и обновите расширение из папки, открытой в «Параллели»")
		}
		return "", errors.New("браузер не подтвердил вложение. Проверьте расширение в браузере по умолчанию и открытый чат")
	}
}

func chatHandoffHandler(host, path string, draft chatDraft, results chan<- string, ticket *atomic.Uint32) http.Handler {
	var mu sync.Mutex
	var completed bool
	origin := "http://" + host
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
		w.Header().Set("Content-Security-Policy", "default-src 'none'; connect-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'")
		if r.Host != host || r.URL.RawQuery != "" {
			http.NotFound(w, r)
			return
		}
		if r.Method == http.MethodGet && r.URL.Path == path {
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			_, _ = w.Write([]byte(chatHandoffPage))
			return
		}
		if r.Header.Get("X-Parallel-Photo") != "1" ||
			(r.Header.Get("Origin") != "" && r.Header.Get("Origin") != origin) {
			http.NotFound(w, r)
			return
		}
		mu.Lock()
		defer mu.Unlock()
		switch {
		case r.Method == http.MethodGet && r.URL.Path == path+"/job" && ticket.CompareAndSwap(chatTicketReady, chatTicketClaimed):
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(draft)
		case r.Method == http.MethodPost && r.URL.Path == path+"/result" && ticket.Load() == chatTicketClaimed && !completed:
			if r.Header.Get("Origin") != origin {
				http.NotFound(w, r)
				return
			}
			var data struct {
				Status string `json:"status"`
			}
			r.Body = http.MaxBytesReader(w, r.Body, 256)
			if json.NewDecoder(r.Body).Decode(&data) != nil || chatHandoffResult(data.Status) == "" ||
				(!draft.Send && (data.Status == "send-clicked" || data.Status == "draft-only")) {
				http.Error(w, "invalid status", http.StatusBadRequest)
				return
			}
			completed = true
			w.WriteHeader(http.StatusNoContent)
			if flush, ok := w.(http.Flusher); ok {
				flush.Flush()
			}
			results <- data.Status
		default:
			http.NotFound(w, r)
		}
	})
}

func chatHandoffResult(status string) string {
	switch status {
	case "send-clicked":
		return "В MAX нажата кнопка отправки фото. Проверьте появление сообщения в чате."
	case "draft-only":
		return "Фото осталось черновиком. Проверьте адресата и нажмите «Отправить» в MAX."
	case "not-paired":
		return "Загрузите расширение из папки, открытой в «Параллели». Если оно уже загружено из этой папки, перезагрузите его в браузере."
	case "attached":
		return "В чате появилось превью фото. Проверьте его и нажмите «Отправить» в браузере."
	case "unconfirmed":
		return "Браузер не подтвердил превью. Проверьте вложение в чате перед отправкой или воспользуйтесь «Скопировать фото»."
	case "wrong-chat":
		return "Чат не подтверждён по заголовку. Откройте нужный диалог и проверьте название в настройках."
	case "ambiguous":
		return "Найдено несколько чатов или вкладок с этим названием. Оставьте одну вкладку либо укажите адрес именно нужного чата."
	case "busy":
		return "В чате уже открыто окно вложения или набран текст. Завершите работу с ним и повторите."
	case "failed":
		return "Не удалось прикрепить фото. Используйте «Скопировать фото» или «Сохранить JPEG»."
	}
	return ""
}

// CF_DIB uses bottom-up, padded BGR pixels with a BITMAPINFOHEADER.
func scheduleDIB(photo image.Image) []byte {
	bounds := photo.Bounds()
	width, height := bounds.Dx(), bounds.Dy()
	stride := (width*3 + 3) &^ 3
	data := make([]byte, 40+stride*height)
	put32 := func(at int, n int) {
		for i := 0; i < 4; i++ {
			data[at+i] = byte(n >> (i * 8))
		}
	}
	put32(0, 40)
	put32(4, width)
	put32(8, height)
	data[12], data[14] = 1, 24
	put32(20, stride*height)
	for y := 0; y < height; y++ {
		offset := 40 + (height-y-1)*stride
		for x := 0; x < width; x++ {
			r, g, b, _ := photo.At(bounds.Min.X+x, bounds.Min.Y+y).RGBA()
			data[offset], data[offset+1], data[offset+2] = byte(b>>8), byte(g>>8), byte(r>>8)
			offset += 3
		}
	}
	return data
}
