const { createHash, randomBytes } = require("node:crypto");
const { Routes } = require("discord.js");
const AdminSession = require("../models/GyroAdminSession");
const AdminAudit = require("../models/GyroAdminAudit");
const { clientIp } = require("../services/clientIp");

const cookieName = "gyro_admin_session";
const adminSessionAge = 8 * 60 * 60 * 1000;
const defaultWebAdminRoleId = "1579871021761306684";
const digest = value => createHash("sha256").update(value).digest("hex");
const ownerCache = new Map();
const adminRoleCache = new Map();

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

function webAdminRoleId() {
    const roleId = process.env.GYRO_WEB_ADMIN_ROLE_ID?.trim() || defaultWebAdminRoleId;
    return /^\d{17,20}$/.test(roleId) ? roleId : null;
}

async function resolveAdminRole(client, guildId, userId, force = false) {
    const cacheKey = guildId + ":" + userId;
    const cached = adminRoleCache.get(cacheKey);
    if (!force && cached && cached.expiresAt > Date.now()) return cached.role;

    const ownerId = await resolveGuildOwner(client, guildId, force);
    if (!ownerId) return undefined;
    if (ownerId === userId) {
        adminRoleCache.set(cacheKey, { role: "owner", expiresAt: Date.now() + 5000 });
        return "owner";
    }

    const roleId = webAdminRoleId();
    if (!roleId) return null;
    if (!client?.rest?.get) return undefined;
    try {
        const member = await client.rest.get(Routes.guildMember(guildId, userId));
        const role = Array.isArray(member?.roles) && member.roles.includes(roleId) ? "web_admin" : null;
        if (role) adminRoleCache.set(cacheKey, { role, expiresAt: Date.now() + 5000 });
        else adminRoleCache.delete(cacheKey);
        return role;
    } catch (error) {
        if (error?.status === 404 || error?.code === 10007) {
            adminRoleCache.delete(cacheKey);
            return null;
        }
        throw error;
    }
}

function clearGuildOwnerCache(guildId) {
    if (!guildId) {
        ownerCache.clear();
        adminRoleCache.clear();
        return;
    }
    ownerCache.delete(guildId);
    for (const key of adminRoleCache.keys()) {
        if (key.startsWith(guildId + ":")) adminRoleCache.delete(key);
    }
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

async function authenticateAdmin(client, guildId, req, res) {
    const token = getAdminToken(req);
    if (!token) {
        res.status(401).json({ error: "Sign in with the Discord server owner or Web Admin account." });
        return null;
    }
    const sessionHash = digest(token);
    const session = await AdminSession.findOne({ _id: sessionHash, guildId, expiresAt: { $gt: new Date() } }).lean();
    if (!session) {
        res.clearCookie(cookieName, adminCookieOptions(req));
        res.status(401).json({ error: "Admin session expired. Sign in again." });
        return null;
    }
    let role;
    try {
        const writing = !["GET", "HEAD"].includes(req.method);
        role = await resolveAdminRole(client, guildId, session.ownerId, writing);
    } catch {
        res.status(503).json({ error: "Could not verify Discord admin access. Try again shortly." });
        return null;
    }
    if (role === undefined) {
        res.status(503).json({ error: "Could not verify Discord admin access. Try again shortly." });
        return null;
    }
    if (!role) {
        await AdminSession.deleteOne({ _id: sessionHash });
        res.clearCookie(cookieName, adminCookieOptions(req));
        res.status(403).json({ code: "ADMIN_ACCESS_REQUIRED", error: "This Discord account no longer has Gyro admin access." });
        return null;
    }
    req.gyroAdmin = {
        id: session.ownerId,
        name: session.ownerName,
        guildId,
        sessionHash,
        ip: clientIp(req),
        role
    };
    return req.gyroAdmin;
}

function requireAdmin(client, guildId) {
    return async (req, res, next) => {
        if (!await authenticateAdmin(client, guildId, req, res)) return;
        return next();
    };
}

function requireOwner(client, guildId) {
    return async (req, res, next) => {
        const admin = await authenticateAdmin(client, guildId, req, res);
        if (!admin) return;
        if (admin.role !== "owner") {
            return res.status(403).json({ code: "OWNER_REQUIRED", error: "Only the Discord server owner can use this admin action." });
        }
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
    requireOwner,
    resolveAdminRole,
    resolveGuildOwner,
    revokeAdminSession,
    writeAdminAudit
};
