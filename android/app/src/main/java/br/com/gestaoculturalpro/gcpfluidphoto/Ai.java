package br.com.gestaoculturalpro.gcpfluidphoto;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Chamadas aos provedores de IA com a chave do próprio usuário, como no desktop:
 * a chave é posta no cabeçalho aqui e nunca chega à página.
 */
final class Ai {
    private final Keys keys;
    private final Set<HttpURLConnection> active = ConcurrentHashMap.newKeySet();
    private volatile boolean cancelled;

    Ai(Keys keys) {
        this.keys = keys;
    }

    private static String base(String provider) {
        switch (provider) {
            case "openai": return "https://api.openai.com/v1";
            case "anthropic": return "https://api.anthropic.com/v1";
            case "gemini": return "https://generativelanguage.googleapis.com/v1beta";
            case "openrouter": return "https://openrouter.ai/api/v1";
            case "groq": return "https://api.groq.com/openai/v1";
            case "mistral": return "https://api.mistral.ai/v1";
            case "xai": return "https://api.x.ai/v1";
            case "removebg": return "https://api.remove.bg/v1.0";
            case "photoroom": return "https://sdk.photoroom.com/v1";
            case "ollama": return null;
            default: throw new IllegalArgumentException("Provedor desconhecido: " + provider);
        }
    }

    private static void auth(HttpURLConnection c, String provider, String key) {
        switch (provider) {
            case "anthropic":
                c.setRequestProperty("x-api-key", key);
                c.setRequestProperty("anthropic-version", "2023-06-01");
                break;
            case "gemini": c.setRequestProperty("x-goog-api-key", key); break;
            case "removebg": c.setRequestProperty("X-Api-Key", key); break;
            case "photoroom": c.setRequestProperty("x-api-key", key); break;
            case "openrouter":
                c.setRequestProperty("Authorization", "Bearer " + key);
                c.setRequestProperty("HTTP-Referer", "https://gestaoculturalpro.com.br");
                c.setRequestProperty("X-Title", "GCP-Fluid Photo");
                break;
            case "ollama": break;
            default: c.setRequestProperty("Authorization", "Bearer " + key);
        }
    }

    void abort() {
        cancelled = true;
        for (HttpURLConnection c : active) c.disconnect();
        active.clear();
    }

    JSONObject request(JSONObject req, Bridge bridge) throws Exception {
        cancelled = false;
        String provider = req.optString("provider");
        String key = keys.get(provider);
        String b = base(provider);
        if ("ollama".equals(provider)) {
            String u = keys.get("ollamaUrl");
            b = (u.isEmpty() ? "http://localhost:11434" : u).replaceAll("/$", "");
        }
        String url = req.optString("url", "");
        if (url.isEmpty()) url = b + req.optString("path", "");
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        active.add(c);
        int timeout = req.optInt("timeout", 180000);
        c.setConnectTimeout(30000);
        c.setReadTimeout(timeout);
        auth(c, provider, key);
        JSONObject headers = req.optJSONObject("headers");
        if (headers != null) for (Iterator<String> it = headers.keys(); it.hasNext();) { String h = it.next(); c.setRequestProperty(h, headers.optString(h)); }
        byte[] body = null;
        if (req.has("multipart") && !req.isNull("multipart")) {
            String boundary = "----gcp" + UUID.randomUUID().toString().replace("-", "");
            c.setRequestProperty("Content-Type", "multipart/form-data; boundary=" + boundary);
            body = multipart(req.getJSONObject("multipart"), boundary, bridge);
        } else if (req.has("body") && !req.isNull("body")) {
            c.setRequestProperty("Content-Type", "application/json");
            body = String.valueOf(req.get("body")).getBytes(StandardCharsets.UTF_8);
        }
        String method = req.optString("method", body != null ? "POST" : "GET");
        c.setRequestMethod(method);
        try {
            if (body != null) {
                c.setDoOutput(true);
                c.setFixedLengthStreamingMode(body.length);
                try (OutputStream out = c.getOutputStream()) { out.write(body); }
            }
            int status = c.getResponseCode();
            String type = c.getContentType() == null ? "" : c.getContentType();
            InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
            byte[] data = in == null ? new byte[0] : Files.readAll(in, 256L * 1024 * 1024);
            boolean ok = status >= 200 && status < 300;
            JSONObject r = new JSONObject().put("ok", ok).put("status", status).put("type", type);
            if (req.optBoolean("binary") || type.startsWith("image/")) {
                r.put("bytes", bridge.memOf(data, type));
                r.put("text", ok ? "" : new String(data, 0, Math.min(2000, data.length), StandardCharsets.UTF_8));
                return r;
            }
            String text = new String(data, StandardCharsets.UTF_8);
            Object json = null;
            try { json = new org.json.JSONTokener(text).nextValue(); } catch (JSONException ignored) { }
            if (json instanceof JSONObject || json instanceof JSONArray) r.put("json", json).put("text", "");
            else r.put("json", JSONObject.NULL).put("text", text.length() > 4000 ? text.substring(0, 4000) : text);
            return r;
        } catch (IOException e) {
            String why = cancelled ? "cancelled" : e instanceof SocketTimeoutException ? "timeout" : String.valueOf(e.getMessage());
            return new JSONObject().put("ok", false).put("status", 0).put("error", why);
        } finally {
            active.remove(c);
            c.disconnect();
        }
    }

