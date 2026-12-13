//go:build windows

package main

func protectYandexCredentials(raw []byte, decrypt bool) ([]byte, error) {
	return maxProtect(raw, decrypt)
}
