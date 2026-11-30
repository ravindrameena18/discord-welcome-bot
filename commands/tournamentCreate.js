const { SlashCommandBuilder, PermissionsBitField, ModalBuilder, ActionRowBuilder, TextInputBuilder, TextInputStyle } = require("discord.js");
const config = require("../config/config.json");

module.exports = {
    data: new SlashCommandBuilder()
        .setName("tournament-create")
        .setDescription("Create a tournament announcement with free or paid entry")
        .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageGuild)
        .addStringOption(option => option
            .setName("entry-type")
            .setDescription("Choose whether this tournament is free or paid")
            .setRequired(true)
            .addChoices(
                { name: "Free", value: "free" },
                { name: "Paid", value: "paid" }
            ))
        .addNumberOption(option => option
            .setName("entry-fee")
            .setDescription("Entry fee in whole Indian rupees; required for Paid")
            .setMinValue(1)
            .setMaxValue(100000)),

    async execute(interaction) {
        if (!interaction.guildId || !interaction.memberPermissions?.has(PermissionsBitField.Flags.ManageGuild)) {
            return interaction.reply({ content: "Only server staff can create tournaments.", ephemeral: true });
        }

        if (interaction.channelId !== config.TOURNAMENT_STAFF_CHANNEL_ID) {
            return interaction.reply({
                content: "Use this command in the configured staff tournament-control channel.",
                ephemeral: true
            });
        }

        const entryType = interaction.options.getString("entry-type", true);
        const entryFee = interaction.options.getNumber("entry-fee");
        if (entryType === "paid" && (!Number.isInteger(entryFee) || entryFee <= 0)) {
            return interaction.reply({ content: "For Paid entry, set a whole-rupee amount in the entry-fee option.", ephemeral: true });
        }
        if (entryType === "free" && entryFee != null) {
            return interaction.reply({ content: "For Free entry, leave the entry-fee option empty.", ephemeral: true });
        }

        const modal = new ModalBuilder()
            .setCustomId("tournament:create:" + entryType + ":" + (entryFee || 0))
            .setTitle("Create a tournament");

        const fields = [
            ["name", "Tournament / room name", "Example: Friday Squad Cup", 80],
            ["map", "Map", "Example: Bermuda", 60],
            ["starts_at", "Date and time in IST", "YYYY-MM-DD HH:mm, e.g. 2026-12-05 19:30", 20],
            ["capacity", "Player slots", "A number from 2 to 100", 3],
            ["mode", "Mode", "Solo, Duo, Squad, or Custom", 20]
        ];

        for (const [id, label, placeholder, maxLength] of fields) {
            const input = new TextInputBuilder()
                .setCustomId(id)
                .setLabel(label)
                .setStyle(TextInputStyle.Short)
                .setRequired(true)
                .setMaxLength(maxLength)
                .setPlaceholder(placeholder);
            modal.addComponents(new ActionRowBuilder().addComponents(input));
        }

        return interaction.showModal(modal);
    }
};
