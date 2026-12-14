package br.com.gestaoculturalpro.gcpfluidphoto;

import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.AssetManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.LocaleList;
import android.util.Base64;
import android.util.Log;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceResponse;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * A ponte entre a página e o Android. A página chama {@code GCPAndroid.call(id, nome, args)}
 * e recebe a resposta em {@code window.__gcpReply(id, ok, json)}; os bytes grandes vão em
 * partes ({@code blobBegin}/{@code blobChunk}) e voltam por endereços locais
 * ({@code /__fs/read} e {@code /__fs/mem}), sem passar por textos gigantes.
 */
public final class Bridge {
    private static final String TAG = "GCPFluid";
    private final MainActivity act;
    final Files files;
    final Keys keys;
    final Ai ai;
    final Updates updates;
    final Net net;
    final Thumbs thumbs;
    private final ExecutorService io = Executors.newFixedThreadPool(4);
    private final Map<String, ByteArrayOutputStream> blobs = new ConcurrentHashMap<>();
    private final Map<String, byte[]> mem = new ConcurrentHashMap<>();
    private final Map<String, String> memType = new ConcurrentHashMap<>();
    private static final Object DEFER = new Object();

    Bridge(MainActivity act) {
        this.act = act;
        this.files = new Files(act);
        this.keys = new Keys(act);
        this.ai = new Ai(keys);
        this.updates = new Updates(act);
        this.net = new Net(act);
        this.thumbs = new Thumbs(act, files);
    }

    static String version(Context c) {
        try { return c.getPackageManager().getPackageInfo(c.getPackageName(), 0).versionName; }
        catch (PackageManager.NameNotFoundException e) { return "0.0.0"; }
    }

    void background(Runnable r) { io.execute(r); }

    /** Retoma a atualização depois que o usuário permite instalar apps por este app. */
    void continueUpdate(final int id) {
        io.execute(() -> {
            try {
                reply(id, true, updates.install(this));
            } catch (Throwable e) {
                Log.w(TAG, "falha na atualização", e);
                reply(id, false, e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage());
            }
        });
    }

    void replyUpdateDenied(int id) {
        try {
            reply(id, true, new JSONObject().put("ok", false).put("error", "permission"));
        } catch (JSONException e) {
            reply(id, false, "permission");
        }
    }

    void shutdown() { io.shutdownNow(); ai.abort(); }

    // ---------- canal da página ----------
    @JavascriptInterface
    public void call(final int id, final String name, final String args) {
        io.execute(() -> {
            try {
                JSONArray a = new JSONArray(args == null || args.isEmpty() ? "[]" : args);
                Object r = dispatch(id, name, a);
                if (r != DEFER) reply(id, true, r);
            } catch (Throwable e) {
                Log.w(TAG, "falha em " + name, e);
                reply(id, false, e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage());
            }
        });
    }

    @JavascriptInterface
    public String blobBegin() {
        String id = UUID.randomUUID().toString();
        blobs.put(id, new ByteArrayOutputStream());
        return id;
    }

    @JavascriptInterface
    public void blobChunk(String id, String b64) {
        ByteArrayOutputStream out = blobs.get(id);
        if (out == null) return;
        byte[] part = Base64.decode(b64, Base64.NO_WRAP);
        out.write(part, 0, part.length);
    }

    void reply(int id, boolean ok, Object value) {
        String json;
        try {
            json = new JSONObject().put("v", value == null ? JSONObject.NULL : value).toString();
        } catch (JSONException e) {
            json = "{\"v\":null}";
        }
        String js = "window.__gcpReply&&window.__gcpReply(" + id + "," + ok + "," + JSONObject.quote(json) + ")";
        act.runOnUiThread(() -> { if (act.web != null) act.web.evaluateJavascript(js, null); });
    }

    void emit(String event, Object data) {
        String json;
        try { json = new JSONObject().put("v", data == null ? JSONObject.NULL : data).toString(); }
        catch (JSONException e) { return; }
        String js = "window.__gcpEvent&&window.__gcpEvent(" + JSONObject.quote(event) + "," + JSONObject.quote(json) + ")";
        act.runOnUiThread(() -> { if (act.web != null) act.web.evaluateJavascript(js, null); });
    }

