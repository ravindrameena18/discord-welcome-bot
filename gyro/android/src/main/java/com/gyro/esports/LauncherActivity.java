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
    private final GyroUpdate updates = new GyroUpdate(this);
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
        setContentView(layout);
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            requestAdsConsent();
            maybeRequestNotificationPermission();
        }
        if (getIntent().hasExtra("pushTarget")) navigateFromNotification(getIntent());
        else if (getIntent().getBooleanExtra("showRooms", false)) loadPlayerPage(app + "#rooms");
        else if (savedInstanceState == null || web.restoreState(savedInstanceState) == null) loadPlayerPage(app.toString());
    }

    private android.webkit.ValueCallback<Uri[]> fileCallback;

    private void cancelPageRequests() {
        pendingPushRequest = null;
        pushReply = null;
        bannerRequested = false;
        if (adContainer != null) adContainer.setVisibility(View.GONE);
        if (fileCallback != null) {
            android.webkit.ValueCallback<Uri[]> callback = fileCallback;
            fileCallback = null;
            callback.onReceiveValue(null);
        }
    }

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
        if (canRequestAds()) {
            initializeAds();
        } else {
            rewardedAd = null;
            adsInitialized = false;
            bannerLoaded = false;
            adContainer.setVisibility(View.GONE);
            if (bannerAd != null) {
                adContainer.removeView(bannerAd);
                bannerAd.destroy();
                bannerAd = null;
            }
            dispatchNativeBannerReady(false);
            dispatchAdsUnavailable();
        }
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
        AdView loadingBanner = bannerAd;
        bannerAd.setAdListener(new AdListener() {
            @Override public void onAdLoaded() {
                if (bannerAd != loadingBanner || !canRequestAds()) return;
                bannerLoaded = true;
                dispatchNativeBannerReady(true);
                updateBannerVisibility();
            }

            @Override public void onAdFailedToLoad(LoadAdError error) {
                if (bannerAd != loadingBanner) return;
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
                    if (!canRequestAds() || isDestroyed()) return;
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
        if (!canRequestAds() || !isPlayerPage() || rewardedAd == null || isFinishing() || isDestroyed()) {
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

    private boolean canRequestAds() {
        return adsEnabled() && consentInformation != null && consentInformation.canRequestAds();
    }

    private void installPlayerChannels(Uri app) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return;
        java.util.Set<String> origins = Collections.singleton("https://" + app.getEncodedAuthority());
        WebViewCompat.addWebMessageListener(web, "GyroPushChannel", origins, (view, message, source, main, reply) -> {
            JSONObject data = playerMessage(message, source, main);
            if (data == null) return;
            String id = data.optString("id", "");
            if (!id.matches("[A-Za-z0-9_-]{1,40}")) return;
            pushReply = reply;
            requestFcmRegistration(id, data.optBoolean("promptPermission", false));
        });
        if (!adsEnabled()) return;
        WebViewCompat.addWebMessageListener(web, "GyroAdChannel", origins, (view, message, source, main, reply) -> {
            JSONObject data = playerMessage(message, source, main);
            if (data == null) return;
            switch (data.optString("action", "")) {
                case "state":
                    dispatchPrivacyOptionsRequired();
                    if (canRequestAds() && rewardedAd != null) dispatchAdsReady(true);
                    else if (!canRequestAds()) dispatchAdsUnavailable();
                    break;
                case "banner":
                    bannerRequested = data.optBoolean("visible", false);
                    if (bannerRequested) loadBannerAd();
                    updateBannerVisibility();
                    if (bannerRequested && bannerLoaded && canRequestAds()) dispatchNativeBannerReady(true);
                    break;
                case "position":
                    positionBanner(data.optDouble("top", -1), data.optBoolean("visible", false));
                    break;
                case "reward":
                    showRewardedAd();
                    break;
                case "privacy":
                    UserMessagingPlatform.showPrivacyOptionsForm(this, error -> onConsentUpdated());
                    break;
            }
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

    private void positionBanner(double top, boolean visible) {
        if (adContainer == null) return;
        float density = getResources().getDisplayMetrics().density;
        if (!visible || !bannerRequested || !bannerLoaded || bannerAd == null || !canRequestAds() ||
            !Double.isFinite(top) || top < 0 || top * density > web.getHeight()) {
            adContainer.setVisibility(View.GONE);
            return;
        }
        FrameLayout.LayoutParams params = (FrameLayout.LayoutParams) bannerAd.getLayoutParams();
        params.topMargin = (int) Math.round(top * density);
        bannerAd.setLayoutParams(params);
        adContainer.setVisibility(View.VISIBLE);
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
        updates.resume();
        foreground = this;
        if (bannerAd != null) bannerAd.resume();
        roomHandler.post(roomPoll);
        schedulePlayerRetry();
    }

    @Override protected void onPause() {
        updates.pause();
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
        if (web != null && web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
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
        if (bannerAd != null) {
            bannerAd.destroy();
            bannerAd = null;
        }
        super.onDestroy();
    }

}
