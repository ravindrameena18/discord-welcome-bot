const { parsePhoneNumberFromString } = require("libphonenumber-js");

module.exports = function parseMobile(value) {
    if (typeof value !== "string" || value.length > 24) return null;
    const compact = value.replace(/[\s().-]/g, "");
    // Older Indian accounts also stored national digits or 91 without a plus.
    const india = /^(?:\+?91)?([1-9]\d{9})$/.exec(compact);
    if (india) {
        const local = india[1];
        const phone = "+91" + local;
        return { phone, phoneAliases: [phone, local, "91" + local] };
    }
    if (!/^\+[1-9]\d{4,14}$/.test(compact) || compact.startsWith("+91")) return null;
    const parsed = parsePhoneNumberFromString(compact);
    if (!parsed?.isValid() || parsed.isNonGeographic()) return null;
    return { phone: parsed.number, phoneAliases: [parsed.number] };
};
