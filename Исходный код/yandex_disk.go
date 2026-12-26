package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"path"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

const yandexDiskURL = "https://cloud-api.yandex.net/v1/disk/resources"

var (
	yandexVersionName      = regexp.MustCompile(`^v1\.([A-Za-z0-9_-]{22})\.(root|[A-Za-z0-9_-]{22})\.parallel$`)
	errYandexNewVersion    = errors.New("На Яндекс Диске появилась другая версия. Откройте её через «Файл → Яндекс Диск» или сохраните текущую работу как новое облачное расписание")
	errYandexProjectExists = errors.New("Расписание с таким названием уже есть на Яндекс Диске. Выберите другое название")
)

type yandexHTTPError int

func (s yandexHTTPError) Error() string {
	switch s {
	case http.StatusUnauthorized:
		return errYandexAuthExpired.Error()
	case http.StatusForbidden:
		return "Яндекс запретил операцию. Проверьте разрешения приложения"
	case http.StatusNotFound:
		return "Файл или папка на Яндекс Диске не найдены"
	case http.StatusTooManyRequests:
		return "Яндекс Диск ограничил число запросов. Повторите позже"
	case http.StatusInsufficientStorage:
		return "На Яндекс Диске недостаточно места"
	default:
		return fmt.Sprintf("Яндекс вернул ошибку HTTP %d", s)
	}
}

// Keep service error bodies and signed transfer URLs out of application logs.
func yandexResponse(client *http.Client, req *http.Request) (*http.Response, error) {
	resp, err := client.Do(req)
	if err != nil {
		return nil, yandexNetworkError(req, err)
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		resp.Body.Close()
		return nil, yandexHTTPError(resp.StatusCode)
	}
	return resp, nil
}

func yandexJSON(client *http.Client, req *http.Request, out any) error {
	resp, err := yandexResponse(client, req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if out != nil && json.NewDecoder(io.LimitReader(resp.Body, 4<<20)).Decode(out) != nil {
		return errors.New("Яндекс вернул неполный ответ")
	}
	return nil
}

type yandexDisk struct {
	client  *http.Client
	account yandexAccount
}

type yandexItem struct {
	Name     string    `json:"name"`
	Type     string    `json:"type"`
	Created  time.Time `json:"created"`
	Modified time.Time `json:"modified"`
	Size     int64     `json:"size"`
	SHA256   string    `json:"sha256"`
}

type YandexProject struct {
	Name string `json:"name"`
}

type YandexVersion struct {
	File    string    `json:"file"`
	Created time.Time `json:"created"`
	Tip     bool      `json:"tip"`
	id      string
	parent  string
}

type yandexDocument struct {
	Name     string `json:"name"`
	Version  string `json:"version"`
	OwnerID  string `json:"ownerId"`
	ClientID string `json:"clientId"`
}

func (d yandexDocument) belongsTo(account yandexAccount) bool {
	return d.OwnerID == account.OwnerID && d.ClientID == account.ClientID
}

func yandexProjectName(name string) (string, error) {
	name = strings.TrimSpace(name)
	if strings.EqualFold(path.Ext(name), ".parallel") {
		name = strings.TrimSpace(name[:len(name)-len(path.Ext(name))])
	}
	if name == "" || utf8.RuneCountInString(name) > 80 || strings.HasPrefix(name, ".") ||
		strings.HasSuffix(name, ".") || strings.ContainsAny(name, `<>:"/\|?*`) || strings.ContainsFunc(name, unicode.IsControl) {
		return "", errors.New("Укажите название облачного расписания до 80 символов без знаков пути")
	}
	return name, nil
}

func (d yandexDisk) request(ctx context.Context, method, suffix string, query url.Values, out any) error {
	req, err := http.NewRequestWithContext(ctx, method, yandexDiskURL+suffix+"?"+query.Encode(), nil)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "OAuth "+d.account.AccessToken)
	return yandexJSON(d.client, req, out)
}

func (d yandexDisk) list(ctx context.Context, dir string) ([]yandexItem, error) {
	const page = 200
	var items []yandexItem
	for offset := 0; offset < 10000; {
		var result struct {
			Embedded *struct {
				Items []yandexItem `json:"items"`
				Total int          `json:"total"`
			} `json:"_embedded"`
		}
		if err := d.request(ctx, http.MethodGet, "", url.Values{
			"path": {dir}, "limit": {strconv.Itoa(page)}, "offset": {strconv.Itoa(offset)},
			"fields": {"_embedded.total,_embedded.items.name,_embedded.items.type,_embedded.items.created,_embedded.items.modified"},
		}, &result); err != nil {
			return nil, err
		}
		if result.Embedded == nil {
			return nil, errors.New("Яндекс Диск не вернул содержимое папки")
		}
		items = append(items, result.Embedded.Items...)
		offset += len(result.Embedded.Items)
		if offset >= result.Embedded.Total || len(result.Embedded.Items) == 0 {
			return items, nil
		}
	}
	return nil, errors.New("Слишком много объектов в папке приложения на Яндекс Диске")
}

func (d yandexDisk) versions(ctx context.Context, name string) ([]YandexVersion, error) {
	items, err := d.list(ctx, "app:/"+name)
	if err != nil {
		return nil, err
	}
	versions := []YandexVersion{}
	parents := map[string]bool{}
	for _, item := range items {
		match := yandexVersionName.FindStringSubmatch(item.Name)
		if item.Type != "file" || match == nil {
			continue
		}
		created := item.Created
		if created.IsZero() {
			created = item.Modified
		}
		versions = append(versions, YandexVersion{File: item.Name, Created: created, id: match[1], parent: match[2]})
		parents[match[2]] = true
	}
	for i := range versions {
		versions[i].Tip = !parents[versions[i].id]
	}
	sort.Slice(versions, func(i, j int) bool {
		a, b := versions[i], versions[j]
		if a.Tip != b.Tip {
			return a.Tip
		}
		if a.Created.Equal(b.Created) {
			return a.File > b.File
		}
		return a.Created.After(b.Created)
	})
	return versions, nil
}

