package br.com.gestaoculturalpro.gcpfluidphoto;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.content.UriMatcher;
import android.content.res.AssetFileDescriptor;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileNotFoundException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

/**
 * Pacotes de figurinhas para o WhatsApp, no formato que ele lê de apps de
 * figurinhas: o app guarda cada pacote (ícone PNG 96×96 e as figurinhas WebP
 * 512×512, estáticas ou animadas) na pasta privada "stickers/<id>/", com um
 * pack.json, e o WhatsApp consulta este provedor quando o usuário toca em
 * "Adicionar ao WhatsApp". Só o WhatsApp tem a permissão de leitura.
 */
public final class StickerProvider extends ContentProvider {
    static final String METADATA = "metadata";
    static final String STICKERS = "stickers";
    static final String STICKERS_ASSET = "stickers_asset";

    private static final int M_ALL = 1, M_ONE = 2, M_STICKERS = 3, M_FILE = 4;
    private UriMatcher matcher;

    static String authority(Context c) { return c.getPackageName() + ".stickers"; }

    static File root(Context c) {
        File d = new File(c.getFilesDir(), "stickers");
        if (!d.isDirectory()) d.mkdirs();
        return d;
    }

    /** Identificador seguro (letras, números, _ - . e espaço). */
    static String safeId(String id) {
        String s = id == null ? "" : id.replaceAll("[^A-Za-z0-9_.\\- ]", "_");
        return s.isEmpty() ? "pacote" : s.length() > 120 ? s.substring(0, 120) : s;
    }

    /**
     * Grava o pacote: pack = { id, name, publisher, animated, version },
     * tray = PNG, stickers = WebP (nomes 01.webp, 02.webp…), emojis por figurinha.
     */
    static File save(Context c, JSONObject pack, byte[] tray, List<byte[]> stickers, List<String> emojis) throws Exception {
        String id = safeId(pack.optString("id"));
        File dir = new File(root(c), id);
        File[] old = dir.listFiles();
        if (old != null) for (File f : old) f.delete();
        dir.mkdirs();
        Files.writeAtomic(new File(dir, "tray.png"), tray);
        JSONArray list = new JSONArray();
        for (int i = 0; i < stickers.size(); i++) {
            String name = String.format(java.util.Locale.ROOT, "%02d.webp", i + 1);
            Files.writeAtomic(new File(dir, name), stickers.get(i));
            String em = i < emojis.size() && emojis.get(i) != null && !emojis.get(i).isEmpty() ? emojis.get(i) : "😀";
            list.put(new JSONObject().put("file", name).put("emoji", em));
        }
        JSONObject meta = new JSONObject()
                .put("id", id)
                .put("name", clip(pack.optString("name", "GCP-Fluid Photo"), 128))
                .put("publisher", clip(pack.optString("publisher", "GCP-Fluid Photo"), 128))
                .put("animated", pack.optBoolean("animated", false))
                .put("version", String.valueOf(pack.optLong("version", System.currentTimeMillis())))
                .put("stickers", list);
        Files.writeAtomic(new File(dir, "pack.json"), meta.toString().getBytes(StandardCharsets.UTF_8));
        Context app = c.getApplicationContext();
        app.getContentResolver().notifyChange(Uri.parse("content://" + authority(c) + "/" + METADATA), null);
        return dir;
    }

    private static String clip(String s, int n) { return s.length() > n ? s.substring(0, n) : s; }

    private static JSONObject read(Context c, String id) {
        try {
            File f = new File(new File(root(c), safeId(id)), "pack.json");
            if (!f.isFile()) return null;
            return new JSONObject(new String(java.nio.file.Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8));
        } catch (Exception e) {
            return null;
        }
    }

    private static List<JSONObject> all(Context c) {
        List<JSONObject> out = new ArrayList<>();
        File[] dirs = root(c).listFiles();
        if (dirs != null) for (File d : dirs) { JSONObject p = read(c, d.getName()); if (p != null) out.add(p); }
        return out;
    }

    @Override
    public boolean onCreate() {
        matcher = new UriMatcher(UriMatcher.NO_MATCH);
        String auth = authority(getContext());
        matcher.addURI(auth, METADATA, M_ALL);
        matcher.addURI(auth, METADATA + "/*", M_ONE);
        matcher.addURI(auth, STICKERS + "/*", M_STICKERS);
        matcher.addURI(auth, STICKERS_ASSET + "/*/*", M_FILE);
        return true;
    }

