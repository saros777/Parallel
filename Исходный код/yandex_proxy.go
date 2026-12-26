package main

import (
	"net/http"
	"net/url"
	"os"
	"path"
	"strings"
)

type yandexProxySettings struct {
	server string
	bypass string
}

// Windows lists destinations as "http=host:port;https=host:port". The
// selected destination can still use an HTTP CONNECT proxy.
func (s yandexProxySettings) proxy(req *http.Request) (*url.URL, error) {
	host := strings.ToLower(req.URL.Hostname())
	for _, pattern := range strings.FieldsFunc(strings.ToLower(s.bypass), func(r rune) bool {
		return r == ';' || r == ',' || r == ' ' || r == '\t'
	}) {
		if pattern == "<local>" && !strings.Contains(host, ".") {
			return nil, nil
		}
		for _, value := range []string{host, strings.ToLower(req.URL.Host)} {
			if matched, _ := path.Match(pattern, value); matched {
				return nil, nil
			}
		}
	}
	var address string
	for _, entry := range strings.Split(s.server, ";") {
		left, right, qualified := strings.Cut(strings.TrimSpace(entry), "=")
		if !qualified {
			if address == "" {
				address = left
			}
		} else if strings.EqualFold(strings.TrimSpace(left), req.URL.Scheme) {
			address = strings.TrimSpace(right)
			break
		}
	}
	if address == "" {
		return nil, nil
	}
	if !strings.Contains(address, "://") {
		address = "http://" + address
	}
	u, err := url.Parse(address)
	if err != nil || u.Hostname() == "" || (u.Scheme != "http" && u.Scheme != "https") ||
		(u.Path != "" && u.Path != "/") || u.RawQuery != "" || u.Fragment != "" {
		return nil, errYandexInvalidProxy
	}
	return u, nil
}

func yandexProxy(req *http.Request) (*url.URL, error) {
	// Explicit process configuration, including NO_PROXY, takes precedence.
	scheme := strings.ToUpper(req.URL.Scheme)
	if os.Getenv(scheme+"_PROXY") != "" || os.Getenv(strings.ToLower(scheme)+"_proxy") != "" {
		return http.ProxyFromEnvironment(req)
	}
	return yandexSystemProxy(req)
}
