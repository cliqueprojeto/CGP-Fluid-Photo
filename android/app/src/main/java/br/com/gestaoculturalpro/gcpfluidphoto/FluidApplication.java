package br.com.gestaoculturalpro.gcpfluidphoto;

import android.app.Application;
import android.webkit.WebView;

public final class FluidApplication extends Application {
    @Override
    public void onCreate() {
        super.onCreate();
        // Só os builds de teste deixam o WebView ser inspecionado pelo computador.
        WebView.setWebContentsDebuggingEnabled((getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0);
    }
}
