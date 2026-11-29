package main

import (
	"errors"
	"image"
	"runtime"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

func putScheduleClipboard(photo image.Image) error {
	data := scheduleDIB(photo)
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	user := windows.NewLazySystemDLL("user32.dll")
	kernel := windows.NewLazySystemDLL("kernel32.dll")
	class, _ := syscall.UTF16PtrFromString("STATIC")
	// OpenClipboard needs a real owner when EmptyClipboard is followed by a write.
	window, _, _ := user.NewProc("CreateWindowExW").Call(0, uintptr(unsafe.Pointer(class)), 0, 0, 0, 0, 0, 0, ^uintptr(2), 0, 0, 0)
	if window == 0 {
		return errors.New("Windows не смогла открыть буфер обмена")
	}
	defer user.NewProc("DestroyWindow").Call(window)
	open := user.NewProc("OpenClipboard")
	for attempt := 0; ; attempt++ {
		ok, _, _ := open.Call(window)
		if ok != 0 {
			break
		}
		if attempt == 5 {
			return errors.New("буфер обмена занят. Попробуйте ещё раз")
		}
		time.Sleep(25 * time.Millisecond)
	}
	defer user.NewProc("CloseClipboard").Call()
	block, _, _ := kernel.NewProc("GlobalAlloc").Call(2, uintptr(len(data)))
	if block == 0 {
		return errors.New("Windows не смогла выделить память для фото")
	}
	defer func() {
		if block != 0 {
			kernel.NewProc("GlobalFree").Call(block)
		}
	}()
	ptr, _, _ := kernel.NewProc("GlobalLock").Call(block)
	if ptr == 0 {
		return errors.New("Windows не смогла записать фото в буфер")
	}
	windows.NewLazySystemDLL("ntdll.dll").NewProc("RtlMoveMemory").Call(ptr, uintptr(unsafe.Pointer(&data[0])), uintptr(len(data)))
	kernel.NewProc("GlobalUnlock").Call(block)
	if ok, _, _ := user.NewProc("EmptyClipboard").Call(); ok == 0 {
		return errors.New("Windows не смогла очистить буфер обмена")
	}
	if ok, _, _ := user.NewProc("SetClipboardData").Call(8, block); ok == 0 {
		return errors.New("Windows не приняла изображение в буфер обмена")
	}
	block = 0 // The system owns the memory after SetClipboardData.
	return nil
}
