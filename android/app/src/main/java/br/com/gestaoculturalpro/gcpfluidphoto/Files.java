package br.com.gestaoculturalpro.gcpfluidphoto;

import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.Context;
import android.content.Intent;
import android.content.IntentSender;
import android.database.Cursor;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Environment;
import android.provider.DocumentsContract;
import android.provider.MediaStore;
import android.provider.OpenableColumns;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * Arquivos como a página os vê: caminhos comuns ("/storage/emulated/0/DCIM/Camera/x.jpg")
 * quando o Android permite, ou "content://…#/Nome.ext" para o que veio do seletor do sistema.
 * O nome depois do "#" deixa a página tratar os dois do mesmo jeito (extensão, nome, pasta).
 */
final class Files {
    private final Context ctx;
    private final ContentResolver cr;

    static final Set<String> IMAGE_EXT = new HashSet<>(Arrays.asList(
            "png", "jpg", "jpeg", "webp", "gif", "bmp", "avif", "svg", "ico", "tif", "tiff", "jfif", "pjpeg", "apng", "heic", "heif",
            "dng", "cr2", "cr3", "crw", "nef", "nrw", "arw", "srf", "sr2", "raf", "orf", "rw2", "pef", "srw", "x3f", "3fr", "iiq", "erf", "kdc", "mef", "mos", "mrw", "rwl",
            "mp4", "m4v", "mov", "webm", "mkv", "avi", "ogv", "3gp", "wmv", "flv", "mts", "m2ts", "ts",
            "mp3", "flac", "wav", "ogg", "opus", "m4a", "aac", "wma", "aiff", "aif", "alac", "amr"));

    private static final Map<String, String> MIME = new HashMap<>();
    static {
        String[][] m = {
                {"html", "text/html"}, {"htm", "text/html"}, {"js", "text/javascript"}, {"mjs", "text/javascript"}, {"css", "text/css"},
                {"json", "application/json"}, {"wasm", "application/wasm"}, {"svg", "image/svg+xml"}, {"png", "image/png"},
                {"jpg", "image/jpeg"}, {"jpeg", "image/jpeg"}, {"jfif", "image/jpeg"}, {"pjpeg", "image/jpeg"}, {"webp", "image/webp"}, {"gif", "image/gif"},
                {"bmp", "image/bmp"}, {"avif", "image/avif"}, {"ico", "image/x-icon"}, {"tif", "image/tiff"}, {"tiff", "image/tiff"},
                {"apng", "image/apng"}, {"heic", "image/heic"}, {"heif", "image/heif"}, {"ttf", "font/ttf"}, {"otf", "font/otf"},
                {"woff", "font/woff"}, {"woff2", "font/woff2"}, {"txt", "text/plain"}, {"md", "text/markdown"}, {"pdf", "application/pdf"},
                {"mp4", "video/mp4"}, {"m4v", "video/mp4"}, {"mov", "video/quicktime"}, {"webm", "video/webm"},
                {"mkv", "video/x-matroska"}, {"avi", "video/x-msvideo"}, {"ogv", "video/ogg"}, {"3gp", "video/3gpp"},
                {"wmv", "video/x-ms-wmv"}, {"flv", "video/x-flv"}, {"mts", "video/mp2t"}, {"m2ts", "video/mp2t"}, {"ts", "video/mp2t"},
                {"mp3", "audio/mpeg"}, {"flac", "audio/flac"}, {"wav", "audio/wav"}, {"ogg", "audio/ogg"}, {"opus", "audio/opus"},
                {"m4a", "audio/mp4"}, {"aac", "audio/aac"}, {"wma", "audio/x-ms-wma"}, {"aiff", "audio/aiff"}, {"aif", "audio/aiff"},
                {"alac", "audio/mp4"}, {"amr", "audio/amr"},
                {"zip", "application/zip"}, {"cbz", "application/vnd.comicbook+zip"}, {"wastickers", "application/octet-stream"},
                {"dng", "image/x-adobe-dng"}, {"cr2", "image/x-canon-cr2"}, {"cr3", "image/x-canon-cr3"}, {"nef", "image/x-nikon-nef"},
                {"arw", "image/x-sony-arw"}, {"raf", "image/x-fuji-raf"}, {"orf", "image/x-olympus-orf"}, {"rw2", "image/x-panasonic-rw2"},
                {"pef", "image/x-pentax-pef"}, {"srw", "image/x-samsung-srw"}, {"nrw", "image/x-nikon-nrw"},
        };
        for (String[] e : m) MIME.put(e[0], e[1]);
    }

