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

async function recordVisit(req, res) {
    const id = req.body?.id;
    if (typeof id !== "string" || !/^[a-f0-9]{32}$/.test(id)) return res.sendStatus(400);
    const day = indiaDay(Date.now());
    const _id = createHash("sha256").update(day + ":" + id).digest("hex");
    await Visit.updateOne({ _id }, {
        $setOnInsert: { day, expiresAt: new Date((day + 2) * DAY - 330 * 60000) }
    }, { upsert: true });
    res.status(204).end();
}

async function visitorCounts(now) {
    const day = indiaDay(now.getTime());
    const [today, yesterday] = await Promise.all([day, day - 1].map(d => Visit.countDocuments({ day: d })));
    return { today, yesterday };
}

module.exports = { recordVisit, visitorCounts, indiaDay };
