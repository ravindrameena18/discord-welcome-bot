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
    static final String PAYMENT_CHANNEL = "gyro_payments";
    static final String TOURNAMENT_CHANNEL = "gyro_tournaments";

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
            if (manager != null) manager.createNotificationChannels(java.util.Arrays.asList(payments, tournaments));
        }
    }

    static Uri soundUri(Context context, boolean tournament) {
        return Uri.parse("android.resource://" + context.getPackageName() + "/raw/" +
            (tournament ? "notification" : "payment"));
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
