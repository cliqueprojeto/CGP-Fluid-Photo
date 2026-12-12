package br.com.gestaoculturalpro.gcpfluidphoto;

import android.app.ActivityOptions;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.content.pm.SigningInfo;
import android.os.Build;
import android.os.Bundle;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.HashSet;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Atualização direta pelas Releases do GitHub: encontra o APK da versão nova, baixa,
 * confere tamanho, SHA-256 publicado, pacote, versão e a mesma assinatura do app
 * instalado, e entrega ao instalador do Android (atualiza por cima, sem desinstalar).
 */
final class Updates {
    static final String REPO = "cliqueprojeto/CGP-Fluid-Photo";
    static final String APK = "GCP-Fluid-Photo-Android.apk";
    private static final String API = "https://api.github.com/repos/" + REPO + "/releases/latest";
    private static final String DOWNLOAD = "https://github.com/" + REPO + "/releases/download/";
    private static final Pattern VERSION = Pattern.compile("v?(0|[1-9]\\d{0,8})\\.(0|[1-9]\\d{0,8})\\.(0|[1-9]\\d{0,8})");
    private static final Pattern DIGEST = Pattern.compile("sha256:[a-fA-F0-9]{64}");
    private static final long MAX_APK = 512L * 1024 * 1024;

    private final Context ctx;
    private String version;
    private URI address;
    private long size;
    private byte[] digest;
    private String page;

    Updates(Context ctx) {
        this.ctx = ctx;
    }

    synchronized JSONObject check() throws Exception {
        String current = Bridge.version(ctx);
        JSONObject out = new JSONObject().put("current", current).put("install", "apk");
        HttpURLConnection c = connection(URI.create(API));
        c.setRequestProperty("Accept", "application/vnd.github+json");
        JSONObject rel;
        try {
            if (c.getResponseCode() != 200) return out.put("ok", false).put("error", "HTTP " + c.getResponseCode());
            try (InputStream in = c.getInputStream()) {
                rel = new JSONObject(new String(Files.readAll(in, 4L * 1024 * 1024), StandardCharsets.UTF_8));
            }
        } catch (IOException e) {
            return out.put("ok", false).put("error", String.valueOf(e.getMessage()));
        } finally {
            c.disconnect();
        }
        String tag = rel.optString("tag_name");
        String v = tag.replaceFirst("^(android-)?v", "");
        page = rel.optString("html_url", "https://github.com/" + REPO + "/releases");
        JSONObject asset = null;
        JSONArray assets = rel.optJSONArray("assets");
        address = null;
        if (assets != null) for (int i = 0; i < assets.length(); i++) {
            JSONObject a = assets.getJSONObject(i);
            String hash = a.optString("digest");
            long bytes = a.optLong("size");
            String url = a.optString("browser_download_url");
            if (APK.equals(a.optString("name")) && url.equals(DOWNLOAD + tag + "/" + APK) && "uploaded".equals(a.optString("state"))
                    && bytes > 0 && bytes <= MAX_APK && DIGEST.matcher(hash).matches()) {
                byte[] d = new byte[32];
                for (int k = 0; k < 32; k++) d[k] = (byte) Integer.parseInt(hash.substring(7 + k * 2, 9 + k * 2), 16);
                address = URI.create(url);
                size = bytes;
                digest = d;
                version = v;
                asset = new JSONObject().put("name", APK).put("url", url).put("size", bytes);
            }
        }
        boolean available = newer(v, current);
        return out.put("ok", true).put("version", v).put("name", rel.optString("name", tag)).put("notes", rel.optString("body"))
                .put("url", page).put("date", rel.optString("published_at")).put("asset", asset == null ? JSONObject.NULL : asset)
                .put("available", available).put("canInstall", available && asset != null);
    }

    /** Baixa, confere e abre a confirmação do Android. */
    JSONObject install(Bridge bridge) throws Exception {
        if (address == null || !newer(version, Bridge.version(ctx))) {
            JSONObject c = check();
            if (!c.optBoolean("canInstall")) return new JSONObject().put("ok", false).put("error", "no-asset").put("page", page);
        }
        File apk = null;
        try {
            Path target = java.nio.file.Files.createTempFile(ctx.getCacheDir().toPath(), "gcp-update-", ".apk");
            apk = target.toFile();
            transfer(target, bridge);
            verify(apk);
            commit(apk);
            return new JSONObject().put("ok", true).put("action", "installer");
        } catch (SecurityException | IOException e) {
            String msg = String.valueOf(e.getMessage());
            return new JSONObject().put("ok", false).put("error", msg.contains("diverge") ? "checksum" : msg).put("page", page);
        } finally {
            if (apk != null) apk.delete();
        }
    }

