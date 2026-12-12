const assert = require("node:assert/strict");
const { test } = require("node:test");
const { MessageFlags } = require("discord.js");
const VerificationRequest = require("../models/VerificationRequest");
const interactionCreate = require("../events/interactionCreate");

function makeButtonInteraction({ customId, guildId, privatePanel = false }) {
    const calls = [];
    return {
        calls,
        id: `interaction-${guildId}-${customId}`,
        customId,
        guildId,
        user: { id: "verification-test-user" },
        message: { flags: { has: () => privatePanel } },
        isModalSubmit: () => false,
        isButton: () => true,
        isChatInputCommand: () => false,
        isAutocomplete: () => false,
        deferReply: async options => calls.push(["deferReply", options]),
        deferUpdate: async () => calls.push(["deferUpdate"]),
        editReply: async payload => calls.push(["editReply", payload]),
        reply: async payload => calls.push(["reply", payload]),
        update: async payload => calls.push(["update", payload])
    };
}

test("first verification category click acknowledges before sending the image panel", async t => {
    t.mock.method(console, "info", () => {});
    const interaction = makeButtonInteraction({
        customId: "verification:select:minecraft",
        guildId: "verification-category-ack-test"
    });

    await interactionCreate.execute(interaction);

    assert.equal(interaction.calls[0][0], "deferReply");
    assert.equal(interaction.calls[0][1].flags, MessageFlags.Ephemeral);
    assert.equal(interaction.calls.some(([type]) => type === "reply"), false);
    assert.ok(interaction.calls.some(([type]) => type === "editReply"));
});

test("verify button acknowledges before role, database, and staff-log work", async t => {
    t.mock.method(console, "info", () => {});
    const guildId = "verification-complete-ack-test";
    const selection = makeButtonInteraction({
        customId: "verification:select:minecraft",
        guildId
    });
    await interactionCreate.execute(selection);

    const interaction = makeButtonInteraction({ customId: "verify", guildId, privatePanel: true });
    const member = {
        roles: {
            cache: { has: () => false },
            add: async () => interaction.calls.push(["roleAdd"]),
            remove: async () => interaction.calls.push(["roleRemove"])
        }
    };
    interaction.guild = {
        members: {
            fetch: async () => {
                interaction.calls.push(["memberFetch"]);
                return member;
            }
        },
        roles: {
            fetch: async id => {
                interaction.calls.push(["roleFetch", id]);
                return { id };
            }
        }
    };
    interaction.client = {
        channels: {
            fetch: async () => ({
                guildId,
                isTextBased: () => true,
                send: async () => {
                    interaction.calls.push(["staffLogSend"]);
                    return { id: "verification-test-message" };
                }
            })
        }
    };
    t.mock.method(VerificationRequest, "create", async data => ({
        ...data,
        status: "pending",
        decisions: new Map(),
        save: async () => interaction.calls.push(["requestSave"])
    }));

    await interactionCreate.execute(interaction);

    const ackIndex = interaction.calls.findIndex(([type]) => type === "deferUpdate");
    const firstWorkIndex = interaction.calls.findIndex(([type]) => type === "memberFetch");
    assert.notEqual(ackIndex, -1);
    assert.ok(ackIndex < firstWorkIndex);
    assert.ok(interaction.calls.some(([type]) => type === "editReply"));
});
