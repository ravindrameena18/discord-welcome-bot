const {
    LabelBuilder,
    ModalBuilder,
    PermissionsBitField,
    SlashCommandBuilder,
    TextInputBuilder,
    TextInputStyle
} = require("discord.js");
const config = require("../config/config.json");

const { labels } = require("../services/tournamentPrizes");

function textField(customId, placeholder, maxLength) {
    return new TextInputBuilder()
        .setCustomId(customId)
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setMaxLength(maxLength)
        .setPlaceholder(placeholder);
}

function createTournamentModal() {
    const modal = new ModalBuilder()
        .setCustomId("tournament:create-with-prizes")
        .setTitle("Create a tournament");

    modal.addLabelComponents(new LabelBuilder()
        .setLabel("Tournament details")
        .setDescription("One line each: name, map and mode, date/time (IST), slots, entry fee (₹).")
        .setTextInputComponent(textField("details", "Friday Cup\nBermuda, Squad\n05/12/2026 19:30\n15\n0", 260)
            .setStyle(TextInputStyle.Paragraph)));
    for (const [key, label] of Object.entries(labels)) {
        modal.addLabelComponents(new LabelBuilder()
            .setLabel(label + " (₹)")
            .setTextInputComponent(textField(key, "Whole rupees, or 0 for no prize", 9)));
    }
    return modal;
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName("tournament-create")
        .setDescription("Create a free or paid tournament announcement")
        .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageGuild),

    async execute(interaction) {
        if (!interaction.guildId || !interaction.memberPermissions?.has(PermissionsBitField.Flags.ManageGuild)) {
            return interaction.reply({ content: "Only server staff can create tournaments.", ephemeral: true });
        }

        if (interaction.channelId !== config.WALLET_ADMIN_CHANNEL_ID) {
            return interaction.reply({
                content: "Use this command in the configured admin commands channel.",
                ephemeral: true
            });
        }

        return interaction.showModal(createTournamentModal());
    }
};
