package com.gyro.esports;

import android.app.AlertDialog;
import android.content.Intent;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.Arrays;

import java.net.URL;
import javax.net.ssl.HttpsURLConnection;

final class GyroUpdate {
    private final LauncherActivity owner;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable check = this::check;
    private boolean checking;
    private String offered;
    private AlertDialog dialog;

    GyroUpdate(LauncherActivity owner) {
        this.owner = owner;
    }

    void resume() {
        handler.removeCallbacks(check);
        if (waitingForSettings) {
            waitingForSettings = false;
            handler.post(() -> {
                if (allowed()) install();
                else retry("Install permission is off. You can enable it when you are ready.");
            });
        } else if (ready != null && !busy) {
            handler.post(this::install);
        }
        handler.postDelayed(check, 6000);
    }

    void pause() {
        handler.removeCallbacks(check);
    }

    void destroy() {
        cancelled = true;
        pause();
        if (dialog != null) dialog.dismiss();
    }

    private void check() {
        handler.postDelayed(check, 30 * 60 * 1000L);
        if (busy || ready != null || checking || (dialog != null && dialog.isShowing())) return;
        checking = true;
        new Thread(() -> {
            String result = null;
            try {
                String current = owner.getPackageManager()
                    .getPackageInfo(owner.getPackageName(), 0).versionName;
                if (current != null && current.startsWith("gyro-v")) {
                    String next = latest();
                    if (next != null && GyroRelease.compareVersions(current, next) < 0) {
                        result = next;
                    }
                }
            } catch (Exception ignored) {
                // An offline check or a non-release build must never block startup.
            }
            final String next = result;
            handler.post(() -> {
                checking = false;
                if (next == null || next.equals(offered) || owner.isFinishing() ||
                    owner.isDestroyed() || LauncherActivity.foregroundActivity() != owner) return;
                offered = next;
                dialog = new AlertDialog.Builder(owner)
                    .setTitle("Gyro update available")
                    .setMessage("Version " + next.substring(6) +
                        " is available. Download inside Gyro and confirm installation in Android.")
                    .setNegativeButton("Later", null)
                    .setPositiveButton("Update", (d, which) -> download(next))
                    .show();
            });
        }, "gyro-release-check").start();
    }

    private static String latest() throws java.io.IOException {
        HttpsURLConnection request = (HttpsURLConnection)
            new URL(GyroRelease.LATEST_RELEASE_URL).openConnection();
        try {
            request.setInstanceFollowRedirects(false);
            request.setUseCaches(false);
            request.setConnectTimeout(8000);
            request.setReadTimeout(8000);
            int status = request.getResponseCode();
            if (status != 302 && status != 301 && status != 307 && status != 308) return null;
            return GyroRelease.tagFromOfficialLatestRedirect(request.getHeaderField("Location"));
        } finally {
            request.disconnect();
        }
    }

    private volatile boolean cancelled;
    private boolean busy;
    private boolean waitingForSettings;
    private File ready;

    private boolean active() {
        return !owner.isFinishing() && !owner.isDestroyed() && LauncherActivity.foregroundActivity() == owner;
    }

    private void download(String version) {
        if (busy) return;
        busy = true;
        cancelled = false;
        dialog = new AlertDialog.Builder(owner)
            .setTitle("Downloading Gyro " + version.substring(6))
            .setMessage("Connecting to GitHub…")
            .setCancelable(false)
            .setNegativeButton("Cancel", (d, w) -> {
                cancelled = true;
                offered = null;
            }).show();
        new Thread(() -> {
            File result = null;
            try {
                result = fetch(version);
            } catch (Exception ignored) {
                // Never pass a partial or unverified archive to Android.
            }
            File apk = result;
            handler.post(() -> {
                busy = false;
                if (owner.isDestroyed() || owner.isFinishing()) return;
                dialog.dismiss();
                if (cancelled) return;
                ready = apk;
                if (apk == null) retry("Could not download or verify the update.");
                else install();
            });
        }, "gyro-apk-download").start();
    }