func yandexTips(versions []YandexVersion) []YandexVersion {
	var tips []YandexVersion
	for _, version := range versions {
		if version.Tip {
			tips = append(tips, version)
		}
	}
	return tips
}

func yandexTransferURL(link *url.URL) bool {
	if link == nil || link.Scheme != "https" || link.User != nil || link.Fragment != "" || link.Port() != "" && link.Port() != "443" {
		return false
	}
	host := strings.ToLower(link.Hostname())
	return host == "disk.yandex.net" || host == "disk.yandex.ru" ||
		strings.HasSuffix(host, ".disk.yandex.net") || strings.HasSuffix(host, ".disk.yandex.ru") ||
		strings.HasSuffix(host, ".dst.yandex.net") || strings.HasSuffix(host, ".dst.yandex.ru")
}

func (d yandexDisk) transfer(ctx context.Context, resource, method string, raw []byte) (*http.Response, error) {
	suffix := "/download"
	query := url.Values{"path": {resource}}
	if method == http.MethodPut {
		suffix = "/upload"
		query.Set("overwrite", "false")
	}
	var link struct {
		Href   string `json:"href"`
		Method string `json:"method"`
	}
	if err := d.request(ctx, http.MethodGet, suffix, query, &link); err != nil {
		return nil, err
	}
	dest, err := url.Parse(link.Href)
	if err != nil || !yandexTransferURL(dest) || link.Method != "" && !strings.EqualFold(link.Method, method) {
		return nil, errors.New("Яндекс Диск вернул недопустимую ссылку на файл")
	}
	req, err := http.NewRequestWithContext(ctx, method, dest.String(), bytes.NewReader(raw))
	if err != nil {
		return nil, errors.New("Недействительная ссылка Яндекс Диска")
	}
	if method == http.MethodPut {
		req.Header.Set("Content-Type", "application/octet-stream")
	}
	client := *d.client
	client.CheckRedirect = func(req *http.Request, via []*http.Request) error {
		if len(via) >= 4 || req.Method != method || !yandexTransferURL(req.URL) {
			return http.ErrUseLastResponse
		}
		return nil
	}
	return yandexResponse(&client, req)
}

func (d yandexDisk) download(ctx context.Context, resource string) ([]byte, error) {
	resp, err := d.transfer(ctx, resource, http.MethodGet, nil)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, maxProjectBytes+1))
	if err != nil {
		return nil, errors.New("Не удалось скачать расписание целиком")
	}
	if len(raw) > maxProjectBytes {
		return nil, errors.New("Файл расписания в облаке больше 64 МБ")
	}
	return raw, nil
}

func (d yandexDisk) upload(ctx context.Context, resource string, raw []byte) error {
	resp, err := d.transfer(ctx, resource, http.MethodPut, raw)
	if err != nil {
		return err
	}
	resp.Body.Close()
	hash := sha256.Sum256(raw)
	for i := 0; i < 6; i++ {
		var stored yandexItem
		err = d.request(ctx, http.MethodGet, "", url.Values{"path": {resource}, "fields": {"type,size,sha256"}}, &stored)
		if err == nil && stored.Type == "file" {
			if stored.Size != int64(len(raw)) || stored.SHA256 != "" && !strings.EqualFold(stored.SHA256, hex.EncodeToString(hash[:])) {
				return errors.New("Яндекс Диск вернул несовпадающий размер или контрольную сумму файла")
			}
			return nil
		}
		if err != nil && err != yandexHTTPError(http.StatusNotFound) {
			return err
		}
		select {
		case <-ctx.Done():
			return errors.New("Яндекс Диск не подтвердил сохранение")
		case <-time.After(500 * time.Millisecond):
		}
	}
	return errors.New("Яндекс Диск не подтвердил сохранение. Проверьте список версий перед повтором")
}

func (d yandexDisk) save(ctx context.Context, name, parentFile string, raw []byte) (string, bool, error) {
	if len(raw) > maxProjectBytes {
		return "", false, errors.New("Файл расписания больше 64 МБ")
	}
	parent := "root"
	dir := "app:/" + name
	if parentFile == "" {
		err := d.request(ctx, http.MethodPut, "", url.Values{"path": {dir}}, nil)
		if err != nil && err != yandexHTTPError(http.StatusConflict) {
			return "", false, err
		}
	} else {
		match := yandexVersionName.FindStringSubmatch(parentFile)
		if match == nil {
			return "", false, errors.New("Неверная версия облачного расписания")
		}
		parent = match[1]
	}
	before, err := d.versions(ctx, name)
	if err != nil {
		return "", false, err
	}
	if parentFile == "" {
		if len(before) != 0 {
			return "", false, errYandexProjectExists
		}
	} else if tips := yandexTips(before); len(tips) != 1 || tips[0].File != parentFile {
		return "", false, errYandexNewVersion
	}
	id, err := randomYandexValue(16)
	if err != nil {
		return "", false, err
	}
	file := "v1." + id + "." + parent + ".parallel"
	if err = d.upload(ctx, dir+"/"+file, raw); err != nil {
		return "", false, err
	}
	after, err := d.versions(ctx, name)
	if err != nil {
		// The resource itself is confirmed. The next open or save will recheck its head.
		return file, false, nil
	}
	tips := yandexTips(after)
	return file, len(tips) > 1 || len(tips) == 1 && tips[0].File != file, nil
}
