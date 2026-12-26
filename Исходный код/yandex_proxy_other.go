//go:build !windows

package main

import (
	"net/http"
	"net/url"
)

func yandexSystemProxy(*http.Request) (*url.URL, error) { return nil, nil }
