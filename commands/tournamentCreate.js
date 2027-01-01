const { PermissionsBitField, SlashCommandBuilder } = require("discord.js");
const { labels, optionNames } = require("../services/tournamentPrizes");
const { GAME_TYPES, PLAYER_FORMATS } = require("../services/tournamentGameModes");
const { handleTournamentCreate } = require("../events/tournamentInteractions");

const data = new SlashCommandBuilder()
    .setName("tournament-create")
    .setDescription("Create a tournament with entry details and prizes")
    .setDefaultMemberPermissions(PermissionsBitField.Flags.UseApplicationCommands)
    .addStringOption(o => o.setName("name").setDescription("Tournament name").setMaxLength(80).setRequired(true))
    .addStringOption(o => o.setName("map").setDescription("Map name").setMaxLength(100).setRequired(true))
    .addStringOption(o => o.setName("game-type").setDescription("Game category").setRequired(true)
        .addChoices(...GAME_TYPES.map(name => ({ name, value: name }))))
    .addStringOption(o => o.setName("mode").setDescription("Player format: Solo, Duo, Squad, or Custom").setRequired(true)
        .addChoices(...PLAYER_FORMATS.map(name => ({ name, value: name }))))
    .addStringOption(o => o.setName("date").setDescription("IST date, e.g. 05/12/2026").setRequired(true))
    .addStringOption(o => o.setName("time").setDescription("IST time, e.g. 19:30").setRequired(true))
    .addIntegerOption(o => o.setName("slots").setDescription("Team entry: teams (12 Squads = 48 players). Individual entry: players.").setMinValue(2).setMaxValue(100).setRequired(true))
    .addIntegerOption(o => o.setName("entry-fee").setDescription("Entry in rupees (0 for free)").setMinValue(0).setMaxValue(100000).setRequired(true));

for (const [key, label] of Object.entries(labels)) {
    data.addIntegerOption(o => o.setName(optionNames[key])
        .setDescription(key === "pool"
            ? "Total prize pool in rupees (0 if there is no prize pool)"
            : label + " prize in rupees (0 for no prize)").setRequired(true)
        .setMinValue(0).setMaxValue(999999999));
}

data.addStringOption(o => o.setName("entry-type")
    .setDescription("Who pays the entry fee? Defaults to individual.")
    .addChoices({ name: "Individual · each player pays", value: "individual" },
        { name: "Team · one fee for Duo or Squad", value: "team" }));

module.exports = { data, execute: handleTournamentCreate };
