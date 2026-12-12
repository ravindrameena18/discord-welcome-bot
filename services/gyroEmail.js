const nodemailer = require("nodemailer");

const mailComposer = nodemailer.createTransport({ streamTransport: true, buffer: true });
const requestTimeoutMs = 10000;
const gmailErrorReasons = new Set([
    "SERVICE_DISABLED", "ACCESS_TOKEN_SCOPE_INSUFFICIENT", "RATE_LIMIT_EXCEEDED",
    "accessNotConfigured", "insufficientPermissions", "domainPolicy", "forbidden",
    "dailyLimitExceeded", "rateLimitExceeded", "userRateLimitExceeded"
]);

function gmailSettings() {
    const user = process.env.GYRO_GMAIL_USER?.trim();
    const clientId = process.env.GYRO_GOOGLE_CLIENT_ID?.trim();
    const clientSecret = process.env.GYRO_GOOGLE_CLIENT_SECRET?.trim();
    const refreshToken = process.env.GYRO_GOOGLE_REFRESH_TOKEN?.trim();
    const fromName = process.env.GYRO_EMAIL_FROM_NAME?.trim() || "Gyro Esports";

    if (!user || !clientId || !clientSecret || !refreshToken) return null;
    return { user, clientId, clientSecret, refreshToken, fromName };
}

function isGyroEmailConfigured() {
    return Boolean(gmailSettings());
}

function providerError(code) {
    return Object.assign(new Error(code), { code });
}

async function getAccessToken({ clientId, clientSecret, refreshToken }) {
    const response = await fetch("https://oauth2.googleapis.com/token", {
        redirect: "error",
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
            client_id: clientId,
            client_secret: clientSecret,
            refresh_token: refreshToken,
            grant_type: "refresh_token"
        }),
        signal: AbortSignal.timeout(requestTimeoutMs)
    });
    const result = await response.json().catch(() => null);
    if (!response.ok) {
        if (result?.error === "invalid_grant") throw providerError("GMAIL_REFRESH_TOKEN_REJECTED");
        if (result?.error === "invalid_client") throw providerError("GMAIL_OAUTH_CLIENT_REJECTED");
        throw providerError(`GMAIL_TOKEN_HTTP_${response.status}`);
    }
    if (typeof result?.access_token !== "string" || !result.access_token) {
        throw providerError("GMAIL_ACCESS_TOKEN_MISSING");
    }
    return result.access_token;
}

async function sendGyroEmailVerificationCode(email, code) {
    const settings = gmailSettings();
    if (!settings) throw providerError("EMAIL_PROVIDER_NOT_CONFIGURED");

    const from = { name: settings.fromName, address: settings.user };
    const { message } = await mailComposer.sendMail({
        from,
        to: { address: email },
        subject: "Your Gyro Esports verification code",
        text: `Your Gyro Esports verification code is ${code}. It expires in 10 minutes. If you did not request this code, you can ignore this email.`,
        html: `<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;padding:24px;color:#171923"><h1 style="font-size:22px">Verify your email</h1><p>Enter this code in Gyro Esports to finish creating your account:</p><p style="font-size:32px;font-weight:700;letter-spacing:8px;margin:24px 0">${code}</p><p>This code expires in 10 minutes. If you did not request it, you can ignore this email.</p></div>`
    });

    const accessToken = await getAccessToken(settings);
    const user = encodeURIComponent(settings.user);
    const response = await fetch(`https://gmail.googleapis.com/gmail/v1/users/${user}/messages/send`, {
        redirect: "error",
        method: "POST",
        headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json"
        },
        body: JSON.stringify({ raw: message.toString("base64url") }),
        signal: AbortSignal.timeout(requestTimeoutMs)
    });
    if (!response.ok) {
        const result = await response.json().catch(() => null);
        const error = result?.error;
        const details = Array.isArray(error?.details) ? error.details : [];
        const errors = Array.isArray(error?.errors) ? error.errors : [];
        const reason = [...details, ...errors].find(entry => gmailErrorReasons.has(entry?.reason))?.reason;
        const code = `GMAIL_SEND_HTTP_${response.status}`;
        throw providerError(reason ? `${code}_${reason}` : code);
    }
    await response.arrayBuffer().catch(() => null);
}

module.exports = { isGyroEmailConfigured, sendGyroEmailVerificationCode };
