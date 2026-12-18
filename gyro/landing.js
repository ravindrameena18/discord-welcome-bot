const Tournament = require("../models/Tournament");
const Ledger = require("../models/WalletTransaction");
const { effectiveTournamentStatus } = require("../services/tournamentLifecycle");

// Older payment records include test activity. Only publish post-launch results.
const launch = new Date("2026-12-17T00:00:00+05:30");

async function publicRecords(guildId) {
    const now = new Date();
    const matches = { guildId, $or: [
        { status: "open", startsAt: { $gt: now } },
        { status: "ongoing" },
        { status: "closed", completedAt: null },
        { status: "closed", completedAt: { $gte: launch, $lte: now }, $expr: { $gte: ["$completedAt", "$startsAt"] } }
    ] };
    const [events, cup, payouts] = await Promise.all([
        Tournament.find(matches).select("name gameType map mode status completedAt startsAt entryFee cupRules prizes.pool")
            .sort({ startsAt: -1 }).limit(50).lean(),
        Tournament.aggregate([
            { $match: { guildId, name: "New Year Cup", status: "open", cupRules: { $type: "string" } } },
            { $sort: { startsAt: 1 } }, { $limit: 1 },
            { $project: { registrations: { $size: { $filter: { input: { $ifNull: ["$participants", []] },
                as: "player", cond: { $eq: ["$player.status", "approved"] } } } } } }
        ]),
        Ledger.aggregate([
            { $match: { guildId, kind: "tournament_win", status: "paid", proofPosted: true,
                reviewedAt: { $gte: launch, $lte: now }, createdAt: { $gte: launch } } },
            { $lookup: { from: Tournament.collection.name, localField: "tournamentId", foreignField: "_id", as: "event" } },
            { $unwind: "$event" },
            { $match: { "event.guildId": guildId, $expr: { $lte: ["$event.startsAt", "$reviewedAt"] } } },
            { $project: { userId: 1, amount: 1, reviewedAt: 1, tournamentName: 1,
                player: { $first: { $filter: { input: "$event.participants", as: "p", cond: { $and: [
                    { $eq: ["$$p.userId", "$userId"] }, { $eq: ["$$p.status", "approved"] }
                ] } } } } } },
            { $sort: { reviewedAt: -1 } },
            { $facet: {
                totals: [{ $count: "count" }],
                recent: [{ $limit: 12 }, { $project: { _id: 0, amount: 1, reviewedAt: 1, tournamentName: 1, name: "$player.gameName" } }]
            } }
        ])
    ]);
    const totals = payouts[0]?.totals[0];
    const records = events.map(e => ({ name: e.name, map: e.map, mode: e.mode, gameType: e.gameType,
        startsAt: e.startsAt, fee: e.entryFee, pool: e.prizes?.pool,
        status: effectiveTournamentStatus(e) }));
    return { registrations: cup[0]?.registrations, completedPayouts: totals?.count || 0, payouts: payouts[0]?.recent || [],
        rules: events.find(e => e.status === "open" && e.name === "New Year Cup")?.cupRules,
        records };
}

module.exports = function landing(guildId) {
    let cached, expires = 0, loading;
    return async (req, res) => {
        try {
            if (Date.now() >= expires) {
                loading ||= publicRecords(guildId).then(data => {
                    cached = data;
                    expires = Date.now() + 60000;
                }).finally(() => { loading = null; });
                await loading;
            }
            res.json(cached);
        } catch {
            res.status(503).json({ error: "Tournament records unavailable" });
        }
    };
};