    Files(Context ctx) {
        this.ctx = ctx;
        this.cr = ctx.getContentResolver();
    }

    static String ext(String name) {
        if (name == null) return "";
        int h = name.indexOf('?');
        if (h >= 0) name = name.substring(0, h);
        int i = name.lastIndexOf('.');
        int s = name.lastIndexOf('/');
        return i > s && i >= 0 ? name.substring(i + 1).toLowerCase(Locale.ROOT) : "";
    }

    static String mimeOf(String name) {
        String m = MIME.get(ext(name));
        return m == null ? "application/octet-stream" : m;
    }

    static String[] mimesFor(JSONArray extensions) {
        Set<String> out = new HashSet<>();
        if (extensions == null || extensions.length() == 0) {
            out.add("image/*");
            out.add("video/*");
            out.add("audio/*");
            for (String e : IMAGE_EXT) { String m = MIME.get(e); if (m != null) out.add(m); }
            out.add("application/octet-stream");
        } else {
            for (int i = 0; i < extensions.length(); i++) {
                String m = MIME.get(extensions.optString(i).toLowerCase(Locale.ROOT).replace(".", ""));
                out.add(m == null ? "application/octet-stream" : m);
            }
        }
        return out.toArray(new String[0]);
    }

    static String sniffExt(byte[] d) {
        if (d.length > 8 && (d[0] & 0xff) == 0x89 && d[1] == 'P') return "png";
        if (d.length > 3 && (d[0] & 0xff) == 0xff && (d[1] & 0xff) == 0xd8) return "jpg";
        if (d.length > 12 && d[0] == 'R' && d[8] == 'W' && d[9] == 'E') return "webp";
        if (d.length > 3 && d[0] == 'G' && d[1] == 'I' && d[2] == 'F') return "gif";
        return "png";
    }

