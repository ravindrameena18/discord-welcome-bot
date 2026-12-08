const { createHash, randomBytes } = require("node:crypto");
const { Routes } = require("discord.js");
const AdminSession = require("../models/GyroAdminSession");
const AdminAudit = require("../models/GyroAdminAudit");
const { clientIp } = require("../services/clientIp");

const cookieName = "gyro_admin_session";
const adminSessionAge = 8 * 60 * 60 * 1000;
const digest = value => createHash("sha256").update(value).digest("hex");
const ownerCache = new Map();

function secureCookie(req) {
    return Boolean(req.secure || process.env.GYRO_PUBLIC_ORIGIN?.trim().startsWith("https://"));
}

function adminCookieOptions(req) {
    return { httpOnly: true, secure: secureCookie(req), sameSite: "strict", path: "/gyro/api/admin" };
}

function getAdminToken(req) {
    const token = req.headers.cookie?.match(/(?:^|;\s*)gyro_admin_session=([a-f0-9]{64})(?:;|$)/)?.[1];
    return token || null;
}

async function resolveGuildOwner(client, guildId, force = false) {
    const cached = ownerCache.get(guildId);
    if (!force && cached && cached.expiresAt > Date.now()) return cached.ownerId;
    if (!client?.isReady?.() || !client.rest?.get || !/^\d{17,20}$/.test(guildId || "")) return null;
    try {
        const guild = await client.rest.get(Routes.guild(guildId));
        const ownerId = typeof guild?.owner_id === "string" && /^\d{17,20}$/.test(guild.owner_id)
            ? guild.owner_id : null;
        ownerCache.set(guildId, { ownerId, expiresAt: Date.now() + 5000 });
        return ownerId;
    } catch {
        ownerCache.delete(guildId);
        return null;
    }
}

function clearGuildOwnerCache(guildId) {
    if (guildId) ownerCache.delete(guildId);
    else ownerCache.clear();
}

async function createAdminSession(req, res, { guildId, ownerId, ownerName }) {
    const rawToken = randomBytes(32).toString("hex");
    const previousToken = getAdminToken(req);
    if (previousToken) await AdminSession.deleteOne({ _id: digest(previousToken) });
    const now = new Date();
    await AdminSession.create({
        _id: digest(rawToken), guildId, ownerId, ownerName,
        ip: clientIp(req), createdAt: now,
        expiresAt: new Date(now.getTime() + adminSessionAge)
    });
    res.cookie(cookieName, rawToken, { ...adminCookieOptions(req), maxAge: adminSessionAge });
    return digest(rawToken);
}

function requireAdmin(client, guildId) {
    return async (req, res, next) => {
        const token = getAdminToken(req);
        if (!token) return res.status(401).json({ error: "Sign in with the Discord server owner account." });
        const sessionHash = digest(token);
        const session = await AdminSession.findOne({ _id: sessionHash, guildId, expiresAt: { $gt: new Date() } }).lean();
        if (!session) {
            res.clearCookie(cookieName, adminCookieOptions(req));
            return res.status(401).json({ error: "Admin session expired. Sign in again." });
        }
        const ownerId = await resolveGuildOwner(client, guildId);
        if (!ownerId) return res.status(503).json({ error: "Could not verify the Discord server owner. Try again shortly." });
        if (session.ownerId !== ownerId) {
            await AdminSession.deleteOne({ _id: sessionHash });
            res.clearCookie(cookieName, adminCookieOptions(req));
            return res.status(403).json({ error: "Admin access is limited to the current Discord server owner." });
        }
        req.gyroAdmin = {
            id: session.ownerId,
            name: session.ownerName,
            guildId,
            sessionHash,
            ip: clientIp(req)
        };
        return next();
    };
}

async function revokeAdminSession(req, res) {
    const token = getAdminToken(req);
    if (token) await AdminSession.deleteOne({ _id: digest(token) });
    res.clearCookie(cookieName, adminCookieOptions(req));
}

async function writeAdminAudit(admin, action, targetId = null, reason = null, details = null, session = undefined) {
    const record = {
        guildId: admin.guildId,
        actorId: admin.id,
        action,
        targetId,
        reason: reason || null,
        ip: admin.ip || null,
        details
    };
    if (session) return AdminAudit.create([record], { session });
    return AdminAudit.create(record);
}

module.exports = {
    adminCookieOptions,
    clearGuildOwnerCache,
    createAdminSession,
    getAdminToken,
    requireAdmin,
    resolveGuildOwner,
    revokeAdminSession,
    writeAdminAudit
};
