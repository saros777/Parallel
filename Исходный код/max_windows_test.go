//go:build windows

package main

import (
	"bytes"
	"testing"
)

func TestMAXWindowsCredentialProtection(t *testing.T) {
	plaintext := []byte("test-token")
	protected, err := maxProtect(plaintext, false)
	if err != nil || bytes.Contains(protected, plaintext) {
		t.Fatalf("Unable to protect credential: %v", err)
	}
	decrypted, err := maxProtect(protected, true)
	if err != nil || !bytes.Equal(decrypted, plaintext) {
		t.Fatalf("Unable to restore credential: %v", err)
	}
}
