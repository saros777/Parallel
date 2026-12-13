//go:build windows

package main

import (
	"bytes"
	"os"
	"testing"
)

func TestYandexConnectionWindowsProtection(t *testing.T) {
	b := projectBridge(t)
	account := cloudTestAccount()
	account.RefreshToken = "refresh-for-local-test"
	if err := b.storeYandexLocked(account); err != nil {
		t.Fatal(err)
	}
	raw, err := os.ReadFile(b.yandexSettingsPath())
	if err != nil || bytes.Contains(raw, []byte(account.AccessToken)) || bytes.Contains(raw, []byte(account.RefreshToken)) {
		t.Fatal("Yandex credentials were not protected", err)
	}
	second, err := newDesktopBridge(b.dir)
	if err != nil {
		t.Fatal(err)
	}
	if status := second.YandexConnectionStatus(); !status.Connected || status.Login != account.Login {
		t.Fatal("Yandex connection did not survive restart", status)
	}
	if err = second.SignOutYandex(); err != nil || second.YandexConnectionStatus().Connected {
		t.Fatal("could not sign out", err)
	}
	if _, err = os.Stat(b.yandexSettingsPath()); !os.IsNotExist(err) {
		t.Fatal("credential file remains after sign-out", err)
	}
}