    static byte[] readAll(InputStream in, long max) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[64 * 1024];
        long total = 0;
        for (int n; (n = in.read(buf)) != -1;) {
            total += n;
            if (total > max) throw new IOException("too-large");
            out.write(buf, 0, n);
        }
        return out.toByteArray();
    }

    /** Grava num temporário ao lado e renomeia: nunca deixa um arquivo pela metade. */
    static void writeAtomic(File f, byte[] data) throws IOException {
        File dir = f.getParentFile();
        if (dir != null && !dir.isDirectory() && !dir.mkdirs()) throw new IOException("mkdir");
        // O temporário mantém a extensão: nas pastas de fotos o Android só aceita
        // arquivos cujo tipo combina com a pasta (um ".tmp" em Imagens é recusado).
        String name = f.getName();
        int dot = name.lastIndexOf('.');
        String stem = dot > 0 ? name.substring(0, dot) : name;
        String ext = dot > 0 ? name.substring(dot) : "";
        File tmp = new File(dir, "." + stem + ".gcp-tmp" + ext);
        try (FileOutputStream out = new FileOutputStream(tmp)) {
            out.write(data);
            out.getFD().sync();
        } catch (IOException e) {
            tmp.delete();
            // Sem temporário possível: grava direto no destino.
            try (FileOutputStream out = new FileOutputStream(f)) {
                out.write(data);
                out.getFD().sync();
            }
            return;
        }
        if (!tmp.renameTo(f)) {
            // Algumas pastas compartilhadas não aceitam renomear sobre um arquivo existente.
            if (f.exists() && !f.delete()) { tmp.delete(); throw new IOException("replace"); }
            if (!tmp.renameTo(f)) { tmp.delete(); throw new IOException("rename"); }
        }
    }

    // ---------- caminhos ----------
    static boolean isContent(String p) { return p != null && p.startsWith("content://"); }

    static Uri contentUri(String p) {
        int i = p.indexOf('#');
        return Uri.parse(i >= 0 ? p.substring(0, i) : p);
    }

    static String nameOf(String p) {
        int i = p.lastIndexOf('/');
        return i >= 0 ? p.substring(i + 1) : p;
    }

    String displayName(Uri u) {
        try (Cursor c = cr.query(u, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst() && !c.isNull(0)) return c.getString(0);
        } catch (Exception ignored) { }
        String last = u.getLastPathSegment();
        return last == null ? "imagem" : nameOf(last);
    }

    /** Converte o que o Android entregou num caminho que a página entende. */
    String pagePath(Uri u, boolean preferFile) {
        if ("file".equals(u.getScheme()) && u.getPath() != null) return u.getPath();
        if (preferFile) {
            String real = realPath(u);
            if (real != null && new File(real).canRead()) return real;
        }
        String name = displayName(u).replace('/', '_').replace('#', '_');
        return u.toString() + "#/" + name;
    }

    static String pagePathStatic(Context c, Uri u) {
        return new Files(c).pagePath(u, true);
    }

    /** Pasta escolhida no seletor: caminho real quando possível (lista mais rápido). */
    String treePath(Uri tree) {
        String id = DocumentsContract.getTreeDocumentId(tree);
        if (id != null && id.startsWith("primary:")) {
            File f = new File(Environment.getExternalStorageDirectory(), id.substring(8));
            if (f.isDirectory() && f.canRead()) return f.getPath();
        }
        return tree.toString() + "#/" + (id == null ? "pasta" : nameOf(id.replace(':', '/')));
    }

    /**
     * Documento recém-criado pelo "Salvar como" do sistema numa pasta comum do aparelho:
     * devolve o caminho real e apaga o documento vazio, para o app gravar ali direto
     * (e gravar as páginas seguintes na mesma pasta). Se não der, segue com o documento.
     */
    String savedPath(Uri u) {
        try {
            if (DocumentsContract.isDocumentUri(ctx, u) && "com.android.externalstorage.documents".equals(u.getAuthority())) {
                String id = DocumentsContract.getDocumentId(u);
                if (id.startsWith("primary:")) {
                    File f = new File(Environment.getExternalStorageDirectory(), id.substring(8));
                    File dir = f.getParentFile();
                    if (dir != null && dir.isDirectory() && DocumentsContract.deleteDocument(cr, u)) return f.getPath();
                }
            }
        } catch (Exception ignored) { }
        return pagePath(u, false);
    }

    private String realPath(Uri u) {
        try {
            String auth = u.getAuthority();
            if (DocumentsContract.isDocumentUri(ctx, u)) {
                String id = DocumentsContract.getDocumentId(u);
                if ("com.android.externalstorage.documents".equals(auth) && id.startsWith("primary:")) {
                    return new File(Environment.getExternalStorageDirectory(), id.substring(8)).getPath();
                }
                if ("com.android.providers.media.documents".equals(auth) && id.contains(":")) {
                    String[] parts = id.split(":", 2);
                    Uri base = "image".equals(parts[0]) ? MediaStore.Images.Media.EXTERNAL_CONTENT_URI : MediaStore.Files.getContentUri("external");
                    return dataColumn(ContentUris.withAppendedId(base, Long.parseLong(parts[1])));
                }
                if ("com.android.providers.downloads.documents".equals(auth) && id.startsWith("raw:")) return id.substring(4);
                return null;
            }
            if ("media".equals(auth)) return dataColumn(u);
        } catch (Exception ignored) { }
        return null;
    }

    @SuppressWarnings("deprecation")
    private String dataColumn(Uri u) {
        try (Cursor c = cr.query(u, new String[]{MediaStore.MediaColumns.DATA}, null, null, null)) {
            if (c != null && c.moveToFirst() && !c.isNull(0)) return c.getString(0);
        } catch (Exception ignored) { }
        return null;
    }

    /** Tamanho em bytes (arquivo comum ou conteúdo do Android); -1 se desconhecido. */
    long sizeOf(String p) {
        if (p == null) return -1;
        if (!isContent(p)) { File f = new File(p); return f.isFile() ? f.length() : -1; }
        try (android.content.res.AssetFileDescriptor afd = cr.openAssetFileDescriptor(contentUri(p), "r")) {
            if (afd == null) return -1;
            long n = afd.getLength();
            if (n < 0 && afd.getParcelFileDescriptor() != null) n = afd.getParcelFileDescriptor().getStatSize();
            return n;
        } catch (Exception e) {
            return -1;
        }
    }

    /** Abre já posicionado no byte {@code start} (para pedidos parciais de vídeo e áudio). */
    InputStream openAt(String p, long start) throws IOException {
        InputStream in;
        if (isContent(p)) {
            android.content.res.AssetFileDescriptor afd = cr.openAssetFileDescriptor(contentUri(p), "r");
            if (afd == null) throw new FileNotFoundException(p);
            in = afd.createInputStream();
        } else {
            in = new FileInputStream(p);
        }
        long skipped = 0;
        while (skipped < start) {
            long s = in.skip(start - skipped);
            if (s <= 0) break;
            skipped += s;
        }
        return in;
    }

    /** Tipo do arquivo: pela extensão e, se não houver, pelo que o Android informa. */
    String typeOf(String p) {
        String m = MIME.get(ext(p));
        if (m == null && isContent(p)) {
            try { m = cr.getType(contentUri(p)); } catch (Exception ignored) { }
        }
        if ("video/x-matroska".equals(m)) m = "video/webm";
        return m == null ? "application/octet-stream" : m;
    }

    InputStream open(String p) throws IOException {
        if (p == null) throw new FileNotFoundException();
        if (isContent(p)) {
            InputStream in = cr.openInputStream(contentUri(p));
            if (in == null) throw new FileNotFoundException(p);
            return in;
        }
        return new FileInputStream(p);
    }

    // ---------- listar, consultar ----------
    JSONArray list(String dir, boolean recursive) throws JSONException {
        JSONArray out = new JSONArray();
        if (dir == null || dir.isEmpty()) return out;
        if (isContent(dir)) {
            Uri u = contentUri(dir);
            // Só pastas (árvores) do seletor são listadas; um documento solto não tem "pasta".
            if (u.getPath() != null && u.getPath().startsWith("/tree/") && !u.getPath().contains("/document/")) listTree(u, DocumentsContract.getTreeDocumentId(u), recursive, 0, out);
            return out;
        }
        walk(new File(dir), recursive, 0, out);
        return out;
    }

    private void walk(File dir, boolean recursive, int depth, JSONArray out) throws JSONException {
        File[] entries = dir.listFiles();
        if (entries == null) return;
        Arrays.sort(entries, (a, b) -> a.getName().compareToIgnoreCase(b.getName()));
        for (File e : entries) {
            if (e.getName().startsWith(".")) continue;
            if (e.isDirectory()) {
                if (recursive && depth < 6 && out.length() < 20000) walk(e, true, depth + 1, out);
            } else if (IMAGE_EXT.contains(ext(e.getName()))) {
                out.put(new JSONObject().put("path", e.getPath()).put("name", e.getName())
                        .put("size", e.length()).put("mtime", e.lastModified()).put("dir", dir.getPath()));
            }
        }
    }

    /** Lista uma pasta escolhida no seletor (e as subpastas, se pedido). */
    private void listTree(Uri tree, String docId, boolean recursive, int depth, JSONArray out) throws JSONException {
        Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, docId);
        String[] cols = {DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                DocumentsContract.Document.COLUMN_SIZE, DocumentsContract.Document.COLUMN_LAST_MODIFIED, DocumentsContract.Document.COLUMN_MIME_TYPE};
        java.util.List<String> subdirs = new java.util.ArrayList<>();
        try (Cursor c = cr.query(children, cols, null, null, null)) {
            if (c == null) return;
            String parent = tree.toString() + "#/" + nameOf(docId.replace(':', '/'));
            while (c.moveToNext()) {
                String name = c.getString(1);
                String mime = c.isNull(4) ? "" : c.getString(4);
                if (name == null || name.startsWith(".")) continue;
                if (DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) { subdirs.add(c.getString(0)); continue; }
                boolean known = IMAGE_EXT.contains(ext(name));
                // Sem extensão conhecida (ex.: arquivos de mensageiros): vale o tipo informado pelo sistema.
                if (!known && (mime.startsWith("image/") || mime.startsWith("video/") || mime.startsWith("audio/"))) {
                    String e = extFromMime(mime);
                    if (e != null) { name = name + "." + e; known = true; }
                }
                if (!known) continue;
                Uri doc = DocumentsContract.buildDocumentUriUsingTree(tree, c.getString(0));
                out.put(new JSONObject().put("path", doc.toString() + "#/" + name.replace('#', '_')).put("name", name)
                        .put("size", c.getLong(2)).put("mtime", c.getLong(3)).put("dir", parent));
            }
        } catch (Exception ignored) { }
        if (recursive && depth < 6) {
            for (String sub : subdirs) {
                if (out.length() >= 20000) break;
                listTree(tree, sub, true, depth + 1, out);
            }
        }
    }

    static String extFromMime(String mime) {
        for (Map.Entry<String, String> e : MIME.entrySet()) {
            if (e.getValue().equals(mime) && IMAGE_EXT.contains(e.getKey())) return e.getKey();
        }
        if ("video/x-matroska".equals(mime)) return "mkv";
        if ("audio/mpeg".equals(mime)) return "mp3";
        return null;
    }

    JSONObject stat(String p) throws Exception {
        if (isContent(p)) {
            try (Cursor c = cr.query(contentUri(p), new String[]{OpenableColumns.SIZE}, null, null, null)) {
                long size = c != null && c.moveToFirst() && !c.isNull(0) ? c.getLong(0) : 0;
                return new JSONObject().put("size", size).put("mtime", 0).put("ctime", 0);
            }
        }
        File f = new File(p);
        if (!f.exists()) throw new FileNotFoundException("ENOENT: " + p);
        return new JSONObject().put("size", f.length()).put("mtime", f.lastModified()).put("ctime", f.lastModified());
    }

    boolean exists(String p) {
        if (p == null || p.isEmpty()) return false;
        if (isContent(p)) {
            try (Cursor c = cr.query(contentUri(p), new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
                return c != null && c.moveToFirst();
            } catch (Exception e) { return false; }
        }
        return new File(p).exists();
    }

    // ---------- gravar ----------
    /** Pasta própria do app nas Imagens: sempre gravável. */
    File ownDir() {
        return new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES), "GCP-Fluid Photo");
    }

    /**
     * Grava e devolve onde gravou. Um documento escolhido no seletor é regravado no lugar;
     * um caminho onde o Android não deixa criar arquivos vai para Imagens/GCP-Fluid Photo.
     */
    String write(String p, byte[] data) throws IOException {
        if (data == null) throw new IOException("empty");
        if (isContent(p)) {
            Uri u = contentUri(p);
            try (OutputStream out = cr.openOutputStream(u, "wt")) {
                if (out != null) { out.write(data); return p; }
            } catch (Exception ignored) { /* irmão de um documento (página 2…): vai para a pasta própria */ }
            return writeFile(new File(ownDir(), nameOf(p)), data);
        }
        File f = new File(p);
        try {
            return writeFile(f, data);
        } catch (IOException | SecurityException e) {
            return writeFile(new File(ownDir(), f.getName()), data);
        }
    }

    private String writeFile(File f, byte[] data) throws IOException {
        writeAtomic(f, data);
        MediaScannerConnection.scanFile(ctx, new String[]{f.getPath()}, null, null);
        return f.getPath();
    }

    // ---------- lixeira, abrir, compartilhar ----------
    private Uri mediaUri(String path) {
        Uri base = MediaStore.Files.getContentUri("external");
        try (Cursor c = cr.query(base, new String[]{MediaStore.MediaColumns._ID}, MediaStore.MediaColumns.DATA + "=?", new String[]{path}, null)) {
            if (c != null && c.moveToFirst()) return ContentUris.withAppendedId(base, c.getLong(0));
        } catch (Exception ignored) { }
        return null;
    }

    /** Arquivos próprios vão direto; fotos de outros apps pedem a confirmação do Android. */
    IntentSender trash(String p) throws IOException {
        if (isContent(p)) {
            Uri u = contentUri(p);
            try { if (DocumentsContract.deleteDocument(cr, u)) return null; } catch (Exception ignored) { }
            throw new IOException("trash");
        }
        Uri media = mediaUri(p);
        if (media != null) {
            return MediaStore.createTrashRequest(cr, Collections.singletonList(media), true).getIntentSender();
        }
        File f = new File(p);
        if (f.delete()) return null;
        throw new IOException("trash");
    }

    /** Vários arquivos de uma vez: uma só confirmação do Android para os da galeria. */
    IntentSender trashMany(org.json.JSONArray list) throws IOException {
        java.util.ArrayList<Uri> media = new java.util.ArrayList<>();
        int failed = 0;
        for (int i = 0; i < list.length(); i++) {
            String p = list.optString(i);
            try {
                if (isContent(p)) { if (!DocumentsContract.deleteDocument(cr, contentUri(p))) failed++; continue; }
                Uri m = mediaUri(p);
                if (m != null) { media.add(m); continue; }
                if (!new File(p).delete()) failed++;
            } catch (Exception e) { failed++; }
        }
        if (!media.isEmpty()) return MediaStore.createTrashRequest(cr, media, true).getIntentSender();
        if (failed == list.length() && failed > 0) throw new IOException("trash");
        return null;
    }

    void view(String p) {
        try {
            Uri u = isContent(p) ? contentUri(p) : mediaUri(p);
            if (u == null) u = ShareProvider.uriFor(ctx, stageForShare(p));
            Intent i = new Intent(Intent.ACTION_VIEW).setDataAndType(u, mimeOf(isContent(p) ? nameOf(p) : p))
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(Intent.createChooser(i, null).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        } catch (Exception ignored) { }
    }

    /** Cópia temporária na pasta de compartilhamento do app (servida pelo ShareProvider). */
    File stageForShare(String p) throws IOException {
        try (InputStream in = open(p)) {
            return ShareProvider.stage(ctx, nameOf(p), readAll(in, 1024L * 1024 * 1024));
        }
    }
}
