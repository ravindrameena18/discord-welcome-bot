const { Resolver } = require("node:dns/promises");

const resolver = new Resolver({ timeout: 1800, tries: 1 });
const emailAtom = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+$/i;
const domainLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

function validEmail(email) {
    if (email.length > 254) return false;
    const [address, domain, extra] = email.split("@");
    if (!address || address.length > 64 || !domain || extra !== undefined) return false;
    const labels = domain.split(".");
    return address.split(".").every(part => emailAtom.test(part)) &&
        labels.length >= 2 && labels.every(label => domainLabel.test(label)) && /[a-z]/i.test(labels.at(-1));
}

function missingRecord(error) {
    return error.code === "ENODATA" || error.code === "ENOTFOUND";
}

async function canReceiveMail(domain) {
    try {
        const exchanges = await resolver.resolveMx(domain);
        if (exchanges.length) return exchanges.some(({ exchange }) => exchange && exchange !== ".");
    } catch (error) {
        if (error.code === "ENOTFOUND") return false;
        if (error.code !== "ENODATA") throw error;
    }

    // SMTP can deliver to a domain's address records when there is no MX record.
    const addressRecords = await Promise.allSettled([resolver.resolve4(domain), resolver.resolve6(domain)]);
    if (addressRecords.some(record => record.status === "fulfilled" && record.value.length)) return true;
    const temporaryFailure = addressRecords.find(record => record.status === "rejected" && !missingRecord(record.reason));
    if (temporaryFailure) throw temporaryFailure.reason;
    return false;
}

module.exports = { validEmail, canReceiveMail };
