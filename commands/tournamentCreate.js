const {
    LabelBuilder,
    ModalBuilder,
    PermissionsBitField,
    SlashCommandBuilder,
    TextInputBuilder,
    TextInputStyle
} = require("discord.js");
const config = require("../config/config.json");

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
        .setCustomId("tournament:create")
        .setTitle("Create a tournament");

    modal.addLabelComponents(
        new LabelBuilder()
            .setLabel("Tournament / room name")
            .setTextInputComponent(textField("name", "Example: Friday Squad Cup", 80)),
        new LabelBuilder()
            .setLabel("Map and mode")
            .setDescription("Enter both, separated by a comma. Example: Bermuda, Squad")
            .setTextInputComponent(textField("map_mode", "Bermuda, Squad", 100)),
        new LabelBuilder()
            .setLabel("Date and time in IST")
            .setDescription("IST; 24-hour time. Enter today's time to start now, or set a future time. RSVPs stay open until staff closes them.")
            .setTextInputComponent(textField("starts_at", "2026-12-05 9:30", 40)),
        new LabelBuilder()
            .setLabel("Player slots")
            .setTextInputComponent(textField("capacity", "A number from 2 to 100", 3)),
        new LabelBuilder()
            .setLabel("Entry amount in rupees (0 = Free)")
            .setDescription("Enter 0 for free, or the whole rupee amount to charge.")
            .setTextInputComponent(textField("entry_fee", "0 for free; e.g. 5 or 10", 6))
    );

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