    private static byte[] multipart(JSONObject parts, String boundary, Bridge bridge) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        for (Iterator<String> it = parts.keys(); it.hasNext();) {
            String name = it.next();
            Object v = parts.opt(name);
            if (v == null || v == JSONObject.NULL) continue;
            out.write(("--" + boundary + "\r\n").getBytes(StandardCharsets.UTF_8));
            if (v instanceof JSONObject && ((JSONObject) v).has("bytes")) {
                JSONObject f = (JSONObject) v;
                byte[] data = bridge.bytesOf(f.opt("bytes"));
                String filename = f.optString("filename", name + ".png");
                String type = f.optString("type", "image/png");
                out.write(("Content-Disposition: form-data; name=\"" + name + "\"; filename=\"" + filename.replace("\"", "") + "\"\r\n"
                        + "Content-Type: " + type + "\r\n\r\n").getBytes(StandardCharsets.UTF_8));
                if (data != null) out.write(data);
            } else {
                out.write(("Content-Disposition: form-data; name=\"" + name + "\"\r\n\r\n").getBytes(StandardCharsets.UTF_8));
                out.write(String.valueOf(v).getBytes(StandardCharsets.UTF_8));
            }
            out.write("\r\n".getBytes(StandardCharsets.UTF_8));
        }
        out.write(("--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8));
        return out.toByteArray();
    }

    /** Texto de fontes públicas conhecidas (perfis de lente do lensfun no GitHub). */
    static JSONObject fetchText(String url) throws JSONException {
        HttpURLConnection c = null;
        try {
            URL u = new URL(url);
            String host = u.getHost();
            if (!"https".equals(u.getProtocol()) || !("raw.githubusercontent.com".equals(host) || "api.github.com".equals(host))) throw new IOException("host");
            c = (HttpURLConnection) u.openConnection();
            c.setConnectTimeout(15000);
            c.setReadTimeout(30000);
            c.setRequestProperty("User-Agent", "GCP-Fluid-Photo");
            int status = c.getResponseCode();
            boolean ok = status >= 200 && status < 300;
            JSONObject r = new JSONObject().put("ok", ok).put("status", status);
            if (ok) try (InputStream in = c.getInputStream()) { r.put("text", new String(Files.readAll(in, 16L * 1024 * 1024), StandardCharsets.UTF_8)); }
            return r;
        } catch (Exception e) {
            return new JSONObject().put("ok", false).put("error", String.valueOf(e.getMessage()));
        } finally {
            if (c != null) c.disconnect();
        }
    }

    static JSONObject fetchJSON(String url) throws JSONException {
        HttpURLConnection c = null;
        try {
            if (!url.startsWith("https://")) throw new IOException("https only");
            c = (HttpURLConnection) new URL(url).openConnection();
            c.setConnectTimeout(15000);
            c.setReadTimeout(30000);
            c.setRequestProperty("User-Agent", "GCP-Fluid-Photo");
            int status = c.getResponseCode();
            boolean ok = status >= 200 && status < 300;
            JSONObject r = new JSONObject().put("ok", ok).put("status", status);
            if (ok) {
                try (InputStream in = c.getInputStream()) {
                    r.put("json", new org.json.JSONTokener(new String(Files.readAll(in, 8L * 1024 * 1024), StandardCharsets.UTF_8)).nextValue());
                }
            } else r.put("json", JSONObject.NULL);
            return r;
        } catch (Exception e) {
            return new JSONObject().put("ok", false).put("error", String.valueOf(e.getMessage()));
        } finally {
            if (c != null) c.disconnect();
        }
    }
}
