const {
    LabelBuilder,
    ModalBuilder,
    PermissionsBitField,
    SlashCommandBuilder,
    StringSelectMenuBuilder,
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
            .setTextInputComponent(textField("starts_at", "YYYY-MM-DD HH:mm, e.g. 2026-12-05 19:30", 20)),
        new LabelBuilder()
            .setLabel("Player slots")
            .setTextInputComponent(textField("capacity", "A number from 2 to 100", 3)),
        new LabelBuilder()
            .setLabel("Entry type")
            .setDescription("Free posts directly. Paid will ask for the fee after you submit.")
            .setStringSelectMenuComponent(
                new StringSelectMenuBuilder()
                    .setCustomId("entry_type")
                    .setPlaceholder("Choose Free or Paid")
                    .addOptions(
                        { label: "Free", value: "free", description: "No entry fee" },
                        { label: "Paid", value: "paid", description: "Enter the amount after this form" }
                    )
            )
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

        if (interaction.channelId !== config.TOURNAMENT_STAFF_CHANNEL_ID) {
            return interaction.reply({
                content: "Use this command in the configured staff tournament-control channel.",
                ephemeral: true
            });
        }

        return interaction.showModal(createTournamentModal());
    }
};
