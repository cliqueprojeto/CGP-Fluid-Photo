package br.com.gestaoculturalpro.gcpfluidphoto;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.os.Build;
import android.os.Bundle;
import android.widget.Toast;

/** Recebe a resposta do instalador do Android e mostra a confirmação ao usuário. */
public final class UpdateResultActivity extends Activity {
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        Intent r = getIntent();
        int status = r.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            Intent confirm = Build.VERSION.SDK_INT >= 33 ? r.getParcelableExtra(Intent.EXTRA_INTENT, Intent.class) : r.getParcelableExtra(Intent.EXTRA_INTENT);
            if (confirm != null) {
                try { startActivity(confirm); }
                catch (ActivityNotFoundException e) { inform(); }
            }
        } else if (status != PackageInstaller.STATUS_SUCCESS && status != PackageInstaller.STATUS_FAILURE_ABORTED) {
            inform();
        }
        finish();
    }

    private void inform() {
        String lang = java.util.Locale.getDefault().getLanguage();
        String msg = "en".equals(lang) ? "Android did not finish the update." : "es".equals(lang) ? "Android no completó la actualización." : "O Android não concluiu a atualização.";
        Toast.makeText(this, msg, Toast.LENGTH_LONG).show();
    }
}
