package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

const (
	yandexRedirectURI = "http://127.0.0.1:42179/oauth/callback"
	yandexScopes      = "cloud_api:disk.app_folder login:info"
	yandexTokenURL    = "https://oauth.yandex.ru/token"
	yandexProfileURL  = "https://login.yandex.ru/info?format=json"
)

var (
	yandexClientID       string // Optional public Client ID set by the release build.
	yandexIDPattern      = regexp.MustCompile(`^[a-zA-Z0-9_-]{10,128}$`)
	errYandexSignIn      = errors.New("Войдите в Яндекс ID через меню «Файл → Яндекс Диск»")
	errYandexAuthExpired = errors.New("Доступ к Яндекс Диску истёк. Войдите в Яндекс ID снова")
)

type yandexAccount struct {
	ClientID     string    `json:"clientId"`
	ClientSecret string    `json:"clientSecret,omitempty"`
	AccessToken  string    `json:"accessToken"`
	RefreshToken string    `json:"refreshToken,omitempty"`
	ExpiresAt    time.Time `json:"expiresAt"`
	OwnerID      string    `json:"ownerId"`
	Login        string    `json:"login"`
}

type yandexConnection struct {
	loaded  bool
	account yandexAccount
	job     *yandexLogin
	lastErr string
	client  *http.Client
}

type yandexLogin struct{ cancel context.CancelFunc }

type YandexStatus struct {
	ClientID  string `json:"clientId,omitempty"`
	Login     string `json:"login,omitempty"`
	Pending   bool   `json:"pending"`
	Connected bool   `json:"connected"`
	Error     string `json:"error,omitempty"`
}

func randomYandexValue(n int) (string, error) {
	raw := make([]byte, n)
	if _, err := rand.Read(raw); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(raw), nil
}

func yandexHTTPClient() *http.Client {
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.Proxy = yandexProxy
	return &http.Client{
		Transport: transport,
		Timeout:   45 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
}

func (b *DesktopBridge) yandexClientLocked() *http.Client {
	if b.yandex.client == nil {
		b.yandex.client = yandexHTTPClient()
	}
	return b.yandex.client
}

func (b *DesktopBridge) yandexSettingsPath() string {
	return filepath.Join(b.dir, "yandex-disk.dat")
}

func (b *DesktopBridge) loadYandexLocked() {
	if b.yandex.loaded {
		return
	}
	b.yandex.loaded = true
	raw, err := os.ReadFile(b.yandexSettingsPath())
	if errors.Is(err, os.ErrNotExist) {
		return
	}
	if err != nil || len(raw) > 64<<10 {
		b.yandex.lastErr = "Не удалось прочитать подключение к Яндекс Диску"
		return
	}
	cleartext, err := protectYandexCredentials(raw, true)
	if err != nil {
		b.yandex.lastErr = "Windows не смогла прочитать подключение Яндекс Диска. Войдите снова"
		return
	}
	defer clear(cleartext)
	var account yandexAccount
	if json.Unmarshal(cleartext, &account) != nil || !yandexIDPattern.MatchString(account.ClientID) || account.OwnerID == "" || account.AccessToken == "" {
		b.yandex.lastErr = "Сохранённое подключение Яндекс Диска повреждено. Войдите снова"
		return
	}
	b.yandex.account = account
}

func (b *DesktopBridge) storeYandexLocked(account yandexAccount) error {
	raw, err := json.Marshal(account)
	if err != nil {
		return err
	}
	defer clear(raw)
	protected, err := protectYandexCredentials(raw, false)
	if err != nil {
		return errors.New("Не удалось защитить подключение к Яндекс Диску средствами Windows")
	}
	if err = atomicWrite(b.yandexSettingsPath(), protected); err != nil {
		return errors.New("Не удалось сохранить подключение на этом компьютере")
	}
	b.yandex.account = account
	return nil
}

func (b *DesktopBridge) YandexConnectionStatus() YandexStatus {
	b.yandexMu.Lock()
	defer b.yandexMu.Unlock()
	b.loadYandexLocked()
	account := b.yandex.account
	clientID := account.ClientID
	if clientID == "" {
		clientID = yandexClientID
	}
	return YandexStatus{
		ClientID: clientID, Login: account.Login, Pending: b.yandex.job != nil,
		Connected: account.AccessToken != "", Error: b.yandex.lastErr,
	}
}

func (b *DesktopBridge) OpenYandexOAuthSettings() error {
	return openBrowser("https://oauth.yandex.ru/client/new")
}

func (b *DesktopBridge) SignOutYandex() error {
	b.yandexMu.Lock()
	defer b.yandexMu.Unlock()
	b.loadYandexLocked()
	if b.yandex.job != nil {
		b.yandex.job.cancel()
		b.yandex.job = nil
	}
	if err := os.Remove(b.yandexSettingsPath()); err != nil && !errors.Is(err, os.ErrNotExist) {
		return errors.New("Не удалось удалить сохранённое подключение")
	}
	b.yandex.account = yandexAccount{}
	b.yandex.lastErr = ""
	return nil
}

type yandexCallback struct{ code, failure string }

func yandexCallbackHandler(state, expectedHost string, result chan<- yandexCallback) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Content-Security-Policy", "default-src 'none'")
		w.Header().Set("Referrer-Policy", "no-referrer")
		if r.Method != http.MethodGet || r.URL.Path != "/oauth/callback" || r.Host != expectedHost {
			http.NotFound(w, r)
			return
		}
		q := r.URL.Query()
		if subtle.ConstantTimeCompare([]byte(state), []byte(q.Get("state"))) != 1 {
			http.Error(w, "Ссылка входа устарела. Вернитесь в «Параллель».", http.StatusBadRequest)
			return
		}
		callback := yandexCallback{code: q.Get("code"), failure: q.Get("error")}
		if len(callback.code) > 4096 || callback.code == "" && callback.failure == "" {
			http.Error(w, "Не получен код входа.", http.StatusBadRequest)
			return
		}
		select {
		case result <- callback:
		default:
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		fmt.Fprint(w, `<!doctype html><html lang="ru"><meta charset="utf-8"><title>Параллель</title><h1>Вернитесь в «Параллель»</h1><p>Результат входа отобразится в окне приложения.</p></html>`)
	})
}

