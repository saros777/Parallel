package main

import (
	"image"
	"os"
	"testing"

	"golang.org/x/sys/windows"
)

func TestChatPhotoWindowsClipboard(t *testing.T) {
	if os.Getenv("PARALLEL_TEST_WINDOWS_CLIPBOARD") != "1" {
		t.Skip("requires an isolated Windows test session")
	}
	if err := putScheduleClipboard(image.NewRGBA(image.Rect(0, 0, 8, 8))); err != nil {
		t.Fatal(err)
	}
	ok, _, _ := windows.NewLazySystemDLL("user32.dll").NewProc("IsClipboardFormatAvailable").Call(8)
	if ok == 0 {
		t.Fatal("CF_DIB format is unavailable after writing")
	}
}