    private static final String[] META_COLS = {
            "sticker_pack_identifier", "sticker_pack_name", "sticker_pack_publisher", "sticker_pack_icon",
            "android_play_store_link", "ios_app_download_link", "sticker_pack_publisher_email",
            "sticker_pack_publisher_website", "sticker_pack_privacy_policy_website",
            "sticker_pack_license_agreement_website", "image_data_version", "whatsapp_will_not_cache_stickers",
            "animated_sticker_pack"
    };

    private static void addPack(MatrixCursor cur, JSONObject p) {
        cur.addRow(new Object[]{
                p.optString("id"), p.optString("name"), p.optString("publisher"), "tray.png",
                "", "", "", "https://www.gestaoculturalpro.com.br", "", "",
                p.optString("version", "1"), 0, p.optBoolean("animated") ? 1 : 0
        });
    }

    @Override
    public Cursor query(Uri uri, String[] projection, String selection, String[] args, String sort) {
        Context c = getContext();
        int m = matcher.match(uri);
        if (m == M_ALL || m == M_ONE) {
            MatrixCursor cur = new MatrixCursor(META_COLS);
            if (m == M_ALL) for (JSONObject p : all(c)) addPack(cur, p);
            else { JSONObject p = read(c, uri.getLastPathSegment()); if (p != null) addPack(cur, p); }
            cur.setNotificationUri(c.getContentResolver(), uri);
            return cur;
        }
        if (m == M_STICKERS) {
            MatrixCursor cur = new MatrixCursor(new String[]{"sticker_file_name", "sticker_emoji", "sticker_accessibility_text"});
            JSONObject p = read(c, uri.getLastPathSegment());
            JSONArray list = p == null ? null : p.optJSONArray("stickers");
            if (list != null) for (int i = 0; i < list.length(); i++) {
                JSONObject s = list.optJSONObject(i);
                if (s != null) cur.addRow(new Object[]{s.optString("file"), s.optString("emoji", "😀"), p.optString("name")});
            }
            cur.setNotificationUri(c.getContentResolver(), uri);
            return cur;
        }
        throw new IllegalArgumentException("Unknown URI: " + uri);
    }

    @Override
    public AssetFileDescriptor openAssetFile(Uri uri, String mode) throws FileNotFoundException {
        if (matcher.match(uri) != M_FILE) throw new FileNotFoundException(uri.toString());
        List<String> seg = uri.getPathSegments();
        String id = safeId(seg.get(seg.size() - 2));
        String name = seg.get(seg.size() - 1);
        if (!name.matches("[A-Za-z0-9_.\\-]+") || name.contains("..")) throw new FileNotFoundException(name);
        File f = new File(new File(root(getContext()), id), name);
        if (!f.isFile()) throw new FileNotFoundException(name);
        ParcelFileDescriptor pfd = ParcelFileDescriptor.open(f, ParcelFileDescriptor.MODE_READ_ONLY);
        return new AssetFileDescriptor(pfd, 0, AssetFileDescriptor.UNKNOWN_LENGTH);
    }

    @Override
    public String getType(Uri uri) {
        switch (matcher.match(uri)) {
            case M_ALL: return "vnd.android.cursor.dir/vnd." + authority(getContext()) + "." + METADATA;
            case M_ONE: return "vnd.android.cursor.item/vnd." + authority(getContext()) + "." + METADATA;
            case M_STICKERS: return "vnd.android.cursor.dir/vnd." + authority(getContext()) + "." + STICKERS;
            case M_FILE: {
                String n = uri.getLastPathSegment();
                return n != null && n.endsWith(".png") ? "image/png" : "image/webp";
            }
            default: throw new IllegalArgumentException("Unknown URI: " + uri);
        }
    }

    @Override public Uri insert(Uri uri, ContentValues values) { throw new UnsupportedOperationException(); }
    @Override public int delete(Uri uri, String selection, String[] args) { throw new UnsupportedOperationException(); }
    @Override public int update(Uri uri, ContentValues values, String selection, String[] args) { throw new UnsupportedOperationException(); }
}
