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

    static String channelFor(String type, String id) {
        if ("chat_message".equals(type) || id.startsWith("chat_message:")) return GyroApplication.CHAT_CHANNEL;
        if ("tournament_entry_approved".equals(type)) return GyroApplication.ENTRY_APPROVED_CHANNEL;
        if ("tournament_entry_rejected".equals(type)) return GyroApplication.ENTRY_CANCELLED_CHANNEL;
        if ("tournament_created".equals(type) || "campaign_announcement".equals(type)) return GyroApplication.TOURNAMENT_CHANNEL;
        return GyroApplication.PAYMENT_CHANNEL;
    }

    private static boolean isKnownEvent(String type) {
        return "chat_message".equals(type) || "deposit_approved".equals(type) || "withdrawal_paid".equals(type)
            || "deposit_rejected".equals(type) || "withdrawal_rejected".equals(type)
            || "referral_reward_paid".equals(type)
            || "campaign_announcement".equals(type) || "campaign_reward_paid".equals(type)
            || "tournament_created".equals(type) || "tournament_entry_approved".equals(type)
            || "tournament_entry_rejected".equals(type);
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
        boolean entryApproved = "tournament_entry_approved".equals(type);
        boolean entryCancelled = "tournament_entry_rejected".equals(type);
        boolean chat = "chat_message".equals(type) || id.startsWith("chat_message:");
        String destination = "messages";
        if (id.matches("chat_message:(?:team:)?[a-f0-9]{24}:[a-f0-9]{24}")) {
            destination += "/" + id.substring("chat_message:".length(), id.lastIndexOf(':'));
        }
        boolean tournament = chat || "tournament_created".equals(type) || "campaign_announcement".equals(type) || entryApproved || entryCancelled;
        Intent intent = new Intent(this, LauncherActivity.class)
            .putExtra("pushTarget", chat ? destination : tournament ? "tournaments" : "wallet")
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pendingIntent = PendingIntent.getActivity(
            this, id.hashCode(), intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        String channel = channelFor(type, id);
        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ? new Notification.Builder(this, channel)
            : new Notification.Builder(this);
        builder.setSmallIcon(R.drawable.gyro_icon)
            .setVisibility(Notification.VISIBILITY_PRIVATE)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(new Notification.BigTextStyle().bigText(body))
            .setContentIntent(pendingIntent)
            .setAutoCancel(true)
            .setCategory(chat ? Notification.CATEGORY_MESSAGE : tournament ? Notification.CATEGORY_EVENT : Notification.CATEGORY_STATUS)
            .setPriority(Notification.PRIORITY_HIGH);
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            android.net.Uri sound = entryApproved ? GyroApplication.entryApprovedSoundUri(this)
                : entryCancelled ? GyroApplication.entryCancelledSoundUri(this)
                    : GyroApplication.soundUri(this, tournament);
            builder.setSound(sound).setDefaults(Notification.DEFAULT_VIBRATE);
        }
        manager.notify(id.isEmpty() ? type.hashCode() : id.hashCode(), builder.build());
    }
}