    /** Bytes vindos da página: {"__blob": id} (enviados em partes) ou {"__b64": "..."}. */
    byte[] bytesOf(Object v) {
        if (v instanceof JSONObject) {
            JSONObject o = (JSONObject) v;
            if (o.has("__blob")) {
                ByteArrayOutputStream out = blobs.remove(o.optString("__blob"));
                return out == null ? new byte[0] : out.toByteArray();
            }
            if (o.has("__b64")) return Base64.decode(o.optString("__b64"), Base64.NO_WRAP);
        }
        if (v instanceof String) return ((String) v).getBytes(StandardCharsets.UTF_8);
        return null;
    }

    /** Capas e imagens públicas (https), sem depender de CORS do site. */
    private JSONObject fetchBytes(String url) throws JSONException {
        java.net.HttpURLConnection c = null;
        try {
            if (!url.startsWith("https://")) throw new IOException("https only");
            c = (java.net.HttpURLConnection) new java.net.URL(url).openConnection();
            c.setConnectTimeout(15000);
            c.setReadTimeout(30000);
            c.setInstanceFollowRedirects(true);
            c.setRequestProperty("User-Agent", "GCP-Fluid-Midia");
            int status = c.getResponseCode();
            boolean ok = status >= 200 && status < 300;
            JSONObject r = new JSONObject().put("ok", ok).put("status", status);
            if (ok) try (InputStream in = c.getInputStream()) {
                r.put("bytes", memOf(Files.readAll(in, 25L * 1024 * 1024), c.getContentType()));
            }
            return r;
        } catch (Exception e) {
            return new JSONObject().put("ok", false).put("error", String.valueOf(e.getMessage()));
        } finally {
            if (c != null) c.disconnect();
        }
    }

    /** Bytes para a página: guardados na memória e lidos por /__fs/mem (uma vez). */
    JSONObject memOf(byte[] data, String type) throws JSONException {
        String id = UUID.randomUUID().toString();
        mem.put(id, data);
        memType.put(id, type == null ? "application/octet-stream" : type);
        return new JSONObject().put("__mem", id);
    }

    // ---------- endereços locais ----------
    WebResourceResponse serve(Uri u) { return serve(u, null); }

