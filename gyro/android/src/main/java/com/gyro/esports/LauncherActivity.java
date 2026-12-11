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
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.view.Gravity;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.Toast;
import com.google.android.gms.ads.AdError;
import com.google.android.gms.ads.AdListener;
import com.google.android.gms.ads.AdRequest;
import com.google.android.gms.ads.AdSize;
import com.google.android.gms.ads.AdView;
import com.google.android.gms.ads.FullScreenContentCallback;
import com.google.android.gms.ads.LoadAdError;
import com.google.android.gms.ads.MobileAds;
import com.google.android.gms.ads.rewarded.RewardedAd;
import com.google.android.gms.ads.rewarded.RewardedAdLoadCallback;
import com.google.android.ump.ConsentInformation;
import com.google.android.ump.ConsentInformation.PrivacyOptionsRequirementStatus;
import com.google.android.ump.ConsentRequestParameters;
import com.google.android.ump.UserMessagingPlatform;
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
    private FrameLayout adContainer;
    private AdView bannerAd;
    private RewardedAd rewardedAd;
    private ConsentInformation consentInformation;
    private boolean adsInitialized;
    private boolean bannerRequested;
    private boolean bannerLoaded;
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
        // Keep the HTML layer transparent so its inline banner slot can reveal
        // the native AdView positioned beneath the WebView. Page dialogs remain
        // in the WebView and therefore render above the banner.
        web.setBackgroundColor(android.graphics.Color.TRANSPARENT);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setUserAgentString(web.getSettings().getUserAgentString() + " GyroAndroid GyroExternalOAuth");
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.addJavascriptInterface(new GyroPushBridge(), "GyroAndroidPush");
        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(web, false);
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
                Uri page = Uri.parse(url);
                if (retryPage == null && isPlayerPage(page)) {
                    retryDelayMillis = FIRST_RETRY_MS;
                }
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
        FrameLayout webLayer = new FrameLayout(this);
        adContainer = new FrameLayout(this);
        adContainer.setBackgroundColor(android.graphics.Color.TRANSPARENT);
        adContainer.setVisibility(View.GONE);
        webLayer.addView(adContainer, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        webLayer.addView(web, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        layout.addView(webLayer, new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, 0, 1));
        web.addJavascriptInterface(new GyroAdsBridge(), "GyroAndroidAds");
        setContentView(layout);
        requestAdsConsent();
        maybeRequestNotificationPermission();
        if (getIntent().hasExtra("pushTarget")) navigateFromNotification(getIntent());
        else if (getIntent().getBooleanExtra("showRooms", false)) loadPlayerPage(app + "#rooms");
        else if (savedInstanceState == null || web.restoreState(savedInstanceState) == null) loadPlayerPage(app.toString());
    }

    private android.webkit.ValueCallback<Uri[]> fileCallback;

    private boolean adsEnabled() {
        return BuildConfig.GYRO_ANDROID_ADS_ENABLED;
    }

    private void requestAdsConsent() {
        if (!adsEnabled()) return;
        try {
            consentInformation = UserMessagingPlatform.getConsentInformation(this);
            ConsentRequestParameters parameters = new ConsentRequestParameters.Builder().build();
            consentInformation.requestConsentInfoUpdate(this, parameters,
                () -> UserMessagingPlatform.loadAndShowConsentFormIfRequired(this, error -> onConsentUpdated()),
                error -> onConsentUpdated());
            if (consentInformation.canRequestAds()) initializeAds();
        } catch (RuntimeException error) {
            android.util.Log.w("GyroAds", "Could not collect ad consent", error);
        }
    }

    private void onConsentUpdated() {
        dispatchPrivacyOptionsRequired();
        if (consentInformation != null && consentInformation.canRequestAds()) initializeAds();
        else dispatchAdsUnavailable();
    }

    private void initializeAds() {
        if (adsInitialized || !adsEnabled() || isDestroyed()) return;
        adsInitialized = true;
        MobileAds.initialize(this, status -> runOnUiThread(() -> {
            if (isDestroyed() || web == null) return;
            loadBannerAd();
            loadRewardedAd();
        }));
    }

    private void loadBannerAd() {
        if (!adsEnabled() || consentInformation == null || !consentInformation.canRequestAds() ||
            !bannerRequested || bannerAd != null || adContainer == null) return;
        bannerAd = new AdView(this);
        bannerAd.setAdUnitId(BuildConfig.GYRO_ADMOB_BANNER_AD_UNIT_ID);
        int widthDp = Math.max(1, Math.round(getResources().getDisplayMetrics().widthPixels /
            getResources().getDisplayMetrics().density));
        AdSize adSize = AdSize.getLargeAnchoredAdaptiveBannerAdSize(this, widthDp);
        bannerAd.setAdSize(adSize);
        bannerAd.setAdListener(new AdListener() {
            @Override public void onAdLoaded() {
                bannerLoaded = true;
                dispatchNativeBannerReady(true);
                updateBannerVisibility();
            }

            @Override public void onAdFailedToLoad(LoadAdError error) {
                bannerLoaded = false;
                AdView failedBanner = bannerAd;
                bannerAd = null;
                if (failedBanner != null) {
                    adContainer.removeView(failedBanner);
                    failedBanner.destroy();
                }
                dispatchNativeBannerReady(false);
                updateBannerVisibility();
                android.util.Log.w("GyroAds", "Banner failed to load: " + error.getCode());
                roomHandler.postDelayed(() -> {
                    if (!bannerRequested || isDestroyed()) return;
                    loadBannerAd();
                }, 30000);
            }
        });
        adContainer.addView(bannerAd, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT,
            Gravity.TOP | Gravity.CENTER_HORIZONTAL));
        bannerAd.loadAd(new AdRequest.Builder().build());
    }

    private void updateBannerVisibility() {
        if (adContainer == null) return;
        if (!bannerRequested || !bannerLoaded || bannerAd == null) {
            adContainer.setVisibility(View.GONE);
            return;
        }
        if (web != null) web.evaluateJavascript("window.GyroAds&&window.GyroAds.syncNativeBannerPosition()", null);
    }

    private void dispatchNativeBannerReady(boolean ready) {
        if (web == null || !isPlayerPage()) return;
        int heightDp = bannerAd == null || bannerAd.getAdSize() == null ? 0 : bannerAd.getAdSize().getHeight();
        web.evaluateJavascript("window.GyroAds&&window.GyroAds.nativeBannerReady(" + ready + "," + heightDp + ")", null);
    }

    private void loadRewardedAd() {
        if (!adsEnabled() || consentInformation == null || !consentInformation.canRequestAds() ||
            rewardedAd != null || isDestroyed()) return;
        RewardedAd.load(this, BuildConfig.GYRO_ADMOB_REWARDED_AD_UNIT_ID,
            new AdRequest.Builder().build(), new RewardedAdLoadCallback() {
                @Override public void onAdLoaded(RewardedAd ad) {
                    rewardedAd = ad;
                    dispatchAdsReady(true);
                    ad.setFullScreenContentCallback(new FullScreenContentCallback() {
                        @Override public void onAdDismissedFullScreenContent() {
                            rewardedAd = null;
                            if (web != null && isPlayerPage()) {
                                web.evaluateJavascript("window.GyroAds&&window.GyroAds.nativeAdClosed()", null);
                            }
                            loadRewardedAd();
                        }

                        @Override public void onAdFailedToShowFullScreenContent(AdError error) {
                            rewardedAd = null;
                            dispatchAdsReady(false);
                            loadRewardedAd();
                        }
                    });
                }

                @Override public void onAdFailedToLoad(LoadAdError error) {
                    rewardedAd = null;
                    dispatchAdsReady(false);
                    android.util.Log.w("GyroAds", "Rewarded ad failed to load: " + error.getCode());
                    roomHandler.postDelayed(LauncherActivity.this::loadRewardedAd, 30000);
                }
            });
    }

    private void dispatchAdsReady(boolean ready) {
        if (web == null || !isPlayerPage()) return;
        web.evaluateJavascript("window.GyroAds&&window.GyroAds.nativeReady(" + ready + ")", null);
    }

    private void dispatchPrivacyOptionsRequired() {
        if (web == null || !isPlayerPage() || consentInformation == null) return;
        boolean required = consentInformation.getPrivacyOptionsRequirementStatus() == PrivacyOptionsRequirementStatus.REQUIRED;
        web.evaluateJavascript("window.GyroAds&&window.GyroAds.nativePrivacyOptionsRequired(" + required + ")", null);
    }

    private void dispatchAdsUnavailable() {
        if (web == null || !isPlayerPage()) return;
        web.evaluateJavascript("window.GyroAds&&window.GyroAds.nativeConsentUnavailable()", null);
    }

    private void showRewardedAd() {
        if (!adsEnabled() || !isPlayerPage() || rewardedAd == null || isFinishing() || isDestroyed()) {
            dispatchAdsReady(false);
            return;
        }
        RewardedAd ad = rewardedAd;
        rewardedAd = null;
        ad.show(this, reward -> {
            if (web != null && isPlayerPage()) {
                web.evaluateJavascript("window.GyroAds&&window.GyroAds.nativeRewardEarned()", null);
            }
        });
    }

    private final class GyroAdsBridge {
        @JavascriptInterface public boolean isEnabled() { return adsEnabled(); }

        @JavascriptInterface public boolean canRequestAds() {
            return adsEnabled() && consentInformation != null && consentInformation.canRequestAds();
        }

        @JavascriptInterface public boolean privacyOptionsRequired() {
            return consentInformation != null && consentInformation.getPrivacyOptionsRequirementStatus() ==
                PrivacyOptionsRequirementStatus.REQUIRED;
        }

        @JavascriptInterface public void setBannerVisible(boolean visible) {
            runOnUiThread(() -> {
                if (!isPlayerPage()) return;
                bannerRequested = visible;
                if (visible) loadBannerAd();
                updateBannerVisibility();
                if (visible && bannerLoaded) dispatchNativeBannerReady(true);
            });
        }

        @JavascriptInterface public void setBannerPosition(float topCssPixels, boolean visible) {
            runOnUiThread(() -> {
                if (adContainer == null || bannerAd == null || !bannerRequested || !bannerLoaded || !visible) {
                    if (adContainer != null) adContainer.setVisibility(View.GONE);
                    return;
                }
                FrameLayout.LayoutParams params = (FrameLayout.LayoutParams) bannerAd.getLayoutParams();
                float density = getResources().getDisplayMetrics().density;
                params.topMargin = Math.max(0, Math.round(topCssPixels * density));
                bannerAd.setLayoutParams(params);
                adContainer.setVisibility(View.VISIBLE);
            });
        }

        @JavascriptInterface public void showRewarded() {
            runOnUiThread(LauncherActivity.this::showRewardedAd);
        }

        @JavascriptInterface public void openPrivacyOptions() {
            runOnUiThread(() -> {
                if (!adsEnabled() || !isPlayerPage()) return;
                UserMessagingPlatform.showPrivacyOptionsForm(LauncherActivity.this, error -> {
                    onConsentUpdated();
                });
            });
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
        if (web == null) return;
        if (intent.hasExtra("pushTarget")) navigateFromNotification(intent);
        if (intent.getBooleanExtra("showRooms", false)) loadPlayerPage(getString(R.string.gyro_url) + "#rooms");
    }

    @Override protected void onResume() {
        super.onResume();
        foreground = this;
        if (bannerAd != null) bannerAd.resume();
        roomHandler.post(roomPoll);
        schedulePlayerRetry();
    }

    @Override protected void onPause() {
        roomHandler.removeCallbacks(roomPoll);
        roomHandler.removeCallbacks(retryPlayerPage);
        if (bannerAd != null) bannerAd.pause();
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
        if (web != null && web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        roomHandler.removeCallbacksAndMessages(null);
        if (bannerAd != null) {
            bannerAd.destroy();
            bannerAd = null;
        }
        super.onDestroy();
    }

}
