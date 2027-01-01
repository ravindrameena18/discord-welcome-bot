const { staffAccess } = require("../services/staffAccess");
const {
    EmbedBuilder,
    MessageFlags,
    PermissionsBitField,
    SlashCommandBuilder
} = require("discord.js");
const config = require("../config/config.json");
const Wallet = require("../models/Wallet");
const { withWalletTransaction, ensureWallet } = require("../services/wallet");
const { Account } = require("../models/GyroAccount");

function canViewPlayerBalance(interaction) {
    return interaction.guild?.ownerId === interaction.user.id ||
        staffAccess(interaction, "commands", PermissionsBitField.Flags.Administrator);
}

function canUseBalanceCommand(interaction) {
    return Boolean(interaction.guildId && canViewPlayerBalance(interaction) &&
        interaction.channelId === config.WALLET_ADMIN_CHANNEL_ID);
}

function accountQuery(query) {
    const prefix = new RegExp("^" + query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    return { $or: [{ handle: prefix }, { username: prefix }, { _id: query }] };
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName("wallet-balance")
        .setDescription("Privately check a Discord player's or Gyro account's balance")
        .setDefaultMemberPermissions(PermissionsBitField.Flags.UseApplicationCommands)
        .addStringOption(option => option
            .setName("player")
            .setDescription("Search by Discord name, Gyro username, or account ID")
            .setAutocomplete(true)
            .setRequired(true)),

    async autocomplete(interaction) {
        if (!canUseBalanceCommand(interaction)) return interaction.respond([]);
        const query = interaction.options.getFocused().trim().replace(/^@/, "");
        if (!query) return interaction.respond([]);

        const [members, accounts] = await Promise.all([
            /^\d{17,20}$/.test(query)
                ? interaction.guild.members.fetch(query).then(member => [member]).catch(() => [])
                : interaction.guild.members.search({ query, limit: 25 })
                    .then(result => [...result.values()]).catch(() => []),
            Account.find(accountQuery(query)).select("_id handle username displayName").limit(25).lean()
        ]);

        const discordChoices = members.filter(member => !member.user.bot).map(member => ({
            name: `Discord · ${member.displayName} (@${member.user.username})`.slice(0, 100),
            value: "discord:" + member.id
        }));
        const accountChoices = accounts.map(account => ({
            name: `Gyro · ${account.displayName || account.handle || account.username} (@${account.handle || account.username})`.slice(0, 100),
            value: "account:" + account._id
        }));
        return interaction.respond([...discordChoices, ...accountChoices].slice(0, 25));
    },

    async execute(interaction) {
        if (!interaction.guildId) {
            return interaction.reply({ content: "Run this command inside the tournament server.", flags: MessageFlags.Ephemeral });
        }
        if (!canViewPlayerBalance(interaction)) {
            return interaction.reply({ content: "Only authorized staff can check another player's wallet.", flags: MessageFlags.Ephemeral });
        }
        if (interaction.channelId !== config.WALLET_ADMIN_CHANNEL_ID) {
            return interaction.reply({ content: "Use `/wallet-balance` in the configured admin command channel.", flags: MessageFlags.Ephemeral });
        }

        const selected = interaction.options.getString("player", true);
        let userId;
        let label;
        if (selected.startsWith("discord:")) {
            const user = await interaction.client.users.fetch(selected.slice("discord:".length)).catch(() => null);
            if (!user || user.bot) return interaction.reply({ content: "That Discord player could not be found.", flags: MessageFlags.Ephemeral });
            const member = await interaction.guild.members.fetch(user.id).catch(() => null);
            if (!member) return interaction.reply({ content: "That player is not currently a member of this server.", flags: MessageFlags.Ephemeral });
            userId = user.id;
            label = `Discord · ${member.displayName} (@${user.username})`;
        } else {
            const target = selected.startsWith("account:") ? selected.slice("account:".length) : selected.replace(/^@/, "");
            const account = await Account.findOne(accountQuery(target)).select("_id handle username displayName").lean();
            if (!account) return interaction.reply({ content: "That Gyro account could not be found. Search and choose it again.", flags: MessageFlags.Ephemeral });
            userId = account._id;
            label = `Gyro · ${account.displayName || account.handle || account.username} (@${account.handle || account.username})`;
        }

        await withWalletTransaction(session => ensureWallet(session, interaction.guildId, userId));
        const wallet = await Wallet.findOne({ guildId: interaction.guildId, userId }).select("balance lockedBalance bonusBalance").lean();
        const balance = Number(wallet?.balance || 0);
        const lockedBalance = Number(wallet?.lockedBalance || 0);
        const bonusBalance = Number(wallet?.bonusBalance || 0);
        const formattedBalance = "₹" + balance.toLocaleString("en-IN");

        return interaction.reply({
            embeds: [new EmbedBuilder()
                .setColor("Gold")
                .setTitle("💰 Player wallet balance")
                .addFields(
                    { name: "Player", value: label, inline: false },
                    { name: "Withdrawable balance", value: formattedBalance, inline: true },
                    { name: "Locked deposits", value: "₹" + lockedBalance.toLocaleString("en-IN"), inline: true },
                    { name: "Locked referral bonus", value: "₹" + bonusBalance.toLocaleString("en-IN"), inline: true }
                )
                .setFooter({ text: "Use locked deposits and referral bonuses for tournament entry. Match winnings are withdrawable; pending deposits are excluded." })],
            flags: MessageFlags.Ephemeral,
            allowedMentions: { parse: [] }
        });
    }
};
