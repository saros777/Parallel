package ru.parallel.school;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;
import android.util.Base64;

import org.json.*;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.Executor;
import java.util.regex.*;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;
import javax.net.ssl.HttpsURLConnection;

/** Uses the same private application folder and version names as Parallel on Windows. */
final class YandexDrive {
    static final String CLIENT_ID = "69b1a5b9e55848b8adb6089b63cc7ce9";
    private static final String REDIRECT = "http://127.0.0.1:42179/oauth/callback";
    private static final String API = "https://cloud-api.yandex.net/v1/disk/resources";
    private static final String KEY = "parallel-yandex-v1";
    private static final Pattern ID = Pattern.compile("[A-Za-z0-9_-]{10,128}");
    private static final Pattern VERSION = Pattern.compile("v1\\.([A-Za-z0-9_-]{22})\\.(root|[A-Za-z0-9_-]{22})\\.parallel");
    private static final Pattern MERGE = Pattern.compile("v2\\.([A-Za-z0-9_-]{22})((?:\\.[A-Za-z0-9_-]{22}){2,9})\\.parallel");
    private static final String CONFLICT = "На Диске есть другая версия. В разделе «Файлы → Яндекс Диск» можно открыть её или записать свои правки с сохранением истории.";
    private static final int MAX_FILE = 64 * 1024 * 1024;
    private final AtomicFile credentials;
    private JSONObject account;
    private volatile Login login;
    private volatile String signInError = "";

    YandexDrive(Context context) {
        credentials = new AtomicFile(new File(context.getNoBackupFilesDir(), "yandex-account"));
    }

    interface Browser { void open(String url); }

    static final class Failure extends IOException {
        final int status;
        Failure(String message) { this(0, message); }
        Failure(int status, String message) { super(message); this.status = status; }
    }

    private static final class Login {
        final String state, verifier;
        final ServerSocket server;
        Login(String state, String verifier, ServerSocket server) {
            this.state = state;
            this.verifier = verifier;
            this.server = server;
        }
    }

