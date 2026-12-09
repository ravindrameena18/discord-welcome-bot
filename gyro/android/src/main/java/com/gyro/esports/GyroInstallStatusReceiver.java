package com.gyro.esports;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInstaller;
import android.os.Build;
import android.util.Log;

public final class GyroInstallStatusReceiver extends BroadcastReceiver {
    static final String ACTION_INSTALL_STATUS = "com.gyro.esports.INSTALL_STATUS";
    private static final String PREFS = "gyro_updates";
    private static final String PREF_INSTALL_LAUNCHED = "install_launched";
    private static final String PREF_DOWNLOAD_TAG = "download_tag";
    private static final String PREF_DEFERRED_TAG = "deferred_tag";
    private static final String PREF_DEFERRED_UNTIL = "deferred_until_ms";

    @Override public void onReceive(Context context, Intent intent) {
        if (!ACTION_INSTALL_STATUS.equals(intent.getAction())) return;
        int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        SharedPreferences preferences = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String releaseTag = preferences.getString(PREF_DOWNLOAD_TAG, "");
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            Intent confirmation = confirmationIntent(intent);
            if (confirmation == null) {
                deferRetry(preferences, releaseTag);
                return;
            }
            confirmation.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            try { context.startActivity(confirmation); }
            catch (RuntimeException error) {
                Log.w("GyroUpdater", "Android installer confirmation could not be opened.");
                deferRetry(preferences, releaseTag);
            }
            return;
        }
        if (status == PackageInstaller.STATUS_SUCCESS) {
            preferences.edit().remove(PREF_INSTALL_LAUNCHED).remove(PREF_DEFERRED_TAG)
                .remove(PREF_DEFERRED_UNTIL).apply();
            return;
        }
        deferRetry(preferences, releaseTag);
    }

    private static void deferRetry(SharedPreferences preferences, String releaseTag) {
        preferences.edit().putBoolean(PREF_INSTALL_LAUNCHED, false)
            .putString(PREF_DEFERRED_TAG, releaseTag)
            .putLong(PREF_DEFERRED_UNTIL, System.currentTimeMillis() + 6L * 60L * 60L * 1000L)
            .apply();
    }

    private static Intent confirmationIntent(Intent intent) {
        if (Build.VERSION.SDK_INT >= 33) return intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent.class);
        //noinspection deprecation
        return intent.getParcelableExtra(Intent.EXTRA_INTENT);
    }
}
