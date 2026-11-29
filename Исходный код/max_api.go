package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/textproto"
	"net/url"
	"strings"
	"time"
)

const maxAPIBase = "https://platform-api2.max.ru"

type maxAPI struct {
	client *http.Client
	token  string
}

type maxAPIError struct {
	status int
	code   string
}

func (e *maxAPIError) Error() string {
	switch e.status {
	case http.StatusUnauthorized:
		return "MAX отклонил токен бота"
	case http.StatusForbidden:
		return "У бота нет доступа или права отправки в этот чат"
	case http.StatusNotFound:
		return "MAX не нашёл чат или вложение"
	case http.StatusTooManyRequests:
		return "MAX ограничил частоту запросов. Повторите позже"
	default:
		return fmt.Sprintf("MAX вернул ошибку HTTP %d", e.status)
	}
}

func (a maxAPI) request(ctx context.Context, method, address, contentType string, body io.Reader, result any) error {
	req, err := http.NewRequestWithContext(ctx, method, address, body)
	if err != nil {
		return errors.New("Не удалось сформировать запрос к MAX")
	}
	req.Header.Set("Authorization", a.token)
	req.Header.Set("Accept", "application/json")
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	res, err := a.client.Do(req)
	if err != nil {
		// HTTP errors can include the private signed upload URL.
		return errors.New("Нет ответа от MAX. Проверьте интернет и доверенные сертификаты Windows")
	}
	defer res.Body.Close()
	decoder := json.NewDecoder(io.LimitReader(res.Body, 1<<20))
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		var details struct{ Code string }
		_ = decoder.Decode(&details)
		return &maxAPIError{res.StatusCode, details.Code}
	}
	if err := decoder.Decode(result); err != nil {
		return errors.New("MAX вернул нераспознанный ответ")
	}
	return nil
}

func (a maxAPI) chatTitle(ctx context.Context, chatID string) (string, error) {
	var chat struct {
		ID    json.Number `json:"chat_id"`
		Title string      `json:"title"`
	}
	err := a.request(ctx, http.MethodGet, maxAPIBase+"/chats/"+chatID, "", nil, &chat)
	if err != nil {
		return "", err
	}
	if chat.ID.String() != chatID || strings.TrimSpace(chat.Title) == "" {
		return "", errors.New("MAX не подтвердил название и ID чата")
	}
	var member struct {
		IsBot bool `json:"is_bot"`
	}
	if err := a.request(ctx, http.MethodGet, maxAPIBase+"/chats/"+chatID+"/members/me", "", nil, &member); err != nil {
		return "", err
	}
	if !member.IsBot {
		return "", errors.New("MAX не подтвердил, что бот добавлен в чат")
	}
	return chat.Title, nil
}

func (a maxAPI) sendJPEG(ctx context.Context, chatID, caption string, jpeg []byte) error {
	var ticket struct{ URL string }
	if err := a.request(ctx, http.MethodPost, maxAPIBase+"/uploads?type=image", "", nil, &ticket); err != nil {
		return fmt.Errorf("Подготовка загрузки — %w", err)
	}
	endpoint, err := url.Parse(ticket.URL)
	if err != nil || endpoint.Scheme != "https" || endpoint.Host != "iu.oneme.ru" || endpoint.User != nil {
		return errors.New("MAX вернул неизвестный адрес для загрузки изображения")
	}
	var form bytes.Buffer
	writer := multipart.NewWriter(&form)
	part, err := writer.CreatePart(textproto.MIMEHeader{
		"Content-Disposition": {`form-data; name="data"; filename="schedule.jpg"`},
		"Content-Type":        {"image/jpeg"},
	})
	if err != nil {
		return err
	}
	_, _ = part.Write(jpeg)
	if err := writer.Close(); err != nil {
		return err
	}
	var upload struct {
		Photos map[string]struct{ Token string }
	}
	if err := a.request(ctx, http.MethodPost, endpoint.String(), writer.FormDataContentType(), &form, &upload); err != nil {
		return fmt.Errorf("Загрузка JPEG — %w", err)
	}
	token := ""
	if len(upload.Photos) == 1 {
		for _, photo := range upload.Photos {
			token = photo.Token
		}
	}
	if token == "" {
		return errors.New("MAX не подтвердил загрузку JPEG")
	}
	message := map[string]any{"text": caption, "attachments": []any{
		map[string]any{"type": "image", "payload": map[string]string{"token": token}},
	}}
	payload, err := json.Marshal(message)
	if err != nil {
		return err
	}
	address := maxAPIBase + "/messages?" + url.Values{"chat_id": {chatID}}.Encode()
	for attempt := 0; ; attempt++ {
		var result struct {
			Message struct {
				Body struct{ MID string }
			}
		}
		err := a.request(ctx, http.MethodPost, address, "application/json", bytes.NewReader(payload), &result)
		if err == nil && result.Message.Body.MID != "" {
			return nil
		}
		var apiErr *maxAPIError
		if !errors.As(err, &apiErr) || apiErr.code != "attachment.not.ready" {
			if apiErr != nil && apiErr.status < 500 {
				return apiErr
			}
			return errors.New("MAX не подтвердил отправку. Проверьте чат перед повтором")
		}
		if attempt == 4 {
			return errors.New("MAX ещё обрабатывает изображение. Повторите отправку позже")
		}
		select {
		case <-ctx.Done():
			return errors.New("MAX ещё обрабатывает изображение")
		case <-time.After(time.Duration(1<<attempt) * time.Second):
		}
	}
}
