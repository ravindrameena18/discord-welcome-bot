package com.gyro.esports;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.util.Map;

public final class GyroFirebaseMessagingService extends FirebaseMessagingService {
    @Override public void onRegistered(String installationId) {
        LauncherActivity.onFcmTokenAvailable(installationId);
    }

    @Override public void onMessageReceived(RemoteMessage message) {
        Map<String, String> data = message.getData();
        String type = data.get("type");
        if (!isKnownEvent(type)) return;
        String title = clean(data.get("title"), 100);
        String body = clean(data.get("body"), 180);
        String id = clean(data.get("id"), 100);
        if (title.isEmpty() || body.isEmpty()) return;
        Runnable fallback = () -> showSystemNotification(type, title, body, id);
        LauncherActivity activity = LauncherActivity.foregroundActivity();
        if (activity != null) {
            activity.runOnUiThread(() -> activity.deliverForegroundPush(type, title, body, id, fallback));
        } else fallback.run();
    }

    private static boolean isKnownEvent(String type) {
        return "deposit_approved".equals(type) || "withdrawal_paid".equals(type)
            || "deposit_rejected".equals(type) || "withdrawal_rejected".equals(type)
            || "tournament_created".equals(type);
    }

    private static String clean(String value, int maxLength) {
        if (value == null) return "";
        String safe = value.replaceAll("[\\u0000-\\u001f\\u007f]", " ").trim();
        return safe.substring(0, Math.min(safe.length(), maxLength));
    }

    private void showSystemNotification(String type, String title, String body, String id) {
        NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;
        if (Build.VERSION.SDK_INT >= 33 &&
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return;
        boolean tournament = "tournament_created".equals(type);
        Intent intent = new Intent(this, LauncherActivity.class)
            .putExtra("pushTarget", tournament ? "tournaments" : "wallet")
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pendingIntent = PendingIntent.getActivity(
            this, id.hashCode(), intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        String channel = tournament ? GyroApplication.TOURNAMENT_CHANNEL : GyroApplication.PAYMENT_CHANNEL;
        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ? new Notification.Builder(this, channel)
            : new Notification.Builder(this);
        builder.setSmallIcon(R.drawable.gyro_icon)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(new Notification.BigTextStyle().bigText(body))
            .setContentIntent(pendingIntent)
            .setAutoCancel(true)
            .setCategory(tournament ? Notification.CATEGORY_EVENT : Notification.CATEGORY_STATUS)
            .setPriority(Notification.PRIORITY_HIGH);
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) builder.setSound(GyroApplication.soundUri(this, tournament));
        manager.notify(id.isEmpty() ? type.hashCode() : id.hashCode(), builder.build());
    }
}
