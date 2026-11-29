package main

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"
)

type maxTestTransport func(*http.Request) (*http.Response, error)

func (fn maxTestTransport) RoundTrip(request *http.Request) (*http.Response, error) {
	return fn(request)
}

func TestMAXUploadAndSend(t *testing.T) {
	var calls int
	api := maxAPI{token: "test-token", client: &http.Client{Transport: maxTestTransport(func(r *http.Request) (*http.Response, error) {
		if r.Header.Get("Authorization") != "test-token" {
			t.Fatal("Missing authorization")
		}
		calls++
		var expected, body string
		code := 200
		switch calls {
		case 1:
			expected = "GET " + maxAPIBase + "/chats/-123456789012345678"
			body = `{"chat_id":-123456789012345678,"title":"Расписание"}`
		case 2:
			expected = "GET " + maxAPIBase + "/chats/-123456789012345678/members/me"
			body = `{"is_bot":true}`
		case 3:
			expected = "POST " + maxAPIBase + "/uploads?type=image"
			body = `{"url":"https://iu.oneme.ru/uploadImage?r=signed"}`
		case 4:
			expected = "POST https://iu.oneme.ru/uploadImage?r=signed"
			reader, err := r.MultipartReader()
			if err != nil {
				t.Fatal(err)
			}
			part, err := reader.NextPart()
			if err != nil {
				t.Fatal(err)
			}
			data, _ := io.ReadAll(part)
			if part.FormName() != "data" || part.Header.Get("Content-Type") != "image/jpeg" || string(data) != "jpeg" {
				t.Fatal("Incorrect JPEG upload")
			}
			body = `{"photos":{"42":{"token":"image-token"}}}`
		case 5, 6:
			expected = "POST " + maxAPIBase + "/messages?chat_id=-123456789012345678"
			var payload struct {
				Text        string
				Attachments []struct {
					Type    string
					Payload struct{ Token string }
				}
			}
			if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
				t.Fatal(err)
			}
			if payload.Text != "Расписание Учителя 2026-11-17" || len(payload.Attachments) != 1 ||
				payload.Attachments[0].Type != "image" || payload.Attachments[0].Payload.Token != "image-token" {
				t.Fatalf("Unexpected message %+v", payload)
			}
			if calls == 5 {
				code, body = 400, `{"code":"attachment.not.ready"}`
			} else {
				body = `{"message":{"body":{"mid":"confirmed"}}}`
			}
		default:
			t.Fatal("Unexpected retry")
		}
		if request := r.Method + " " + r.URL.String(); request != expected {
			t.Fatalf("Request %q, expected %q", request, expected)
		}
		return &http.Response{StatusCode: code, Body: io.NopCloser(strings.NewReader(body))}, nil
	})}}
	ctx := context.Background()
	id := "-123456789012345678"
	if title, err := api.chatTitle(ctx, id); err != nil || title != "Расписание" {
		t.Fatalf("Verification failed: %q %v", title, err)
	}
	if err := api.sendJPEG(ctx, id, "Расписание Учителя 2026-11-17", []byte("jpeg")); err != nil || calls != 6 {
		t.Fatalf("Send failed: %v, requests %d", err, calls)
	}
}

func TestMAXRejectsUntrustedImageUploadHost(t *testing.T) {
	api := maxAPI{client: &http.Client{Transport: maxTestTransport(func(r *http.Request) (*http.Response, error) {
		if r.URL.Host != "platform-api2.max.ru" {
			t.Fatal("Image leaked to untrusted upload host")
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"url":"https://iu.oneme.ru.example/uploadImage"}`))}, nil
	})}}
	if err := api.sendJPEG(context.Background(), "1", "Расписание", []byte("jpeg")); err == nil {
		t.Fatal("Untrusted upload destination was accepted")
	}
}