    WebResourceResponse serve(Uri u, Map<String, String> reqHeaders) {
        if (u == null || !MainActivity.HOST.equals(u.getHost())) return null;
        String path = u.getPath() == null ? "/" : u.getPath();
        Map<String, String> headers = new HashMap<>();
        headers.put("Cache-Control", "no-store");
        headers.put("Access-Control-Allow-Origin", MainActivity.ORIGIN);
        try {
            if (path.equals("/__fs/read")) {
                String p = u.getQueryParameter("p");
                String range = null;
                if (reqHeaders != null) {
                    for (Map.Entry<String, String> en : reqHeaders.entrySet()) {
                        if ("range".equalsIgnoreCase(en.getKey())) { range = en.getValue(); break; }
                    }
                }
                String type = files.typeOf(p);
                long total = files.sizeOf(p);
                if (total < 0 && !Files.isContent(p)) return notFound(headers);
                if (range != null && range.startsWith("bytes=") && total > 0) {
                    String spec = range.substring(6).trim();
                    int comma = spec.indexOf(',');
                    if (comma >= 0) spec = spec.substring(0, comma).trim();
                    int dash = spec.indexOf('-');
                    long start, end;
                    try {
                        if (dash == 0) { // sufixo: os últimos N bytes
                            long n = Long.parseLong(spec.substring(1));
                            start = Math.max(0, total - n);
                            end = total - 1;
                        } else {
                            start = dash > 0 ? Long.parseLong(spec.substring(0, dash)) : 0;
                            end = (dash >= 0 && dash + 1 < spec.length()) ? Math.min(total - 1, Long.parseLong(spec.substring(dash + 1))) : total - 1;
                        }
                    } catch (NumberFormatException nfe) {
                        start = 0;
                        end = total - 1;
                    }
                    if (start < 0 || start > end || start >= total) {
                        headers.put("Content-Range", "bytes */" + total);
                        return new WebResourceResponse("text/plain", "utf-8", 416, "Range Not Satisfiable", headers, new ByteArrayInputStream(new byte[0]));
                    }
                    final long len = end - start + 1;
                    final InputStream baseIn = files.openAt(p, start);
                    InputStream bounded = new InputStream() {
                        long rem = len;
                        @Override public int read() throws IOException { if (rem <= 0) return -1; int b = baseIn.read(); if (b >= 0) rem--; return b; }
                        @Override public int read(byte[] b, int off, int l) throws IOException {
                            if (rem <= 0) return -1;
                            int n = baseIn.read(b, off, (int) Math.min(l, rem));
                            if (n > 0) rem -= n;
                            return n;
                        }
                        @Override public void close() throws IOException { baseIn.close(); }
                    };
                    headers.put("Accept-Ranges", "bytes");
                    headers.put("Content-Range", "bytes " + start + "-" + end + "/" + total);
                    headers.put("Content-Length", String.valueOf(len));
                    return new WebResourceResponse(type, null, 206, "Partial Content", headers, bounded);
                }
                if (total > 0) {
                    headers.put("Accept-Ranges", "bytes");
                    headers.put("Content-Length", String.valueOf(total));
                }
                InputStream in = files.open(p);
                return new WebResourceResponse(type, null, 200, "OK", headers, in);
            }
            if (path.equals("/__fs/thumb")) {
                String p = u.getQueryParameter("p");
                int size = 360;
                try { String ss = u.getQueryParameter("s"); if (ss != null) size = Math.max(64, Math.min(1600, Integer.parseInt(ss))); } catch (Exception ignored) { }
                Map<String, String> info = new HashMap<>();
                byte[] jpg;
                try { jpg = thumbs.make(p, size, info); }
                catch (Throwable e) { return notFound(headers); }
                headers.putAll(info);
                headers.put("Access-Control-Expose-Headers", "X-Duration, X-Width, X-Height");
                headers.put("Cache-Control", "max-age=600");
                return new WebResourceResponse("image/jpeg", null, 200, "OK", headers, new ByteArrayInputStream(jpg));
            }
            if (path.equals("/__fs/head")) {
                String p = u.getQueryParameter("p");
                int max = 131072;
                try { String ms = u.getQueryParameter("n"); if (ms != null) max = Math.max(1024, Math.min(2 * 1024 * 1024, Integer.parseInt(ms))); } catch (Exception ignored) { }
                try (InputStream in = files.open(p)) {
                    ByteArrayOutputStream out = new ByteArrayOutputStream();
                    byte[] buf = new byte[16384];
                    int left = max;
                    while (left > 0) {
                        int n = in.read(buf, 0, Math.min(buf.length, left));
                        if (n <= 0) break;
                        out.write(buf, 0, n);
                        left -= n;
                    }
                    return new WebResourceResponse("application/octet-stream", null, 200, "OK", headers, new ByteArrayInputStream(out.toByteArray()));
                }
            }
            if (path.equals("/__fs/mem")) {
                String id = u.getQueryParameter("id");
                byte[] data = id == null ? null : mem.remove(id);
                String type = id == null ? null : memType.remove(id);
                if (data == null) return notFound(headers);
                return new WebResourceResponse(type, null, 200, "OK", headers, new ByteArrayInputStream(data));
            }
            if (path.startsWith("/app/")) {
                String rel = path.substring(5);
                if (rel.isEmpty() || rel.contains("..")) return notFound(headers);
                AssetManager am = act.getAssets();
                InputStream in = am.open("www/" + rel, AssetManager.ACCESS_STREAMING);
                String type = Files.mimeOf(rel);
                return new WebResourceResponse(type, type.startsWith("text/") || type.endsWith("javascript") || type.endsWith("json") ? "utf-8" : null, 200, "OK", headers, in);
            }
        } catch (Exception e) {
            return notFound(headers);
        }
        return notFound(headers);
    }

    private static WebResourceResponse notFound(Map<String, String> headers) {
        return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", headers, new ByteArrayInputStream(new byte[0]));
    }

