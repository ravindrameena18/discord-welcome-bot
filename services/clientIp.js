const { isIP } = require("node:net");

// Render's edge overwrites these client-IP headers. Do not use the leftmost
// X-Forwarded-For entry: Render appends its own address to caller-supplied chains.
function clientIp(req) {
    for (const header of ["cf-connecting-ip", "true-client-ip"]) {
        const value = req?.headers?.[header];
        if (typeof value !== "string") continue;
        const candidate = value.trim();
        if (!candidate || candidate.includes(",") || isIP(candidate) === 0) continue;
        return candidate;
    }
    return null;
}

module.exports = { clientIp };
