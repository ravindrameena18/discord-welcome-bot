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

// Render's local ingress forwards through Cloudflare. Walk from the trusted
// end only. Never use an arbitrary client-supplied leftmost address.
// Edge ranges: https://www.cloudflare.com/ips-v4 and /ips-v6
function networks(cidrs) {
    const list = new (require("node:net").BlockList)();
    for (const cidr of cidrs.split(/\s+/)) {
        const [address, bits] = cidr.split("/");
        list.addSubnet(address, Number(bits), isIP(address) === 6 ? "ipv6" : "ipv4");
    }
    return ip => list.check(ip, isIP(ip) === 6 ? "ipv6" : "ipv4");
}
const internal = networks("127.0.0.0/8 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 169.254.0.0/16 0.0.0.0/8 ::/128 ::1/128 fc00::/7 fe80::/10");
const edge = networks(`173.245.48.0/20 103.21.244.0/22 103.22.200.0/22 103.31.4.0/22
    141.101.64.0/18 108.162.192.0/18 190.93.240.0/20 188.114.96.0/20 197.234.240.0/22
    198.41.128.0/17 162.158.0.0/15 104.16.0.0/13 104.24.0.0/14 172.64.0.0/13 131.0.72.0/22
    2400:cb00::/32 2606:4700::/32 2803:f800::/32 2405:b500::/32 2405:8100::/32 2a06:98c0::/29 2c0f:f248::/32`);

function playerIp(value) {
    const ip = normalizeIp(value);
    return ip && !internal(ip) && !edge(ip) ? ip : null;
}

function clientIp(req, render = process.env.RENDER === "true") {
    const peer = normalizeIp(req?.socket?.remoteAddress);
    if (render && (peer === "127.0.0.1" || peer === "::1")) {
        const chain = req.headers?.["x-forwarded-for"];
        if (typeof chain !== "string") return null;
        for (const raw of chain.split(",").reverse()) {
            const ip = normalizeIp(raw);
            if (!ip) return null;
            if (!internal(ip) && !edge(ip)) return ip;
        }
        return null;
    }
    return playerIp(req?.ip || peer);
}

module.exports = { clientIp, normalizeIp, playerIp };