func (b *DesktopBridge) SignInYandex(clientID, secret string) error {
	clientID, secret = strings.TrimSpace(clientID), strings.TrimSpace(secret)
	if !yandexIDPattern.MatchString(clientID) || secret != "" && !yandexIDPattern.MatchString(secret) {
		return errors.New("Введите Client ID приложения из Яндекс OAuth и проверьте секрет, если он указан")
	}
	state, err := randomYandexValue(32)
	if err != nil {
		return err
	}
	verifier, err := randomYandexValue(48)
	if err != nil {
		return err
	}
	b.yandexMu.Lock()
	defer b.yandexMu.Unlock()
	b.loadYandexLocked()
	if b.yandex.job != nil {
		return errors.New("Вход в Яндекс ID уже начат")
	}
	address, _ := url.Parse(yandexRedirectURI)
	listener, err := net.Listen("tcp4", address.Host)
	if err != nil {
		return errors.New("Не удалось занять локальный порт для входа в Яндекс ID")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	job := &yandexLogin{cancel: cancel}
	outcome := make(chan yandexCallback, 1)
	server := &http.Server{Handler: yandexCallbackHandler(state, address.Host, outcome), ReadHeaderTimeout: 5 * time.Second, WriteTimeout: 5 * time.Second, MaxHeaderBytes: 8 << 10}
	go func() { _ = server.Serve(listener) }()
	challenge := sha256.Sum256([]byte(verifier))
	query := url.Values{
		"response_type": {"code"}, "client_id": {clientID}, "redirect_uri": {yandexRedirectURI},
		"scope": {yandexScopes}, "state": {state}, "code_challenge_method": {"S256"},
		"code_challenge": {base64.RawURLEncoding.EncodeToString(challenge[:])},
	}
	if err = openBrowser("https://oauth.yandex.ru/authorize?" + query.Encode()); err != nil {
		cancel()
		_ = server.Close()
		return errors.New("Не удалось открыть в браузере страницу входа в Яндекс ID")
	}
	client := b.yandexClientLocked()
	b.yandex.job, b.yandex.lastErr = job, ""
	go b.finishYandexLogin(ctx, job, outcome, server, client, yandexAccount{ClientID: clientID, ClientSecret: secret}, verifier)
	return nil
}

func (b *DesktopBridge) finishYandexLogin(ctx context.Context, job *yandexLogin, outcome <-chan yandexCallback, server *http.Server, client *http.Client, account yandexAccount, verifier string) {
	defer job.cancel()
	waitErr := "Время входа истекло. Повторите подключение в «Параллели»"
	select {
	case callback := <-outcome:
		if callback.failure != "" {
			waitErr = "Яндекс ID не предоставил доступ. Проверьте настройки приложения и разрешения"
		} else {
			form := url.Values{"grant_type": {"authorization_code"}, "code": {callback.code}, "code_verifier": {verifier}, "redirect_uri": {yandexRedirectURI}}
			if err := exchangeYandexToken(ctx, client, &account, form); err != nil {
				waitErr = "Получение токена Яндекс ID. " + err.Error()
			} else if err := fetchYandexProfile(ctx, client, &account); err != nil {
				waitErr = err.Error()
			} else {
				waitErr = ""
			}
		}
	case <-ctx.Done():
	}
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	_ = server.Shutdown(shutdownCtx)
	b.yandexMu.Lock()
	defer b.yandexMu.Unlock()
	if b.yandex.job != job {
		return
	}
	b.yandex.job = nil
	if waitErr == "" {
		if err := b.storeYandexLocked(account); err != nil {
			waitErr = err.Error()
		}
	}
	b.yandex.lastErr = waitErr
}

func exchangeYandexToken(ctx context.Context, client *http.Client, account *yandexAccount, form url.Values) error {
	form.Set("client_id", account.ClientID)
	if account.ClientSecret != "" {
		form.Set("client_secret", account.ClientSecret)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, yandexTokenURL, strings.NewReader(form.Encode()))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	var token struct {
		AccessToken  string `json:"access_token"`
		RefreshToken string `json:"refresh_token"`
		ExpiresIn    int64  `json:"expires_in"`
	}
	if err = yandexJSON(client, req, &token); err != nil {
		if status, ok := err.(yandexHTTPError); ok && (status == 400 || status == 401 || status == 403) {
			if form.Get("grant_type") == "refresh_token" {
				return errYandexAuthExpired
			}
			return errors.New("Яндекс ID отклонил вход. Проверьте Client ID, настройки OAuth и адрес возврата")
		}
		return err
	}
	if token.AccessToken == "" || token.ExpiresIn < 0 || token.ExpiresIn > 86400*3650 {
		return errors.New("Яндекс ID вернул неверный ответ на вход")
	}
	account.AccessToken = token.AccessToken
	if token.RefreshToken != "" {
		account.RefreshToken = token.RefreshToken
	}
	account.ExpiresAt = time.Time{}
	if token.ExpiresIn > 0 {
		account.ExpiresAt = time.Now().Add(time.Duration(token.ExpiresIn) * time.Second)
	}
	return nil
}

func fetchYandexProfile(ctx context.Context, client *http.Client, account *yandexAccount) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, yandexProfileURL, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "OAuth "+account.AccessToken)
	var profile struct{ ID, Login string }
	if err = yandexJSON(client, req, &profile); err != nil {
		if status, ok := err.(yandexHTTPError); ok && (status == 401 || status == 403) {
			return errors.New("Не удалось проверить аккаунт Яндекса. Проверьте разрешение «Доступ к логину»")
		}
		return fmt.Errorf("Проверка аккаунта Яндекса. %w", err)
	}
	if profile.ID == "" {
		return errors.New("Яндекс ID не вернул идентификатор аккаунта")
	}
	account.OwnerID, account.Login = profile.ID, profile.Login
	return nil
}

func (b *DesktopBridge) yandexDisk(ctx context.Context) (yandexDisk, error) {
	b.yandexMu.Lock()
	defer b.yandexMu.Unlock()
	b.loadYandexLocked()
	account := b.yandex.account
	if account.AccessToken == "" {
		return yandexDisk{}, errYandexSignIn
	}
	client := b.yandexClientLocked()
	if !account.ExpiresAt.IsZero() && time.Until(account.ExpiresAt) < time.Minute {
		if account.RefreshToken == "" {
			return yandexDisk{}, errYandexAuthExpired
		}
		form := url.Values{"grant_type": {"refresh_token"}, "refresh_token": {account.RefreshToken}}
		if err := exchangeYandexToken(ctx, client, &account, form); err != nil {
			return yandexDisk{}, err
		}
		if err := b.storeYandexLocked(account); err != nil {
			return yandexDisk{}, err
		}
	}
	return yandexDisk{client: client, account: account}, nil
}
