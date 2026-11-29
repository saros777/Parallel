//go:build windows

package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"image/jpeg"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

type MAXTarget struct {
	ChatID string `json:"chatId"`
	Title  string `json:"title"`
}

type maxConnection struct {
	MAXTarget
	Token string `json:"token"`
}

func (b *DesktopBridge) maxPath() string {
	return filepath.Join(b.dir, "max-connection.dat")
}

func (b *DesktopBridge) GetMAXTarget() (MAXTarget, error) {
	connection, err := b.readMAXConnection()
	return connection.MAXTarget, err
}

func (b *DesktopBridge) ConfigureMAX(token, id string) (MAXTarget, error) {
	b.maxMu.Lock()
	defer b.maxMu.Unlock()
	token = strings.TrimSpace(token)
	if token == "" {
		current, err := b.readMAXConnection()
		if err != nil {
			return MAXTarget{}, err
		}
		token = current.Token
	}
	if token == "" || len(token) > 4096 || strings.ContainsAny(token, " \t\r\n") {
		return MAXTarget{}, errors.New("Укажите токен бота MAX")
	}
	chatID, err := strconv.ParseInt(strings.TrimSpace(id), 10, 64)
	if err != nil || chatID == 0 {
		return MAXTarget{}, errors.New("Укажите числовой ID чата MAX")
	}
	id = strconv.FormatInt(chatID, 10)
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	title, err := maxConnectionAPI(token).chatTitle(ctx, id)
	if err != nil {
		return MAXTarget{}, err
	}
	connection := maxConnection{MAXTarget: MAXTarget{ChatID: id, Title: title}, Token: token}
	data, err := json.Marshal(connection)
	if err != nil {
		return MAXTarget{}, err
	}
	defer clear(data)
	sealed, err := maxProtect(data, false)
	if err != nil {
		return MAXTarget{}, errors.New("Windows не смогла защитить настройки MAX")
	}
	if err := atomicWrite(b.maxPath(), sealed); err != nil {
		return MAXTarget{}, errors.New("Не удалось сохранить подключение MAX")
	}
	return connection.MAXTarget, nil
}

func (b *DesktopBridge) ClearMAXTarget() error {
	b.maxMu.Lock()
	defer b.maxMu.Unlock()
	err := os.Remove(b.maxPath())
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return errors.New("Не удалось удалить подключение MAX")
	}
	return nil
}

func (b *DesktopBridge) SendMAXSchedule(chatID, view, day, encoded string) error {
	if !b.maxMu.TryLock() {
		return errors.New("Уже выполняется операция MAX")
	}
	defer b.maxMu.Unlock()
	connection, err := b.readMAXConnection()
	if err != nil {
		return err
	}
	if chatID == "" || chatID != connection.ChatID {
		return errors.New("Подключение MAX изменилось. Проверьте название чата")
	}
	if _, err := time.Parse(time.DateOnly, day); err != nil {
		return errors.New("Укажите дату расписания")
	}
	label, known := map[string]string{"classes": "Классы", "teachers": "Учителя"}[view]
	if !known {
		return errors.New("Неизвестный вид расписания")
	}
	const limit = 16 << 20
	if len(encoded) > base64.StdEncoding.EncodedLen(limit) {
		return errors.New("Изображение расписания превышает 16 МБ")
	}
	data, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil || len(data) > limit {
		return errors.New("Не удалось прочитать JPEG расписания")
	}
	config, err := jpeg.DecodeConfig(bytes.NewReader(data))
	if err != nil || config.Width > 7680 || config.Height > 7680 {
		return errors.New("Для отправки в MAX нужен JPEG размером до 7680 × 7680 пикселей")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Second)
	defer cancel()
	return maxConnectionAPI(connection.Token).sendJPEG(ctx, chatID, "Расписание "+label+" "+day, data)
}

func maxConnectionAPI(token string) maxAPI {
	return maxAPI{token: token, client: &http.Client{
		Timeout: 18 * time.Second,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}}
}

func (b *DesktopBridge) readMAXConnection() (maxConnection, error) {
	var connection maxConnection
	encrypted, err := os.ReadFile(b.maxPath())
	if errors.Is(err, os.ErrNotExist) {
		return connection, nil
	}
	if err != nil || len(encrypted) > 32<<10 {
		return connection, errors.New("Не удалось прочитать подключение MAX")
	}
	data, err := maxProtect(encrypted, true)
	if err != nil {
		return connection, errors.New("Windows не смогла открыть подключение MAX для этого пользователя")
	}
	defer clear(data)
	if err := json.Unmarshal(data, &connection); err != nil {
		return maxConnection{}, errors.New("Сохранённое подключение MAX повреждено")
	}
	return connection, nil
}

func maxProtect(data []byte, decrypt bool) ([]byte, error) {
	if len(data) == 0 {
		return nil, errors.New("Пустые настройки MAX")
	}
	input := windows.DataBlob{Size: uint32(len(data)), Data: &data[0]}
	var output windows.DataBlob
	const flags = windows.CRYPTPROTECT_UI_FORBIDDEN
	var err error
	if decrypt {
		err = windows.CryptUnprotectData(&input, nil, nil, 0, nil, flags, &output)
	} else {
		err = windows.CryptProtectData(&input, nil, nil, 0, nil, flags, &output)
	}
	if err != nil {
		return nil, err
	}
	defer windows.LocalFree(windows.Handle(uintptr(unsafe.Pointer(output.Data))))
	raw := unsafe.Slice(output.Data, output.Size)
	copy := bytes.Clone(raw)
	clear(raw)
	return copy, nil
}
