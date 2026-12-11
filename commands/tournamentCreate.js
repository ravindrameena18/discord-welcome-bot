const { PermissionsBitField, SlashCommandBuilder } = require("discord.js");
const { labels } = require("../services/tournamentPrizes");
const { handleTournamentCreate } = require("../events/tournamentInteractions");

const data = new SlashCommandBuilder()
    .setName("tournament-create")
    .setDescription("Create a tournament with entry details and prizes")
    .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageGuild)
    .addStringOption(o => o.setName("name").setDescription("Tournament name").setMaxLength(80).setRequired(true))
    .addStringOption(o => o.setName("map").setDescription("Map name").setMaxLength(100).setRequired(true))
    .addStringOption(o => o.setName("mode").setDescription("Game mode").setRequired(true)
        .addChoices(...["Solo", "Duo", "Squad", "Custom", "Full Map", "Lone Wolf", "Clash Squad", "2 vs 2", "4 vs 4"]
            .map(name => ({ name, value: name }))))
    .addStringOption(o => o.setName("date").setDescription("IST date, e.g. 05/12/2026").setRequired(true))
    .addStringOption(o => o.setName("time").setDescription("IST time, e.g. 19:30").setRequired(true))
    .addIntegerOption(o => o.setName("slots").setDescription("Player slots").setMinValue(2).setMaxValue(100).setRequired(true))
    .addIntegerOption(o => o.setName("entry-fee").setDescription("Entry in rupees (0 for free)").setMinValue(0).setMaxValue(100000).setRequired(true));

for (const [key, label] of Object.entries(labels)) {
    data.addIntegerOption(o => o.setName(key === "perKill" ? "per-kill" : key)
        .setDescription(label + " prize in rupees (0 for no prize)").setRequired(true)
        .setMinValue(0).setMaxValue(999999999));
}

module.exports = { data, execute: handleTournamentCreate };
