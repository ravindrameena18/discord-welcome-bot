const { test } = require("node:test");
const assert = require("node:assert/strict");
const { MessageFlags } = require("discord.js");
const add = require("../commands/add");
const Tournament = require("../models/Tournament");
const Ledger = require("../models/WalletTransaction");
const config = require("../config/config.json");

for (const size of [2, 4]) {
    test("/add accepts only one captain-bound total for teams of " + size, async t => {
        const captains = ["Alpha", "Bravo"].map((gameName, i) => ({
            userId: String(101 + i), status: "approved", slotNumber: i * size + 1,
            gameName, gameUid: String(7654000 + i),
            teammates: Array.from({ length: size - 1 }, (_, j) => ({
                gameName: "Teammate" + i + j, gameUid: String(9920000 + i * size + j)
            }))
        }));
        const tournament = { id: "match", name: "Final", bookingSize: size, participants: captains };
        const paid = { userId: captains[1].userId, amount: 40 };
        t.mock.method(Tournament, "find", () => ({ limit: async () => [tournament] }));
        t.mock.method(Tournament, "findOne", async () => tournament);
        t.mock.method(Ledger, "distinct", async key => key === "userId" ? [paid.userId] : []);
        t.mock.method(Ledger, "find", () => ({ lean: async () => [paid] }));
        const startSession = t.mock.method(require("mongoose"), "startSession", () => {
            assert.fail("A stale payout form must never start a wallet transaction");
        });

        const interaction = {
            guildId: "1", guild: { id: "1" }, user: { id: "2" },
            channelId: config.WALLET_ADMIN_CHANNEL_ID, memberPermissions: { has: () => true },
            options: { getString: () => tournament.id },
            deferReply: async options => assert.equal(options.flags, MessageFlags.Ephemeral),
            deferUpdate: async () => {}, editReply: payload => payload,
            showModal: modal => modal.toJSON()
        };
        function checkIdentity(payload, captain) {
            const text = JSON.stringify(payload);
            assert.ok(text.includes(captain.gameName));
            assert.ok(text.includes(captain.gameUid));
            for (const member of captains.flatMap(c => c.teammates)) {
                assert.ok(!text.includes(member.gameName));
                assert.ok(!text.includes(member.gameUid));
            }
        }
        const first = await add.execute(interaction);
        checkIdentity(first, captains[0]);
        assert.match(first.content, /Unpaid/i);
        const buttons = first.components[0].toJSON().components;
        const click = label => add.interact({
            ...interaction, customId: buttons.find(button => button.label === label).custom_id
        });
        const form = await click("Enter winnings");
        checkIdentity(form, captains[0]);
        assert.equal(form.components.length, 1);
        assert.equal(form.components[0].component.custom_id, "total_101");
        assert.equal(form.components[0].component.required, true);
        assert.match(form.custom_id, /^award:team:/);
        const oldFields = Array.from({ length: size }, (_, i) => "member_101_" + i);
        for (const keys of [oldFields, ["total_102"]]) {
            const stale = await add.interact({
                ...interaction, customId: form.custom_id,
                fields: { fields: new Set(keys), getTextInputValue: () => "50" }
            });
            assert.match(stale.content, /This form is out of date\. Nothing credited\. Reopen \/add\./);
            checkIdentity(stale, captains[0]);
            assert.match(stale.content, /Unpaid/i);
        }
        assert.equal(startSession.mock.callCount(), 0);
        const next = await click("Next");
        checkIdentity(next, captains[1]);
        assert.doesNotMatch(next.content, /Alpha/);
        assert.match(next.content, /Credited ₹40/i);
    });
}