    private File fetch(String version) throws Exception {
        File dir = new File(owner.getCacheDir(), "verified-updates");
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException();
        File target = new File(dir, version + ".apk");
        if (target.isFile() && valid(target, version)) return target;
        File part = File.createTempFile("gyro-", ".apk", owner.getCacheDir());
        try {
            URL url = new URL(GyroRelease.downloadUrl(version));
            for (int hop = 0; hop < 4 && !cancelled; hop++) {
                if (!"https".equals(url.getProtocol()) || url.getUserInfo() != null ||
                    (url.getPort() != -1 && url.getPort() != 443) ||
                    !(url.getHost().equals("github.com") || url.getHost().equals("release-assets.githubusercontent.com") ||
                      url.getHost().equals("objects.githubusercontent.com"))) throw new IOException();
                HttpsURLConnection conn = (HttpsURLConnection) url.openConnection();
                try {
                    conn.setInstanceFollowRedirects(false);
                    conn.setConnectTimeout(15000);
                    conn.setReadTimeout(30000);
                    conn.setRequestProperty("Accept-Encoding", "identity");
                    int code = conn.getResponseCode();
                    if (code == 302 || code == 301 || code == 307 || code == 308) {
                        url = new URL(url, conn.getHeaderField("Location"));
                        continue;
                    }
                    if (code != 200) throw new IOException();
                    long size = conn.getContentLengthLong();
                    long limit = 100L * 1024 * 1024;
                    if (size > limit) throw new IOException();
                    long total = 0;
                    int previous = -2;
                    try (InputStream in = conn.getInputStream();
                         FileOutputStream out = new FileOutputStream(part)) {
                        byte[] data = new byte[65536];
                        int count;
                        while ((count = in.read(data)) != -1) {
                            total += count;
                            if (cancelled || total > limit) throw new IOException();
                            out.write(data, 0, count);
                            int percent = size > 0 ? (int)(100 * total / size) : -1;
                            if (percent != previous) {
                                previous = percent;

                                handler.post(() -> {
                                    if (!cancelled && busy) dialog.setMessage(percent < 0 ?
                                        "Downloading…" : percent + "% downloaded");
                                });
                            }
                        }
                    }
                    if (cancelled || (size >= 0 && total != size) || !valid(part, version)) throw new IOException();
                    if (!part.renameTo(target)) throw new IOException();
                    return target;
                } finally {
                    conn.disconnect();
                }
            }
            throw new IOException();
        } finally {
            part.delete();
        }
    }

    @SuppressWarnings("deprecation")
    private boolean valid(File apk, String version) throws Exception {
        PackageManager pm = owner.getPackageManager();
        int flags = Build.VERSION.SDK_INT >= 28 ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
        PackageInfo local = pm.getPackageInfo(owner.getPackageName(), flags);
        PackageInfo next = pm.getPackageArchiveInfo(apk.getAbsolutePath(), flags);
        if (next == null || !local.packageName.equals(next.packageName) || !version.equals(next.versionName)
            || GyroRelease.compareVersions(local.versionName, version) >= 0) return false;
        if (Build.VERSION.SDK_INT >= 28) {
            return next.getLongVersionCode() > local.getLongVersionCode() && next.signingInfo != null &&
                local.signingInfo != null && local.signingInfo.getApkContentsSigners().length > 0 &&
                Arrays.equals(local.signingInfo.getApkContentsSigners(), next.signingInfo.getApkContentsSigners());
        }
        return next.versionCode > local.versionCode && local.signatures != null && local.signatures.length > 0 &&
            Arrays.equals(local.signatures, next.signatures);
    }

    private boolean allowed() {
        return Build.VERSION.SDK_INT < 26 || owner.getPackageManager().canRequestPackageInstalls();
    }

    private void install() {
        if (!active() || ready == null) return;
        try {
            if (!allowed()) {
                waitingForSettings = true;
                owner.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + owner.getPackageName())));
                return;
            }
            Uri uri = FileProvider.getUriForFile(owner, owner.getPackageName() + ".updates", ready);
            owner.startActivity(new Intent(Intent.ACTION_VIEW)
                .setDataAndType(uri, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
            ready = null;
        } catch (RuntimeException error) {
            waitingForSettings = false;
            retry("Android could not open the installer.");
        }
    }

    private void retry(String message) {
        ready = null;
        if (!active()) {
            offered = null;
            return;
        }
        dialog = new AlertDialog.Builder(owner).setTitle("Gyro update")
            .setMessage(message).setNegativeButton("Later", null)
            .setPositiveButton("Retry", (d, w) -> download(offered)).show();
    }
}
