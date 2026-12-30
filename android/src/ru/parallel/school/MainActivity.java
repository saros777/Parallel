package ru.parallel.school;

import android.app.Activity;
import android.content.ClipData;
import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.UriPermission;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.Bundle;
import android.os.ParcelFileDescriptor;
import android.print.PrintManager;
import android.provider.OpenableColumns;
import android.util.AtomicFile;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.MimeTypeMap;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.DigestInputStream;
import java.security.DigestOutputStream;
import java.security.MessageDigest;
import java.util.*;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import java.util.zip.ZipOutputStream;

/** The timetable runs in a packaged WebView. Only the system picker can grant document access. */
public final class MainActivity extends Activity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final String SHARE = "ru.parallel.school.share";
    private static final int PICK = 83, MAX = 64 * 1024 * 1024;
    private static final int DOCUMENT_ACCESS = Intent.FLAG_GRANT_READ_URI_PERMISSION
            | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
    private static final ExecutorService STORAGE = Executors.newSingleThreadExecutor();
    private static final ExecutorService CLOUD = Executors.newSingleThreadExecutor();
    private static final String MANIFEST = "{\"format\":\"parallel-schedule\",\"version\":1}";
    private static final String CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
            + "font-src 'self' data:; img-src 'self' data: blob:; worker-src 'self' blob:; "
            + "connect-src 'self' blob: data:; frame-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
    private final Map<String, Transfer> transfers = new LinkedHashMap<>();
    private WebView web;
    private Request pending;
    private AtomicFile recovery;
    private YandexDrive drive;
    private volatile boolean destroyed;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        drive = new YandexDrive(this);
        recovery = new AtomicFile(new File(getFilesDir(), "working-copy"));
        web = new WebView(this);
        WebSettings settings = web.getSettings();
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setGeolocationEnabled(false);
        settings.setDomStorageEnabled(true);
        settings.setJavaScriptEnabled(true);
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return true; // No top-level navigation from links, documents or external intents.
            }

            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest r) {
                Uri u = r.getUrl();
                String path = u.getPath();
                if ("https".equals(u.getScheme()) && HOST.equals(u.getEncodedAuthority())
                        && "GET".equals(r.getMethod()) && path != null && (r.isForMainFrame()
                        ? "/index.html".equals(path)
                        : path.matches("/(fonts/)?[a-zA-Z0-9][a-zA-Z0-9._-]*\\.(js|css|woff2)"))) {
                    String type = path.endsWith(".js") ? "text/javascript" : path.endsWith(".css")
                            ? "text/css" : path.endsWith(".woff2") ? "font/woff2" : "text/html";
                    Map<String, String> headers = new HashMap<>();
                    headers.put("Content-Security-Policy", CSP);
                    headers.put("X-Content-Type-Options", "nosniff");
                    headers.put("Cache-Control", "no-store");
                    try {
                        return new WebResourceResponse(type, type.startsWith("text/") ? "UTF-8" : null,
                                200, "OK", headers, getAssets().open(path.substring(1)));
                    } catch (IOException ignored) { }
                }
                return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found",
                        Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
            }
        });
        web.addJavascriptInterface(new Bridge(), "ParallelAndroid");
        setContentView(web);
        web.loadUrl("https://" + HOST + "/index.html");
        STORAGE.execute(() -> expireShares(getApplicationContext()));
    }

    @Override protected void onResume() {
        super.onResume();
        if (web != null) web.evaluateJavascript("document.dispatchEvent(new Event('parallel:foreground'))", null);
    }

    @Override public void onBackPressed() {
        web.evaluateJavascript("if (window.parallelAndroidBack) window.parallelAndroidBack();"
                + "else ParallelAndroid.request('back','exit','','')", null);
    }

    @Override protected void onDestroy() {
        destroyed = true;
        synchronized (transfers) { transfers.clear(); }
        web.removeJavascriptInterface("ParallelAndroid");
        web.stopLoading();
        web.destroy();
        super.onDestroy();
    }

    private static JSONObject object(Object... values) {
        JSONObject result = new JSONObject();
        try {
            for (int i = 0; i < values.length; i += 2) result.put((String) values[i], values[i + 1]);
            return result;
        } catch (JSONException e) { throw new IllegalArgumentException(e); }
    }

    private void result(String id, JSONObject data) {
        runOnUiThread(() -> {
            if (!destroyed) web.evaluateJavascript("window.parallelAndroidResult("
                    + JSONObject.quote(id) + "," + data + ")", null);
        });
    }

    private void error(String id, String detail) {
        result(id, object("ok", false, "error", detail));
    }

    private static String cleanName(String value) {
        String name = value == null ? "" : value.replaceAll("[\\p{Cntrl}\\p{Cf}/\\\\:*?\"<>|]", "_").trim();
        if (name.isEmpty() || name.startsWith(".") || name.length() > 180) return "Расписание";
        return name;
    }

    private static String mime(String name) {
        String ext = name.substring(name.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
        if (ext.equals("parallel")) return "application/x-parallel-schedule";
        String type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
        return type == null ? "application/octet-stream" : type;
    }

    private static final class Request {
        final String id, action, name, payload;
        int grantFlags;
        Request(String id, String action, String name, String payload) {
            this.id = id;
            this.action = action;
            this.payload = payload;
            String file = cleanName(name);
            this.name = ("save".equals(action) || "save-copy".equals(action)) && !file.toLowerCase(Locale.ROOT).endsWith(".parallel")
                    ? file + ".parallel" : file;
        }
    }

    public final class Bridge {
        @JavascriptInterface public void request(String id, String action, String name, String payload) {
            if (destroyed || id == null || action == null || payload == null) return;
            Request r = new Request(id, action, name, payload);
            if (action.startsWith("drive-")) {
                CLOUD.execute(() -> driveRequest(r));
                return;
            }
            switch (action) {
                case "load":
                case "persist":
                case "share":
                case "save-current":
                    STORAGE.execute(() -> process(r, null));
                    return;
                default:
                    runOnUiThread(() -> launch(r));
            }
        }

        @JavascriptInterface public String read(String token, int offset) {
            synchronized (transfers) {
                Transfer data = transfers.get(token);
                return data == null ? "" : data.parts.getOrDefault(offset, "");
            }
        }

        @JavascriptInterface public void release(String token) {
            synchronized (transfers) { transfers.remove(token); }
        }
    }

    private void launch(Request r) {
        if (destroyed) return;
        try {
            switch (r.action) {
                case "exit":
                    finish();
                    return;
                case "print":
                    PrintManager printer = (PrintManager) getSystemService(PRINT_SERVICE);
                    printer.print(r.name, web.createPrintDocumentAdapter(r.name), null);
                    result(r.id, object("ok", true));
                    return;
                case "open":
                case "save":
                case "save-copy":
                case "save-to-existing":
                case "export":
                    if (pending != null) {
                        error(r.id, "Завершите предыдущий выбор файла.");
                        return;
                    }
                    boolean open = r.action.equals("open") || r.action.equals("save-to-existing");
                    Intent pick = new Intent(open ? Intent.ACTION_OPEN_DOCUMENT : Intent.ACTION_CREATE_DOCUMENT);
                    pick.addCategory(Intent.CATEGORY_OPENABLE);
                    pick.setType(open ? "*/*" : mime(r.name));
                    if (!open) pick.putExtra(Intent.EXTRA_TITLE, r.name);
                    if (open || r.action.equals("save")) {
                        pick.addFlags(DOCUMENT_ACCESS | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
                    }
                    startActivityForResult(pick, PICK);
                    pending = r;
                    return;
                default:
                    error(r.id, "Команда недоступна.");
            }
        } catch (RuntimeException e) {
            error(r.id, "Не удалось открыть системное окно Android.");
        }
    }

    @Override protected void onActivityResult(int code, int status, Intent data) {
        super.onActivityResult(code, status, data);
        if (code != PICK || pending == null) return;
        Request r = pending;
        pending = null;
        Uri uri = data == null ? null : data.getData();
        if (status != RESULT_OK || uri == null) {
            result(r.id, object("ok", false, "cancelled", true));
        } else if (!"content".equals(uri.getScheme()) || SHARE.equals(uri.getAuthority())) {
            error(r.id, "Выберите документ через системное окно «Файлы».");
        } else {
            r.grantFlags = data.getFlags() & DOCUMENT_ACCESS;
            STORAGE.execute(() -> process(r, uri));
        }
    }

    private String displayName(Uri uri, String fallback) {
        try (Cursor c = getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst() && !c.isNull(0)) return cleanName(c.getString(0));
        } catch (RuntimeException ignored) { }
        return fallback;
    }

    private void driveRequest(Request r) {
        try {
            switch (r.action) {
                case "drive-status":
                    result(r.id, drive.status());
                    return;
                case "drive-login":
                    drive.signIn(new JSONObject(r.payload), address -> runOnUiThread(() -> {
                        try {
                            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(address)).addCategory(Intent.CATEGORY_BROWSABLE));
                        } catch (RuntimeException unavailable) {
                            CLOUD.execute(drive::signOut);
                            error(r.id, "Не удалось открыть браузер для входа в Яндекс ID.");
                            return;
                        }
                        result(r.id, object("ok", true));
                    }), CLOUD);
                    return;
                case "drive-logout":
                    drive.signOut();
                    break;
                case "drive-projects":
                    result(r.id, object("ok", true, "items", drive.projects()));
                    return;
                case "drive-versions":
                    result(r.id, object("ok", true, "items", drive.versions(r.payload)));
                    return;
                case "drive-latest": {
                    JSONObject args = new JSONObject(r.payload);
                    result(r.id, object("ok", true, "ref", drive.newest(args.optJSONObject("ref"), args.optBoolean("atLaunch"))));
                    return;
                }
                case "drive-open": {
                    JSONObject choice = new JSONObject(r.payload);
                    String version = choice.optString("version");
                    JSONObject ref = drive.reference(choice.getString("name"), version);
                    if (version.isEmpty()) ref = drive.newest(ref, false);
                    if (ref == null) throw new YandexDrive.Failure("У расписания нет сохранённых версий.");
                    byte[] raw = drive.download(ref);
                    deliver(r.id, ref.getString("name") + ".parallel", readProject(new ByteArrayInputStream(raw)), ref);
                    return;
                }
                case "drive-restore": {
                    JSONObject choice = new JSONObject(r.payload);
                    JSONObject ref = drive.reference(choice.getString("name"), choice.getString("version"));
                    org.json.JSONArray expected = choice.getJSONArray("heads");
                    drive.restoreParents(ref, expected);
                    byte[] raw = drive.download(ref);
                    Transfer state = readProject(new ByteArrayInputStream(raw));
                    JSONObject restored = drive.restore(ref, expected, raw);
                    deliver(r.id, ref.getString("name") + ".parallel", state, restored);
                    return;
                }
                case "drive-save": {
                    JSONObject args = new JSONObject(r.payload);
                    String state = args.getString("state");
                    verifySize(state);
                    ByteArrayOutputStream raw = new ByteArrayOutputStream();
                    writeProject(raw, state);
                    JSONObject ref = drive.save(args.getString("name"), args.optJSONObject("ref"), raw.toByteArray());
                    result(r.id, object("ok", true, "ref", ref));
                    return;
                }
                default:
                    error(r.id, "Команда Яндекс Диска недоступна.");
                    return;
            }
            result(r.id, object("ok", true));
        } catch (YandexDrive.Failure failure) {
            result(r.id, object("ok", false, "error", failure.getMessage(), "cloudConflict", failure.status == 409));
        } catch (Problem failure) {
            error(r.id, failure.getMessage());
        } catch (Exception failure) {
            error(r.id, "Не удалось завершить операцию с Яндекс Диском. Проверьте сеть и попробуйте снова.");
        }
    }

    private void process(Request r, Uri uri) {
        try {
            switch (r.action) {
                case "load":
                    // openRead also restores a pending AtomicFile backup after an interrupted write.
                    try (DataInputStream in = new DataInputStream(new BufferedInputStream(recovery.openRead()))) {
                        deliver(r.id, in.readUTF(), new Transfer(in, MAX));
                    } catch (FileNotFoundException missing) {
                        if (recovery.getBaseFile().exists()) throw missing;
                        result(r.id, object("ok", true));
                    }
                    break;
                case "persist":
                    verifySize(r.payload);
                    FileOutputStream out = recovery.startWrite();
                    try {
                        DataOutputStream file = new DataOutputStream(new BufferedOutputStream(out));
                        file.writeUTF(r.name);
                        writeText(file, r.payload);
                        recovery.finishWrite(out);
                    } catch (Exception e) {
                        recovery.failWrite(out);
                        throw e;
                    }
                    result(r.id, object("ok", true, "name", r.name));
                    break;
                case "open":
                    openDocument(r, uri);
                    break;
                case "save":
                case "save-copy":
                case "save-current":
                case "save-to-existing":
                    saveDocument(r, uri);
                    break;
                case "export":
                    try (OutputStream raw = getContentResolver().openOutputStream(uri, "wt")) {
                        if (raw == null) throw new IOException();
                        BufferedOutputStream file = new BufferedOutputStream(raw);
                        writeBinary(file, r.payload);
                        file.flush();
                    }
                    result(r.id, object("ok", true, "name", displayName(uri, r.name)));
                    break;
                case "share":
                    share(r);
                    break;
            }
        } catch (Problem problem) {
            error(r.id, problem.getMessage());
        } catch (Exception failure) {
            String detail = r.action.equals("open") || r.action.equals("load")
                    ? "Не удалось прочитать расписание. Проверьте формат файла и доступ к нему."
                    : "Не удалось записать файл. Проверьте доступ и свободное место на телефоне.";
            error(r.id, detail);
        }
    }

    private static boolean parallelName(String name) {
        return name.toLowerCase(Locale.ROOT).endsWith(".parallel");
    }

    private boolean hasDocumentAccess(Uri uri) {
        if (!"content".equals(uri.getScheme()) || SHARE.equals(uri.getAuthority())) return false;
        for (UriPermission permission : getContentResolver().getPersistedUriPermissions()) {
            if (uri.equals(permission.getUri()) && permission.isReadPermission() && permission.isWritePermission()) {
                return true;
            }
        }
        return false;
    }

    private boolean retainDocument(Request r, Uri uri) {
        if (r.grantFlags == DOCUMENT_ACCESS) {
            try {
                getContentResolver().takePersistableUriPermission(uri, DOCUMENT_ACCESS);
            } catch (SecurityException ignored) { }
        }
        return hasDocumentAccess(uri);
    }

    private void openDocument(Request r, Uri uri) throws Exception {
        String name = displayName(uri, "Расписание.parallel");
        boolean parallel = parallelName(name);
        boolean writable = parallel && (r.grantFlags == DOCUMENT_ACCESS || hasDocumentAccess(uri));
        try (InputStream in = getContentResolver().openInputStream(uri)) {
            if (in == null) throw new IOException();
            if (!writable) {
                deliver(r.id, name, readProject(in), null, parallel ? object("readOnly", true) : null);
                return;
            }
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            try (DigestInputStream scan = new DigestInputStream(new Limited(in, MAX), digest)) {
                // Keep the stream open until the entire archive, including its ZIP directory, is hashed.
                Transfer state = readProject(new FilterInputStream(scan) {
                    @Override public void close() { }
                });
                copyBytes(scan, null);
                JSONObject source = retainDocument(r, uri)
                        ? localBinding(uri, digest) : object("readOnly", true);
                deliver(r.id, name, state, null, source);
            }
        }
    }

    private void saveDocument(Request r, Uri uri) throws Exception {
        boolean current = r.action.equals("save-current");
        boolean pickedExisting = r.action.equals("save-to-existing");
        boolean replace = current || pickedExisting;
        String state = r.payload;
        String expectedHash = "";
        if (current) {
            JSONObject input = new JSONObject(r.payload);
            JSONObject source = input.getJSONObject("source");
            uri = Uri.parse(source.getString("uri"));
            expectedHash = source.getString("sha256");
            state = input.getJSONObject("state").toString();
        }
        if (replace) {
            if (!parallelName(displayName(uri, ""))) throw new Problem("Выберите существующий файл .parallel.");
            if (!(current ? hasDocumentAccess(uri) : retainDocument(r, uri))) {
                throw new Problem("Android не разрешает обновить этот файл. Выберите доступный файл или сохраните копию.");
            }
        }
        verifySize(state);
        File prepared = File.createTempFile("schedule-", ".parallel", getCacheDir());
        File backup = null;
        try {
            MessageDigest written = MessageDigest.getInstance("SHA-256");
            try (OutputStream out = new DigestOutputStream(
                    new BufferedOutputStream(new FileOutputStream(prepared)), written)) {
                writeProject(out, state);
            }
            if (prepared.length() > MAX) throw new Problem("Размер файла расписания превышает 64 МБ.");
            if (replace) {
                backup = File.createTempFile("original-", ".parallel", getCacheDir());
                MessageDigest original = MessageDigest.getInstance("SHA-256");
                try (InputStream raw = getContentResolver().openInputStream(uri);
                     OutputStream out = new BufferedOutputStream(new FileOutputStream(backup))) {
                    if (raw == null) throw new IOException();
                    copyBytes(new DigestInputStream(new Limited(raw, MAX), original), out);
                }
                if (current && !expectedHash.equals(digestString(original))) {
                    throw new Problem("Файл изменился вне «Параллели». Откройте актуальный файл или сохраните отдельную копию.");
                }
                if (pickedExisting) {
                    try (BufferedInputStream in = new BufferedInputStream(new FileInputStream(backup))) {
                        in.mark(2);
                        if (in.read() != 'P' || in.read() != 'K') throw new Problem("Выберите существующий файл .parallel.");
                        in.reset();
                        readProject(in);
                    }
                }
            }
            try {
                writeDocument(uri, prepared);
            } catch (IOException | RuntimeException failure) {
                if (backup != null) {
                    try {
                        writeDocument(uri, backup);
                    } catch (IOException | RuntimeException restoreFailure) {
                        throw new Problem("Не удалось обновить или восстановить выбранный файл. Рабочая копия осталась в «Параллели».");
                    }
                }
                throw failure;
            }
            JSONObject source = null;
            if (replace || r.action.equals("save")) {
                source = replace || retainDocument(r, uri) ? localBinding(uri, written) : object("readOnly", true);
            }
            result(r.id, object("ok", true, "name", displayName(uri, r.name), "local", source));
        } finally {
            if (backup != null) backup.delete();
            prepared.delete();
        }
    }

    private void writeDocument(Uri uri, File file) throws IOException {
        try (InputStream in = new BufferedInputStream(new FileInputStream(file));
             OutputStream out = getContentResolver().openOutputStream(uri, "wt")) {
            if (out == null) throw new IOException();
            copyBytes(in, out);
        }
    }

    private static void copyBytes(InputStream in, OutputStream out) throws IOException {
        byte[] buffer = new byte[32768];
        int n;
        while ((n = in.read(buffer)) != -1) {
            if (out != null) out.write(buffer, 0, n);
        }
    }

    private static String digestString(MessageDigest digest) {
        return Base64.encodeToString(digest.digest(), Base64.NO_WRAP);
    }

    private static JSONObject localBinding(Uri uri, MessageDigest digest) {
        return object("uri", uri.toString(), "sha256", digestString(digest));
    }

    private static final class Problem extends IOException {
        Problem(String message) { super(message); }
    }

    /** Enforce the desktop format limits on compressed and decompressed data independently. */
    private static final class Limited extends FilterInputStream {
        int remaining;
        Limited(InputStream source, int limit) { super(source); remaining = limit; }
        private void count(int n) throws IOException {
            if (n > 0 && (remaining -= n) < 0) throw new Problem("Размер данных превышает допустимый предел.");
        }
        @Override public int read() throws IOException {
            int value = super.read();
            if (value != -1) count(1);
            return value;
        }
        @Override public int read(byte[] b, int off, int len) throws IOException {
            int n = super.read(b, off, Math.min(len, remaining + 1));
            count(n);
            return n;
        }
    }

    // String offsets match JS UTF-16 lengths. Avoid a multi-megabyte evaluateJavascript() call.
    private static final class Transfer {
        final Map<Integer, String> parts = new HashMap<>();
        int length;
        Transfer(InputStream source, int limit) throws IOException {
            Reader reader = new InputStreamReader(new Limited(source, limit), StandardCharsets.UTF_8.newDecoder());
            char[] buffer = new char[32768];
            int n;
            while ((n = reader.read(buffer, 0, buffer.length - 1)) != -1) {
                if (n == 0) continue;
                if (Character.isHighSurrogate(buffer[n - 1])) {
                    int low = reader.read();
                    if (low == -1 || !Character.isLowSurrogate((char) low)) throw new IOException();
                    buffer[n++] = (char) low;
                }
                parts.put(length, new String(buffer, 0, n));
                length += n;
            }
            if (length == 0) throw new Problem("Выбран пустой файл.");
        }
    }

    private void deliver(String id, String name, Transfer data) { deliver(id, name, data, null); }

    private void deliver(String id, String name, Transfer data, JSONObject ref) {
        deliver(id, name, data, ref, null);
    }

    private void deliver(String id, String name, Transfer data, JSONObject ref, JSONObject local) {
        String token = UUID.randomUUID().toString();
        synchronized (transfers) {
            if (destroyed) return;
            while (transfers.size() >= 2) transfers.remove(transfers.keySet().iterator().next());
            transfers.put(token, data);
        }
        result(id, object("ok", true, "name", name, "token", token, "length", data.length, "ref", ref, "local", local));
    }

    private static Transfer readProject(InputStream raw) throws IOException, JSONException {
        BufferedInputStream input = new BufferedInputStream(new Limited(raw, MAX));
        input.mark(2);
        boolean zipped = input.read() == 'P' && input.read() == 'K';
        input.reset();
        if (!zipped) return new Transfer(input, MAX);
        Transfer state = null;
        boolean manifest = false;
        try (ZipInputStream zip = new ZipInputStream(input)) {
            ZipEntry entry;
            while ((entry = zip.getNextEntry()) != null) {
                if ("manifest.json".equals(entry.getName()) && !manifest) {
                    StringBuilder string = new StringBuilder();
                    Reader reader = new InputStreamReader(new Limited(zip, 4096), StandardCharsets.UTF_8);
                    int c;
                    while ((c = reader.read()) != -1) string.append((char) c);
                    JSONObject meta = new JSONObject(string.toString());
                    if (!"parallel-schedule".equals(meta.optString("format")) || meta.optInt("version") != 1)
                        throw new Problem("Неподдерживаемая версия файла расписания.");
                    manifest = true;
                } else if ("state.json".equals(entry.getName()) && state == null) {
                    state = new Transfer(zip, MAX);
                } else {
                    throw new Problem("Неверный состав файла расписания.");
                }
            }
        }
        if (!manifest || state == null) throw new Problem("В файле отсутствуют данные расписания.");
        return state;
    }

    private static void verifySize(String state) throws Problem {
        if (state.isEmpty()) throw new Problem("Нет данных для сохранения.");
        if (state.length() <= MAX / 3) return;
        int size = 0;
        for (int i = 0; i < state.length(); i++) {
            char c = state.charAt(i);
            size += c < 128 ? 1 : c < 2048 || Character.isSurrogate(c) ? 2 : 3;
            if (size > MAX) throw new Problem("Данные расписания превышают 64 МБ.");
        }
    }

    private static void writeProject(OutputStream out, String state) throws IOException {
        try (ZipOutputStream zip = new ZipOutputStream(out)) {
            ZipEntry manifest = new ZipEntry("manifest.json");
            manifest.setTime(946684800000L);
            zip.putNextEntry(manifest);
            writeText(zip, MANIFEST);
            zip.closeEntry();
            ZipEntry project = new ZipEntry("state.json");
            project.setTime(946684800000L);
            zip.putNextEntry(project);
            writeText(zip, state);
            zip.closeEntry();
        }
    }

    private static void writeText(OutputStream out, String text) throws IOException {
        Writer writer = new OutputStreamWriter(out, StandardCharsets.UTF_8);
        writer.write(text);
        writer.flush();
    }

    private static void writeBinary(OutputStream out, String base64) throws IOException {
        if (base64.isEmpty() || base64.length() > (MAX + 2) / 3 * 4) throw new Problem("Проверьте размер файла.");
        for (int i = 0; i < base64.length(); i += 32768)
            out.write(Base64.decode(base64.substring(i, Math.min(i + 32768, base64.length())), Base64.NO_WRAP));
    }

    private void share(Request r) throws IOException {
        File directory = new File(getCacheDir(), UUID.randomUUID().toString());
        if (!directory.mkdir()) throw new IOException();
        File file = new File(directory, r.name);
        try (OutputStream target = new BufferedOutputStream(new FileOutputStream(file))) {
            writeBinary(target, r.payload);
        }
        Uri uri = new Uri.Builder().scheme("content").authority(SHARE)
                .appendPath(directory.getName()).appendPath(file.getName()).build();
        runOnUiThread(() -> {
            if (destroyed) return;
            try {
                Intent send = new Intent(Intent.ACTION_SEND).setType(mime(r.name))
                        .putExtra(Intent.EXTRA_STREAM, uri)
                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                send.setClipData(ClipData.newRawUri(r.name, uri));
                startActivity(Intent.createChooser(send, "Поделиться"));
                result(r.id, object("ok", true));
            } catch (RuntimeException e) {
                error(r.id, "Не удалось открыть меню «Поделиться».");
            }
        });
    }

    private static void expireShares(Context context) {
        File[] dirs = context.getCacheDir().listFiles();
        if (dirs == null) return;
        long yesterday = System.currentTimeMillis() - 86400000L;
        for (File dir : dirs) {
            if (!dir.getName().matches("[0-9a-f-]{36}") || dir.lastModified() >= yesterday) continue;
            File[] files = dir.listFiles();
            if (files != null) for (File file : files) file.delete();
            dir.delete();
        }
    }

    /** The receiver only gets read access to the randomly named share directory's one file. */
    public static final class ShareProvider extends ContentProvider {
        @Override public boolean onCreate() { return true; }

        private File find(Uri uri) {
            List<String> parts = uri.getPathSegments();
            if (!SHARE.equals(uri.getAuthority()) || parts.size() != 2 || !parts.get(0).matches("[0-9a-f-]{36}")
                    || !parts.get(1).equals(cleanName(parts.get(1)))) return null;
            File file = new File(new File(getContext().getCacheDir(), parts.get(0)), parts.get(1));
            return file.isFile() ? file : null;
        }

        @Override public String getType(Uri uri) {
            File f = find(uri);
            return f == null ? null : mime(f.getName());
        }

        @Override public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
            File f = find(uri);
            if (f == null || !"r".equals(mode)) throw new FileNotFoundException();
            return ParcelFileDescriptor.open(f, ParcelFileDescriptor.MODE_READ_ONLY);
        }

        @Override public Cursor query(Uri uri, String[] projection, String filter, String[] args, String sort) {
            File file = find(uri);
            if (file == null) return null;
            String[] columns = projection == null ? new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE} : projection;
            MatrixCursor cursor = new MatrixCursor(columns, 1);
            MatrixCursor.RowBuilder row = cursor.newRow();
            for (String column : columns) {
                if (OpenableColumns.DISPLAY_NAME.equals(column)) row.add(file.getName());
                else if (OpenableColumns.SIZE.equals(column)) row.add(file.length());
                else row.add(null);
            }
            return cursor;
        }

        @Override public Uri insert(Uri uri, ContentValues values) { throw new UnsupportedOperationException(); }
        @Override public int delete(Uri uri, String filter, String[] args) { throw new UnsupportedOperationException(); }
        @Override public int update(Uri uri, ContentValues values, String filter, String[] args) { throw new UnsupportedOperationException(); }
    }
}
