const { createHash, randomBytes, scrypt, timingSafeEqual } = require("node:crypto");
const { promisify } = require("node:util");
const { Account, Session } = require("../models/GyroAccount");

const hashPassword = promisify(scrypt);
const sessionAge = 7 * 24 * 60 * 60 * 1000;
const digest = value => createHash("sha256").update(value).digest("hex");
const cookieName = "gyro_session";
const expires = { httpOnly: true, sameSite: "strict", path: "/gyro/api" };
const secureCookies = req => req.secure || Boolean(process.env.GYRO_PUBLIC_ORIGIN?.trim().startsWith("https://"));

function sessionId(req) {
    const token = req.headers.cookie?.match(/(?:^|; )gyro_session=([a-f0-9]{64})(?:;|$)/)?.[1];
    return token && digest(token);
}

function limitRequests(max, interval, keyFor = req => req.gyroUser?._id || req.ip) {
    const attempts = new Map();
    const cleanup = setInterval(() => {
        for (const [key, attempt] of attempts) {
            if (attempt.expiresAt <= Date.now()) attempts.delete(key);
        }
    }, interval);
    cleanup.unref();
    return (req, res, next) => {
        const key = keyFor(req);
        const now = Date.now();
        const previous = attempts.get(key);
        const attempt = previous?.expiresAt > now ? previous : { count: 0, expiresAt: now + interval };
        attempts.set(key, attempt);
        if (++attempt.count > max) return res.status(429).json({ error: "Too many attempts. Try again later." });
        next();
    };
}

async function startSession(req, res, userId, discordName) {
    const accountSession = randomBytes(32).toString("hex");
    await Session.create({
        _id: digest(accountSession), userId, discordName, expiresAt: new Date(Date.now() + sessionAge)
    });
    const previous = sessionId(req);
    if (previous) await Session.deleteOne({ _id: previous });
    res.cookie(cookieName, accountSession, { ...expires, maxAge: sessionAge, secure: secureCookies(req) });
}

function mountAuth(api) {
    api.use(async (req, res, next) => {
        const id = sessionId(req);
        if (id) {
            const session = await Session.findOne({ _id: id, expiresAt: { $gt: new Date() } }).lean();
            if (session?.discordName) {
                req.gyroUser = { _id: session.userId, username: session.discordName, provider: "discord" };
            } else if (session) {
                const account = await Account.findById(session.userId).select("username email displayName").lean();
                if (account) req.gyroUser = { ...account, username: account.displayName || account.email || account.username, provider: "email" };
            }
        }
        next();
    });

    const limitAuth = limitRequests(20, 10 * 60 * 1000, req => req.ip);
    let activePasswordChecks = 0;
    const limitPasswordWork = async (req, res) => {
        if (activePasswordChecks >= 4) {
            res.set("Retry-After", "5");
            return res.status(503).json({ error: "Sign-in is busy. Try again shortly." });
        }
        activePasswordChecks++;
        try {
            return await authenticate(req, res);
        } finally {
            activePasswordChecks--;
        }
    };
    async function authenticate(req, res) {
        const registering = req.params.action === "register";
        if (!registering && req.params.action !== "login") return res.sendStatus(404);
        const signInId = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
        const emailValid = signInId.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(signInId);
        const legacyUsername = !registering && /^[a-z0-9_]{3,24}$/.test(signInId);
        const password = req.body?.password;
        if ((!emailValid && !legacyUsername) || typeof password !== "string" || password.length < 10 || password.length > 128) {
            return res.status(400).json({ error: "Enter your email address and a password of 10–128 characters." });
        }

        let account;
        if (registering) {
            const displayName = typeof req.body?.displayName === "string" ? req.body.displayName.trim() : "";
            if (!displayName || displayName.length > 80) return res.status(400).json({ error: "Enter your name (up to 80 characters)." });
            if (password !== req.body?.confirmPassword) return res.status(400).json({ error: "Passwords do not match." });
            await Account.init();
            const salt = randomBytes(16).toString("hex");
            const passwordHash = (await hashPassword(password, salt, 64)).toString("hex");
            try {
                const id = "gyro_" + randomBytes(9).toString("hex");
                account = await Account.create({ _id: id, username: id, email: signInId, displayName, salt, passwordHash });
            } catch (error) {
                if (error.code === 11000) return res.status(409).json({ error: "An account already uses this email address." });
                throw error;
            }
        } else {
            account = await Account.findOne(emailValid ? { email: signInId } : { username: signInId, email: { $exists: false } }).lean();
            const candidate = await hashPassword(password, account?.salt || "gyro-login-placeholder-salt", 64);
            if (!account || !timingSafeEqual(candidate, Buffer.from(account.passwordHash, "hex"))) {
                return res.status(401).json({ error: "Sign-in details are incorrect." });
            }
        }

        await startSession(req, res, account._id);
        res.json({ username: account.displayName || account.email || account.username });
    }
    api.post("/auth/:action", limitAuth, limitPasswordWork);

    api.post("/logout", async (req, res) => {
        const id = sessionId(req);
        if (id) await Session.deleteOne({ _id: id });
        res.clearCookie(cookieName, { ...expires, secure: secureCookies(req) }).sendStatus(204);
    });
}

function requireAccount(req, res, next) {
    if (!req.gyroUser) return res.status(401).json({ error: "Sign in to continue." });
    next();
}

module.exports = { mountAuth, requireAccount, limitRequests, startSession };
