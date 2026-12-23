package com.gyro.esports;

import android.app.Activity;
import android.graphics.Color;
import android.os.Bundle;
import android.view.Gravity;
import android.widget.TextView;

public final class LauncherActivity extends Activity {
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        TextView screen = new TextView(this);
        screen.setText("404");
        screen.setTextSize(48);
        screen.setGravity(Gravity.CENTER);
        screen.setBackgroundColor(Color.rgb(15, 17, 25));
        screen.setTextColor(Color.WHITE);
        setContentView(screen);
    }
}
