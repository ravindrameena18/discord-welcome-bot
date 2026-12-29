const { createHmac, randomUUID, timingSafeEqual } = require("node:crypto");
const { Account } = require("../models/GyroAccount");
const Book = require("../models/GyroSalaryBook");
const Block = require("../models/GyroPlayerBlock");
const Ledger = require("../models/WalletTransaction");
const Wallet = require("../models/Wallet");
const { creditWallet, withWalletTransaction } = require("../services/wallet");
const { writeAdminAudit } = require("./adminAuth");
const { financeTotals } = require("./profitAnalysis");
const parseMobile = require("./parseMobile");

const salary = "staff_salary";
const ads = "ad_fund";
const pageSize = 20;
const accountFields = "displayName username phone";
const validId = value => typeof value === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(value);
const validText = (value, max) => typeof value === "string" && value.length <= max;

class SalaryError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

function check(condition, message, status = 400) {
    if (!condition) throw new SalaryError(status, message);
}

function person(account) {
    return { userId: account._id, name: account.displayName || account.username,
        phone: parseMobile(account.phone)?.phone || account.phone || "" };
}

async function lookup(guildId, phone, session = null) {
    const mobile = parseMobile(phone);
    check(mobile, "Enter a valid registered mobile number with country code.");
    const matches = await Account.find({ phone: { $in: mobile.phoneAliases } })
        .select(accountFields).limit(2).session(session).lean();
    check(matches.length === 1, "Could not identify one registered account. Check the number.", 404);
    const player = person(matches[0]);
    await checkAccess(guildId, player.userId, session);
    return player;
}

async function checkAccess(guildId, userId, session) {
    const blocked = await Block.exists({ guildId, userId }).session(session);
    check(!blocked, "This account is blocked and cannot receive payments.", 409);
}

async function withdrawable(guildId, userId, session = null) {
    const wallet = await Wallet.findOne({ guildId, userId }).select("balance lockedBalance").session(session).lean();
    // ensureWallet moves a legacy balance without lockedBalance to locked funds.
    const cash = wallet?.lockedBalance == null ? 0 : wallet.balance;
    check(Number.isSafeInteger(cash) && cash >= 0, "Could not verify the wallet balance.", 409);
    return cash;
}

async function accountsById(ids) {
    const accounts = await Account.find({ _id: { $in: ids } }).select(accountFields).lean();
    return new Map(accounts.map(a => [a._id, person(a)]));
}

async function salaryById(guildId, ids) {
    const rows = await Ledger.aggregate([
        { $match: { guildId, kind: salary, status: "paid", userId: { $in: ids } } },
        { $sort: { createdAt: -1, _id: -1 } },
        { $group: { _id: "$userId", paid: { $sum: "$amount" },
            lastPaid: { $first: { amount: "$amount", at: "$createdAt" } } } }
    ]);
    return new Map(rows.map(r => [r._id, { paid: r.paid, lastPaid: r.lastPaid }]));
}

const unpaid = { lastPaid: null, paid: 0 };
async function staffList(guildId) {
    const book = await Book.findById(guildId).lean();
    if (!book?.staff?.length) return [];
    const ids = book.staff.map(p => p.userId);
    const [accounts, totals, blocks] = await Promise.all([
        accountsById(ids), salaryById(guildId, ids),
        Block.distinct("userId", { guildId, userId: { $in: ids } })
    ]);
    const blocked = new Set(blocks);
    return book.staff.map(p => {
        const account = accounts.get(p.userId);
        return { ...p, name: "Unavailable account", phone: "", ...account,
            ...(totals.get(p.userId) || unpaid), unavailable: !account?.phone || blocked.has(p.userId) };
    });
}

