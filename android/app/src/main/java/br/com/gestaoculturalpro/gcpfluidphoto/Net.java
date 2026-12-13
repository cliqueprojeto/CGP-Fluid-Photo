package br.com.gestaoculturalpro.gcpfluidphoto;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.net.Uri;
import android.os.Environment;
import android.provider.MediaStore;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Rede nativa do Android para o "Baixar & Separar" e para as cifras:
 * downloads de links diretos de mídia (salvos em Músicas ou Filmes pelo MediaStore, com
 * progresso), leitura de páginas públicas e busca aberta na web.
 */
final class Net {
    private static final String UA = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Mobile Safari/537.36";
    private final Context ctx;
    private volatile boolean cancel = false;
    private volatile HttpURLConnection active = null;

    Net(Context ctx) { this.ctx = ctx; }

    private static HttpURLConnection open(String url, String method) throws IOException {
        URL u = new URL(url);
        String proto = u.getProtocol();
        if (!"https".equals(proto) && !"http".equals(proto)) throw new IOException("Use um link HTTPS válido.");
        String host = u.getHost().toLowerCase(Locale.ROOT);
        if (host.equals("localhost") || host.startsWith("127.") || host.startsWith("10.") || host.startsWith("192.168.")) throw new IOException("Endereços locais não são aceitos.");
        HttpURLConnection c = (HttpURLConnection) u.openConnection();
        c.setRequestMethod(method);
        c.setInstanceFollowRedirects(true);
        c.setConnectTimeout(20000);
        c.setReadTimeout(60000);
        c.setRequestProperty("User-Agent", UA);
        c.setRequestProperty("Accept-Language", "pt-BR,pt;q=0.9,en;q=0.8");
        return c;
    }

    private static String extOf(String mime, String name) {
        String n = name == null ? "" : name.toLowerCase(Locale.ROOT);
        int dot = n.lastIndexOf('.');
        if (dot > 0 && n.length() - dot <= 5) return n.substring(dot + 1);
        if (mime == null) return "bin";
        if (mime.contains("mpeg") && mime.startsWith("audio")) return "mp3";
        if (mime.contains("mp4") && mime.startsWith("audio")) return "m4a";
        if (mime.contains("flac")) return "flac";
        if (mime.contains("wav")) return "wav";
        if (mime.contains("ogg")) return "ogg";
        if (mime.contains("webm")) return "webm";
        if (mime.contains("mp4")) return "mp4";
        if (mime.contains("quicktime")) return "mov";
        return "bin";
    }

    private static boolean isMedia(String mime, String ext) {
        if (mime != null && (mime.startsWith("audio/") || mime.startsWith("video/"))) return true;
        return ext.matches("mp3|m4a|aac|flac|wav|ogg|opus|oga|mp4|m4v|mov|webm|mkv|3gp");
    }

    private static String nameFromUrl(String url) {
        try {
            String p = new URL(url).getPath();
            String n = p.substring(p.lastIndexOf('/') + 1);
            return URLDecoder.decode(n, "UTF-8");
        } catch (Exception e) { return "midia"; }
    }

    private static String nameFromDisposition(String cd) {
        if (cd == null) return null;
        Matcher m = Pattern.compile("filename\\*?=(?:UTF-8'')?\"?([^\";]+)\"?", Pattern.CASE_INSENSITIVE).matcher(cd);
        if (!m.find()) return null;
        try { return URLDecoder.decode(m.group(1), "UTF-8"); } catch (Exception e) { return m.group(1); }
    }

