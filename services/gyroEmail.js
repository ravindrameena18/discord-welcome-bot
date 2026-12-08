const nodemailer = require("nodemailer");

function smtpSettings() {
    const user = process.env.GYRO_GMAIL_USER?.trim();
    const pass = process.env.GYRO_GMAIL_APP_PASSWORD?.replace(/\s+/g, "");
    const fromName = process.env.GYRO_EMAIL_FROM_NAME?.trim() || "Gyro Esports";
    if (!user || !pass) {
        const error = new Error("Gmail SMTP is not configured.");
        error.code = "EMAIL_PROVIDER_NOT_CONFIGURED";
        throw error;
    }
    return { user, pass, fromName };
}

async function sendGyroEmailVerificationCode(email, code) {
    const settings = smtpSettings();
    const transporter = nodemailer.createTransport({
        host: "smtp.gmail.com",
        port: 587,
        secure: false,
        requireTLS: true,
        auth: { user: settings.user, pass: settings.pass },
        connectionTimeout: 10000,
        greetingTimeout: 10000,
        socketTimeout: 15000
    });
    const from = { name: settings.fromName, address: settings.user };
    await transporter.sendMail({
        from,
        to: email,
        subject: "Your Gyro Esports verification code",
        text: `Your Gyro Esports verification code is ${code}. It expires in 10 minutes. If you did not request this code, you can ignore this email.`,
        html: `<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;padding:24px;color:#171923"><h1 style="font-size:22px">Verify your email</h1><p>Enter this code in Gyro Esports to finish creating your account:</p><p style="font-size:32px;font-weight:700;letter-spacing:8px;margin:24px 0">${code}</p><p>This code expires in 10 minutes. If you did not request it, you can ignore this email.</p></div>`
    });
}

module.exports = { sendGyroEmailVerificationCode };