async function history(admin, page) {
    check(Number.isSafeInteger(page) && page >= 1 && page <= 100000, "Invalid history page.");
    const rows = await Ledger.find({ guildId: admin.guildId, kind: { $in: [salary, ads] }, status: "paid" })
        .select("kind userId amount reviewReason createdAt").sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * pageSize).limit(pageSize + 1).lean();
    const accounts = await accountsById(rows.filter(t => t.kind === salary).map(t => t.userId));
    return {
        hasMore: rows.length > pageSize,
        history: rows.slice(0, pageSize).map(row => {
            const account = accounts.get(row.userId);
            const name = row.kind === salary ? account?.name || "Deleted account" :
                row.userId === admin.id ? admin.name : row.userId === "deleted-payee" ? "Deleted account" : "Previous owner";
            return { kind: row.kind, userId: row.userId, name, phone: account?.phone || "",
                amount: row.amount, note: row.reviewReason || "", at: row.createdAt };
        })
    };
}

async function changeStaff(admin, body, remove) {
    const { userId, phone, edit, salary: amount, role = "" } = body;
    const { guildId } = admin;
    check(validId(userId) && userId !== admin.id, "Select a staff account.");
    if (!remove) {
        check(typeof edit === "boolean" && validText(role, 32), "Enter a role of up to 32 characters.");
        check(Number.isSafeInteger(amount) && amount >= 0, "Enter a whole-rupee salary or leave it blank.");
    }
    return withWalletTransaction(async session => {
        const book = await Book.claim(guildId, session);
        const index = book.staff.findIndex(p => p.userId === userId);
        if (remove || edit) check(index !== -1, "Staff member no longer saved. Refresh the list.", 409);
        else check(index === -1, "This account is already in Staff members.", 409);
        if (remove) {
            book.staff.splice(index, 1);
        } else {
            const player = await lookup(guildId, phone, session);
            check(player.userId === userId, "The account changed. Look up the number again.", 409);
            const item = { userId, role: role.trim() || "Staff", salary: amount };
            if (edit) book.staff.splice(index, 1, item);
            else book.staff.push(item);
        }
        await book.save({ session });
        const action = remove ? "remove" : edit ? "edit" : "add";
        await writeAdminAudit(admin, "finance.staff." + action, userId, null, null, session);
        return { ok: true };
    });
}

function payoutInput(admin, body) {
    const { kind, amount, note = "" } = body;
    check(kind === salary || kind === ads, "Choose Salary or Ad Fund.");
    check(Number.isSafeInteger(amount) && amount > 0, "Enter a positive whole-rupee amount.");
    check(validText(note, 70), "Use at most 70 characters for the note.");
    if (kind === ads) {
        check(body.userId == null || body.userId === admin.id, "Ad Fund is limited to your own Discord wallet.");
    } else {
        check(validId(body.userId) && body.userId !== admin.id, "Select a staff account.");
    }
    return { kind, userId: kind === ads ? admin.id : body.userId, amount, note: note.trim() };
}

async function snapshot(admin, input, session = null) {
    const { guildId } = admin;
    const { userId, amount, kind } = input;
    let recipient = { userId: admin.id, name: admin.name, phone: "" };
    let lastPaid = null;
    if (kind === salary) {
        const account = await Account.findById(userId).select(accountFields).session(session).lean();
        check(account?.phone, "This mobile account is unavailable. Check the number again.", 409);
        recipient = person(account);
        const last = await Ledger.findOne({ guildId, userId, kind, status: "paid" })
            .select("amount createdAt").sort({ createdAt: -1, _id: -1 }).session(session).lean();
        if (last) lastPaid = { amount: last.amount, at: last.createdAt };
    }
    await checkAccess(guildId, userId, session);
    const cash = await withdrawable(guildId, userId, session);
    check(Number.isSafeInteger(cash + amount), "The resulting balance would be too large.");
    const { net } = await financeTotals(guildId, session);
    check(Number.isSafeInteger(net) && amount <= net, "Amount exceeds remaining net profit. Refresh and check the available amount.");
    return { ...input, ...recipient, cash, net, lastPaid };
}