    // ---------- operações ----------
    private Object dispatch(int id, String name, JSONArray a) throws Exception {
        switch (name) {
            case "info": return info();
            case "pendingFiles": return act.takePendingFiles();
            case "settings.get": return readSettings();
            case "settings.set": writeSettings(a.optJSONObject(0)); return true;
            case "keys.status": return keys.status();
            case "keys.set": keys.set(a.optString(0), a.isNull(1) ? "" : a.optString(1)); return true;
            case "ai.request": return ai.request(a.getJSONObject(0), this);
            case "ai.abort": ai.abort(); return true;
            case "fetchJSON": return Ai.fetchJSON(a.optString(0));
            case "fetchText": return Ai.fetchText(a.optString(0));
            case "fetchBytes": return fetchBytes(a.optString(0));
            case "fetchPage": return Net.fetchPage(a.optString(0));
            case "webSearch": return Net.search(a.optString(0));
            case "yt.status": return net.status();
            case "yt.inspect": return net.inspect(a.optString(0));
            case "yt.download": return net.download(a.optJSONObject(0) == null ? new JSONObject() : a.optJSONObject(0), this);
            case "yt.cancel": net.cancel(); return true;
            case "perm.media":
                if (!act.hasMediaPermission()) act.runOnUiThread(act::askMediaPermission);
                return act.hasMediaPermission();
            case "fs.open": act.pickOpen(id, a.optJSONObject(0) == null ? new JSONObject() : a.optJSONObject(0)); return DEFER;
            case "fs.save": act.pickSave(id, a.optJSONObject(0) == null ? new JSONObject() : a.optJSONObject(0)); return DEFER;
            case "fs.stat": return files.stat(a.optString(0));
            case "fs.list": return files.list(a.optString(0), a.optBoolean(1));
            case "fs.exists": return files.exists(a.optString(0));
            case "fs.write": return files.write(a.optString(0), bytesOf(a.opt(1)));
            case "fs.trash": {
                android.content.IntentSender s = files.trash(a.optString(0));
                if (s == null) return true;
                act.trash(id, s);
                return DEFER;
            }
            case "fs.trashMany": {
                android.content.IntentSender s = files.trashMany(a.optJSONArray(0) == null ? new JSONArray() : a.optJSONArray(0));
                if (s == null) return true;
                act.trash(id, s);
                return DEFER;
            }
            case "fs.reveal": files.view(a.optString(0)); return true;
            case "log.error": logError(a.optJSONObject(0)); return true;
            case "clip.readImage": return clipRead();
            case "clip.writeImage": return clipWriteImage(bytesOf(a.opt(0)));
            case "clip.writeText": clip().setPrimaryClip(ClipData.newPlainText("GCP-Fluid Photo", a.optString(0))); return true;
            case "clip.writeFiles": return clipWriteFiles(a.optJSONArray(0));
            case "share": return share(a.optJSONObject(0) == null ? new JSONObject() : a.optJSONObject(0));
            case "wa.addPack": {
                JSONObject o = a.getJSONObject(0);
                JSONObject pack = o.getJSONObject("pack");
                JSONArray st = o.optJSONArray("stickers"), em = o.optJSONArray("emojis");
                java.util.List<byte[]> list = new java.util.ArrayList<>();
                java.util.List<String> emojis = new java.util.ArrayList<>();
                for (int i = 0; st != null && i < st.length(); i++) list.add(bytesOf(st.opt(i)));
                for (int i = 0; em != null && i < em.length(); i++) emojis.add(em.optString(i));
                if (list.size() < 3 || list.size() > 30) throw new IllegalArgumentException("wa-pack-size");
                File dir = StickerProvider.save(act, pack, bytesOf(o.opt("tray")), list, emojis);
                act.addStickerPack(id, dir.getName(), pack.optString("name", "GCP-Fluid Photo"));
                return DEFER;
            }
            case "whatsapp": return share(new JSONObject(a.optJSONObject(0) == null ? "{}" : a.optJSONObject(0).toString()).put("whatsapp", true));
            case "print.print":
            case "print.pdf": act.print(id, a.optString(0), name.equals("print.pdf") ? (a.optJSONObject(2) == null ? new JSONObject() : a.optJSONObject(2)) : (a.optJSONObject(1) == null ? new JSONObject() : a.optJSONObject(1))); return DEFER;
            case "open": {
                String url = a.optString(0);
                if (url.startsWith("https:") || url.startsWith("http:") || url.startsWith("mailto:")) act.openExternal(url);
                return true;
            }
            case "setDefaultViewer":
                act.runOnUiThread(() -> {
                    try { act.startActivity(new Intent(android.provider.Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS)); }
                    catch (Exception ignored) { }
                });
                return true;
            case "ui.theme": {
                String bg = a.optString(0, "#0f1117");
                int color;
                try { color = Color.parseColor(bg.length() == 4 ? "#" + bg.charAt(1) + bg.charAt(1) + bg.charAt(2) + bg.charAt(2) + bg.charAt(3) + bg.charAt(3) : bg); }
                catch (Exception e) { color = Color.rgb(15, 17, 23); }
                act.setThemeColors(color, a.optBoolean(1));
                return true;
            }
            case "update.check": return updates.check();
            case "update.install": {
                if (!act.getPackageManager().canRequestPackageInstalls()) {
                    act.askInstallPermission(id);
                    return DEFER;
                }
                return updates.install(this);
            }
            default: throw new IllegalArgumentException("unknown: " + name);
        }
    }

