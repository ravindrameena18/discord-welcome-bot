const Ledger = require("../models/WalletTransaction");
const Tournament = require("../models/Tournament");
const { Account } = require("../models/GyroAccount");

const labels = ["Referral Bonus", "Welcome Bonus", "Referral Challenge", "Referral Commission",
    "Deposit Bonus", "Redeem Code", "Tournament Bonus"];

function category(row) {
    if (row.kind === "deposit") return 4;
    if (row.kind === "campaign_reward") return row._id.startsWith("roster-bonus:") ? 6 : 5;
    if (row._id.startsWith("welcome:")) return 1;
    if (row._id.startsWith("challenge:")) return 2;
    if (row._id.startsWith("deposit-commission:")) return 3;
    return 0;
}

async function matchTotal(guildId, dates) {
    const ids = await Tournament.distinct("_id", { guildId, status: "closed", cancelledAt: null, completedAt: dates });
    if (!ids.length) return 0;
    const totals = await Ledger.aggregate([
        { $match: { guildId, tournamentId: { $in: ids.map(String) }, $or: [
            { kind: "tournament_entry", status: "approved" },
            { kind: "tournament_win", status: "paid" }
        ] } },
        { $group: { _id: "$kind", amount: { $sum: "$amount" } } }
    ]);
    return totals.reduce((sum, row) => sum + (row._id === "tournament_win" ? -row.amount : row.amount), 0);
}

function summarize(rows, accounts, query, type, page) {
    const players = new Map(accounts.map(a => [String(a._id), a]));
    const groups = labels.map(label => ({ label, amount: 0, count: 0 }));
    const history = [];
    let count = 0, amount = 0;
    for (const row of rows) {
        const k = category(row);
        const value = k === 4 ? row.bonusAmount : row.amount;
        groups[k].amount += value;
        groups[k].count++;
        if (type !== "" && Number(type) !== k) continue;
        const player = players.get(row.userId);
        const name = player?.displayName || player?.username || "Unavailable";
        const phone = player?.phone || "";
        if (query && !name.toLowerCase().includes(query) && !String(phone).includes(query)) continue;
        amount += value;
        if (Math.floor(count++ / 10) !== page - 1) continue;
        let detail = "";
        if (k === 0 && row.referralPlayerName) detail = "Invited " + row.referralPlayerName;
        if (k === 4) detail = "₹" + row.amount + " deposit";
        if (k >= 5) detail = row.tournamentName || "";
        history.push({ name, phone, k, detail, amount: value, date: row.date });
    }
    return { groups, history, count, amount };
}

const reportingStart = new Date("2026-12-17T00:00:00+05:30");

function reportingDates({ start, end }) {
    return { $gte: start < reportingStart ? reportingStart : start, $lte: end };
}

function report(dateRange, guildId) {
    return async (req, res) => {
        const { period, query = "", type = "", page = 1 } = req.body || {};
        const range = dateRange(period, req.body || {});
        if (!range || typeof query !== "string" || query.length > 80 ||
            typeof type !== "string" || !/^([0-6])?$/.test(type) || !Number.isSafeInteger(page) || page < 1) {
            return res.status(400).json({ error: "Invalid analysis filters." });
        }
        const dates = reportingDates(range);
        if (dates.$lte < dates.$gte) {
            return res.json({ gross: 0, ...summarize([], [], query, type, page) });
        }
        const [gross, rows] = await Promise.all([
            matchTotal(guildId, dates),
            Ledger.aggregate([
                { $match: { guildId, $or: [
                    { kind: "deposit", status: "approved", bonusAmount: { $gt: 0 }, reviewedAt: dates },
                    { kind: { $in: ["campaign_reward", "referral_reward"] }, status: "paid", createdAt: dates }
                ] } },
                { $project: { userId: 1, kind: 1, amount: 1, bonusAmount: 1, tournamentName: 1,
                    referralPlayerName: 1, date: { $cond: [{ $eq: ["$kind", "deposit"] }, "$reviewedAt", "$createdAt"] } } },
                { $sort: { date: -1, _id: -1 } }
            ]).allowDiskUse(true)
        ]);
        const ids = [...new Set(rows.map(r => r.userId))];
        const accounts = ids.length ? await Account.find({ _id: { $in: ids } }).select("_id displayName username phone").lean() : [];
        return res.json({ gross, ...summarize(rows, accounts, query.trim().toLowerCase(), type, page) });
    };
}

module.exports = { report, summarize, reportingDates };
