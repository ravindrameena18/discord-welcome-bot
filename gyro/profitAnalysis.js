const Ledger = require("../models/WalletTransaction");
const Tournament = require("../models/Tournament");
const { Account, Session } = require("../models/GyroAccount");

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

// Both profit reports use the same fee rules. A rejected entry alone is never income.
async function matchTotals(guildId, matches, session) {
    if (!matches.length) return [];
    const settled = [], cancelled = [];
    for (const match of matches) (match.cancelledAt ? cancelled : settled).push(match._id);
    const totals = Ledger.aggregate([
        { $match: { guildId, $or: [
            { tournamentId: { $in: settled }, $or: [
                { kind: "tournament_entry", status: "approved" },
                { kind: "tournament_win", status: "paid" }
            ] },
            { tournamentId: { $in: cancelled }, kind: "tournament_entry", status: "rejected",
                cancellationRetained: true, cancellationRefund: false, amount: { $gt: 0 } }
        ] } },
        { $group: { _id: "$tournamentId",
            fees: { $sum: { $cond: [{ $eq: ["$kind", "tournament_entry"] }, "$amount", 0] } },
            paid: { $sum: { $cond: [{ $eq: ["$kind", "tournament_win"] }, "$amount", 0] } }
        } }
    ]);
    return session ? totals.session(session) : totals;
}

async function grossMatchProfit(guildId, dates, session) {
    const query = Tournament.find({ guildId, status: "closed", completedAt: dates }).select("_id cancelledAt");
    if (session) query.session(session);
    const totals = await matchTotals(guildId, await query.lean(), session);
    return totals.reduce((sum, row) => sum + row.fees - row.paid, 0);
}

// Discord sign-ins use the Discord snowflake directly, without a GyroAccount.
const pendingUsers = new Map();
function fetchUser(client, id) {
    if (!pendingUsers.has(id)) {
        pendingUsers.set(id, Promise.resolve().then(() => client.users.fetch(id))
            .catch(() => null).finally(() => pendingUsers.delete(id)));
    }
    return pendingUsers.get(id);
}

async function discordPlayers(ids, client, guildId) {
    if (!ids.length) return [];
    const [sessions, profiles] = await Promise.all([
        Session.find({ userId: { $in: ids }, discordName: { $type: "string" } })
            .select("userId discordName").sort({ lastSeenAt: -1, createdAt: -1 }).lean(),
        require("./squads").Profile.find({ guild: guildId, owner: { $in: ids } })
            .select("owner discordName").lean()
    ]);
    const saved = new Map(profiles.map(p => [p.owner, p.discordName]));
    for (const s of sessions.reverse()) if (s.discordName) saved.set(s.userId, s.discordName);
    const users = new Map();
    const missing = [];
    for (const id of ids) {
        const user = client?.users?.cache?.get(id);
        if (user?.username) users.set(id, user);
        else if (client?.users?.fetch) missing.push(id);
    }
    // Bound cold-cache lookups so Discord outages cannot block the report.
    if (missing.length) {
        let timer;
        const deadline = Date.now() + 1800;
        async function worker() {
            while (missing.length && Date.now() < deadline) {
                const id = missing.shift();
                const user = await fetchUser(client, id);
                if (user) users.set(id, user);
            }
        }
        await Promise.race([
            Promise.all(Array.from({ length: Math.min(4, missing.length) }, worker)),
            new Promise(resolve => { timer = setTimeout(resolve, 1800); })
        ]);
        clearTimeout(timer);
    }
    return ids.map(id => {
        const user = users.get(id);
        return { _id: id, displayName: user?.globalName || saved.get(id) || user?.username || "Discord user " + id,
            discordUsername: user?.username ? "@" + user.username : "" };
    });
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
        const discordUsername = player?.discordUsername || "";
        const phone = player?.phone || "";
        if (query && !name.toLowerCase().includes(query) && !discordUsername.toLowerCase().includes(query) && !String(phone).includes(query)) continue;
        amount += value;
        if (Math.floor(count++ / 10) !== page - 1) continue;
        let detail = "";
        if (k === 0 && row.referralPlayerName) detail = "Invited " + row.referralPlayerName;
        if (k === 4) detail = "₹" + row.amount + " deposit";
        if (k >= 5) detail = row.tournamentName || "";
        history.push({ name, discordUsername, phone, k, detail, amount: value, date: row.date });
    }
    return { groups, history, count, amount };
}

