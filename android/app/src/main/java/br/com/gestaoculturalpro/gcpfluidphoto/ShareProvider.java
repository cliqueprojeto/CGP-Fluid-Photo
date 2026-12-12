package br.com.gestaoculturalpro.gcpfluidphoto;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;

/**
 * Entrega a outros apps (WhatsApp, e-mail, a folha de compartilhar, a área de
 * transferência) cópias guardadas na pasta privada "share" do app, só para leitura.
 */
public final class ShareProvider extends ContentProvider {
    static String authority(Context c) { return c.getPackageName() + ".share"; }

    static File dir(Context c) {
        File d = new File(c.getCacheDir(), "share");
        if (!d.isDirectory()) d.mkdirs();
        return d;
    }

    /** Guarda os bytes com um nome legível e limpa as cópias com mais de um dia. */
    static File stage(Context c, String name, byte[] data) throws IOException {
        File d = dir(c);
        long old = System.currentTimeMillis() - 24L * 3600 * 1000;
        File[] list = d.listFiles();
        if (list != null) for (File f : list) if (f.lastModified() < old) f.delete();
        String safe = name.replaceAll("[\\\\/:*?\"<>|#]", "_");
        if (safe.isEmpty()) safe = "imagem.png";
        File sub = new File(d, Long.toString(System.nanoTime(), 36));
        sub.mkdirs();
        File f = new File(sub, safe);
        Files.writeAtomic(f, data);
        return f;
    }

    static Uri uriFor(Context c, File f) {
        String rel = dir(c).toURI().relativize(f.toURI()).getPath();
        return new Uri.Builder().scheme("content").authority(authority(c)).encodedPath("/" + Uri.encode(rel, "/")).build();
    }

    private File fileOf(Uri uri) throws FileNotFoundException {
        Context c = getContext();
        if (c == null || uri.getPath() == null) throw new FileNotFoundException();
        File base = dir(c);
        File f = new File(base, uri.getPath());
        try {
            if (!f.getCanonicalPath().startsWith(base.getCanonicalPath() + File.separator)) throw new FileNotFoundException();
        } catch (IOException e) {
            throw new FileNotFoundException();
        }
        if (!f.isFile()) throw new FileNotFoundException();
        return f;
    }

    @Override
    public boolean onCreate() { return true; }

    @Override
    public Cursor query(Uri uri, String[] projection, String selection, String[] args, String sort) {
        try {
            File f = fileOf(uri);
            String[] cols = projection == null ? new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE} : projection;
            MatrixCursor m = new MatrixCursor(cols, 1);
            Object[] row = new Object[cols.length];
            for (int i = 0; i < cols.length; i++) {
                if (OpenableColumns.DISPLAY_NAME.equals(cols[i])) row[i] = f.getName();
                else if (OpenableColumns.SIZE.equals(cols[i])) row[i] = f.length();
            }
            m.addRow(row);
            return m;
        } catch (FileNotFoundException e) {
            return null;
        }
    }

    @Override
    public String getType(Uri uri) {
        return Files.mimeOf(uri.getPath());
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        return ParcelFileDescriptor.open(fileOf(uri), ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) { return null; }

    @Override
    public int delete(Uri uri, String selection, String[] args) { return 0; }

    @Override
    public int update(Uri uri, ContentValues values, String selection, String[] args) { return 0; }
}
