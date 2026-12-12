package com.gyro.esports;

import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.widget.Toast;

import java.net.URL;
import javax.net.ssl.HttpsURLConnection;

final class GyroUpdate {
    private final LauncherActivity owner;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable check = this::check;
    private boolean checking;
    private String offered;
    private AlertDialog dialog;

    GyroUpdate(LauncherActivity owner) {
        this.owner = owner;
    }

    void resume() {
        handler.removeCallbacks(check);
        handler.postDelayed(check, 6000);
    }

    void pause() {
        handler.removeCallbacks(check);
    }

    void destroy() {
        pause();
        if (dialog != null) dialog.dismiss();
    }

    private void check() {
        handler.postDelayed(check, 30 * 60 * 1000L);
        if (checking || (dialog != null && dialog.isShowing())) return;
        checking = true;
        new Thread(() -> {
            String result = null;
            try {
                String current = owner.getPackageManager()
                    .getPackageInfo(owner.getPackageName(), 0).versionName;
                if (current != null && current.startsWith("gyro-v")) {
                    String next = latest();
                    if (next != null && GyroRelease.compareVersions(current, next) < 0) {
                        result = next;
                    }
                }
            } catch (Exception ignored) {
                // An offline check or a non-release build must never block startup.
            }
            final String next = result;
            handler.post(() -> {
                checking = false;
                if (next == null || next.equals(offered) || owner.isFinishing() ||
                    owner.isDestroyed() || LauncherActivity.foregroundActivity() != owner) return;
                offered = next;
                dialog = new AlertDialog.Builder(owner)
                    .setTitle("Gyro update available")
                    .setMessage("Version " + next.substring(6) +
                        " is available. Download the APK from GitHub, then open it and tap Install.")
                    .setNegativeButton("Later", null)
                    .setPositiveButton("Update", (d, which) -> download(next))
                    .show();
            });
        }, "gyro-release-check").start();
    }

    private static String latest() throws java.io.IOException {
        HttpsURLConnection request = (HttpsURLConnection)
            new URL(GyroRelease.LATEST_RELEASE_URL).openConnection();
        try {
            request.setInstanceFollowRedirects(false);
            request.setUseCaches(false);
            request.setConnectTimeout(8000);
            request.setReadTimeout(8000);
            int status = request.getResponseCode();
            if (status != 302 && status != 301 && status != 307 && status != 308) return null;
            return GyroRelease.tagFromOfficialLatestRedirect(request.getHeaderField("Location"));
        } finally {
            request.disconnect();
        }
    }

    private void download(String version) {
        try {
            owner.startActivity(new Intent(Intent.ACTION_VIEW,
                Uri.parse(GyroRelease.downloadUrl(version))).addCategory(Intent.CATEGORY_BROWSABLE));
        } catch (ActivityNotFoundException | SecurityException error) {
            offered = null;
            Toast.makeText(owner, "Open Gyro downloads in a browser to update.", Toast.LENGTH_LONG).show();
        }
    }
}