    JSONObject status() throws JSONException {
        File music = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MUSIC);
        File movies = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MOVIES);
        return new JSONObject().put("ytdlp", true).put("ffmpeg", false).put("embedded", true).put("native", true)
                .put("ytdlpVersion", "").put("demucs", false)
                .put("musicDir", new File(music, "GCP-Fluid Mídia").getPath())
                .put("videosDir", new File(movies, "GCP-Fluid Mídia").getPath());
    }

    /** Analisa um link: precisa ser um arquivo de áudio ou vídeo acessível diretamente. */
    JSONObject inspect(String url) throws JSONException {
        HttpURLConnection c = null;
        try {
            c = open(url.trim(), "GET");
            c.setRequestProperty("Range", "bytes=0-0");
            int code = c.getResponseCode();
            if (code >= 400) return new JSONObject().put("ok", false).put("error", "O site recusou o acesso (" + code + ").");
            String mime = c.getContentType();
            String name = nameFromDisposition(c.getHeaderField("Content-Disposition"));
            if (name == null) name = nameFromUrl(c.getURL().toString());
            String ext = extOf(mime, name);
            if (!isMedia(mime, ext)) {
                return new JSONObject().put("ok", false).put("reason", "not-media")
                        .put("error", "No Android, cole um link direto para um arquivo de áudio ou vídeo (.mp3, .m4a, .flac, .mp4…). Links de páginas de streaming são baixados no app para computador.");
            }
            long size = -1;
            String cr = c.getHeaderField("Content-Range");
            if (cr != null && cr.contains("/")) try { size = Long.parseLong(cr.substring(cr.indexOf('/') + 1).trim()); } catch (Exception ignored) { }
            if (size < 0) size = c.getContentLengthLong();
            boolean audio = (mime != null && mime.startsWith("audio/")) || ext.matches("mp3|m4a|aac|flac|wav|ogg|opus|oga");
            String title = name.replaceAll("\\.[A-Za-z0-9]{2,5}$", "");
            return new JSONObject().put("ok", true).put("isPlaylist", false).put("direct", true)
                    .put("title", title).put("uploader", c.getURL().getHost()).put("duration", 0)
                    .put("url", c.getURL().toString()).put("resolutions", new JSONArray())
                    .put("subtitles", new JSONArray()).put("size", size).put("mime", mime == null ? "" : mime)
                    .put("ext", ext).put("audioOnly", audio);
        } catch (Exception e) {
            return new JSONObject().put("ok", false).put("error", String.valueOf(e.getMessage()));
        } finally {
            if (c != null) c.disconnect();
        }
    }

    void cancel() {
        cancel = true;
        HttpURLConnection c = active;
        if (c != null) try { c.disconnect(); } catch (Exception ignored) { }
    }

    /** Baixa para Músicas/Filmes (pasta "GCP-Fluid Mídia") pelo MediaStore, com progresso. */
    JSONObject download(JSONObject req, Bridge bridge) throws JSONException {
        cancel = false;
        String url = req.optString("url");
        HttpURLConnection c = null;
        Uri item = null;
        ContentResolver cr = ctx.getContentResolver();
        try {
            c = open(url, "GET");
            active = c;
            int code = c.getResponseCode();
            if (code >= 400) throw new IOException("O site recusou o download (" + code + ").");
            String mime = c.getContentType();
            String name = nameFromDisposition(c.getHeaderField("Content-Disposition"));
            if (name == null) name = nameFromUrl(c.getURL().toString());
            String ext = extOf(mime, name);
            if (!isMedia(mime, ext)) throw new IOException("O link não aponta para um arquivo de mídia.");
            boolean audio = "audio".equals(req.optString("mode")) || (mime != null && mime.startsWith("audio/"));
            String base = name.replaceAll("\\.[A-Za-z0-9]{2,5}$", "").replaceAll("[\\\\/:*?\"<>|]", "_");
            if (base.isEmpty()) base = "midia";
            String display = base + "." + ext;
            String rel = (audio ? Environment.DIRECTORY_MUSIC : Environment.DIRECTORY_MOVIES) + "/GCP-Fluid Mídia";
            ContentValues v = new ContentValues();
            v.put(MediaStore.MediaColumns.DISPLAY_NAME, display);
            v.put(MediaStore.MediaColumns.MIME_TYPE, mime != null && !mime.isEmpty() ? mime.split(";")[0] : Files.mimeOf(display));
            v.put(MediaStore.MediaColumns.RELATIVE_PATH, rel);
            v.put(MediaStore.MediaColumns.IS_PENDING, 1);
            Uri collection = audio ? MediaStore.Audio.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
                    : MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY);
            item = cr.insert(collection, v);
            if (item == null) throw new IOException("Não foi possível criar o arquivo.");
            long total = c.getContentLengthLong();
            long got = 0, lastEmit = 0, t0 = System.currentTimeMillis();
            try (InputStream in = c.getInputStream(); OutputStream out = cr.openOutputStream(item)) {
                if (out == null) throw new IOException("Sem acesso ao armazenamento.");
                byte[] buf = new byte[128 * 1024];
                int n;
                while ((n = in.read(buf)) > 0) {
                    if (cancel) throw new InterruptedException();
                    out.write(buf, 0, n);
                    got += n;
                    long now = System.currentTimeMillis();
                    if (now - lastEmit > 300) {
                        lastEmit = now;
                        double secs = Math.max(0.001, (now - t0) / 1000.0);
                        double speed = got / secs;
                        JSONObject p = new JSONObject()
                                .put("pct", total > 0 ? Math.min(0.99, got / (double) total) : 0)
                                .put("size", total > 0 ? String.format(Locale.ROOT, "%.1f MB", total / 1e6) : "")
                                .put("speed", String.format(Locale.ROOT, "%.1f MB/s", speed / 1e6))
                                .put("eta", total > 0 && speed > 0 ? String.format(Locale.ROOT, "%ds", (long) ((total - got) / speed)) : "");
                        bridge.emit("yt-progress", p);
                    }
                }
            }
            ContentValues done = new ContentValues();
            done.put(MediaStore.MediaColumns.IS_PENDING, 0);
            cr.update(item, done, null, null);
            File dir = new File(Environment.getExternalStoragePublicDirectory(audio ? Environment.DIRECTORY_MUSIC : Environment.DIRECTORY_MOVIES), "GCP-Fluid Mídia");
            String path = new File(dir, display).getPath();
            // Se o sistema renomeou (nome repetido), lê o nome real.
            try (android.database.Cursor q = cr.query(item, new String[]{MediaStore.MediaColumns.DISPLAY_NAME}, null, null, null)) {
                if (q != null && q.moveToFirst()) path = new File(dir, q.getString(0)).getPath();
            }
            bridge.emit("yt-progress", new JSONObject().put("pct", 1));
            return new JSONObject().put("ok", true).put("file", path).put("dir", dir.getPath());
        } catch (InterruptedException e) {
            if (item != null) try { cr.delete(item, null, null); } catch (Exception ignored) { }
            return new JSONObject().put("ok", false).put("cancelled", true);
        } catch (Exception e) {
            if (item != null) try { cr.delete(item, null, null); } catch (Exception ignored) { }
            if (cancel) return new JSONObject().put("ok", false).put("cancelled", true);
            return new JSONObject().put("ok", false).put("error", String.valueOf(e.getMessage()));
        } finally {
            active = null;
            if (c != null) c.disconnect();
        }
    }

    /** HTML de uma página pública (cifras e letras). */
    static JSONObject fetchPage(String url) throws JSONException {
        HttpURLConnection c = null;
        try {
            c = open(url, "GET");
            c.setRequestProperty("Accept", "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8");
            int code = c.getResponseCode();
            boolean ok = code >= 200 && code < 300;
            JSONObject r = new JSONObject().put("ok", ok).put("status", code);
            if (ok) try (InputStream in = c.getInputStream()) {
                r.put("text", new String(Files.readAll(in, 3L * 1024 * 1024), StandardCharsets.UTF_8));
            }
            return r;
        } catch (Exception e) {
            return new JSONObject().put("ok", false).put("error", String.valueOf(e.getMessage()));
        } finally {
            if (c != null) c.disconnect();
        }
    }

    /** Busca aberta na web (página HTML simples do DuckDuckGo). */
    static JSONObject search(String query) throws JSONException {
        JSONArray results = new JSONArray();
        try {
            JSONObject page = fetchPage("https://html.duckduckgo.com/html/?q=" + java.net.URLEncoder.encode(query, "UTF-8") + "&kl=br-pt");
            String html = page.optString("text", "");
            Matcher m = Pattern.compile("<a[^>]+class=\"result__a\"[^>]+href=\"([^\"]+)\"[^>]*>([\\s\\S]*?)</a>", Pattern.CASE_INSENSITIVE).matcher(html);
            while (m.find() && results.length() < 15) {
                String href = m.group(1).replace("&amp;", "&");
                Matcher ud = Pattern.compile("[?&]uddg=([^&]+)").matcher(href);
                if (ud.find()) href = URLDecoder.decode(ud.group(1), "UTF-8");
                if (!href.startsWith("http")) continue;
                String title = m.group(2).replaceAll("<[^>]+>", "").replace("&amp;", "&").replace("&#x27;", "'").replace("&quot;", "\"").trim();
                String host = "";
                try { host = new URL(href).getHost().replaceFirst("^www\\.", ""); } catch (Exception ignored) { }
                results.put(new JSONObject().put("title", title).put("url", href).put("host", host));
            }
            return new JSONObject().put("ok", true).put("results", results);
        } catch (Exception e) {
            return new JSONObject().put("ok", false).put("error", String.valueOf(e.getMessage())).put("results", results);
        }
    }
}
