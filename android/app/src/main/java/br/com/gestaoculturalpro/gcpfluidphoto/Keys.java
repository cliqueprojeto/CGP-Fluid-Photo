package br.com.gestaoculturalpro.gcpfluidphoto;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;

import org.json.JSONObject;

import java.io.File;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.Iterator;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Chaves de IA do usuário: cifradas com uma chave AES do Android Keystore (que nunca
 * sai do aparelho) e gravadas só na pasta privada do app. A página nunca as recebe.
 */
final class Keys {
    private static final String ALIAS = "gcp-fluid-photo-keys";
    private final File file;

    Keys(Context ctx) {
        this.file = new File(ctx.getFilesDir(), "keys.bin");
    }

    private SecretKey key() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(ALIAS)) return ((KeyStore.SecretKeyEntry) ks.getEntry(ALIAS, null)).getSecretKey();
        KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        g.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build());
        return g.generateKey();
    }

    synchronized JSONObject load() {
        try {
            byte[] all = java.nio.file.Files.readAllBytes(file.toPath());
            ByteBuffer b = ByteBuffer.wrap(all);
            byte[] iv = new byte[b.get()];
            b.get(iv);
            byte[] data = new byte[b.remaining()];
            b.get(data);
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, iv));
            return new JSONObject(new String(c.doFinal(data), StandardCharsets.UTF_8));
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    private synchronized void save(JSONObject keys) throws Exception {
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE, key());
        byte[] iv = c.getIV();
        byte[] data = c.doFinal(keys.toString().getBytes(StandardCharsets.UTF_8));
        ByteBuffer b = ByteBuffer.allocate(1 + iv.length + data.length);
        b.put((byte) iv.length).put(iv).put(data);
        Files.writeAtomic(file, b.array());
    }

    String get(String name) {
        return load().optString(name, "");
    }

    synchronized void set(String name, String value) throws Exception {
        JSONObject k = load();
        if (value == null || value.trim().isEmpty()) k.remove(name);
        else k.put(name, value.trim());
        save(k);
    }

    /** O que a página pode saber: só o final de cada chave. */
    JSONObject status() throws Exception {
        JSONObject k = load();
        JSONObject out = new JSONObject();
        for (Iterator<String> it = k.keys(); it.hasNext();) {
            String name = it.next();
            String v = k.optString(name, "");
            out.put(name, v.isEmpty() ? "" : "ollamaUrl".equals(name) ? v : "••••" + v.substring(Math.max(0, v.length() - 4)));
        }
        return out;
    }
}
