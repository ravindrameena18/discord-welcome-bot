package com.gyro.esports;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.webkit.CookieManager;
import org.json.JSONArray;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.atomic.AtomicBoolean;

final class RoomAlerts {
    private static final String CHANNEL = "gyro_room_alerts";
    private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor();
    private static final AtomicBoolean BUSY = new AtomicBoolean();

    static void check(Context context) {
        Context app = context.getApplicationContext();
        if (!BUSY.compareAndSet(false, true)) return;
        EXECUTOR.execute(() -> {
            try {
                poll(app);
            } catch (Exception error) {
                android.util.Log.d("GyroRooms", "Room check unavailable");
            } finally {
                BUSY.set(false);
            }
        });
    }

    private static void poll(Context app) throws Exception {
        URL endpoint = new URL(new URL(app.getString(R.string.gyro_url)), "/gyro/api/room-alerts");
        SharedPreferences prefs = app.getSharedPreferences("gyro_room_alerts", Context.MODE_PRIVATE);
        String cookie = CookieManager.getInstance().getCookie(endpoint.toString());
        java.util.regex.Matcher session = java.util.regex.Pattern.compile(
            "(?:^|;\\s*)gyro_session=([a-f0-9]{64})(?:;|$)").matcher(cookie == null ? "" : cookie);
        if (!session.find()) {
            prefs.edit().remove("seen").apply();
            return;
        }
        HttpURLConnection connection = (HttpURLConnection) endpoint.openConnection();
        connection.setRequestProperty("Cookie", "gyro_session=" + session.group(1));
        connection.setInstanceFollowRedirects(false);
        connection.setConnectTimeout(6000);
        connection.setReadTimeout(6000);
        try {
            int status = connection.getResponseCode();
            if (status == 401) prefs.edit().remove("seen").apply();
            if (status != 200) return;
            try (InputStream stream = connection.getInputStream(); ByteArrayOutputStream bytes = new ByteArrayOutputStream()) {
                byte[] buffer = new byte[2048];
                int count;
                while ((count = stream.read(buffer)) != -1) {
                    bytes.write(buffer, 0, count);
                    if (bytes.size() > 65536) return;
                }
                JSONArray rooms = new JSONArray(bytes.toString("UTF-8"));
                Set<String> seen = prefs.getStringSet("seen", java.util.Collections.emptySet());
                Set<String> active = new HashSet<>();
                for (int i = 0; i < rooms.length(); i++) {
                    String id = rooms.getJSONObject(i).getString("id");
                    if (seen.contains(id) || notify(app, id)) active.add(id);
                }
                prefs.edit().putStringSet("seen", active).apply();
            }
        } finally {
            connection.disconnect();
        }
    }

    private static boolean notify(Context app, String id) {
        NotificationManager manager = app.getSystemService(NotificationManager.class);
        if (Build.VERSION.SDK_INT >= 24 && !manager.areNotificationsEnabled()) return false;
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel rooms = new NotificationChannel(CHANNEL, "Tournament rooms", NotificationManager.IMPORTANCE_HIGH);
            rooms.enableVibration(true);
            manager.createNotificationChannel(rooms);
        }
        PendingIntent open = PendingIntent.getActivity(app, 29,
            new Intent(app, LauncherActivity.class).putExtra("showRooms", true),
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder notice = Build.VERSION.SDK_INT >= 26
            ? new Notification.Builder(app, CHANNEL) : new Notification.Builder(app).setDefaults(Notification.DEFAULT_SOUND | Notification.DEFAULT_VIBRATE).setPriority(Notification.PRIORITY_HIGH);
        manager.notify("gyro-room-" + id, 29, notice.setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentTitle("Gyro room is ready")
            .setContentText("Tap to open your private room details.")
            .setContentIntent(open).setAutoCancel(true).build());
        return true;
    }
}
