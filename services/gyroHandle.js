function buildGyroHandle(displayName, accountId) {
    const base = String(displayName || "")
        .normalize("NFKD")
        .replace(/\p{M}/gu, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "")
        .slice(0, 15)
        .replace(/_+$/g, "") || "player";
    const suffix = String(accountId || "").replace(/[^a-z0-9]/gi, "").slice(-8).toLowerCase();
    return `${base}_${suffix}`;
}

module.exports = { buildGyroHandle };
