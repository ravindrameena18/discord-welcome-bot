function lookupCredentials() {
    const pairs = [
        [process.env.GYRO_PHONE_LOOKUP_USERNAME, process.env.GYRO_PHONE_LOOKUP_PASSWORD],
        [process.env.TWILIO_API_KEY, process.env.TWILIO_API_SECRET],
        [process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN]
    ];
    const pair = pairs.find(([username, password]) => username?.trim() && password?.trim());
    return pair?.map(value => value.trim()) || [];
}

async function isActiveIndianMobile(phone) {
    const [username, password] = lookupCredentials();
    if (!username || !password) {
        const error = new Error("Phone number status checking is not configured yet.");
        error.code = "PHONE_LOOKUP_UNAVAILABLE";
        throw error;
    }

    const endpoint = new URL("https://lookups.twilio.com/v2/PhoneNumbers/" + encodeURIComponent(phone));
    endpoint.searchParams.set("Fields", "line_status");
    let response;
    try {
        response = await fetch(endpoint, {
            headers: { Authorization: "Basic " + Buffer.from(username + ":" + password).toString("base64") },
            signal: AbortSignal.timeout(7000)
        });
    } catch {
        const error = new Error("Could not check this mobile number right now. Try again shortly.");
        error.code = "PHONE_LOOKUP_UNAVAILABLE";
        throw error;
    }

    if (response.status === 404) return false;
    if (!response.ok) {
        const error = new Error("Could not check this mobile number right now. Try again shortly.");
        error.code = "PHONE_LOOKUP_UNAVAILABLE";
        throw error;
    }

    const result = await response.json().catch(() => null);
    if (result?.valid === false) return false;
    const status = (result?.line_status?.status || result?.lineStatus?.status || "").toLowerCase();
    if (["active", "reachable", "unreachable"].includes(status)) return true;
    if (status === "inactive") return false;

    const error = new Error("The mobile network could not confirm this number. Try again later.");
    error.code = "PHONE_LOOKUP_UNAVAILABLE";
    throw error;
}

module.exports = { isActiveIndianMobile };
