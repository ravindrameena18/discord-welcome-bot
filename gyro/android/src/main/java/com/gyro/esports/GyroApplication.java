package com.gyro.esports;

import android.app.Application;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.Build;
import com.google.firebase.FirebaseApp;
import com.google.firebase.FirebaseOptions;

public final class GyroApplication extends Application {
    static final String CHAT_CHANNEL = "gyro_chat";
    static final String PAYMENT_CHANNEL = "gyro_payments";
    static final String TOURNAMENT_CHANNEL = "gyro_tournaments";
    static final String ENTRY_APPROVED_CHANNEL = "gyro_entry_approved";
    static final String ENTRY_CANCELLED_CHANNEL = "gyro_entry_cancelled";

    @Override public void onCreate() {
        super.onCreate();
        ensureInitialized(this);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager manager = getSystemService(NotificationManager.class);
            NotificationChannel payments = new NotificationChannel(
                PAYMENT_CHANNEL, "Gyro payments", NotificationManager.IMPORTANCE_HIGH
            );
            payments.setDescription("Deposit and withdrawal updates from Gyro Esports.");
            payments.setSound(soundUri(this, false),
                new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION).build());
            NotificationChannel tournaments = new NotificationChannel(
                TOURNAMENT_CHANNEL, "Gyro tournaments", NotificationManager.IMPORTANCE_HIGH
            );
            tournaments.setDescription("New tournament announcements from Gyro Esports.");
            tournaments.setSound(soundUri(this, true),
                new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION).build());
            NotificationChannel chat = new NotificationChannel(
                CHAT_CHANNEL, "Gyro messages", NotificationManager.IMPORTANCE_HIGH
            );
            chat.setSound(soundUri(this, true),
                new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION).build());
            NotificationChannel entryApproved = new NotificationChannel(
                ENTRY_APPROVED_CHANNEL, "Tournament entry approved", NotificationManager.IMPORTANCE_HIGH
            );
            entryApproved.setDescription("A tournament entry request was approved.");
            entryApproved.setSound(entryApprovedSoundUri(this),
                new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION).build());
            NotificationChannel entryCancelled = new NotificationChannel(
                ENTRY_CANCELLED_CHANNEL, "Tournament entry declined", NotificationManager.IMPORTANCE_HIGH
            );
            entryCancelled.setDescription("A tournament entry request was declined.");
            entryCancelled.setSound(entryCancelledSoundUri(this),
                new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION).build());
            java.util.List<NotificationChannel> channels = java.util.Arrays.asList(
                payments, tournaments, chat, entryApproved, entryCancelled);
            for (NotificationChannel channel : channels) channel.enableVibration(true);
            if (manager != null) manager.createNotificationChannels(channels);
        }
    }

    static Uri soundUri(Context context, boolean tournament) {
        return Uri.parse("android.resource://" + context.getPackageName() + "/raw/" +
            (tournament ? "notification" : "payment"));
    }

    static Uri entryApprovedSoundUri(Context context) {
        return Uri.parse("android.resource://" + context.getPackageName() + "/raw/entry_approved");
    }

    static Uri entryCancelledSoundUri(Context context) {
        return Uri.parse("android.resource://" + context.getPackageName() + "/raw/entry_cancelled");
    }

    static boolean isConfigured() {
        return !BuildConfig.FIREBASE_API_KEY.isEmpty()
            && !BuildConfig.FIREBASE_APP_ID.isEmpty()
            && !BuildConfig.FIREBASE_PROJECT_ID.isEmpty()
            && !BuildConfig.FIREBASE_SENDER_ID.isEmpty();
    }

    static void ensureInitialized(Context context) {
        if (!isConfigured() || !FirebaseApp.getApps(context).isEmpty()) return;
        FirebaseOptions options = new FirebaseOptions.Builder()
            .setApiKey(BuildConfig.FIREBASE_API_KEY)
            .setApplicationId(BuildConfig.FIREBASE_APP_ID)
            .setProjectId(BuildConfig.FIREBASE_PROJECT_ID)
            .setGcmSenderId(BuildConfig.FIREBASE_SENDER_ID)
            .build();
        FirebaseApp.initializeApp(context, options);
    }
}
