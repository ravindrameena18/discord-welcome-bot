const { isIP } = require("node:net");

function normalizeIp(value) {
    if (typeof value !== "string") return null;
    const address = value.trim();
    if (address.includes("%")) return null;
    const family = isIP(address);
    if (family === 4) return address;
    if (family !== 6) return null;
    const canonical = new URL("http://[" + address + "]/").hostname.slice(1, -1);
    const mapped = /^::ffff:([a-f0-9]+):([a-f0-9]+)$/.exec(canonical);
    if (!mapped) return canonical;
    const high = parseInt(mapped[1], 16);
    const low = parseInt(mapped[2], 16);
    return [high >> 8, high & 255, low >> 8, low & 255].join(".");
}

// Express applies the configured proxy trust boundary before resolving req.ip.
function clientIp(req) {
    return normalizeIp(req?.ip) || normalizeIp(req?.socket?.remoteAddress);
}

module.exports = { clientIp, normalizeIp };
