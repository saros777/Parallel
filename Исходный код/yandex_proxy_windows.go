package main

import (
	"net/http"
	"net/url"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

func yandexSystemProxy(req *http.Request) (*url.URL, error) {
	root := registry.CURRENT_USER
	policy, err := registry.OpenKey(registry.LOCAL_MACHINE,
		`Software\Policies\Microsoft\Windows\CurrentVersion\Internet Settings`, registry.QUERY_VALUE)
	if err == nil {
		perUser, _, readErr := policy.GetIntegerValue("ProxySettingsPerUser")
		policy.Close()
		if readErr == nil && perUser == 0 {
			root = registry.LOCAL_MACHINE
		}
	}
	key, err := registry.OpenKey(root,
		`Software\Microsoft\Windows\CurrentVersion\Internet Settings`, registry.QUERY_VALUE)
	if err != nil {
		return nil, nil
	}
	defer key.Close()
	script, _, _ := key.GetStringValue("AutoConfigURL")
	if script != "" {
		settings, err := yandexProxyFromScript(req.URL, script)
		if err != nil {
			return nil, err
		}
		return settings.proxy(req)
	}
	enabled, _, err := key.GetIntegerValue("ProxyEnable")
	if err != nil || enabled == 0 {
		return nil, nil
	}
	server, _, _ := key.GetStringValue("ProxyServer")
	bypass, _, _ := key.GetStringValue("ProxyOverride")
	return (yandexProxySettings{server: server, bypass: bypass}).proxy(req)
}

var (
	winHTTP           = windows.NewLazySystemDLL("winhttp.dll")
	openProxySession  = winHTTP.NewProc("WinHttpOpen")
	closeProxySession = winHTTP.NewProc("WinHttpCloseHandle")
	setProxyTimeouts  = winHTTP.NewProc("WinHttpSetTimeouts")
	getProxyForURL    = winHTTP.NewProc("WinHttpGetProxyForUrl")
	freeWinBuffer     = windows.NewLazySystemDLL("kernel32.dll").NewProc("GlobalFree")
)

// Only the service origin is passed to Windows PAC, so project names and
// temporary signed download paths stay out of the proxy configuration script.
func yandexProxyFromScript(target *url.URL, script string) (yandexProxySettings, error) {
	const (
		direct    = 1
		named     = 3
		configURL = 2
	)
	type autoOptions struct {
		flags             uint32
		detectFlags       uint32
		script            *uint16
		reserved          uintptr
		reservedFlags     uint32
		logonIfChallenged int32
	}
	type proxyInfo struct {
		accessType uint32
		proxy      *uint16
		bypass     *uint16
	}
	scriptURL, err := windows.UTF16PtrFromString(script)
	if err != nil {
		return yandexProxySettings{}, errYandexProxyScript
	}
	origin, err := windows.UTF16PtrFromString(target.Scheme + "://" + target.Host + "/")
	if err != nil {
		return yandexProxySettings{}, errYandexProxyScript
	}
	session, _, _ := openProxySession.Call(0, direct, 0, 0, 0)
	if session == 0 {
		return yandexProxySettings{}, errYandexProxyScript
	}
	defer closeProxySession.Call(session)
	setProxyTimeouts.Call(session, 5000, 5000, 5000, 5000)
	options := autoOptions{flags: configURL, script: scriptURL}
	var result proxyInfo
	ok, _, _ := getProxyForURL.Call(session, uintptr(unsafe.Pointer(origin)),
		uintptr(unsafe.Pointer(&options)), uintptr(unsafe.Pointer(&result)))
	if ok == 0 {
		return yandexProxySettings{}, errYandexProxyScript
	}
	if result.proxy != nil {
		defer freeWinBuffer.Call(uintptr(unsafe.Pointer(result.proxy)))
	}
	if result.bypass != nil {
		defer freeWinBuffer.Call(uintptr(unsafe.Pointer(result.bypass)))
	}
	switch result.accessType {
	case direct:
		return yandexProxySettings{}, nil
	case named:
		return yandexProxySettings{server: windows.UTF16PtrToString(result.proxy),
			bypass: windows.UTF16PtrToString(result.bypass)}, nil
	default:
		return yandexProxySettings{}, errYandexProxyScript
	}
}
