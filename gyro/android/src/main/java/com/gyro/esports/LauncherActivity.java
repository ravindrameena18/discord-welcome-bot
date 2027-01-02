package com.gyro.esports;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.webkit.CookieManager;
import androidx.webkit.WebMessageCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import java.util.Collections;
import org.json.JSONException;
import org.json.JSONObject;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.view.Gravity;
import android.view.View;
import android.widget.LinearLayout;
import android.widget.Toast;
import com.google.firebase.messaging.FirebaseMessaging;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

public final class LauncherActivity extends Activity {
    private WebView notificationGate;

    private boolean notificationsAllowed() {
        return (Build.VERSION.SDK_INT < 33 ||
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED)
            && getSystemService(android.app.NotificationManager.class).areNotificationsEnabled();
    }

    private void openNotificationSettings() {
        if (Build.VERSION.SDK_INT >= 26) {
            Intent settings = new Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, getPackageName());
            try {
                startActivity(settings);
                return;
            } catch (android.content.ActivityNotFoundException ignored) {
                // Some OEMs only expose the app details screen.
            }
        }
        startActivity(new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
            Uri.parse("package:" + getPackageName())));
    }

    private void showNotificationGate(LinearLayout layout) {
        // Isolated local page without scripts, network or the player bridge.
        notificationGate = new WebView(this);
        notificationGate.setBackgroundColor(GYRO_BACKGROUND);
        notificationGate.getSettings().setSupportZoom(false);
        notificationGate.getSettings().setBuiltInZoomControls(false);
        notificationGate.getSettings().setBlockNetworkLoads(true);
        notificationGate.getSettings().setAllowFileAccess(false);
        notificationGate.getSettings().setAllowContentAccess(false);
        notificationGate.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                String action = request.getUrl().toString();
                if ("gyro:settings".equals(action)) openNotificationSettings();
                if ("gyro:exit".equals(action)) finish();
                return true;
            }
        });
        layout.addView(notificationGate, new LinearLayout.LayoutParams(-1, -1));
        setContentView(layout);
        notificationGate.loadUrl("file:///android_asset/notifications.html");
        maybeRequestNotificationPermission();
    }

    private final GyroUpdate updates = new GyroUpdate(this);
    private static final int GYRO_BACKGROUND = 0xff10121a;
    private static final int REQUEST_PUSH_PERMISSION = 13;
    private static final long FIRST_RETRY_MS = 2000;
    private static final long MAX_RETRY_MS = 15000;
    private static volatile LauncherActivity foreground;
    private WebView web;
    private boolean notificationPermissionPending;
    private String pendingPushRequest;
    private androidx.webkit.JavaScriptReplyProxy pushReply;
    private Uri retryPage;
    private long retryDelayMillis = FIRST_RETRY_MS;
    private final Handler roomHandler = new Handler(Looper.getMainLooper());
    private final Runnable retryPlayerPage = () -> {
        if (foreground != this || web == null || retryPage == null) return;
        Uri page = retryPage;
        retryPage = null;
        web.loadUrl(page.toString());
    };
    private final Runnable roomPoll = new Runnable() {
        @Override public void run() {
            RoomAlerts.check(LauncherActivity.this);
            roomHandler.postDelayed(this, 15000);
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        notificationPermissionPending = savedInstanceState != null &&
            savedInstanceState.getBoolean("notificationPermissionPending");
        Uri app = Uri.parse(getString(R.string.gyro_url));
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        layout.setBackgroundColor(GYRO_BACKGROUND);
        getWindow().setBackgroundDrawable(new android.graphics.drawable.ColorDrawable(GYRO_BACKGROUND));
        if (Build.VERSION.SDK_INT >= 29) {
            getWindow().setStatusBarContrastEnforced(false);
            getWindow().setNavigationBarContrastEnforced(false);
        }
        if (Build.VERSION.SDK_INT >= 35) {
            layout.setOnApplyWindowInsetsListener((view, insets) -> {
                android.graphics.Insets bars = insets.getInsets(android.view.WindowInsets.Type.systemBars() |
                    android.view.WindowInsets.Type.displayCutout() | android.view.WindowInsets.Type.ime());
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return insets;
            });
        } else {
            getWindow().setStatusBarColor(GYRO_BACKGROUND);
            getWindow().setNavigationBarColor(GYRO_BACKGROUND);
            if (Build.VERSION.SDK_INT >= 28) getWindow().setNavigationBarDividerColor(GYRO_BACKGROUND);
        }

        if (!notificationsAllowed()) {
            showNotificationGate(layout);
            return;
        }
        try {
            web = new WebView(this);
            web.setBackgroundColor(GYRO_BACKGROUND);
            web.setVerticalScrollBarEnabled(false);
            web.setHorizontalScrollBarEnabled(false);
        } catch (RuntimeException error) {
            android.util.Log.e("GyroWebView", "Could not initialize Android WebView", error);
            android.widget.TextView warning = new android.widget.TextView(this);
            warning.setPadding(32, 32, 32, 32);
            warning.setText("Gyro could not start Android System WebView. Update or enable Android System WebView in your device settings, then reopen Gyro.");
            layout.addView(warning);
            setContentView(layout);
            return;
        }
        web.getSettings().setSupportZoom(false);
        web.getSettings().setBuiltInZoomControls(false);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setUserAgentString(web.getSettings().getUserAgentString() + " GyroAndroid GyroExternalOAuth");
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.getSettings().setMixedContentMode(android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        installPlayerChannels(app);
        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(web, false);
        web.setWebChromeClient(new android.webkit.WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, android.webkit.ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (!isPlayerPage() || fileCallback != null || params.getMode() != FileChooserParams.MODE_OPEN) return false;
                fileCallback = callback;
                try {
                    Intent picker = new Intent(Intent.ACTION_OPEN_DOCUMENT)
                        .addCategory(Intent.CATEGORY_OPENABLE).setType("image/*")
                        .putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"image/png", "image/jpeg", "image/webp"});
                    startActivityForResult(picker, 11);
                    return true;
                } catch (android.content.ActivityNotFoundException | SecurityException error) {
                    fileCallback = null;
                    callback.onReceiveValue(null);
                    return true;
                }
            }
        });
        web.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                cancelPageRequests();
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (!request.isForMainFrame() || !isPlayerPage(request.getUrl())) return;
                int code = error.getErrorCode();
                boolean transientError = code == ERROR_HOST_LOOKUP || code == ERROR_CONNECT ||
                    code == ERROR_TIMEOUT || code == ERROR_IO || code == ERROR_UNKNOWN;
                android.util.Log.w("GyroWebView", "Player page connection error: " + code);
                recoverPlayerPage(request.getUrl(), transientError);
            }

            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
                if (!request.isForMainFrame() || !isPlayerPage(request.getUrl())) return;
                int status = response.getStatusCode();
                if (status != 408 && status != 429 && (status < 500 || status >= 600)) return;
                android.util.Log.w("GyroWebView", "Player page HTTP status: " + status);
                recoverPlayerPage(request.getUrl(), status != 429);
            }

            @Override
            public void onPageCommitVisible(WebView view, String url) {
                Uri page = Uri.parse(url);
                if (retryPage == null && isPlayerPage(page)) {
                    retryDelayMillis = FIRST_RETRY_MS;
                }
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if (!request.isForMainFrame() || !"https".equals(url.getScheme()) ||
                    url.getHost() == null || url.getEncodedUserInfo() != null) return true;
                if (isPlayerPage(url)) {
                    clearPlayerRetry();
                    return false;
                }
                boolean mobileLogin = app.getEncodedAuthority().equalsIgnoreCase(url.getEncodedAuthority()) &&
                    url.getEncodedPath() != null && url.getEncodedPath().matches("/gyro/api/auth/discord/mobile/open/[a-f0-9]{64}");
                if (!isPlayerPage() || (!request.hasGesture() && !mobileLogin)) return true;
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, url));
                } catch (android.content.ActivityNotFoundException ignored) {
                    Toast.makeText(LauncherActivity.this, "No app can open this link.", Toast.LENGTH_SHORT).show();
                }
                return true;
            }
        });
        layout.addView(web, new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, 0, 1));
        setContentView(layout);
        if (getIntent().hasExtra("pushTarget")) navigateFromNotification(getIntent());
        else if (getIntent().getBooleanExtra("showRooms", false)) loadPlayerPage(app + "#rooms");
        else if (savedInstanceState == null || web.restoreState(savedInstanceState) == null) loadPlayerPage(app.toString());
    }

    private android.webkit.ValueCallback<Uri[]> fileCallback;

    private void cancelPageRequests() {
        pendingPushRequest = null;
        pushReply = null;
        if (fileCallback != null) {
            android.webkit.ValueCallback<Uri[]> callback = fileCallback;
            fileCallback = null;
            callback.onReceiveValue(null);
        }
    }

    private void installPlayerChannels(Uri app) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return;
        java.util.Set<String> origins = Collections.singleton("https://" + app.getEncodedAuthority());
        WebViewCompat.addWebMessageListener(web, "GyroInviteChannel", origins, (view, message, source, main, reply) -> {
            JSONObject data = playerMessage(message, source, main);
            if (data == null || !view.hasWindowFocus()) return;
            String code = data.optString("code", "");
            if (!code.matches("[A-Z0-9]{3,16}")) return;
            String link = "https://" + app.getEncodedAuthority() + "/gyro/app.html?ref=" + code;
            Intent send = new Intent(Intent.ACTION_SEND)
                .setType("text/plain")
                .putExtra(Intent.EXTRA_TITLE, "Invite to GYRO Esports")
                .putExtra(Intent.EXTRA_TEXT, "Join me on GYRO Esports! Use code " + code +
                    " for ₹10 tournament bonus. Tournament entry only.\n" + link);
            try {
                startActivity(Intent.createChooser(send, null));
            } catch (android.content.ActivityNotFoundException unavailable) {
                reply.postMessage("unavailable");
            }
        });
        WebViewCompat.addWebMessageListener(web, "GyroPushChannel", origins, (view, message, source, main, reply) -> {
            JSONObject data = playerMessage(message, source, main);
            if (data == null) return;
            String id = data.optString("id", "");
            if (!id.matches("[A-Za-z0-9_-]{1,40}")) return;
            pushReply = reply;
            requestFcmRegistration(id, data.optBoolean("promptPermission", false));
        });
    }

    private JSONObject playerMessage(WebMessageCompat message, Uri source, boolean main) {
        if (!main || isDestroyed() || !isPlayerPage() || source == null || !"https".equals(source.getScheme()) ||
            message.getType() != WebMessageCompat.TYPE_STRING) return null;
        String json = message.getData();
        if (json == null || json.length() > 256) return null;
        try {
            return new JSONObject(json);
        } catch (JSONException invalid) {
            return null;
        }
    }

    private void clearPlayerRetry() {
        roomHandler.removeCallbacks(retryPlayerPage);
        retryPage = null;
        retryDelayMillis = FIRST_RETRY_MS;
    }

    private void loadPlayerPage(String url) {
        clearPlayerRetry();
        web.loadUrl(url);
    }

    private void recoverPlayerPage(Uri page, boolean retryAutomatically) {
        roomHandler.removeCallbacks(retryPlayerPage);
        retryPage = retryAutomatically ? page : null;
        showOfflineScreen(web, page);
        schedulePlayerRetry();
    }

    private void schedulePlayerRetry() {
        if (retryPage == null || foreground != this) return;
        roomHandler.removeCallbacks(retryPlayerPage);
        roomHandler.postDelayed(retryPlayerPage, retryDelayMillis);
        retryDelayMillis = Math.min(MAX_RETRY_MS, retryDelayMillis * 2);
    }

    private void showOfflineScreen(WebView view, Uri app) {
        try (InputStream input = getAssets().open("offline.html");
             ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[4096];
            int count;
            while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
            String retryUrl = app.toString().replace("&", "&amp;").replace("\"", "&quot;").replace("<", "&lt;");
            String html = new String(output.toByteArray(), StandardCharsets.UTF_8)
                .replace("{{GYRO_RETRY_URL}}", retryUrl);
            view.loadDataWithBaseURL("https://gyro-offline.invalid/", html, "text/html", "UTF-8", null);
        } catch (IOException error) {
            android.util.Log.e("GyroWebView", "Could not load Gyro's offline screen", error);
            view.loadDataWithBaseURL("https://gyro-offline.invalid/", "<html><body style='background:#10121a;color:#f6f7fb;font:16px sans-serif;padding:24px'>Check your internet connection.</body></html>", "text/html", "UTF-8", null);
        }
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (web == null || !notificationsAllowed()) return;
        if (intent.hasExtra("pushTarget")) navigateFromNotification(intent);
        if (intent.getBooleanExtra("showRooms", false)) loadPlayerPage(getString(R.string.gyro_url) + "#rooms");
    }

    @Override protected void onResume() {
        super.onResume();
        boolean locked = !notificationsAllowed();
        if (locked != (notificationGate != null)) {
            if (web != null) web.setVisibility(View.GONE);
            recreate();
            return;
        }
        if (locked) return;
        updates.resume();
        foreground = this;
        roomHandler.post(roomPoll);
        schedulePlayerRetry();
    }

    @Override protected void onPause() {
        updates.pause();
        roomHandler.removeCallbacks(roomPoll);
        roomHandler.removeCallbacks(retryPlayerPage);
        // Persist the secure Gyro session cookie before Android backgrounds or
        // destroys the WebView after the user closes the app.
        CookieManager.getInstance().flush();
        if (foreground == this) foreground = null;
        super.onPause();
    }

    static LauncherActivity foregroundActivity() {
        return foreground;
    }

    static void onFcmTokenAvailable(String token) {
        LauncherActivity activity = foreground;
        if (activity != null) activity.runOnUiThread(() -> activity.deliverFcmToken(token));
    }

    private void deliverFcmToken(String token) {
        replyToPushRequest(token, null);
    }

    private void replyToPushRequest(String token, String error) {
        String id = pendingPushRequest;
        androidx.webkit.JavaScriptReplyProxy reply = pushReply;
        pendingPushRequest = null;
        pushReply = null;
        if (id == null || reply == null || !isPlayerPage()) return;
        try {
            reply.postMessage(new JSONObject().put("id", id).put("token", token).put("error", error).toString());
        } catch (JSONException ignored) {
            // The page will time out the request.
        }
    }

    private boolean isPlayerPage() {
        return web != null && web.getUrl() != null && isPlayerPage(Uri.parse(web.getUrl()));
    }

    private boolean isPlayerPage(Uri actual) {
        Uri expected = Uri.parse(getString(R.string.gyro_url));
        return "https".equals(actual.getScheme()) && actual.getEncodedUserInfo() == null &&
            expected.getEncodedAuthority().equalsIgnoreCase(actual.getEncodedAuthority()) &&
            expected.getEncodedPath().equals(actual.getEncodedPath());
    }

    void deliverForegroundPush(String type, String title, String body, String id, Runnable fallback) {
        if (foreground != this || isDestroyed() || !isPlayerPage()) {
            fallback.run();
            return;
        }
        org.json.JSONObject payload = new org.json.JSONObject();
        try {
            payload.put("id", id);
            payload.put("type", type);
            payload.put("title", title);
            payload.put("body", body);
        } catch (org.json.JSONException ignored) {
            fallback.run();
            return;
        }
        web.evaluateJavascript("window.gyroPush&&window.gyroPush.handleNativePush(" + payload + ")", result -> {
            if (!"true".equals(result) || foreground != this) fallback.run();
            else vibrateForegroundAlert(type, id);
        });
    }

    private void vibrateForegroundAlert(String type, String id) {
        android.app.NotificationManager manager = getSystemService(android.app.NotificationManager.class);
        android.media.AudioManager audio = getSystemService(android.media.AudioManager.class);
        if (manager == null || !manager.areNotificationsEnabled() || audio == null ||
            audio.getRingerMode() == android.media.AudioManager.RINGER_MODE_SILENT ||
            manager.getCurrentInterruptionFilter() != android.app.NotificationManager.INTERRUPTION_FILTER_ALL) return;
        if (android.os.Build.VERSION.SDK_INT >= 26) {
            android.app.NotificationChannel channel = manager.getNotificationChannel(
                GyroFirebaseMessagingService.channelFor(type, id));
            if (channel == null || !channel.shouldVibrate() ||
                channel.getImportance() < android.app.NotificationManager.IMPORTANCE_DEFAULT) return;
        }
        android.os.Vibrator motor = getSystemService(android.os.Vibrator.class);
        if (motor == null || !motor.hasVibrator()) return;
        android.media.AudioAttributes attributes = new android.media.AudioAttributes.Builder()
            .setUsage(android.media.AudioAttributes.USAGE_NOTIFICATION).build();
        if (android.os.Build.VERSION.SDK_INT >= 26) {
            motor.vibrate(android.os.VibrationEffect.createOneShot(180,
                android.os.VibrationEffect.DEFAULT_AMPLITUDE), attributes);
        } else motor.vibrate(180L, attributes);
    }

    private void navigateFromNotification(Intent intent) {
        String target = intent.getStringExtra("pushTarget");
        if (!"wallet".equals(target) && !"tournaments".equals(target)
            && (target == null || !target.matches("messages(?:/(?:team:)?[a-f0-9]{24})?"))) target = "tournaments";
        loadPlayerPage(getString(R.string.gyro_url) + "#" + target);
        intent.removeExtra("pushTarget");
    }

    private void maybeRequestNotificationPermission() {
        if (Build.VERSION.SDK_INT < 33 || notificationPermissionPending ||
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED ||
            getPreferences(MODE_PRIVATE).getBoolean("firstPushPermissionAsked", false)) return;
        getPreferences(MODE_PRIVATE).edit().putBoolean("firstPushPermissionAsked", true).apply();
        requestNotificationPermission();
    }

    private void requestNotificationPermission() {
        notificationPermissionPending = true;
        requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, REQUEST_PUSH_PERMISSION);
    }

    private void requestFcmRegistration(String requestId, boolean promptPermission) {
        if (requestId == null || !requestId.matches("[A-Za-z0-9_-]{1,40}") || !isPlayerPage()) return;
        pendingPushRequest = requestId;
        if (!GyroApplication.isConfigured()) {
            resolvePushRequest("Android push is not configured in this Gyro app version.");
            return;
        }
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            if (notificationPermissionPending) return;
            if (promptPermission) requestNotificationPermission();
            else resolvePushRequest("Allow notifications in Android settings to receive Gyro updates.");
            return;
        }
        try {
            GyroApplication.ensureInitialized(this);
            FirebaseMessaging.getInstance().register().addOnCompleteListener(this, task -> {
                if (!task.isSuccessful() && requestId.equals(pendingPushRequest)) {
                    resolvePushRequest("Android could not register notifications. Try again when online.");
                }
            });
        } catch (RuntimeException error) {
            resolvePushRequest("Android could not register notifications. Try again later.");
        }
    }

    private void resolvePushRequest(String error) {
        replyToPushRequest(null, error);
    }

    @Override
    public void onRequestPermissionsResult(int request, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(request, permissions, grantResults);
        if (request != REQUEST_PUSH_PERMISSION) return;
        notificationPermissionPending = false;
        if (pendingPushRequest == null) return;
        if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
            requestFcmRegistration(pendingPushRequest, false);
        } else {
            resolvePushRequest("Allow notifications in Android settings to receive Gyro updates.");
        }
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == 11 && fileCallback != null) {
            android.webkit.ValueCallback<Uri[]> callback = fileCallback;
            fileCallback = null;
            Uri image = result == RESULT_OK && data != null && isPlayerPage() ? data.getData() : null;
            callback.onReceiveValue(isPaymentImage(image) ? new Uri[]{image} : null);
        }
    }

    private boolean isPaymentImage(Uri image) {
        if (image == null || !"content".equals(image.getScheme()) || image.getAuthority() == null) return false;
        try {
            if (checkUriPermission(image, android.os.Process.myPid(), android.os.Process.myUid(),
                Intent.FLAG_GRANT_READ_URI_PERMISSION) != PackageManager.PERMISSION_GRANTED) return false;
            String type = getContentResolver().getType(image);
            return "image/jpeg".equals(type) || "image/png".equals(type) || "image/webp".equals(type);
        } catch (RuntimeException unavailable) {
            return false;
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        if (web != null && retryPage == null &&
            (web.getUrl() == null || !web.getUrl().startsWith("https://gyro-offline.invalid/"))) web.saveState(state);
        state.putBoolean("notificationPermissionPending", notificationPermissionPending);
    }

    @Override
    public void onBackPressed() {
        if (!isPlayerPage()) {
            navigateBack();
            return;
        }
        WebView current = web;
        current.evaluateJavascript("typeof window.gyroMessengerBack === 'function' && window.gyroMessengerBack()", result -> {
            if (current == web && !isFinishing() && !isDestroyed() && !"true".equals(result)) {
                navigateBack();
            }
        });
    }

    private void navigateBack() {
        if (web != null && web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        if (notificationGate != null) {
            ((LinearLayout) notificationGate.getParent()).removeView(notificationGate);
            notificationGate.destroy();
        }
        updates.destroy();
        cancelPageRequests();
        roomHandler.removeCallbacksAndMessages(null);
        if (web != null) {
            if (web.getParent() instanceof android.view.ViewGroup) {
                ((android.view.ViewGroup) web.getParent()).removeView(web);
            }
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }

}
