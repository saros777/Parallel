//go:build !windows

package main

import "errors"

func protectYandexCredentials([]byte, bool) ([]byte, error) {
	return nil, errors.New("Защита учётных данных доступна в приложении для Windows")
}
