package main

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"sort"
	"strings"
	"time"
)

func (b *DesktopBridge) YandexProjects() ([]YandexProject, error) {
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	disk, err := b.yandexDisk(ctx)
	if err != nil {
		return nil, err
	}
	items, err := disk.list(ctx, "app:/")
	if err != nil {
		return nil, err
	}
	projects := []YandexProject{}
	for _, item := range items {
		if name, err := yandexProjectName(item.Name); item.Type == "dir" && err == nil && name == item.Name {
			projects = append(projects, YandexProject{Name: name})
		}
	}
	sort.Slice(projects, func(i, j int) bool { return strings.ToLower(projects[i].Name) < strings.ToLower(projects[j].Name) })
	return projects, nil
}

func (b *DesktopBridge) YandexVersions(name string) ([]YandexVersion, error) {
	name, err := yandexProjectName(name)
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	disk, err := b.yandexDisk(ctx)
	if err != nil {
		return nil, err
	}
	return disk.versions(ctx, name)
}

func (b *DesktopBridge) ReadYandexProject(name, version string) (ProjectSelection, error) {
	if err := b.awaitInitialised(); err != nil {
		return ProjectSelection{}, err
	}
	name, err := yandexProjectName(name)
	if err != nil {
		return ProjectSelection{}, err
	}
	if !yandexVersionName.MatchString(version) {
		return ProjectSelection{}, errors.New("Выберите версию облачного расписания")
	}
	b.projectMu.Lock()
	defer b.projectMu.Unlock()
	b.store.mu.Lock()
	revision := b.store.data.Revision
	b.store.mu.Unlock()
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	disk, err := b.yandexDisk(ctx)
	if err != nil {
		return ProjectSelection{}, err
	}
	raw, err := disk.download(ctx, "app:/"+name+"/"+version)
	if err != nil {
		return ProjectSelection{}, err
	}
	state, err := decodeProject(raw)
	if err != nil {
		return ProjectSelection{}, err
	}
	token, err := randomYandexValue(24)
	if err != nil {
		return ProjectSelection{}, err
	}
	ref := &yandexDocument{Name: name, Version: version, OwnerID: disk.account.OwnerID, ClientID: disk.account.ClientID}
	b.pendingProject = &pendingProject{token: token, state: state, revision: revision, cloud: ref}
	return ProjectSelection{Token: token, Content: packWire(state)}, nil
}

func (b *DesktopBridge) SaveYandexCopy(name string) (ProjectInfo, error) {
	if err := b.awaitInitialised(); err != nil {
		return ProjectInfo{}, err
	}
	name, err := yandexProjectName(name)
	if err != nil {
		return ProjectInfo{}, err
	}
	b.projectMu.Lock()
	defer b.projectMu.Unlock()
	return b.saveYandexLocked(name, nil)
}

func (b *DesktopBridge) saveYandexLocked(name string, ref *yandexDocument) (ProjectInfo, error) {
	if canonical, err := yandexProjectName(name); err != nil || canonical != name {
		return ProjectInfo{}, errors.New("Неверное название облачного расписания")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	disk, err := b.yandexDisk(ctx)
	if err != nil {
		return ProjectInfo{}, err
	}
	b.store.mu.Lock()
	snapshot := b.store.data
	b.store.mu.Unlock()
	parent := ""
	if ref != nil {
		if ref.OwnerID != disk.account.OwnerID || ref.ClientID != disk.account.ClientID {
			return ProjectInfo{}, errors.New("Облачное расписание открыто из другого аккаунта или приложения Яндекс OAuth. Подключите исходный аккаунт")
		}
		parent = ref.Version
		if b.projectSession.SavedRevision == snapshot.Revision {
			versions, err := disk.versions(ctx, name)
			if err != nil {
				return ProjectInfo{}, err
			}
			if tips := yandexTips(versions); len(tips) != 1 || tips[0].File != parent {
				return ProjectInfo{}, errYandexNewVersion
			}
			return b.projectInfoLocked(), nil
		}
	}
	raw, err := encodeProject(snapshot.State)
	if err != nil {
		return ProjectInfo{}, err
	}
	version, conflict, err := disk.save(ctx, name, parent, raw)
	if err == yandexHTTPError(http.StatusConflict) {
		return ProjectInfo{}, errYandexNewVersion
	}
	if err != nil {
		return ProjectInfo{}, err
	}
	session := b.projectSession
	session.Cloud = &yandexDocument{Name: name, Version: version, OwnerID: disk.account.OwnerID, ClientID: disk.account.ClientID}
	session.Path = ""
	session.SavedRevision = snapshot.Revision
	b.store.mu.Lock()
	current := b.store.data.Revision
	b.store.mu.Unlock()
	if err := b.commitDocument(nil, session, current, false, false); err != nil {
		return ProjectInfo{}, fmt.Errorf("версия загружена на Яндекс Диск, но состояние восстановления не записано: %w", err)
	}
	info := b.projectInfoLocked()
	if conflict {
		info.CloudWarning = "Одновременно сохранена другая версия. Обе версии доступны через «Файл → Яндекс Диск»"
	}
	return info, nil
}
