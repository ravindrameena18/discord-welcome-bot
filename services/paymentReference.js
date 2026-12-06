function normalizePaymentReference(value) {
    if (typeof value !== "string") return null;
    const reference = value.trim().toUpperCase();
    return /^[A-Z0-9]{8,32}$/.test(reference) ? reference : null;
}

function isDuplicatePaymentReference(error) {
    return error.code === 11000 && Boolean(error.keyPattern?.paymentReference);
}

module.exports = { normalizePaymentReference, isDuplicatePaymentReference };
