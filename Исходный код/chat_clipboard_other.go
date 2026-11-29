//go:build !windows

package main

import (
	"errors"
	"image"
)

func putScheduleClipboard(image.Image) error {
	return errors.New("копирование изображения доступно в версии для Windows")
}
