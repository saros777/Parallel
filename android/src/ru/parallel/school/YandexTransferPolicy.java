package ru.parallel.school;

import java.net.URI;
import java.util.Locale;
import java.util.regex.Pattern;

final class YandexTransferPolicy {
    private static final Pattern DNS_NAME = Pattern.compile(
            "[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+");

    private YandexTransferPolicy() { }

    static String hostName(URI uri) {
        String host = uri == null ? null : uri.getHost();
        if (host == null) return "";
        host = host.toLowerCase(Locale.ROOT);
        return host.length() <= 253 && DNS_NAME.matcher(host).matches() ? host : "";
    }

    static boolean allows(URI uri, String method) {
        String host = hostName(uri);
        if (host.isEmpty() || !"https".equals(uri.getScheme()) || uri.getRawUserInfo() != null
                || uri.getRawFragment() != null) return false;
        String authority = uri.getRawAuthority().toLowerCase(Locale.ROOT);
        if (!authority.equals(host) && !authority.equals(host + ":443")) return false;
        return host.equals("disk.yandex.net") || host.equals("disk.yandex.ru")
                || host.endsWith(".disk.yandex.net") || host.endsWith(".disk.yandex.ru")
                || host.endsWith(".dst.yandex.net") || host.endsWith(".dst.yandex.ru")
                || "GET".equals(method) && host.endsWith(".storage.yandex.net");
    }

    static boolean redirect(int status, String method) {
        return status == 307 || status == 308 || "GET".equals(method)
                && (status == 301 || status == 302 || status == 303);
    }
}
