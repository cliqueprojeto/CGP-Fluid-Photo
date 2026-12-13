package br.com.gestaoculturalpro.gcpfluidphoto;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.content.IntentSender;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.print.PrintAttributes;
import android.print.PrintManager;
import android.util.Log;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.ConsoleMessage;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.window.OnBackInvokedCallback;
import android.window.OnBackInvokedDispatcher;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * A janela do app: o mesmo editor do desktop (HTML, CSS e JavaScript em assets/www),
 * servido por um endereço local e ligado ao Android pela ponte {@link Bridge}.
 */
public final class MainActivity extends Activity {
    static final String HOST = "appassets.androidplatform.net";
    static final String ORIGIN = "https://" + HOST;
    private static final String TAG = "GCPFluid";

    static final int REQ_OPEN = 101;
    static final int REQ_SAVE = 102;
    static final int REQ_FOLDER = 103;
    static final int REQ_TRASH = 104;
    static final int REQ_INSTALL_PERMISSION = 105;
    static final int REQ_MEDIA = 106;
    static final int REQ_STICKERS = 107;

    private FrameLayout root;
    WebView web;
    Bridge bridge;
    private final List<String> pendingFiles = new ArrayList<>();
    private final android.util.SparseArray<Integer> waiting = new android.util.SparseArray<>();
    private OnBackInvokedCallback backCallback;
    private WebView printView;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        root = new FrameLayout(this);
        root.setBackgroundColor(Color.rgb(15, 17, 23));
        web = new WebView(this);
        root.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(root);
        applyInsets();

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setTextZoom(100);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setUserAgentString(s.getUserAgentString() + " GCPFluidPhoto/" + Bridge.version(this));
        web.setBackgroundColor(Color.rgb(15, 17, 23));
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.setWebViewClient(new Client());
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage m) {
                Log.println(m.messageLevel() == ConsoleMessage.MessageLevel.ERROR ? Log.ERROR : Log.DEBUG, TAG,
                        m.message() + " (" + m.sourceId() + ":" + m.lineNumber() + ")");
                return true;
            }

            // Gravador de voz/notas: o microfone só é liberado depois da permissão do sistema.
            @Override
            public void onPermissionRequest(android.webkit.PermissionRequest request) {
                runOnUiThread(() -> {
                    boolean wantsMic = false;
                    for (String r : request.getResources()) if (android.webkit.PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r)) wantsMic = true;
                    if (!wantsMic) { request.deny(); return; }
                    if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                        request.grant(new String[] { android.webkit.PermissionRequest.RESOURCE_AUDIO_CAPTURE });
                    } else {
                        pendingMic = request;
                        requestPermissions(new String[] { Manifest.permission.RECORD_AUDIO }, REQ_MIC);
                    }
                });
            }
        });
        bridge = new Bridge(this);
        web.addJavascriptInterface(bridge, "GCPAndroid");

        collectFiles(getIntent());
        askMediaPermission();
        web.loadUrl(ORIGIN + "/app/index.html");

        if (Build.VERSION.SDK_INT >= 33) {
            backCallback = this::goBack;
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, backCallback);
        }
    }

    // ---------- barras do sistema e teclado ----------
    // O app desenha de ponta a ponta (padrão do Android 15+): a área útil recebe as
    // margens das barras, do recorte da câmera e do teclado aberto.
    private void applyInsets() {
        getWindow().setDecorFitsSystemWindows(false);
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            android.graphics.Insets ime = insets.getInsets(WindowInsets.Type.ime());
            v.setPadding(bars.left, bars.top, bars.right, Math.max(bars.bottom, ime.bottom));
            return WindowInsets.CONSUMED;
        });
    }

    /** Cor de fundo do tema ativo no app: as barras do sistema acompanham (claro ou escuro). */
    void setThemeColors(int background, boolean light) {
        runOnUiThread(() -> {
            root.setBackgroundColor(background);
            web.setBackgroundColor(background);
            WindowInsetsController c = getWindow().getInsetsController();
            if (c != null) {
                int mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                c.setSystemBarsAppearance(light ? mask : 0, mask);
            }
        });
    }

    // ---------- voltar ----------
    // O botão/gesto de voltar fecha o que estiver aberto no app (janela, painel, foto);
    // na tela inicial, o app vai para segundo plano como os apps do sistema.
    private void goBack() {
        web.evaluateJavascript("window.__gcpBack ? window.__gcpBack() : false", (v) -> {
            if (!"true".equals(v)) moveTaskToBack(true);
        });
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        goBack();
    }

    // ---------- arquivos recebidos (Abrir com, Compartilhar) ----------
    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        List<String> got = collectFiles(intent);
        if (!got.isEmpty()) {
            JSONArray list = new JSONArray(got);
            bridge.emit("open-files", list);
            synchronized (pendingFiles) { pendingFiles.clear(); }
        }
    }

    private List<String> collectFiles(Intent intent) {
        List<Uri> uris = new ArrayList<>();
        if (intent == null) return new ArrayList<>();
        String action = intent.getAction();
        if (Intent.ACTION_VIEW.equals(action) || Intent.ACTION_EDIT.equals(action)) {
            if (intent.getData() != null) uris.add(intent.getData());
        } else if (Intent.ACTION_SEND.equals(action)) {
            Uri u = Build.VERSION.SDK_INT >= 33 ? intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri.class) : intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (u != null) uris.add(u);
        } else if (Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            ArrayList<Uri> list = Build.VERSION.SDK_INT >= 33 ? intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri.class) : intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (list != null) uris.addAll(list);
        }
        ClipData clip = intent.getClipData();
        if (uris.isEmpty() && clip != null) for (int i = 0; i < clip.getItemCount(); i++) if (clip.getItemAt(i).getUri() != null) uris.add(clip.getItemAt(i).getUri());
        List<String> out = new ArrayList<>();
        for (Uri u : uris) {
            try { out.add(bridge != null ? bridge.files.pagePath(u, true) : Files.pagePathStatic(this, u)); }
            catch (Exception e) { Log.w(TAG, "arquivo recebido ilegível", e); }
        }
        synchronized (pendingFiles) { pendingFiles.addAll(out); }
        return out;
    }

    JSONArray takePendingFiles() {
        synchronized (pendingFiles) {
            JSONArray a = new JSONArray(pendingFiles);
            pendingFiles.clear();
            return a;
        }
    }

    // ---------- permissão de fotos, vídeos e músicas ----------
    boolean hasMediaPermission() {
        if (Build.VERSION.SDK_INT >= 33) {
            boolean img = checkSelfPermission(Manifest.permission.READ_MEDIA_IMAGES) == PackageManager.PERMISSION_GRANTED;
            boolean vid = checkSelfPermission(Manifest.permission.READ_MEDIA_VIDEO) == PackageManager.PERMISSION_GRANTED;
            boolean aud = checkSelfPermission(Manifest.permission.READ_MEDIA_AUDIO) == PackageManager.PERMISSION_GRANTED;
            if (img && vid && aud) return true;
            if (Build.VERSION.SDK_INT >= 34 && checkSelfPermission(Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED) == PackageManager.PERMISSION_GRANTED) return true;
            return img || aud;
        }
        return checkSelfPermission(Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED;
    }

    private static final int REQ_MIC = 7341;
    private android.webkit.PermissionRequest pendingMic;

    void askMediaPermission() {
        if (Build.VERSION.SDK_INT >= 33) {
            boolean img = checkSelfPermission(Manifest.permission.READ_MEDIA_IMAGES) == PackageManager.PERMISSION_GRANTED;
            boolean vid = checkSelfPermission(Manifest.permission.READ_MEDIA_VIDEO) == PackageManager.PERMISSION_GRANTED;
            boolean aud = checkSelfPermission(Manifest.permission.READ_MEDIA_AUDIO) == PackageManager.PERMISSION_GRANTED;
            if (img && vid && aud) return;
        } else if (hasMediaPermission()) return;
        String[] ask = Build.VERSION.SDK_INT >= 34
                ? new String[]{Manifest.permission.READ_MEDIA_IMAGES, Manifest.permission.READ_MEDIA_VIDEO, Manifest.permission.READ_MEDIA_AUDIO, Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED}
                : Build.VERSION.SDK_INT >= 33 ? new String[]{Manifest.permission.READ_MEDIA_IMAGES, Manifest.permission.READ_MEDIA_VIDEO, Manifest.permission.READ_MEDIA_AUDIO}
                : new String[]{Manifest.permission.READ_EXTERNAL_STORAGE};
        requestPermissions(ask, REQ_MEDIA);
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code == REQ_MEDIA && bridge != null) bridge.emit("media-permission", hasMediaPermission());
        if (code == REQ_MIC && pendingMic != null) {
            android.webkit.PermissionRequest r = pendingMic;
            pendingMic = null;
            if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) r.grant(new String[] { android.webkit.PermissionRequest.RESOURCE_AUDIO_CAPTURE });
            else r.deny();
        }
    }

    // ---------- seletores do sistema ----------
    void pickOpen(int id, JSONObject opts) {
        runOnUiThread(() -> {
            Intent i;
            if (opts.optBoolean("folder")) {
                i = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
            } else {
                i = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                        .setType("*/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                JSONArray ext = opts.optJSONArray("extensions");
                i.putExtra(Intent.EXTRA_MIME_TYPES, Files.mimesFor(ext));
            }
            launch(i, REQ_OPEN, id);
        });
    }

    void pickSave(int id, JSONObject opts) {
        runOnUiThread(() -> {
            String def = opts.optString("defaultPath", "");
            String name = def.contains("/") ? def.substring(def.lastIndexOf('/') + 1) : def;
            if (name.isEmpty()) name = "imagem.jpg";
            Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType(Files.mimeOf(name)).putExtra(Intent.EXTRA_TITLE, name);
            launch(i, REQ_SAVE, id);
        });
    }

    void trash(int id, IntentSender sender) {
        runOnUiThread(() -> {
            try {
                waiting.put(REQ_TRASH, id);
                startIntentSenderForResult(sender, REQ_TRASH, null, 0, 0, 0);
            } catch (IntentSender.SendIntentException e) {
                waiting.remove(REQ_TRASH);
                bridge.reply(id, false, "trash");
            }
        });
    }

    void askInstallPermission(int id) {
        runOnUiThread(() -> {
            waiting.put(REQ_INSTALL_PERMISSION, id);
            try {
                startActivityForResult(new Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + getPackageName())), REQ_INSTALL_PERMISSION);
            } catch (ActivityNotFoundException e) {
                waiting.remove(REQ_INSTALL_PERMISSION);
                bridge.replyUpdateDenied(id);
            }
        });
    }

    private void launch(Intent i, int code, int id) {
        try {
            waiting.put(code, id);
            startActivityForResult(i, code);
        } catch (ActivityNotFoundException e) {
            waiting.remove(code);
            bridge.reply(id, true, code == REQ_SAVE ? null : new JSONArray());
        }
    }

    // ---------- figurinhas no WhatsApp ----------
    // Pede ao WhatsApp para adicionar o pacote guardado em StickerProvider. Se só
    // um WhatsApp (comum ou Business) estiver instalado, vai direto para ele.
    void addStickerPack(int id, String packId, String name) {
        runOnUiThread(() -> {
            Intent i = new Intent("com.whatsapp.intent.action.ENABLE_STICKER_PACK");
            i.putExtra("sticker_pack_id", packId);
            i.putExtra("sticker_pack_authority", StickerProvider.authority(this));
            i.putExtra("sticker_pack_name", name);
            boolean wa = installed("com.whatsapp"), biz = installed("com.whatsapp.w4b");
            if (!wa && !biz) { bridge.reply(id, false, "whatsapp-missing"); return; }
            if (wa != biz) i.setPackage(wa ? "com.whatsapp" : "com.whatsapp.w4b");
            try {
                waiting.put(REQ_STICKERS, id);
                startActivityForResult(i, REQ_STICKERS);
            } catch (ActivityNotFoundException e) {
                waiting.remove(REQ_STICKERS);
                bridge.reply(id, false, "whatsapp-missing");
            }
        });
    }

    private boolean installed(String pkg) {
        try { getPackageManager().getPackageInfo(pkg, 0); return true; }
        catch (Exception e) { return false; }
    }

    @Override
    protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code, result, data);
        Integer id = waiting.get(code);
        waiting.remove(code);
        if (id == null) return;
        final int rid = id;
        if (code == REQ_STICKERS) {
            // RESULT_OK: adicionado. Cancelado com "validation_error": o WhatsApp recusou o pacote.
            String err = data == null ? null : data.getStringExtra("validation_error");
            try {
                bridge.reply(rid, true, new JSONObject().put("ok", result == RESULT_OK).put("error", err == null ? JSONObject.NULL : err));
            } catch (Exception e) {
                bridge.reply(rid, true, null);
            }
            return;
        }
        if (code == REQ_INSTALL_PERMISSION) {
            // Pedida só pela atualização: com a permissão dada, segue direto para o download.
            if (getPackageManager().canRequestPackageInstalls()) bridge.continueUpdate(rid);
            else bridge.replyUpdateDenied(rid);
            return;
        }
        if (code == REQ_TRASH) {
            bridge.reply(rid, true, result == RESULT_OK);
            return;
        }
        if (result != RESULT_OK || data == null) {
            bridge.reply(rid, true, code == REQ_SAVE ? null : new JSONArray());
            return;
        }
        bridge.background(() -> {
            try {
                if (code == REQ_SAVE) {
                    Uri u = data.getData();
                    bridge.reply(rid, true, u == null ? null : bridge.files.savedPath(u));
                    return;
                }
                JSONArray out = new JSONArray();
                if (isTree(data.getData())) {
                    Uri tree = data.getData();
                    try { getContentResolver().takePersistableUriPermission(tree, Intent.FLAG_GRANT_READ_URI_PERMISSION); } catch (SecurityException ignored) { }
                    out.put(bridge.files.treePath(tree));
                } else {
                    ClipData clip = data.getClipData();
                    if (clip != null) {
                        for (int i = 0; i < clip.getItemCount(); i++) {
                            Uri u = clip.getItemAt(i).getUri();
                            if (u != null) out.put(bridge.files.pagePath(u, true));
                        }
                    } else if (data.getData() != null) out.put(bridge.files.pagePath(data.getData(), true));
                }
                bridge.reply(rid, true, out);
            } catch (Exception e) {
                bridge.reply(rid, false, String.valueOf(e.getMessage()));
            }
        });
    }

    private static boolean isTree(Uri u) {
        return u != null && u.getPath() != null && u.getPath().startsWith("/tree/");
    }

    // ---------- impressão e PDF ----------
    // Desenha o HTML das páginas num WebView fora da tela e entrega ao serviço de
    // impressão do Android (que também oferece "Salvar como PDF").
    void print(int id, String html, JSONObject opts) {
        runOnUiThread(() -> {
            WebView pv = new WebView(this);
            pv.getSettings().setJavaScriptEnabled(false);
            pv.getSettings().setAllowFileAccess(false);
            printView = pv;
            pv.setWebViewClient(new WebViewClient() {
                @Override
                public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                    return bridge.serve(request.getUrl());
                }

                @Override
                public void onPageFinished(WebView view, String url) {
                    PrintManager pm = (PrintManager) getSystemService(PRINT_SERVICE);
                    String job = getApplicationInfo().loadLabel(getPackageManager()) + " " + System.currentTimeMillis();
                    PrintAttributes.Builder attrs = new PrintAttributes.Builder();
                    JSONObject size = opts.optJSONObject("pageSize");
                    if (size != null && size.optDouble("width", 0) > 0) {
                        int w = (int) Math.round(size.optDouble("width") * 1000 / 25.4);
                        int h = (int) Math.round(size.optDouble("height") * 1000 / 25.4);
                        attrs.setMediaSize(new PrintAttributes.MediaSize("gcp-" + w + "x" + h, "Página", w, h));
                    }
                    try {
                        pm.print(job, view.createPrintDocumentAdapter(job), attrs.build());
                        bridge.reply(id, true, new JSONObject().put("dialog", true));
                    } catch (Exception e) {
                        bridge.reply(id, false, "print");
                    }
                }
            });
            pv.loadDataWithBaseURL(ORIGIN + "/app/", html, "text/html", "utf-8", null);
        });
    }

    // ---------- servidor local dos arquivos do app ----------
    private final class Client extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            return bridge.serve(request.getUrl(), request.getRequestHeaders());
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri u = request.getUrl();
            if (HOST.equals(u.getHost())) return false;
            openExternal(u.toString());
            return true;
        }

        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            // O motor da página caiu (falta de memória numa foto enorme): recria a janela.
            Log.e(TAG, "WebView render process gone, crash=" + detail.didCrash());
            root.removeView(web);
            web.destroy();
            recreate();
            return true;
        }
    }

    void openExternal(String url) {
        runOnUiThread(() -> {
            try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); }
            catch (ActivityNotFoundException ignored) { }
        });
    }

    @Override
    public void onConfigurationChanged(Configuration c) {
        super.onConfigurationChanged(c);
        root.requestApplyInsets();
    }

    @Override
    protected void onDestroy() {
        if (Build.VERSION.SDK_INT >= 33 && backCallback != null) getOnBackInvokedDispatcher().unregisterOnBackInvokedCallback(backCallback);
        if (bridge != null) bridge.shutdown();
        if (printView != null) printView.destroy();
        super.onDestroy();
    }
}
