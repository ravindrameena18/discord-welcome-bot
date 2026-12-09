package com.gyro.esports;

import android.app.DownloadManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;

final class Updates {
    private static final String REPO = "ravindrameena18/discord-welcome-bot";
    private static final String CHANNEL = "gyro_app_updates";
    private static final String VERSION = "gyro-v[0-9]{1,6}\\.[0-9]{1,6}\\.[0-9]{1,6}";
    private static final int JOB = 27, NOTIFICATION = 28;
    private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor();

    interface Result {
        void receive(String version, Uri ready, boolean failed);
    }

    static void schedule(Context context) {
        JobScheduler scheduler = context.getSystemService(JobScheduler.class);
        for (JobInfo pending : scheduler.getAllPendingJobs()) {
            if (pending.getId() == JOB) return;
        }
        try {
            int result = scheduler.schedule(new JobInfo.Builder(JOB, new ComponentName(context, UpdateJob.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setPersisted(true).setPeriodic(60L * 60 * 1000).build());
            if (result != JobScheduler.RESULT_SUCCESS) android.util.Log.w("GyroUpdates", "Background update job was not scheduled");
        } catch (SecurityException | IllegalStateException error) {
            android.util.Log.w("GyroUpdates", "Background update job unavailable", error);
        }
    }

    static void run(Context context, Result result) {
        Context app = context.getApplicationContext();
        EXECUTOR.execute(() -> {
            try {
                check(app, result);
            } catch (Exception error) {
                android.util.Log.w("GyroUpdates", "Update check failed", error);
                result.receive(null, null, true);
            }
        });
    }

    private static boolean newer(String candidate, String current) {
        if (!candidate.matches(VERSION) || !current.matches(VERSION)) return false;
        String[] left = candidate.substring(6).split("\\.");
        String[] right = current.substring(6).split("\\.");
        for (int i = 0; i < 3; i++) {
            int difference = Integer.compare(Integer.parseInt(left[i]), Integer.parseInt(right[i]));
            if (difference != 0) return difference > 0;
        }
        return false;
    }

    private static JSONObject latest() throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL("https://api.github.com/repos/" + REPO + "/releases/latest").openConnection();
        connection.setRequestProperty("Accept", "application/vnd.github+json");
        connection.setRequestProperty("User-Agent", "Gyro-Android-Updater");
        connection.setConnectTimeout(10000);
        connection.setReadTimeout(10000);
        try (InputStream stream = connection.getInputStream(); ByteArrayOutputStream bytes = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192];
            int count;
            while ((count = stream.read(buffer)) != -1) {
                bytes.write(buffer, 0, count);
                if (bytes.size() > 512 * 1024) throw new java.io.IOException("Release metadata is too large");
            }
            return new JSONObject(bytes.toString("UTF-8"));
        } finally {
            connection.disconnect();
        }
    }

    private static void check(Context app, Result result) throws Exception {
        JSONObject release = latest();
        String tag = release.optString("tag_name");
        String current = app.getPackageManager().getPackageInfo(app.getPackageName(), 0).versionName;
        if (release.optBoolean("draft") || release.optBoolean("prerelease") || !newer(tag, current)) {
            result.receive(null, null, false);
            return;
        }
        String url = "https://github.com/" + REPO + "/releases/download/" + tag + "/Gyro-Android.apk";
        org.json.JSONArray assets = release.getJSONArray("assets");
        boolean found = false;
        for (int i = 0; i < assets.length(); i++) {
            if (url.equals(assets.getJSONObject(i).optString("browser_download_url"))) found = true;
        }
        if (!found) {
            result.receive(null, null, false);
            return;
        }

        DownloadManager downloads = app.getSystemService(DownloadManager.class);
        SharedPreferences settings = app.getSharedPreferences("gyro_updates", Context.MODE_PRIVATE);
        long previous = settings.getLong("download", -1);
        long id = tag.equals(settings.getString("version", "")) ? previous : -1;
        int status = 0;
        if (id != -1) {
            try (Cursor cursor = downloads.query(new DownloadManager.Query().setFilterById(id))) {
                if (cursor != null && cursor.moveToFirst()) {
                    status = cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
                }
            }
        }
        String version = tag.substring(6);
        if (status == 0 || status == DownloadManager.STATUS_FAILED) {
            if (previous != -1) downloads.remove(previous);
            id = downloads.enqueue(new DownloadManager.Request(Uri.parse(url))
                .setTitle("Gyro " + version + " update")
                .setMimeType("application/vnd.android.package-archive")
                .setDestinationInExternalFilesDir(app, Environment.DIRECTORY_DOWNLOADS, tag + ".apk")
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED));
            settings.edit().putString("version", tag).putLong("download", id).apply();
            notify(app, version, false);
        }
        Uri ready = downloads.getUriForDownloadedFile(id);
        if (ready != null && !tag.equals(settings.getString("readyNotified", ""))) {
            if (notify(app, version, true)) settings.edit().putString("readyNotified", tag).apply();
        }
        result.receive(version, ready, false);
    }

    private static boolean notify(Context app, String version, boolean ready) {
        NotificationManager manager = app.getSystemService(NotificationManager.class);
        if (Build.VERSION.SDK_INT >= 24 && !manager.areNotificationsEnabled()) return false;
        if (Build.VERSION.SDK_INT >= 26) manager.createNotificationChannel(
            new NotificationChannel(CHANNEL, "Gyro updates", NotificationManager.IMPORTANCE_HIGH));
        PendingIntent open = PendingIntent.getActivity(app, 0,
            new Intent(app, LauncherActivity.class).putExtra("showUpdate", true),
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder notification = Build.VERSION.SDK_INT >= 26
            ? new Notification.Builder(app, CHANNEL) : new Notification.Builder(app).setPriority(Notification.PRIORITY_HIGH);
        manager.notify(NOTIFICATION, notification.setSmallIcon(android.R.drawable.stat_sys_download_done)
            .setContentTitle("Gyro " + version + (ready ? " is ready" : " is available"))
            .setContentText(ready ? "Tap to install the update." : "The APK is downloading automatically.")
            .setContentIntent(open).setAutoCancel(true).build());
        return true;
    }
}
