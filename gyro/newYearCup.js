const { createHash } = require("node:crypto");

// Stable UUID-shaped key for each successive cup per guild, including simultaneous publish attempts.
function cupId(guildId, previousCupId) {
    const hash = createHash("sha256").update("new-year-2027:" + guildId + (previousCupId ? ":" + previousCupId : "")).digest("hex");
    return [hash.slice(0,8),hash.slice(8,12),"4"+hash.slice(13,16),"8"+hash.slice(17,20),hash.slice(20,32)].join("-");
}

function cupSettings(body, now = Date.now()) {
    const {capacity, pool, startsAt, map, first, second, third, rules, entryFee} = body || {};
    const valid = (n,min,max) => Number.isSafeInteger(n) && n>=min && n<=max;
    if (!Number.isSafeInteger(capacity) || capacity < 2) throw Error("Choose a whole number of at least 2 player slots.");
    if (!valid(pool,1,10000000) || !valid(entryFee,0,10000)) throw Error("Check the prize pool and entry fee.");
    if (![first,second,third].every(n=>valid(n,0,pool)) || first+second+third !== pool ||
        first < second || second < third || (capacity === 2 && third))
        throw Error("Rank prizes must total the pool in descending order. Use zero for unused ranks.");
    if (typeof startsAt !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(startsAt))
        throw Error("Select a date and time in IST.");
    const time = new Date(startsAt + ":00+05:30");
    if (!Number.isFinite(+time) || +time <= now || new Date(+time+330*60000).toISOString().slice(0,16)!==startsAt)
        throw Error("Select a valid future date and time in IST.");
    if (typeof map !== "string" || !map.trim() || map.length>48 || typeof rules !== "string" || !rules.trim() || rules.length>1000)
        throw Error("Enter a map and tournament rules.");
    return {name:"New Year Cup", gameType:"Full Map", mode:"Solo", map:map.trim(), cupRules:rules.trim(),
        capacity, startsAt:time, entryFee, entryType:entryFee?"paid":"free", prizes:{pool, first, second, third}};
}
module.exports = {cupId, cupSettings};