// Bind the exact amount, destination and reviewed balances to this owner's session.
function sign(admin, data, nonce, expires) {
    return createHmac("sha256", admin.sessionHash)
        .update(JSON.stringify(["owner-payout", admin.guildId, admin.id, data, nonce, expires])).digest();
}

async function preview(admin, body) {
    const data = await snapshot(admin, payoutInput(admin, body));
    const nonce = randomUUID(), expires = Date.now() + 300000;
    const token = sign(admin, data, nonce, expires).toString("hex");
    return { ...data, nonce, expires, token };
}

async function pay(admin, body) {
    const input = payoutInput(admin, body);
    const { amount, note, kind, userId } = input;
    const { guildId } = admin;
    const { nonce, expires, token } = body;
    check(body.confirmed === true && typeof nonce === "string" && /^[a-f0-9-]{36}$/.test(nonce) &&
        Number.isSafeInteger(expires) && typeof token === "string" && /^[a-f0-9]{64}$/.test(token),
        "Review and confirm the payment first.");
    const id = "owner-payout:" + nonce;
    return withWalletTransaction(async session => {
        await Book.claim(guildId, session);
        check(!await Ledger.exists({ _id: id }).session(session), "Payment already recorded. Check history.", 409);
        const data = await snapshot(admin, input, session);
        check(expires > Date.now() && timingSafeEqual(sign(admin, data, nonce, expires), Buffer.from(token, "hex")),
            "Review expired or the account or profit changed. Review the payment again.", 409);
        const at = new Date();
        await Ledger.create([{
            _id: id, guildId, userId, kind, status: "paid", balancePool: "withdrawable",
            amount, cashAmount: amount, reviewedBy: admin.id, reviewedAt: at, reviewReason: note || null
        }], { session });
        await creditWallet(session, guildId, userId, amount);
        const net = data.net - amount, cash = data.cash + amount;
        await writeAdminAudit(admin, "finance." + kind, userId, null, { transactionId: id, amount, net }, session);
        return { name: data.name, kind, amount, cash, net, at };
    });
}

function mount(router, guildId, ownerOnly, readLimit, writeLimit) {
    const endpoint = handler => async (req, res) => {
        try {
            res.json(await handler(req.gyroAdmin, req.body || {}, req.query));
        } catch (error) {
            if (error instanceof SalaryError) return res.status(error.status).json({ error: error.message });
            if (error.code === 11000) return res.status(409).json({ error: "Another update was recorded. Refresh and check history." });
            throw error;
        }
    };
    router.get("/salary", ownerOnly, readLimit, endpoint(async admin => {
        const [totals, staff, payments, cash] = await Promise.all([
            financeTotals(guildId), staffList(guildId), history(admin, 1), withdrawable(guildId, admin.id)
        ]);
        return { ...totals, staff, ...payments, owner: { userId: admin.id, name: admin.name, cash } };
    }));
    router.get("/salary/history", ownerOnly, readLimit, endpoint((admin, body, query) => history(admin, Number(query.page || 1))));
    router.post("/salary/lookup", ownerOnly, readLimit, endpoint(async (admin, body) => {
        const account = await lookup(guildId, body.phone);
        const totals = await salaryById(guildId, [account.userId]);
        await writeAdminAudit(admin, "finance.staff.lookup", account.userId);
        return { ...account, ...(totals.get(account.userId) || unpaid) };
    }));
    router.post("/salary/staff", ownerOnly, writeLimit, endpoint((admin, body) => changeStaff(admin, body, false)));
    router.post("/salary/remove", ownerOnly, writeLimit, endpoint((admin, body) => changeStaff(admin, body, true)));
    router.post("/salary/preview", ownerOnly, readLimit, endpoint(preview));
    router.post("/salary/pay", ownerOnly, writeLimit, endpoint(pay));
}

module.exports = { mount };