const reportingStart = new Date("2026-12-17T00:00:00+05:30");

function reportingDates({ start, end }) {
    return { $gte: start < reportingStart ? reportingStart : start, $lte: end };
}

// Salary and ad money are expenses at wallet credit. Later withdrawals never count again.
const payoutLabels = { staff_salary: "Staff salaries", ad_fund: "Ad Fund" };
function expenseFilter(guildId, dates, payoutDates) {
    const events = [
        { kind: "deposit", status: "approved", bonusAmount: { $gt: 0 }, reviewedAt: dates },
        { kind: { $in: ["campaign_reward", "referral_reward"] }, status: "paid", createdAt: dates }
    ];
    if (payoutDates) events.push({ kind: { $in: Object.keys(payoutLabels) }, status: "paid", createdAt: payoutDates });
    return { guildId, $or: events };
}

async function financeTotals(guildId, session) {
    const dates = reportingDates({ start: reportingStart, end: new Date() });
    const gross = await grossMatchProfit(guildId, dates, session);
    const query = Ledger.aggregate([
        // A committed payout must still count if another server's clock was slightly ahead.
        { $match: expenseFilter(guildId, dates, { $gte: dates.$gte }) },
        { $group: {
            _id: "$kind",
            amount: { $sum: { $cond: [{ $eq: ["$kind", "deposit"] }, "$bonusAmount", "$amount"] } }
        } }
    ]);
    const costs = await (session ? query.session(session) : query);
    let bonuses = 0, salaries = 0, adFund = 0;
    for (const row of costs) {
        if (row._id === "staff_salary") salaries += row.amount;
        else if (row._id === "ad_fund") adFund += row.amount;
        else bonuses += row.amount;
    }
    return { gross, bonuses, salaries, adFund, net: gross - bonuses - salaries - adFund };
}

function report(dateRange, guildId, client, maskPhone) {
    return async (req, res) => {
        const { period, query = "", type = "", page = 1 } = req.body || {};
        const range = dateRange(period, req.body || {});
        if (!range || typeof query !== "string" || query.length > 80 ||
            typeof type !== "string" || !/^([0-6])?$/.test(type) || !Number.isSafeInteger(page) || page < 1) {
            return res.status(400).json({ error: "Invalid analysis filters." });
        }
        const dates = reportingDates(range);
        const owner = req.gyroAdmin?.role === "owner";
        const [gross, expenses] = dates.$lte < dates.$gte ? [0, []] : await Promise.all([
            grossMatchProfit(guildId, dates),
            Ledger.aggregate([
                { $match: expenseFilter(guildId, dates, owner && dates) },
                { $project: { userId: 1, kind: 1, amount: 1, bonusAmount: 1, tournamentName: 1,
                    referralPlayerName: 1, date: { $cond: [{ $eq: ["$kind", "deposit"] }, "$reviewedAt", "$createdAt"] } } },
                { $sort: { date: -1, _id: -1 } }
            ]).allowDiskUse(true)
        ]);
        // Only aggregate payout totals belong here. Keep recipients out of bonus searches and history.
        const payouts = new Map(Object.entries(payoutLabels).map(([kind, label]) => [kind, { label, amount: 0, count: 0 }]));
        const rows = [];
        for (const row of expenses) {
            const group = payouts.get(row.kind);
            if (group) {
                group.amount += row.amount;
                group.count++;
            } else rows.push(row);
        }
        const ids = [...new Set(rows.map(r => r.userId))];
        const accounts = ids.length ? await Account.find({ _id: { $in: ids } }).select("_id displayName username phone").lean() : [];
        // Mask before filtering so searches cannot reveal hidden digits.
        if (!owner) {
            for (const account of accounts) account.phone = maskPhone(account.phone);
        }
        const known = new Set(accounts.map(a => a._id));
        const discordIds = ids.filter(id => /^\d{17,20}$/.test(id) && !known.has(id));
        const discord = await discordPlayers(discordIds, client, guildId);
        return res.json({ gross, ...(owner ? { payoutGroups: [...payouts.values()] } : {}),
            ...summarize(rows, accounts.concat(discord), query.trim().toLowerCase(), type, page) });
    };
}

module.exports = { report, summarize, reportingDates, discordPlayers, matchTotals, financeTotals };
