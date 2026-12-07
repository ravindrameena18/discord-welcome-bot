function proofExtension(buffer) {
    if (!buffer || buffer.length < 16) return null;
    if (buffer.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) return "png";
    if (buffer.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex"))) return "jpg";
    if (buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") return "webp";
    return null;
}

function isSupportedProof(buffer, contentType) {
    const expected = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" }[contentType];
    return Boolean(expected && proofExtension(buffer) === expected);
}

module.exports = { proofExtension, isSupportedProof };