    private JSONObject info() throws JSONException {
        LocaleList ll = act.getResources().getConfiguration().getLocales();
        JSONArray langs = new JSONArray();
        for (int i = 0; i < ll.size(); i++) langs.put(ll.get(i).toLanguageTag());
        File ext = Environment.getExternalStorageDirectory();
        return new JSONObject()
                .put("version", version(act))
                .put("platform", "android")
                .put("mobile", true)
                .put("sdk", Build.VERSION.SDK_INT)
                .put("chromeos", act.getPackageManager().hasSystemFeature("org.chromium.arc") || act.getPackageManager().hasSystemFeature("org.chromium.arc.device_management"))
                .put("tablet", act.getResources().getConfiguration().smallestScreenWidthDp >= 600)
                .put("locale", Locale.getDefault().toLanguageTag())
                .put("systemLocales", langs)
                .put("omarchyLanguage", JSONObject.NULL)
                .put("home", ext.getPath())
                .put("pictures", Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES).getPath())
                .put("camera", new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DCIM), "Camera").getPath())
                .put("videos", Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MOVIES).getPath())
                .put("music", Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MUSIC).getPath())
                .put("downloads", Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS).getPath())
                .put("mediaPermission", act.hasMediaPermission())
                .put("screenshot", false);
    }

    // ---------- configurações e registro ----------
    private File settingsFile() { return new File(act.getFilesDir(), "settings.json"); }

    private Object readSettings() {
        try { return new JSONObject(new String(java.nio.file.Files.readAllBytes(settingsFile().toPath()), StandardCharsets.UTF_8)); }
        catch (Exception e) { return new JSONObject(); }
    }

    private void writeSettings(JSONObject s) throws IOException {
        if (s == null) return;
        Files.writeAtomic(settingsFile(), s.toString().getBytes(StandardCharsets.UTF_8));
    }

    private void logError(JSONObject e) {
        if (e == null) return;
        try {
            File f = new File(act.getFilesDir(), "errors.log");
            if (f.length() > 512 * 1024) f.renameTo(new File(act.getFilesDir(), "errors.old.log"));
            JSONObject line = new JSONObject()
                    .put("at", new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ssZ", Locale.ROOT).format(new java.util.Date()))
                    .put("version", version(act))
                    .put("code", trim(e.optString("code"), 40))
                    .put("context", trim(e.optString("context"), 120))
                    .put("message", trim(e.optString("message"), 600));
            try (FileOutputStream out = new FileOutputStream(f, true)) { out.write((line + "\n").getBytes(StandardCharsets.UTF_8)); }
        } catch (Exception ignored) { }
    }

    private static String trim(String s, int n) { return s == null ? "" : s.length() > n ? s.substring(0, n) : s; }

    // ---------- área de transferência e compartilhar ----------
    private ClipboardManager clip() { return (ClipboardManager) act.getSystemService(Context.CLIPBOARD_SERVICE); }

    private Object clipRead() throws Exception {
        ClipData c = clip().getPrimaryClip();
        if (c == null || c.getItemCount() == 0) return null;
        ClipData.Item it = c.getItemAt(0);
        if (it.getUri() != null) {
            Uri u = it.getUri();
            String type = act.getContentResolver().getType(u);
            if (type == null || type.startsWith("image/")) {
                try (InputStream in = act.getContentResolver().openInputStream(u)) {
                    if (in != null) return memOf(Files.readAll(in, 200L * 1024 * 1024), type);
                }
            }
        }
        CharSequence text = it.getText();
        if (text != null) {
            String t = text.toString().trim();
            if (t.startsWith("/") && new File(t).isFile()) return new JSONObject().put("path", t);
        }
        return null;
    }

    private boolean clipWriteImage(byte[] data) throws IOException {
        if (data == null || data.length == 0) return false;
        File f = ShareProvider.stage(act, "copiado-" + System.currentTimeMillis() + "." + Files.sniffExt(data), data);
        clip().setPrimaryClip(ClipData.newUri(act.getContentResolver(), "GCP-Fluid Photo", ShareProvider.uriFor(act, f)));
        return true;
    }

    private boolean clipWriteFiles(JSONArray list) throws IOException {
        if (list == null || list.length() == 0) return false;
        ClipData c = null;
        for (int i = 0; i < list.length(); i++) {
            Uri u = ShareProvider.uriFor(act, files.stageForShare(list.optString(i)));
            if (c == null) c = ClipData.newUri(act.getContentResolver(), "GCP-Fluid Photo", u);
            else c.addItem(new ClipData.Item(u));
        }
        clip().setPrimaryClip(c);
        return true;
    }

    /** Compartilha arquivos ou bytes pela folha do Android (ou direto no WhatsApp). */
    private JSONObject share(JSONObject o) throws Exception {
        java.util.ArrayList<Uri> uris = new java.util.ArrayList<>();
        JSONArray list = o.optJSONArray("files");
        if (list != null) for (int i = 0; i < list.length(); i++) uris.add(ShareProvider.uriFor(act, files.stageForShare(list.optString(i))));
        if (o.has("bytes")) {
            byte[] data = bytesOf(o.opt("bytes"));
            if (data != null && data.length > 0) {
                String name = o.optString("name", "imagem-" + System.currentTimeMillis() + "." + Files.sniffExt(data));
                uris.add(ShareProvider.uriFor(act, ShareProvider.stage(act, name, data)));
            }
        }
        String text = o.optString("text", "");
        Intent send;
        if (uris.size() > 1) {
            send = new Intent(Intent.ACTION_SEND_MULTIPLE).putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris);
        } else {
            send = new Intent(Intent.ACTION_SEND);
            if (!uris.isEmpty()) send.putExtra(Intent.EXTRA_STREAM, uris.get(0));
        }
        if (uris.isEmpty()) send.setType("text/plain");
        else {
            String type = act.getContentResolver().getType(uris.get(0));
            send.setType(uris.size() > 1 ? "image/*" : (type == null ? "image/*" : type));
            ClipData c = ClipData.newRawUri("", uris.get(0));
            for (int i = 1; i < uris.size(); i++) c.addItem(new ClipData.Item(uris.get(i)));
            send.setClipData(c);
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        }
        if (!text.isEmpty()) send.putExtra(Intent.EXTRA_TEXT, text);
        String pkg = null;
        if (o.optBoolean("whatsapp")) {
            for (String p : new String[]{"com.whatsapp", "com.whatsapp.w4b"}) {
                try { act.getPackageManager().getPackageInfo(p, 0); pkg = p; break; }
                catch (PackageManager.NameNotFoundException ignored) { }
            }
        }
        final Intent target = pkg != null ? new Intent(send).setPackage(pkg) : Intent.createChooser(send, o.optString("title", "GCP-Fluid Photo"));
        final boolean viaApp = pkg != null;
        act.runOnUiThread(() -> {
            try { act.startActivity(target); }
            catch (Exception e) { act.startActivity(Intent.createChooser(send, "GCP-Fluid Photo")); }
        });
        return new JSONObject().put("via", viaApp ? "app" : "share").put("shared", true);
    }
}
