const { SlashCommandBuilder, EmbedBuilder } = require("discord.js");

module.exports = {
    data: new SlashCommandBuilder()
        .setName("help")
        .setDescription("Show all bot commands"),

    async execute(interaction) {

        const embed = new EmbedBuilder()
            .setColor("#FFD700")
            .setTitle("🤖 GYRO BOT Help")
            .setDescription("Available Commands")
            .addFields(
                { name: "/ping", value: "Check bot latency" },
                { name: "/help", value: "Show help menu" },
                { name: "/userinfo", value: "Show information about a user" },
                { name: "/referral-code", value: "Admin: set a player's custom referral code in the admin commands channel" },
                { name: "/setupverify", value: "Send the game/content verification panel" }
            )
            .setFooter({ text: "GYRO RISHABH BOT" });

        await interaction.reply({ embeds: [embed] });

    },
};
