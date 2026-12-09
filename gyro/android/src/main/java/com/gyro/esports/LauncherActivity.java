package com.gyro.esports;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.LinearLayout;
import android.widget.Toast;
import com.google.firebase.messaging.FirebaseMessaging;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

public final class LauncherActivity extends Activity {
    private static final int GYRO_BACKGROUND = 0xff10121a;
    private static final int REQUEST_PUSH_PERMISSION = 13;
    private static final long FIRST_RETRY_MS = 2000;
    private static final long MAX_RETRY_MS = 15000;
    private static volatile LauncherActivity foreground;
    private WebView web;
    private boolean installAfterSettings;
    private boolean notificationPermissionPending;
    private String pendingPushRequest;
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
        installAfterSettings = savedInstanceState != null && savedInstanceState.getBoolean("installAfterSettings");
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

        try {
            web = new WebView(this);
        } catch (RuntimeException error) {
            android.util.Log.e("GyroWebView", "Could not initialize Android WebView", error);
            android.widget.TextView warning = new android.widget.TextView(this);
            warning.setPadding(32, 32, 32, 32);
            warning.setText("Gyro could not start Android System WebView. Update or enable Android System WebView in your device settings, then reopen Gyro.");
            layout.addView(warning);
            setContentView(layout);
            return;
        }
        web.setBackgroundColor(GYRO_BACKGROUND);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setUserAgentString(web.getSettings().getUserAgentString() + " GyroAndroid GyroExternalOAuth");
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.addJavascriptInterface(new GyroPushBridge(), "GyroAndroidPush");
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        web.setWebChromeClient(new android.webkit.WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, android.webkit.ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = callback;
                try {
                    startActivityForResult(params.createIntent(), 11);
                    return true;
                } catch (android.content.ActivityNotFoundException error) {
                    fileCallback = null;
                    callback.onReceiveValue(null);
                    return true;
                }
            }
        });
        web.setWebViewClient(new WebViewClient() {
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
                if (retryPage == null && isPlayerPage(Uri.parse(url))) retryDelayMillis = FIRST_RETRY_MS;
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if (!"https".equals(url.getScheme())) return true;
                String host = url.getHost();
                boolean mobileLogin = app.getHost().equals(host) &&
                    url.getPath() != null && url.getPath().startsWith("/gyro/api/auth/discord/mobile/open/");
                if (!mobileLogin && app.getHost().equals(host) && app.getPort() == url.getPort()) {
                    if (request.isForMainFrame() && isPlayerPage(url)) clearPlayerRetry();
                    return false;
                }
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, url));
                } catch (android.content.ActivityNotFoundException ignored) {
                    Toast.makeText(LauncherActivity.this, "No app can open this link.", Toast.LENGTH_SHORT).show();
                }
                return true;
            }
        });
        layout.addView(web, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1));
        setContentView(layout);
        maybeRequestNotificationPermission();
        if (getIntent().hasExtra("pushTarget")) navigateFromNotification(getIntent());
        else if (getIntent().getBooleanExtra("showRooms", false)) loadPlayerPage(app + "#rooms");
        else if (savedInstanceState == null || web.restoreState(savedInstanceState) == null) loadPlayerPage(app.toString());
        Updates.schedule(this);
        if (getIntent().getBooleanExtra("showUpdate", false)) checkForUpdate(true);
        else checkForUpdate(false);
    }

    private android.webkit.ValueCallback<Uri[]> fileCallback;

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
        if (web == null) return;
        if (intent.hasExtra("pushTarget")) navigateFromNotification(intent);
        if (intent.getBooleanExtra("showRooms", false)) loadPlayerPage(getString(R.string.gyro_url) + "#rooms");
        if (intent.getBooleanExtra("showUpdate", false)) checkForUpdate(true);
    }

    @Override protected void onResume() {
        super.onResume();
        foreground = this;
        roomHandler.post(roomPoll);
        schedulePlayerRetry();
    }

    @Override protected void onPause() {
        roomHandler.removeCallbacks(roomPoll);
        roomHandler.removeCallbacks(retryPlayerPage);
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
        String requestId = pendingPushRequest;
        pendingPushRequest = null;
        if (requestId == null || !isPlayerPage()) return;
        web.evaluateJavascript("window.gyroPush&&window.gyroPush.nativeTokenResult(" +
            org.json.JSONObject.quote(requestId) + "," + org.json.JSONObject.quote(token) + ",null)", null);
    }

    private boolean isPlayerPage() {
        return web != null && web.getUrl() != null && isPlayerPage(Uri.parse(web.getUrl()));
    }

    private boolean isPlayerPage(Uri actual) {
        Uri expected = Uri.parse(getString(R.string.gyro_url));
        return "https".equals(actual.getScheme()) && expected.getHost().equals(actual.getHost()) &&
            expected.getPort() == actual.getPort() && expected.getPath().equals(actual.getPath());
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
        });
    }

    private void navigateFromNotification(Intent intent) {
        String target = intent.getStringExtra("pushTarget");
        if (!"wallet".equals(target) && !"tournaments".equals(target)) target = "tournaments";
        loadPlayerPage(getString(R.string.gyro_url) + "#" + target);
        intent.removeExtra("pushTarget");
    }

    private void maybeRequestNotificationPermission() {
        if (Build.VERSION.SDK_INT < 33 || !GyroApplication.isConfigured() || notificationPermissionPending ||
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED ||
            getPreferences(MODE_PRIVATE).getBoolean("firstPushPermissionAsked", false)) return;
        getPreferences(MODE_PRIVATE).edit().putBoolean("firstPushPermissionAsked", true).apply();
        requestNotificationPermission();
    }

    private void requestNotificationPermission() {
        notificationPermissionPending = true;
        requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, REQUEST_PUSH_PERMISSION);
    }

    private final class GyroPushBridge {
        @JavascriptInterface
        public void requestToken(String requestId, boolean promptPermission) {
            runOnUiThread(() -> requestFcmRegistration(requestId, promptPermission));
        }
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
        String requestId = pendingPushRequest;
        pendingPushRequest = null;
        if (requestId == null || !isPlayerPage()) return;
        web.evaluateJavascript("window.gyroPush&&window.gyroPush.nativeTokenResult(" +
            org.json.JSONObject.quote(requestId) + ",null," + org.json.JSONObject.quote(error) + ")", null);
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
            fileCallback.onReceiveValue(android.webkit.WebChromeClient.FileChooserParams.parseResult(result, data));
            fileCallback = null;
        }
        if (request == 12 && installAfterSettings) {
            installAfterSettings = false;
            if (Build.VERSION.SDK_INT >= 26 && getPackageManager().canRequestPackageInstalls()) checkForUpdate(true);
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        if (web != null && retryPage == null &&
            (web.getUrl() == null || !web.getUrl().startsWith("https://gyro-offline.invalid/"))) web.saveState(state);
        state.putBoolean("installAfterSettings", installAfterSettings);
        state.putBoolean("notificationPermissionPending", notificationPermissionPending);
    }

    @Override
    public void onBackPressed() {
        if (web != null && web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    private void checkForUpdate(boolean interactive) {
        Updates.run(this, (version, ready, failed) -> runOnUiThread(() -> {
            if (isFinishing() || isDestroyed()) return;
            if (ready != null) {
                new AlertDialog.Builder(this).setTitle("Gyro " + version + " is ready")
                    .setMessage("The update has been downloaded. Android will ask you to confirm installation.")
                    .setNegativeButton("Later", null)
                    .setPositiveButton("Install", (dialog, which) -> install(ready)).show();
            } else if (interactive) {
                String message = failed ? "Update check failed. Try again later."
                    : version == null ? "Gyro is up to date." : "Downloading Gyro " + version + "…";
                Toast.makeText(this, message, Toast.LENGTH_LONG).show();
            }
        }));
    }

    private void install(Uri apk) {
        if (Build.VERSION.SDK_INT >= 26 && !getPackageManager().canRequestPackageInstalls()) {
            installAfterSettings = true;
            startActivityForResult(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName())), 12);
            return;
        }
        Intent installer = new Intent(Intent.ACTION_VIEW).setDataAndType(apk, "application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        try {
            startActivity(installer);
        } catch (android.content.ActivityNotFoundException error) {
            Toast.makeText(this, "Android could not open the update installer.", Toast.LENGTH_LONG).show();
        }
    }
}
