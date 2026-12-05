package com.gyro.esports;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.widget.TextView;

public final class LauncherActivity extends Activity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Uri app = Uri.parse(getString(R.string.gyro_url));
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, app));
            finish();
        } catch (ActivityNotFoundException error) {
            TextView message = new TextView(this);
            message.setPadding(32, 32, 32, 32);
            message.setText("Open Gyro in a browser: " + app);
            message.setTextIsSelectable(true);
            setContentView(message);
        }
    }
}
