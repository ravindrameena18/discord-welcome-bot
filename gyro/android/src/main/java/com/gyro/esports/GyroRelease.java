package com.gyro.esports;

import java.math.BigInteger;
import java.net.URI;
import java.net.URISyntaxException;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class GyroRelease {
    static final String LATEST_RELEASE_URL =
        "https://github.com/ravindrameena18/discord-welcome-bot/releases/latest";
    private static final Pattern TAG = Pattern.compile("^gyro-v([0-9]+)\\.([0-9]+)\\.([0-9]+)$");
    private static final Pattern RELEASE_PATH = Pattern.compile(
        "^/ravindrameena18/discord-welcome-bot/releases/tag/(gyro-v[0-9]+\\.[0-9]+\\.[0-9]+)$"
    );

    private GyroRelease() { }

    static String tagFromOfficialLatestRedirect(String value) {
        if (value == null) return null;
        try {
            URI uri = new URI(value);
            if (!"https".equalsIgnoreCase(uri.getScheme()) ||
                !"github.com".equalsIgnoreCase(uri.getHost()) ||
                (uri.getPort() != -1 && uri.getPort() != 443) || uri.getUserInfo() != null ||
                uri.getQuery() != null || uri.getFragment() != null) return null;
            Matcher matcher = RELEASE_PATH.matcher(uri.getPath() == null ? "" : uri.getPath());
            return matcher.matches() ? matcher.group(1) : null;
        } catch (URISyntaxException error) {
            return null;
        }
    }

    static int compareVersions(String current, String candidate) {
        BigInteger[] left = versionParts(current);
        BigInteger[] right = versionParts(candidate);
        for (int index = 0; index < left.length; index++) {
            int result = left[index].compareTo(right[index]);
            if (result != 0) return result;
        }
        return 0;
    }

    static String downloadUrl(String tag) {
        versionParts(tag);
        return "https://github.com/ravindrameena18/discord-welcome-bot/releases/download/" +
            tag + "/Gyro-Android.apk";
    }

    private static BigInteger[] versionParts(String value) {
        Matcher matcher = TAG.matcher(value == null ? "" : value);
        if (!matcher.matches()) throw new IllegalArgumentException("Invalid Gyro release version.");
        return new BigInteger[] {
            new BigInteger(matcher.group(1)),
            new BigInteger(matcher.group(2)),
            new BigInteger(matcher.group(3))
        };
    }
}
