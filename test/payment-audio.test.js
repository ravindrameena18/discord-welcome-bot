const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");

test("wallet refresh and push play one payment sound per successful transaction", () => {
    const source = readFileSync(join(__dirname, "../gyro/public/app.js"), "utf8");
    const played = [];
    const context = {
        dashboard: { username: "player" }, select: () => ({}), money: new Intl.NumberFormat(),
        setTimeout() {}, clearTimeout() {}, refreshPlayerNotifications() {},
        playDashboardSound(kind) { played.push(kind); }
    };
    vm.runInNewContext(
        source.slice(source.indexOf("let observedSoundUser"), source.indexOf("let refreshSequence")) +
        source.slice(source.indexOf("function rememberSoundEvent"), source.indexOf("function scrollToGameModes")) +
        source.slice(source.indexOf("const pushMessages"), source.indexOf("const notificationTime =")), context);
    const activity = [{ id: "old", kind: "deposit", status: "approved" }];
    const poll = () => context.inspectDashboardSounds({ username: "player", activity });
    poll();
    activity.push({ id: "d", kind: "deposit", status: "pending" },
        { id: "w", kind: "withdrawal", status: "pending" },
        { id: "join", kind: "tournament_entry", status: "approved" },
        { id: "cut", kind: "staff_deduction", status: "paid" });
    poll();
    assert.deepEqual(played.splice(0), ["entryApproved"]);
    activity[1].status = "approved";
    activity[1].bonusAmount = 25;
    activity[2].status = "paid";
    activity.push({ id: "win:1", kind: "tournament_win", status: "paid" },
        { id: "campaign:code:user", kind: "campaign_reward", status: "paid" },
        { id: "roster-bonus:g:t:user", tournamentId: "t", kind: "campaign_reward", status: "paid" },
        { id: "welcome:g:user", kind: "referral_reward", status: "paid" },
        { id: "referral-bonus:g:user", kind: "referral_reward", status: "paid" },
        { id: "entry", kind: "tournament_entry", status: "rejected", amount: 10, cancellationRefund: true });
    context.showGyroPush({ type: "campaign_reward_paid", id: "campaign_reward_paid:code:user" });
    poll();
    poll();
    for (const id of ["tournament_bonus_paid:t", "tournament_refund_paid:entry", "tournament_win:win:1", "deposit_approved:d"]) {
        context.showGyroPush({ type: id.split(":")[0], id });
    }
    assert.deepEqual(played, Array(8).fill("payment"));
    for (const type of ["deposit_rejected", "withdrawal_rejected", "chat_message", "tournament_created", "tournament_entry_rejected"]) {
        context.showGyroPush({ type, id: type });
    }
    assert.equal(played.filter(s => s === "payment").length, 8);
});
