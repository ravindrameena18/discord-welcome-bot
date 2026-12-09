package com.gyro.esports;

import android.app.AlertDialog;
import android.app.DownloadManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageInstaller;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.widget.Toast;

import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

final class GyroUpdater {
    private static final String TAG = "GyroUpdater";
    private static final String PREFS = "gyro_updates";
    private static final String PREF_LAST_CHECK = "last_check_ms";
    private static final String PREF_PENDING_TAG = "pending_tag";
    private static final String PREF_DOWNLOAD_ID = "download_id";
    private static final String PREF_DOWNLOAD_TAG = "download_tag";
    private static final String PREF_INSTALL_LAUNCHED = "install_launched";
    private static final String PREF_DEFERRED_TAG = "deferred_tag";
    private static final String PREF_DEFERRED_UNTIL = "deferred_until_ms";
    private static final long CHECK_INTERVAL_MS = 6L * 60L * 60L * 1000L;
    static final int REQUEST_INSTALL_SOURCE = 38;
    private static final int INSTALL_STATUS_REQUEST = 39;

    private final LauncherActivity activity;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Handler main = new Handler(Looper.getMainLooper());
    private boolean receiverRegistered;
    private boolean checking;
    private boolean destroyed;
    private final BroadcastReceiver downloadReceiver = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) {
            if (!DownloadManager.ACTION_DOWNLOAD_COMPLETE.equals(intent.getAction())) return;
            long completedId = intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1L);
            if (completedId == preferences().getLong(PREF_DOWNLOAD_ID, -2L)) {
                handleDownloadResult(completedId);
            }
        }
    };

    GyroUpdater(LauncherActivity activity) {
        this.activity = activity;
    }

    void register() {
        IntentFilter filter = new IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE);
        if (Build.VERSION.SDK_INT >= 33) {
            activity.registerReceiver(downloadReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
        } else {
            activity.registerReceiver(downloadReceiver, filter);
        }
        receiverRegistered = true;
    }

    void unregister() {
        destroyed = true;
        if (checking) preferences().edit().putLong(PREF_LAST_CHECK, 0L).apply();
        if (receiverRegistered) {
            try { activity.unregisterReceiver(downloadReceiver); }
            catch (IllegalArgumentException ignored) { }
            receiverRegistered = false;
        }
        worker.shutdownNow();
    }

    void checkForUpdate() {
        if (destroyed || checking) return;
        long now = System.currentTimeMillis();
        if (now - preferences().getLong(PREF_LAST_CHECK, 0L) < CHECK_INTERVAL_MS) return;
        checking = true;
        preferences().edit().putLong(PREF_LAST_CHECK, now).apply();
        worker.execute(() -> {
            String releaseTag = null;
            try {
                releaseTag = fetchLatestTag();
            } catch (Exception error) {
                Log.i(TAG, "Release check unavailable; Gyro will continue normally.");
            }
            String foundTag = releaseTag;
            main.post(() -> {
                checking = false;
                if (destroyed || activity.isFinishing() || foundTag == null) return;
                String currentVersion = BuildConfig.VERSION_NAME;
                boolean newer;
                try { newer = GyroRelease.compareVersions(currentVersion, foundTag) < 0; }
                catch (IllegalArgumentException invalidBuildVersion) { return; }
                if (!newer) {
                    String completedTag = preferences().getString(PREF_DOWNLOAD_TAG, "");
                    if (foundTag.equals(completedTag)) {
                        long completedId = preferences().getLong(PREF_DOWNLOAD_ID, -1L);
                        if (completedId > 0) {
                            DownloadManager manager = (DownloadManager) activity.getSystemService(Context.DOWNLOAD_SERVICE);
                            manager.remove(completedId);
                        }
                        preferences().edit().remove(PREF_DOWNLOAD_ID).remove(PREF_DOWNLOAD_TAG)
                            .remove(PREF_INSTALL_LAUNCHED).remove(PREF_DEFERRED_TAG)
                            .remove(PREF_DEFERRED_UNTIL).apply();
                    }
                    return;
                }
                if (foundTag.equals(preferences().getString(PREF_DEFERRED_TAG, "")) &&
                    System.currentTimeMillis() < preferences().getLong(PREF_DEFERRED_UNTIL, 0L)) return;
                preferences().edit().remove(PREF_DEFERRED_TAG).remove(PREF_DEFERRED_UNTIL).apply();
                beginUpdate(foundTag);
            });
        });
    }

    void resumePendingUpdate() {
        String pendingTag = preferences().getString(PREF_PENDING_TAG, null);
        if (pendingTag != null) {
            if (!canInstallPackages()) return;
            preferences().edit().remove(PREF_PENDING_TAG).apply();
            beginDownload(pendingTag);
            return;
        }
        long downloadId = preferences().getLong(PREF_DOWNLOAD_ID, -1L);
        String downloadTag = preferences().getString(PREF_DOWNLOAD_TAG, "");
        if (downloadId > 0 && !(downloadTag.equals(preferences().getString(PREF_DEFERRED_TAG, "")) &&
            System.currentTimeMillis() < preferences().getLong(PREF_DEFERRED_UNTIL, 0L))) {
            handleDownloadResult(downloadId);
        }
    }

    void onInstallSourceResult() {
        String pendingTag = preferences().getString(PREF_PENDING_TAG, null);
        if (pendingTag == null) return;
        if (canInstallPackages()) {
            resumePendingUpdate();
            return;
        }
        preferences().edit().remove(PREF_PENDING_TAG).putString(PREF_DEFERRED_TAG, pendingTag)
            .putLong(PREF_DEFERRED_UNTIL, System.currentTimeMillis() + CHECK_INTERVAL_MS).apply();
        Toast.makeText(activity, "Allow Gyro to install updates in Android settings when you are ready.", Toast.LENGTH_LONG).show();
    }

    private android.content.SharedPreferences preferences() {
        return activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private boolean canInstallPackages() {
        return Build.VERSION.SDK_INT < 26 || activity.getPackageManager().canRequestPackageInstalls();
    }

    private void beginUpdate(String releaseTag) {
        long existingId = preferences().getLong(PREF_DOWNLOAD_ID, -1L);
        String existingTag = preferences().getString(PREF_DOWNLOAD_TAG, "");
        if (releaseTag.equals(existingTag) && existingId > 0) {
            if (!canInstallPackages() && releaseTag.equals(preferences().getString(PREF_DEFERRED_TAG, "")) &&
                System.currentTimeMillis() < preferences().getLong(PREF_DEFERRED_UNTIL, 0L)) return;
            handleDownloadResult(existingId);
            return;
        }
        if (!canInstallPackages()) {
            requestInstallSource(releaseTag);
            return;
        }
        beginDownload(releaseTag);
    }

    private void requestInstallSource(String releaseTag) {
        preferences().edit().putString(PREF_PENDING_TAG, releaseTag).apply();
        new AlertDialog.Builder(activity)
            .setTitle("Gyro update available")
            .setMessage("Android needs your permission to install Gyro updates from this app. Open the setting, allow installs, and return to Gyro.")
            .setPositiveButton("Open setting", (dialog, which) -> openInstallSourceSettings())
            .setNegativeButton("Later", (dialog, which) -> {
                preferences().edit().remove(PREF_PENDING_TAG).putString(PREF_DEFERRED_TAG, releaseTag)
                    .putLong(PREF_DEFERRED_UNTIL, System.currentTimeMillis() + CHECK_INTERVAL_MS).apply();
            })
            .show();
    }

    private void openInstallSourceSettings() {
        if (Build.VERSION.SDK_INT < 26) {
            resumePendingUpdate();
            return;
        }
        Intent settings = new Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
            Uri.parse("package:" + activity.getPackageName()));
        try { activity.startActivityForResult(settings, REQUEST_INSTALL_SOURCE); }
        catch (RuntimeException error) {
            preferences().edit().remove(PREF_PENDING_TAG).apply();
            Toast.makeText(activity, "Open Android settings to allow Gyro updates.", Toast.LENGTH_LONG).show();
        }
    }

    private void beginDownload(String releaseTag) {
        if (destroyed || !canInstallPackages()) return;
        long existingId = preferences().getLong(PREF_DOWNLOAD_ID, -1L);
        String existingTag = preferences().getString(PREF_DOWNLOAD_TAG, "");
        if (releaseTag.equals(existingTag) && existingId > 0) {
            handleDownloadResult(existingId);
            return;
        }
        DownloadManager manager = (DownloadManager) activity.getSystemService(Context.DOWNLOAD_SERVICE);
        try {
            Uri uri = Uri.parse(GyroRelease.downloadUrl(releaseTag));
            DownloadManager.Request request = new DownloadManager.Request(uri)
                .setTitle("Gyro Esports update")
                .setDescription("Downloading " + releaseTag)
                .setMimeType("application/vnd.android.package-archive")
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                .setDestinationInExternalFilesDir(activity, Environment.DIRECTORY_DOWNLOADS,
                    "Gyro-" + releaseTag + ".apk");
            long id = manager.enqueue(request);
            preferences().edit().putLong(PREF_DOWNLOAD_ID, id)
                .putString(PREF_DOWNLOAD_TAG, releaseTag)
                .putBoolean(PREF_INSTALL_LAUNCHED, false)
                .apply();
            Toast.makeText(activity, "Gyro update is downloading.", Toast.LENGTH_LONG).show();
        } catch (RuntimeException error) {
            Log.w(TAG, "Could not start Gyro update download.");
            Toast.makeText(activity, "Could not download the Gyro update. Try again later.", Toast.LENGTH_LONG).show();
        }
    }

    private void handleDownloadResult(long downloadId) {
        DownloadManager manager = (DownloadManager) activity.getSystemService(Context.DOWNLOAD_SERVICE);
        DownloadManager.Query query = new DownloadManager.Query().setFilterById(downloadId);
        try (android.database.Cursor cursor = manager.query(query)) {
            if (cursor == null || !cursor.moveToFirst()) return;
            int statusColumn = cursor.getColumnIndex(DownloadManager.COLUMN_STATUS);
            if (statusColumn < 0) return;
            int status = cursor.getInt(statusColumn);
            if (status == DownloadManager.STATUS_FAILED) {
                preferences().edit().remove(PREF_DOWNLOAD_ID).remove(PREF_DOWNLOAD_TAG)
                    .putLong(PREF_LAST_CHECK, 0L).apply();
                Toast.makeText(activity, "Gyro update download failed. Try again later.", Toast.LENGTH_LONG).show();
                return;
            }
            if (status != DownloadManager.STATUS_SUCCESSFUL ||
                preferences().getBoolean(PREF_INSTALL_LAUNCHED, false)) return;
            String releaseTag = preferences().getString(PREF_DOWNLOAD_TAG, "");
            if (!canInstallPackages()) {
                requestInstallSource(releaseTag);
                return;
            }
            Uri apkUri = manager.getUriForDownloadedFile(downloadId);
            if (apkUri == null) throw new FileNotFoundException("Downloaded APK is unavailable.");
            startInstallSession(manager, downloadId, apkUri);
        } catch (Exception error) {
            Log.w(TAG, "Could not prepare the Gyro update installer.");
            Toast.makeText(activity, "Could not open the Gyro update installer.", Toast.LENGTH_LONG).show();
        }
    }

    private void startInstallSession(DownloadManager manager, long downloadId, Uri apkUri) throws IOException {
        PackageInstaller installer = activity.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(
            PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(activity.getPackageName());
        if (Build.VERSION.SDK_INT >= 31) {
            params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_REQUIRED);
        }
        int sessionId = installer.createSession(params);
        try (PackageInstaller.Session session = installer.openSession(sessionId);
             InputStream input = new android.os.ParcelFileDescriptor.AutoCloseInputStream(
                 manager.openDownloadedFile(downloadId));
             OutputStream output = session.openWrite("gyro-update.apk", 0, -1)) {
            byte[] buffer = new byte[32768];
            int count;
            while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
            session.fsync(output);
            Intent callback = new Intent(activity, GyroInstallStatusReceiver.class)
                .setAction(GyroInstallStatusReceiver.ACTION_INSTALL_STATUS);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= 31) flags |= PendingIntent.FLAG_MUTABLE;
            PendingIntent status = PendingIntent.getBroadcast(activity, INSTALL_STATUS_REQUEST, callback, flags);
            preferences().edit().putBoolean(PREF_INSTALL_LAUNCHED, true).apply();
            session.commit(status.getIntentSender());
        } catch (Exception error) {
            installer.abandonSession(sessionId);
            preferences().edit().putBoolean(PREF_INSTALL_LAUNCHED, false).apply();
            throw error;
        }
    }

    private static String fetchLatestTag() throws IOException {
        URL endpoint = new URL(GyroRelease.LATEST_RELEASE_URL);
        HttpURLConnection connection = (HttpURLConnection) endpoint.openConnection();
        connection.setInstanceFollowRedirects(false);
        connection.setConnectTimeout(7000);
        connection.setReadTimeout(7000);
        connection.setRequestMethod("GET");
        connection.setRequestProperty("User-Agent", "Gyro-Esports-Android-Updater");
        try {
            int status = connection.getResponseCode();
            if (status < 300 || status >= 400) throw new IOException("No latest-release redirect.");
            String location = connection.getHeaderField("Location");
            String resolved = location == null ? null : new URL(endpoint, location).toString();
            String tag = GyroRelease.tagFromOfficialLatestRedirect(resolved);
            if (tag == null) throw new IOException("Latest release URL was not an official stable Gyro tag.");
            return tag;
        } finally {
            connection.disconnect();
        }
    }
}
