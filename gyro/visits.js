const mongoose = require("mongoose");
const { createHash } = require("node:crypto");
const DAY = 86400000;
const schema = new mongoose.Schema({
    _id: String,
    day: { type: Number, index: true },
    expiresAt: { type: Date, expires: 0 }
}, { versionKey: false });
const Visit = mongoose.model("GyroLandingVisit", schema);

function indiaDay(time) {
    return Math.floor((time + 330 * 60000) / DAY);
}

// Keep anonymous totals after the daily browser hashes expire.
const Daily = mongoose.model("GyroLandingDaily", new mongoose.Schema({
    _id: Number, count: Number
}, { versionKey: false }));

async function snapshotDay(day) {
    const count = await Visit.countDocuments({ day });
    // Concurrent requests can finish out of order.
    if (count) await Daily.updateOne({ _id: day }, { $max: { count } }, { upsert: true });
}

function preserveRecentDays() {
    const today = indiaDay(Date.now());
    Promise.all([today - 1, today].map(snapshotDay))
        .catch(error => console.error("Visitor totals backfill failed", error));
}

if (mongoose.connection.readyState === 1) preserveRecentDays();
else mongoose.connection.once("open", preserveRecentDays);

async function recordVisit(req, res) {
    const id = req.body?.id;
    if (typeof id !== "string" || !/^[a-f0-9]{32}$/.test(id)) return res.sendStatus(400);
    const day = indiaDay(Date.now());
    const _id = createHash("sha256").update(day + ":" + id).digest("hex");
    const result = await Visit.updateOne({ _id }, {
        $setOnInsert: { day, expiresAt: new Date((day + 2) * DAY - 330 * 60000) }
    }, { upsert: true });
    if (result.upsertedCount) {
        await snapshotDay(day);
        if (process.env.GUILD_ID) require("./indiaAnalytics").count(req, process.env.GUILD_ID.trim(), day, "visits");
    }
    res.status(204).end();
}

async function visitorCounts({ start, end }) {
    const [result] = await Daily.aggregate([
        { $match: { _id: { $gte: indiaDay(start.getTime()), $lte: indiaDay(end.getTime()) } } },
        { $group: { _id: null, total: { $sum: "$count" } } }
    ]);
    return { total: result?.total ?? 0 };
}

module.exports = { recordVisit, visitorCounts, indiaDay };
