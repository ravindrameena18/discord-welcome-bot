const mongoose = require("mongoose");
const PlayerIp = require("../models/GyroPlayerIp");
const Tournament = require("../models/Tournament");
const {clientIp} = require("../services/clientIp");

const Daily = mongoose.model("IndiaDaily",new mongoose.Schema({
    _id:String, guildId:String, day:Number, region:String, visits:Number, downloads:Number
}));
const codes = new Set("AN AP AR AS BR CH CT DH DL GA GJ HR HP JK JH KA KL LA LD MP MH MN ML MZ NL OR PY PB RJ SK TN TG TR UP UT WB".split(" "));
const aliases = {CG:"CT",DD:"DH",DN:"DH",OD:"OR",TS:"TG",UK:"UT"};
function locate(ip) {
    if (!ip) return "unknown";
    const record = require("geoip-lite").lookup(ip);
    if (record?.country !== "IN") return "unknown";
    const code = aliases[record.region] || record.region;
    return codes.has(code) ? code : "unknown";
}
function count(req, guildId, day, metric) {
    // Never delay page loads or downloads for analytics.
    setImmediate(async () => {
        try {
            const region = locate(clientIp(req));
            await Daily.updateOne({_id:guildId+":"+day+":"+region}, {
                $setOnInsert:{guildId,day,region}, $inc:{[metric]:1}
            }, {upsert:true});
        } catch { console.warn("Regional counter unavailable"); }
    });
}
async function report(guildId, days) {
    const day = Math.floor((Date.now()+19800000)/86400000);
    const first = days ? day-days+1 : 0;
    const start = new Date(first*86400000-19800000);
    const [accounts,entries,traffic] = await Promise.all([
        PlayerIp.find({guildId}).select("ip userId lastSeenAt").lean(),
        Tournament.aggregate([
            {$match:{guildId, "participants.joinedAt":{$gte:start}}},
            {$unwind:"$participants"},
            {$match:{"participants.status":"approved","participants.joinedAt":{$gte:start}}},
            {$group:{_id:"$participants.userId",slots:{$sum:{$add:[1,{$size:{$ifNull:["$participants.teammates",[]]}}]}}}}
        ]),
        Daily.aggregate([{$match:{guildId,day:{$gte:first}}},{$group:{_id:"$region",downloads:{$sum:"$downloads"},visits:{$sum:"$visits"}}}])
    ]);
    const rows = {};
    const row = code => rows[code] ||= [0,0,0,0];
    const regions = new Map();
    for (const a of accounts) {
        const code = locate(a.ip);
        regions.set(a.userId,code);
        if (a.lastSeenAt >= start) row(code)[0]++;
    }
    for (const entry of entries) row(regions.get(entry._id)||"unknown")[2]+=entry.slots;
    for (const item of traffic) {
        row(item._id)[1]=item.downloads;
        row(item._id)[3]=item.visits;
    }
    return rows;
}
module.exports = {report,count,locate};