    private SecretKey key() throws GeneralSecurityException, IOException {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        Key key = store.getKey(KEY, null);
        if (key instanceof SecretKey) return (SecretKey) key;
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(KEY,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return generator.generateKey();
    }

    private JSONObject account() throws Exception {
        if (account != null) return account;
        try (DataInputStream input = new DataInputStream(credentials.openRead())) {
            byte[] iv = new byte[12];
            input.readFully(iv);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, iv));
            byte[] clear = cipher.doFinal(read(input, 65536));
            account = new JSONObject(new String(clear, StandardCharsets.UTF_8));
        } catch (FileNotFoundException ignored) {
            account = new JSONObject();
        } catch (GeneralSecurityException damaged) {
            throw new Failure("Не удалось открыть сохранённый вход. Выйдите из аккаунта и подключите его снова.");
        }
        return account;
    }

    private void store(JSONObject value) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key());
        byte[] encrypted = cipher.doFinal(value.toString().getBytes(StandardCharsets.UTF_8));
        FileOutputStream output = credentials.startWrite();
        try {
            output.write(cipher.getIV());
            output.write(encrypted);
            credentials.finishWrite(output);
            account = value;
        } catch (IOException failed) {
            credentials.failWrite(output);
            throw failed;
        }
    }

    JSONObject status() throws Exception {
        JSONObject value = account();
        return new JSONObject().put("ok", true).put("pending", login != null)
                .put("clientId", value.optString("clientId", CLIENT_ID)).put("login", value.optString("login"))
                .put("connected", value.has("accessToken")).put("error", signInError);
    }

    void signOut() {
        Login active = login;
        login = null;
        signInError = "";
        if (active != null) try { active.server.close(); } catch (IOException ignored) {}
        credentials.delete();
        account = new JSONObject();
    }

    void signIn(JSONObject form, Browser browser, Executor storage) throws Exception {
        String id = form.optString("clientId", CLIENT_ID).trim();
        String secret = form.optString("secret").trim();
        if (!ID.matcher(id).matches() || !secret.isEmpty() && !ID.matcher(secret).matches())
            throw new Failure("Проверьте Client ID и данные регистрации Яндекс OAuth.");
        if (login != null) throw new Failure("Окно входа уже открыто.");
        String verifier = random(48);
        String state = random(32);
        String challenge = base64(sha256(verifier.getBytes(StandardCharsets.US_ASCII)));
        ServerSocket server = new ServerSocket();
        try {
            server.setReuseAddress(true);
            server.bind(new InetSocketAddress("127.0.0.1", 42179));
        } catch (IOException failure) {
            server.close();
            throw new Failure("Не удалось открыть локальный порт для входа в Яндекс ID.");
        }
        Login active = new Login(state, verifier, server);
        login = active;
        signInError = "";
        String url = "https://oauth.yandex.ru/authorize?" + query(
                "response_type", "code", "client_id", id, "redirect_uri", REDIRECT,
                "scope", "cloud_api:disk.app_folder login:info",
                "state", state, "code_challenge_method", "S256", "code_challenge", challenge);
        new Thread(() -> {
            String code = null;
            try (ServerSocket listener = server) {
                code = getCode(active);
            } catch (IOException ignored) {}
            final String authorizationCode = code;
            storage.execute(() -> finishLogin(active, id, secret, authorizationCode));
        }, "parallel-yandex-oauth").start();
        browser.open(url);
    }

    private void finishLogin(Login active, String id, String secret, String code) {
        if (login != active) return;
        try {
            if (code == null || code.isEmpty())
                throw new Failure("Вход не завершён. Проверьте разрешения или повторите вход.");
            JSONObject value = new JSONObject().put("clientId", id).put("secret", secret);
            exchange(value, "grant_type", "authorization_code", "code", code,
                    "code_verifier", active.verifier, "redirect_uri", REDIRECT);
            JSONObject profile = json("https://login.yandex.ru/info?format=json", "GET", token(value), null);
            if (profile.optString("id").isEmpty()) throw new Failure("Яндекс ID не вернул идентификатор аккаунта.");
            store(value.put("ownerId", profile.getString("id")).put("login", profile.optString("login")));
        } catch (Exception error) {
            signInError = error instanceof Failure ? error.getMessage() : "Не удалось завершить вход в Яндекс ID.";
        } finally {
            login = null;
        }
    }

    private String getCode(Login active) throws IOException {
        long deadline = android.os.SystemClock.elapsedRealtime() + 180000;
        while (login == active && android.os.SystemClock.elapsedRealtime() < deadline) {
            active.server.setSoTimeout((int) Math.max(1, deadline - android.os.SystemClock.elapsedRealtime()));
            try (Socket connection = active.server.accept()) {
                connection.setSoTimeout(2000);
                InputStream in = connection.getInputStream();
                String request = line(in);
                String host = "";
                String header;
                for (int i = 0; i < 32 && !(header = line(in)).isEmpty(); i++) {
                    if (header.regionMatches(true, 0, "Host:", 0, 5)) host = header.substring(5).trim();
                }
                String[] parts = request.split(" ");
                android.net.Uri uri = parts.length == 3 ? android.net.Uri.parse(parts[1]) : android.net.Uri.EMPTY;
                String state = uri.getQueryParameter("state");
                String code = uri.getQueryParameter("code");
                boolean callback = parts.length == 3 && parts[0].equals("GET") && !uri.isAbsolute()
                        && "127.0.0.1:42179".equals(host) && "/oauth/callback".equals(uri.getPath())
                        && state != null && MessageDigest.isEqual(state.getBytes(StandardCharsets.UTF_8),
                                active.state.getBytes(StandardCharsets.US_ASCII))
                        && ((code != null && code.length() <= 4096) || uri.getQueryParameter("error") != null);
                byte[] body = (callback ? "Вернитесь в приложение «Параллель»." : "Неверный запрос.").getBytes(StandardCharsets.UTF_8);
                String headers = (callback ? "HTTP/1.1 200 OK" : "HTTP/1.1 400 Bad Request") +
                        "\r\nContent-Type: text/plain; charset=utf-8\r\nCache-Control: no-store\r\n" +
                        "Referrer-Policy: no-referrer\r\nContent-Security-Policy: default-src 'none'\r\n" +
                        "Connection: close\r\nContent-Length: " + body.length + "\r\n\r\n";
                OutputStream out = connection.getOutputStream();
                out.write(headers.getBytes(StandardCharsets.US_ASCII));
                out.write(body);
                out.flush();
                if (callback) return code;
            } catch (SocketTimeoutException ignored) {
                // Ignore partial requests until the login deadline.
            } catch (IllegalArgumentException ignored) {
                // Ignore non-callback URLs.
            }
        }
        return null;
    }

    private static String line(InputStream in) throws IOException {
        ByteArrayOutputStream buffer = new ByteArrayOutputStream();
        int value;
        while ((value = in.read()) != -1 && value != '\n') {
            if (buffer.size() >= 4096) throw new IOException("Long HTTP request");
            if (value != '\r') buffer.write(value);
        }
        return buffer.toString("US-ASCII");
    }

    private static void exchange(JSONObject value, String... form) throws Exception {
        String body = query(form) + "&" + query("client_id", value.getString("clientId"));
        if (!value.optString("secret").isEmpty()) body += "&" + query("client_secret", value.getString("secret"));
        JSONObject response = json("https://oauth.yandex.ru/token", "POST", null, body.getBytes(StandardCharsets.UTF_8));
        String access = response.optString("access_token");
        long lifetime = response.optLong("expires_in", 0);
        if (access.isEmpty() || lifetime < 0 || lifetime > 315360000)
            throw new Failure("Яндекс ID вернул неполный ответ.");
        value.put("accessToken", access);
        if (response.has("refresh_token")) value.put("refreshToken", response.getString("refresh_token"));
        value.put("expires", lifetime == 0 ? 0 : System.currentTimeMillis() + lifetime * 1000);
    }

    private static String token(JSONObject value) throws JSONException { return "OAuth " + value.getString("accessToken"); }

    private JSONObject connectedAccount() throws Exception {
        JSONObject current = account();
        if (!current.has("accessToken")) throw new Failure("Войдите в Яндекс ID.");
        long expires = current.optLong("expires");
        if (expires > 0 && expires < System.currentTimeMillis() + 60000) {
            if (!current.has("refreshToken")) throw new Failure("Срок входа истёк. Подключите Яндекс ID снова.");
            current = new JSONObject(current.toString());
            exchange(current, "grant_type", "refresh_token", "refresh_token", current.getString("refreshToken"));
            store(current);
        }
        return current;
    }

    JSONArray projects() throws Exception {
        return new JSONArray(projectNames(connectedAccount()));
    }

    private static List<String> projectNames(JSONObject current) throws Exception {
        List<String> result = new ArrayList<>();
        for (JSONObject item : list(current, "app:/")) {
            String name = item.optString("name");
            if (!"dir".equals(item.optString("type"))) continue;
            try {
                if (name.equals(projectName(name))) result.add(name);
            } catch (Failure ignored) { }
        }
        return result;
    }

    JSONArray versions(String name) throws Exception {
        JSONArray result = new JSONArray();
        for (Version v : versions(connectedAccount(), projectName(name)))
            result.put(new JSONObject().put("file", v.file).put("tip", v.tip).put("created", v.created.toString()));
        return result;
    }

    private static String projectName(String name) throws Failure {
        name = name.trim().replaceFirst("(?i)\\.parallel$", "").trim();
        if (name.isEmpty() || name.codePointCount(0, name.length()) > 80 || name.startsWith(".") || name.endsWith(".")
                || Pattern.compile("[<>:\"/\\\\|?*\\p{Cntrl}]").matcher(name).find())
            throw new Failure("Укажите название расписания до 80 символов без знаков пути.");
        return name;
    }

    private static final class Version {
        final String file, id;
        final List<String> parents;
        final Instant created;
        boolean tip;
        Version(JSONObject item, String id, List<String> parents) {
            file = item.optString("name");
            this.id = id;
            this.parents = parents;
            Instant stamp;
            try {
                stamp = java.time.OffsetDateTime.parse(item.optString("created", item.optString("modified"))).toInstant();
            } catch (java.time.DateTimeException invalid) { stamp = Instant.EPOCH; }
            created = stamp;
        }
    }

    private static List<JSONObject> list(JSONObject account, String folder) throws Exception {
        List<JSONObject> items = new ArrayList<>();
        for (int offset = 0; offset < 100000; offset += 200) {
            JSONObject result = api(account, "GET", "", "path", folder, "offset", Integer.toString(offset),
                    "limit", "200", "fields", "_embedded.items.name,_embedded.items.type,_embedded.items.created,_embedded.items.modified");
            JSONObject embedded = result.optJSONObject("_embedded");
            if (embedded == null) throw new Failure("Яндекс Диск не вернул содержимое папки.");
            JSONArray page = embedded.optJSONArray("items");
            if (page == null) return items;
            for (int i = 0; i < page.length(); i++) items.add(page.getJSONObject(i));
            if (page.length() < 200) return items;
        }
        throw new Failure("Слишком много записей в облачной папке.");
    }

    private static List<Version> versions(JSONObject account, String name) throws Exception {
        List<Version> versions = new ArrayList<>();
        Set<String> parents = new HashSet<>();
        for (JSONObject item : list(account, "app:/" + name)) {
            if (!"file".equals(item.optString("type"))) continue;
            String file = item.optString("name");
            Matcher single = VERSION.matcher(file);
            Matcher merge = MERGE.matcher(file);
            Version version;
            if (single.matches()) {
                version = new Version(item, single.group(1), Collections.singletonList(single.group(2)));
            } else if (merge.matches()) {
                version = new Version(item, merge.group(1), Arrays.asList(merge.group(2).substring(1).split("\\.")));
            } else continue;
            versions.add(version);
            parents.addAll(version.parents);
        }
        for (Version version : versions) version.tip = !parents.contains(version.id);
        versions.sort(Comparator.comparing((Version v)->v.tip).thenComparing(v->v.created).thenComparing(v->v.file).reversed());
        return versions;
    }

    private static Version latest(List<Version> versions) throws Failure {
        if (versions.isEmpty() || !versions.get(0).tip) throw new Failure("Расписание на Диске пока не содержит версий.");
        if (versions.size() > 1 && versions.get(1).tip)
            throw new Failure(409, "На Яндекс Диске есть параллельные версии. Выберите нужную в истории версий.");
        return versions.get(0);
    }

    JSONObject reference(String name, String version) throws Exception {
        JSONObject current = connectedAccount();
        return new JSONObject().put("name", projectName(name)).put("version", version)
                .put("ownerId", current.getString("ownerId")).put("clientId", current.getString("clientId"));
    }

    private static void checkOwner(JSONObject ref, JSONObject account) throws Exception {
        if (!account.getString("ownerId").equals(ref.optString("ownerId"))
                || !account.getString("clientId").equals(ref.optString("clientId")))
            throw new Failure("Это расписание привязано к другому Яндекс ID или OAuth-приложению.");
    }

    JSONObject newest(JSONObject ref, boolean atLaunch) throws Exception {
        JSONObject current = connectedAccount();
        List<String> projects;
        if (ref != null) checkOwner(ref, current);
        if (ref != null && !atLaunch) {
            projects = Collections.singletonList(projectName(ref.getString("name")));
        } else {
            projects = projectNames(current);
        }
        String name = "";
        List<Version> best = Collections.emptyList();
        Comparator<Version> order = Comparator.comparing((Version v) -> v.created).thenComparing(v -> v.file);
        for (String project : projects) {
            List<Version> candidates = versions(current, project);
            if (!candidates.isEmpty() && (best.isEmpty() || order.compare(candidates.get(0), best.get(0)) > 0)) {
                name = project;
                best = candidates;
            }
        }
        return best.isEmpty() ? null : reference(name, latest(best).file);
    }

    byte[] download(JSONObject ref) throws Exception {
        JSONObject current = connectedAccount();
        checkOwner(ref, current);
        String version = ref.getString("version");
        if (versionId(version).isEmpty()) throw new Failure("Неверная версия расписания.");
        String path = "app:/" + projectName(ref.getString("name")) + "/" + version;
        JSONObject item = metadata(current, path);
        if (item.optLong("size", -1) > MAX_FILE) throw new Failure("Файл расписания больше 64 МБ.");
        byte[] raw = transfer(current, path, "GET", null);
        verifyResource(item, raw);
        return raw;
    }

    private static String versionId(String file) {
        Matcher match = VERSION.matcher(file);
        if (match.matches()) return match.group(1);
        match = MERGE.matcher(file);
        return match.matches() ? match.group(1) : "";
    }

    JSONObject save(String name, JSONObject parent, byte[] raw) throws Exception {
        String project = projectName(name);
        if (raw.length > MAX_FILE) throw new Failure("Файл расписания больше 64 МБ.");
        JSONObject current = connectedAccount();
        String folder = "app:/" + project;
        String parentId = "root", parentFile = "";
        if (parent == null) {
            try { api(current, "PUT", "", "path", folder); }
            catch (Failure e) { if (e.status != 409) throw e; }
        } else {
            checkOwner(parent, current);
            if (!project.equals(parent.getString("name"))) throw new Failure("Неверная папка расписания.");
            parentFile = parent.getString("version");
            parentId = versionId(parentFile);
            if (parentId.isEmpty()) throw new Failure("Неверная версия расписания.");
        }
        List<Version> heads = heads(versions(current, project));
        boolean allowed = parent == null ? heads.isEmpty() : heads.size() == 1 && heads.get(0).file.equals(parentFile);
        if (!allowed) {
            // A retry after a lost acknowledgement recognizes the same bytes under the same parent.
            if (heads.size() == 1 && heads.get(0).parents.equals(Collections.singletonList(parentId))
                    && Arrays.equals(download(reference(project, heads.get(0).file)), raw)) {
                return reference(project, heads.get(0).file);
            }
            throw new Failure(409, parent == null ? "Расписание с таким названием уже есть на Яндекс Диске." : CONFLICT);
        }
        return appendVersion(current, project, Collections.singletonList(parentId), raw);
    }

    private static List<Version> heads(List<Version> versions) {
        List<Version> heads = new ArrayList<>();
        for (Version version : versions) if (version.tip) heads.add(version);
        return heads;
    }

    private static List<String> restoreParents(List<Version> versions, String selected, JSONArray expected) throws JSONException, Failure {
        Set<String> seen = new HashSet<>();
        for (int i = 0; i < expected.length(); i++) seen.add(expected.getString(i));
        List<Version> tips = heads(versions);
        if (tips.isEmpty() || tips.size() > 9 || tips.size() != seen.size()
                || versions.stream().noneMatch(v -> v.file.equals(selected))) {
            throw new Failure(409, "Список облачных версий изменился или ветвей слишком много. Обновите список версий.");
        }
        List<String> parents = new ArrayList<>();
        for (Version tip : tips) {
            if (!seen.contains(tip.file)) throw new Failure(409, CONFLICT);
            parents.add(tip.id);
        }
        return parents;
    }

    List<String> restoreParents(JSONObject selected, JSONArray expected) throws Exception {
        JSONObject current = connectedAccount();
        checkOwner(selected, current);
        String project = projectName(selected.getString("name"));
        return restoreParents(versions(current, project), selected.getString("version"), expected);
    }

    JSONObject restore(JSONObject selected, JSONArray expected, byte[] raw) throws Exception {
        JSONObject current = connectedAccount();
        checkOwner(selected, current);
        String project = projectName(selected.getString("name"));
        List<String> parents = restoreParents(versions(current, project), selected.getString("version"), expected);
        return appendVersion(current, project, parents, raw);
    }

    private JSONObject appendVersion(JSONObject current, String project, List<String> parents, byte[] raw) throws Exception {
        String file = (parents.size() == 1 ? "v1." : "v2.") + random(16) + "." + String.join(".", parents) + ".parallel";
        String path = "app:/" + project + "/" + file;
        transfer(current, path, "PUT", raw);
        for (int i = 0; i < 6; i++) {
            try {
                JSONObject stored = metadata(current, path);
                verifyResource(stored, raw);
                if (resourceHash(stored).isEmpty() && !Arrays.equals(raw, transfer(current, path, "GET", null))) {
                    throw new Failure("Сохранённый файл не совпадает с отправленным на Яндекс Диск.");
                }
                JSONObject result = reference(project, file);
                try {
                    result.put("conflict", !latest(versions(current, project)).file.equals(file));
                } catch (Failure conflict) {
                    result.put("conflict", true);
                }
                return result;
            } catch (Failure error) {
                if (error.status != 404) throw error;
                Thread.sleep(500);
            }
        }
        throw new Failure("Диск не подтвердил запись. Перед повтором проверьте список версий.");
    }

    private static JSONObject metadata(JSONObject account, String path) throws Exception {
        return api(account, "GET", "", "path", path, "fields", "type,size,sha256");
    }

    private static String resourceHash(JSONObject item) {
        return item.isNull("sha256") ? "" : item.optString("sha256");
    }

    private static void verifyResource(JSONObject item, byte[] raw) throws Exception {
        long size = item.optLong("size", -1);
        String hash = resourceHash(item);
        if (!"file".equals(item.optString("type")) || size >= 0 && size != raw.length
                || !hash.isEmpty() && !hash.equalsIgnoreCase(hex(sha256(raw)))) {
            throw new Failure("Размер или контрольная сумма файла не совпадают с данными Яндекс Диска.");
        }
    }

    private static URI transferURI(URI base, String value, String method) throws Failure {
        URI address;
        try {
            address = new URI(value);
            if (base != null) address = base.resolve(address);
        } catch (URISyntaxException | IllegalArgumentException invalid) {
            address = null;
        }
        if (!YandexTransferPolicy.allows(address, method)) {
            String host = YandexTransferPolicy.hostName(address);
            throw new Failure("Яндекс Диск вернул недопустимую ссылку на файл"
                    + (host.isEmpty() ? "." : " (хост " + host + ")."));
        }
        return address;
    }

    private static byte[] transfer(JSONObject account, String path, String method, byte[] raw) throws Exception {
        boolean upload = "PUT".equals(method);
        JSONObject response = upload
                ? api(account, "GET", "/upload", "path", path, "overwrite", "false")
                : api(account, "GET", "/download", "path", path);
        String reportedMethod = response.optString("method");
        if (!reportedMethod.isEmpty() && !method.equalsIgnoreCase(reportedMethod))
            throw new Failure("Яндекс Диск вернул неверный способ передачи.");
        URI address = transferURI(null, response.optString("href"), method);
        for (int redirects = 0; redirects < 4; redirects++) {
            HttpsURLConnection connection = connect(address.toURL(), method, null, raw, "application/octet-stream");
            try {
                int status = connection.getResponseCode();
                if (YandexTransferPolicy.redirect(status, method)) {
                    String location = connection.getHeaderField("Location");
                    if (location == null || location.isEmpty()) throw new Failure("Ссылка на файл истекла.");
                    address = transferURI(address, location, method);
                    continue;
                }
                requireSuccess(status);
                if (upload) return new byte[0];
                try (InputStream input = connection.getInputStream()) { return read(input, MAX_FILE); }
            } finally { connection.disconnect(); }
        }
        throw new Failure("Слишком много перенаправлений при передаче файла.");
    }

    private static JSONObject api(JSONObject account, String method, String suffix, String... parameters) throws Exception {
        return json(API + suffix + "?" + query(parameters), method, token(account), null);
    }

    private static JSONObject json(String address, String method, String token, byte[] body) throws Exception {
        HttpsURLConnection connection = connect(new URL(address), method, token, body, "application/x-www-form-urlencoded");
        try {
            requireSuccess(connection.getResponseCode());
            try (InputStream input = connection.getInputStream()) {
                byte[] bytes = read(input, 4 * 1024 * 1024);
                return bytes.length == 0 ? new JSONObject() : new JSONObject(new String(bytes, StandardCharsets.UTF_8));
            }
        } finally { connection.disconnect(); }
    }

    private static HttpsURLConnection connect(URL url, String method, String token, byte[] body, String type) throws IOException {
        HttpsURLConnection connection = (HttpsURLConnection) url.openConnection();
        connection.setInstanceFollowRedirects(false);
        connection.setConnectTimeout(12000);
        connection.setReadTimeout(20000);
        connection.setRequestMethod(method);
        if (token != null) connection.setRequestProperty("Authorization", token);
        if (body != null) {
            connection.setDoOutput(true);
            connection.setRequestProperty("Content-Type", type);
            connection.setFixedLengthStreamingMode(body.length);
            try (OutputStream output = connection.getOutputStream()) { output.write(body); }
            catch(IOException failure){ connection.disconnect(); throw failure; }
        }
        return connection;
    }

    private static void requireSuccess(int status) throws Failure {
        if (status >= 200 && status < 300) return;
        if (status == 401) throw new Failure(status, "Яндекс ID запросил повторный вход.");
        if (status == 403) throw new Failure(status, "Яндекс запретил операцию. Проверьте разрешения OAuth.");
        throw new Failure(status, "Яндекс вернул ошибку HTTP " + status + ".");
    }

    private static byte[] read(InputStream input, int limit) throws IOException {
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        byte[] chunk = new byte[16384];
        int count;
        while ((count = input.read(chunk)) != -1) {
            if (output.size() + count > limit) throw new Failure("Файл превышает допустимый размер.");
            output.write(chunk, 0, count);
        }
        return output.toByteArray();
    }

    private static String query(String... parameters) throws UnsupportedEncodingException {
        StringJoiner query = new StringJoiner("&");
        for (int i = 0; i < parameters.length; i += 2) query.add(
                URLEncoder.encode(parameters[i], "UTF-8") + "=" + URLEncoder.encode(parameters[i + 1], "UTF-8"));
        return query.toString();
    }

    private static byte[] sha256(byte[] bytes) throws GeneralSecurityException {
        return MessageDigest.getInstance("SHA-256").digest(bytes);
    }

    private static String hex(byte[] data) {
        StringBuilder value = new StringBuilder(data.length * 2);
        for (byte b : data) value.append(String.format(Locale.ROOT, "%02x", b & 255));
        return value.toString();
    }

    private static String random(int size) {
        byte[] bytes = new byte[size];
        new SecureRandom().nextBytes(bytes);
        return base64(bytes);
    }

    private static String base64(byte[] bytes) {
        return Base64.encodeToString(bytes, Base64.NO_PADDING | Base64.NO_WRAP | Base64.URL_SAFE);
    }
}
