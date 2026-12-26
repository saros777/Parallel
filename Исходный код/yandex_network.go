package main

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"fmt"
	"net"
	"net/http"
	"strings"
	"time"
)

var (
	errYandexInvalidProxy = errors.New("Некорректный адрес прокси Windows")
	errYandexProxyScript  = errors.New("Не удалось прочитать сценарий прокси Windows")
)

// Only a fixed service name and an error category may leave this function.
// Raw network errors can include signed download links or proxy credentials.
func yandexNetworkError(req *http.Request, err error) error {
	host := req.URL.Hostname()
	switch host {
	case "oauth.yandex.ru", "login.yandex.ru", "cloud-api.yandex.net":
	default:
		host = "сервер передачи файлов Яндекс Диска"
	}
	message := "соединение прервано или недоступно"
	var dns *net.DNSError
	var netError net.Error
	var op *net.OpError
	var cert *tls.CertificateVerificationError
	var unknownCA x509.UnknownAuthorityError
	switch {
	case errors.Is(err, errYandexProxyScript):
		message = "Windows не смогла определить прокси по настроенному сценарию. Проверьте параметры прокси"
	case strings.Contains(err.Error(), "Proxy Authentication Required"):
		message = "прокси требует авторизацию. Обратитесь к администратору сети"
	case errors.Is(err, errYandexInvalidProxy):
		message = "проверьте адрес прокси в настройках Windows"
	case errors.As(err, &cert) || errors.As(err, &unknownCA):
		message = "Windows не доверяет сертификату HTTPS. Проверьте дату и время компьютера, затем обратитесь к администратору сети"
	case errors.As(err, &op) && op.Op == "proxyconnect":
		message = "не удалось подключиться через прокси. Проверьте настройки прокси и доступ к Яндексу"
	case errors.As(err, &dns):
		message = "система не смогла определить сетевой адрес (DNS)"
	case errors.Is(err, context.DeadlineExceeded) || errors.As(err, &netError) && netError.Timeout():
		message = "истекло время ожидания ответа"
	}
	return fmt.Errorf("Не удалось подключиться к %s (%s)", host, message)
}

type yandexProbeResult struct {
	Service string `json:"service"`
	Issue   string `json:"issue,omitempty"`
}

// No OAuth credentials or school data are sent. Authentication errors from
// these endpoints are expected responses and confirm the HTTPS connection.
func (b *DesktopBridge) CheckYandexNetwork() []yandexProbeResult {
	b.yandexMu.Lock()
	client := *b.yandexClientLocked()
	b.yandexMu.Unlock()
	client.Timeout = 10 * time.Second
	endpoints := []struct {
		name string
		url  string
	}{{"Вход в Яндекс ID", yandexTokenURL}, {"Аккаунт Яндекса", yandexProfileURL}, {"Яндекс Диск", yandexDiskURL}}
	out := make([]yandexProbeResult, len(endpoints))
	done := make(chan struct{}, len(endpoints))
	for i, e := range endpoints {
		go func() {
			item := yandexProbeResult{Service: e.name}
			req, err := http.NewRequest(http.MethodGet, e.url, nil)
			if err == nil {
				err = yandexProbe(&client, req)
			}
			if err != nil {
				item.Issue = err.Error()
			}
			out[i] = item
			done <- struct{}{}
		}()
	}
	for range endpoints {
		<-done
	}
	return out
}

func yandexProbe(client *http.Client, req *http.Request) error {
	response, err := client.Do(req)
	if err != nil {
		return yandexNetworkError(req, err)
	}
	response.Body.Close()
	switch {
	case response.StatusCode == http.StatusProxyAuthRequired:
		return errors.New("Прокси требует авторизацию. Обратитесь к администратору сети.")
	case response.StatusCode >= 500:
		return fmt.Errorf("Ответ сервера HTTP %d", response.StatusCode)
	default:
		return nil
	}
}