    private void transfer(Path target, Bridge bridge) throws IOException {
        URI url = address;
        for (int redirect = 0; redirect <= 4; redirect++) {
            HttpURLConnection r = connection(url);
            try {
                int status = r.getResponseCode();
                if (status == 301 || status == 302 || status == 303 || status == 307 || status == 308) {
                    String loc = r.getHeaderField("Location");
                    if (loc == null) throw new IOException("redirect");
                    url = url.resolve(loc);
                    if (!trusted(url)) throw new IOException("Destino de download inesperado.");
                    continue;
                }
                if (status != 200) throw new IOException("HTTP " + status);
                long total = 0;
                long lastEmit = 0;
                MessageDigest sha = MessageDigest.getInstance("SHA-256");
                try (InputStream in = r.getInputStream(); OutputStream out = java.nio.file.Files.newOutputStream(target)) {
                    byte[] buf = new byte[64 * 1024];
                    for (int n; (n = in.read(buf)) != -1;) {
                        total += n;
                        if (total > size) throw new IOException("O APK diverge do arquivo publicado.");
                        sha.update(buf, 0, n);
                        out.write(buf, 0, n);
                        long now = System.currentTimeMillis();
                        if (now - lastEmit > 250) {
                            lastEmit = now;
                            bridge.emit("update:progress", new JSONObject().put("got", total).put("total", size));
                        }
                    }
                } catch (org.json.JSONException ignored) { }
                if (total != size || !MessageDigest.isEqual(sha.digest(), digest)) throw new IOException("O APK diverge do arquivo publicado.");
                return;
            } catch (java.security.NoSuchAlgorithmException e) {
                throw new IOException(e);
            } finally {
                r.disconnect();
            }
        }
        throw new IOException("Muitos redirecionamentos.");
    }

    private void verify(File apk) throws IOException {
        PackageManager pm = ctx.getPackageManager();
        try {
            PackageInfo installed = pm.getPackageInfo(ctx.getPackageName(), PackageManager.GET_SIGNING_CERTIFICATES);
            PackageInfo cand = pm.getPackageArchiveInfo(apk.getAbsolutePath(), PackageManager.GET_SIGNING_CERTIFICATES);
            if (cand == null || !installed.packageName.equals(cand.packageName)
                    || cand.getLongVersionCode() <= installed.getLongVersionCode()
                    || !version.equals(cand.versionName) || !sameSigners(installed.signingInfo, cand.signingInfo)) {
                throw new IOException("O APK não tem a identidade, a versão ou a assinatura esperada.");
            }
        } catch (PackageManager.NameNotFoundException e) {
            throw new IOException(e);
        }
    }

    private void commit(File apk) throws IOException {
        PackageInstaller installer = ctx.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(ctx.getPackageName());
        params.setSize(apk.length());
        if (Build.VERSION.SDK_INT >= 31) params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_REQUIRED);
        // Uma tentativa anterior que ficou sem resposta deixaria duas confirmações na tela.
        for (PackageInstaller.SessionInfo old : installer.getMySessions()) {
            try { installer.abandonSession(old.getSessionId()); } catch (RuntimeException ignored) { }
        }
        int id = installer.createSession(params);
        boolean done = false;
        try (PackageInstaller.Session s = installer.openSession(id)) {
            try (InputStream in = java.nio.file.Files.newInputStream(apk.toPath()); OutputStream out = s.openWrite("base.apk", 0, apk.length())) {
                byte[] buf = new byte[64 * 1024];
                for (int n; (n = in.read(buf)) != -1;) out.write(buf, 0, n);
                s.fsync(out);
            }
            Intent result = new Intent(ctx, UpdateResultActivity.class);
            // Android 15+: quem cria o PendingIntent precisa autorizar a abertura da tela de
            // confirmação (o app está visível nessa hora); sem isso o sistema bloqueia (BAL)
            // e a atualização fica parada. Depois do sucesso o processo antigo já foi fechado
            // e o Android não deixa reabrir o app sozinho.
            Bundle opts = null;
            if (Build.VERSION.SDK_INT >= 34) {
                ActivityOptions o = ActivityOptions.makeBasic();
                o.setPendingIntentCreatorBackgroundActivityStartMode(Build.VERSION.SDK_INT >= 36
                        ? ActivityOptions.MODE_BACKGROUND_ACTIVITY_START_ALLOW_IF_VISIBLE
                        : ActivityOptions.MODE_BACKGROUND_ACTIVITY_START_ALLOWED);
                opts = o.toBundle();
            }
            PendingIntent status = PendingIntent.getActivity(ctx, 1, result, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE, opts);
            s.commit(status.getIntentSender());
            done = true;
        } finally {
            if (!done) installer.abandonSession(id);
        }
    }

    private static boolean sameSigners(SigningInfo a, SigningInfo b) {
        if (a == null || b == null) return false;
        Signature[] x = a.getApkContentsSigners();
        Signature[] y = b.getApkContentsSigners();
        return x.length > 0 && x.length == y.length && new HashSet<>(Arrays.asList(x)).equals(new HashSet<>(Arrays.asList(y)));
    }

    static boolean newer(String candidate, String installed) {
        if (candidate == null || installed == null) return false;
        Matcher a = VERSION.matcher(candidate);
        Matcher b = VERSION.matcher(installed);
        if (!a.matches() || !b.matches()) return false;
        for (int i = 1; i <= 3; i++) {
            int d = Integer.compare(Integer.parseInt(a.group(i)), Integer.parseInt(b.group(i)));
            if (d != 0) return d > 0;
        }
        return false;
    }

    private static HttpURLConnection connection(URI uri) throws IOException {
        HttpURLConnection r = (HttpURLConnection) uri.toURL().openConnection();
        r.setConnectTimeout(15000);
        r.setReadTimeout(30000);
        r.setInstanceFollowRedirects(false);
        r.setRequestProperty("User-Agent", "GCP-Fluid-Photo-Android");
        return r;
    }

    private static boolean trusted(URI t) {
        if (!"https".equals(t.getScheme()) || t.getUserInfo() != null || (t.getPort() != -1 && t.getPort() != 443)) return false;
        String h = t.getHost() == null ? "" : t.getHost().toLowerCase(java.util.Locale.ROOT);
        return h.equals("release-assets.githubusercontent.com") || h.equals("objects.githubusercontent.com")
                || (h.equals("github.com") && t.toString().startsWith(DOWNLOAD));
    }
}
