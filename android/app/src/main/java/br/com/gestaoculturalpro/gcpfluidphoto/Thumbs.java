package br.com.gestaoculturalpro.gcpfluidphoto;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.ImageDecoder;
import android.media.MediaMetadataRetriever;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.util.Map;

/**
 * Miniaturas nativas: quadros de vídeo e imagens (inclusive HEIC/HEIF, DNG e outros
 * formatos que a página não decodifica sozinha). Devolve JPEG pequeno e, para vídeos,
 * duração e tamanho nos cabeçalhos.
 */
final class Thumbs {
    private final Context ctx;
    private final Files files;

    Thumbs(Context ctx, Files files) {
        this.ctx = ctx;
        this.files = files;
    }

    byte[] make(String p, int size, Map<String, String> info) throws Exception {
        String type = files.typeOf(p);
        Bitmap bmp = type.startsWith("video/") ? videoFrame(p, size, info) : image(p, size, info);
        if (bmp == null) throw new IllegalStateException("thumb");
        try {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            bmp.compress(Bitmap.CompressFormat.JPEG, 82, out);
            return out.toByteArray();
        } finally {
            bmp.recycle();
        }
    }

    private Bitmap videoFrame(String p, int size, Map<String, String> info) throws Exception {
        MediaMetadataRetriever r = new MediaMetadataRetriever();
        try {
            if (Files.isContent(p)) r.setDataSource(ctx, Files.contentUri(p));
            else r.setDataSource(p);
            long durMs = 0;
            try { durMs = Long.parseLong(r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)); } catch (Exception ignored) { }
            String w = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH);
            String h = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT);
            String rot = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION);
            if ("90".equals(rot) || "270".equals(rot)) { String t = w; w = h; h = t; }
            if (durMs > 0) info.put("X-Duration", String.valueOf(durMs / 1000.0));
            if (w != null) info.put("X-Width", w);
            if (h != null) info.put("X-Height", h);
            long at = durMs > 600 ? Math.min(1500, durMs * 15 / 100) * 1000 : 0;
            Bitmap b = r.getScaledFrameAtTime(at, MediaMetadataRetriever.OPTION_CLOSEST_SYNC, size, size);
            if (b == null) b = r.getFrameAtTime(at, MediaMetadataRetriever.OPTION_CLOSEST_SYNC);
            return b == null ? null : scale(b, size);
        } finally {
            try { r.release(); } catch (Exception ignored) { }
        }
    }

    private Bitmap image(String p, final int size, final Map<String, String> info) throws Exception {
        ImageDecoder.Source src = Files.isContent(p)
                ? ImageDecoder.createSource(ctx.getContentResolver(), Files.contentUri(p))
                : ImageDecoder.createSource(new File(p));
        return ImageDecoder.decodeBitmap(src, (decoder, imgInfo, s) -> {
            int w = imgInfo.getSize().getWidth(), h = imgInfo.getSize().getHeight();
            info.put("X-Width", String.valueOf(w));
            info.put("X-Height", String.valueOf(h));
            float k = Math.min(1f, size / (float) Math.max(1, Math.max(w, h)));
            decoder.setTargetSize(Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)));
            decoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
        });
    }

    private static Bitmap scale(Bitmap b, int size) {
        int w = b.getWidth(), h = b.getHeight();
        float k = Math.min(1f, size / (float) Math.max(1, Math.max(w, h)));
        if (k >= 1f) return b;
        Bitmap s = Bitmap.createScaledBitmap(b, Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)), true);
        if (s != b) b.recycle();
        return s;
    }
}
