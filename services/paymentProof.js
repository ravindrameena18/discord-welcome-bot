function proofExtension(buffer) {
    if (!Buffer.isBuffer(buffer) || buffer.length < 16) return null;
    if (buffer.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) return "png";
    if (buffer.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex"))) return "jpg";
    if (buffer.subarray(0, 4).equals(Buffer.from("RIFF")) && buffer.subarray(8, 12).equals(Buffer.from("WEBP"))) return "webp";
    return null;
}

function isSupportedProof(buffer, contentType) {
    const expected = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" }[contentType];
    return Boolean(expected && proofExtension(buffer) === expected);
}

function safeProofUrl(value, { modalUpload = false } = {}) {
    if (typeof value !== "string") return null;
    try {
        const url = new URL(value);
        if (!["https://cdn.discordapp.com", "https://media.discordapp.net"].includes(url.origin) ||
            url.protocol !== "https:" || url.username || url.password || url.hash) return null;
        // Discord modal uploads are temporary. Never store them as review links.
        if (modalUpload && /^\/ephemeral-attachments\/\d+\/\d+\/[^/]+$/.test(url.pathname)) return url.href;
        if (!/^\/attachments\/\d+\/\d+\/[^/]+$/.test(url.pathname)) return null;
        return url.href;
    } catch {
        return null;
    }
}

async function downloadProof(value, maxBytes) {
    const url = safeProofUrl(value, { modalUpload: true });
    if (!url || !Number.isSafeInteger(maxBytes) || maxBytes < 1) return null;
    const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(10000) });
    if (!response.ok || !response.body || Number(response.headers.get("content-length")) > maxBytes) {
        await response.body?.cancel();
        return null;
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
        size += chunk.byteLength;
        if (size > maxBytes) return null;
        chunks.push(chunk);
    }
    return Buffer.concat(chunks, size);
}

module.exports = { proofExtension, isSupportedProof, safeProofUrl, downloadProof };
