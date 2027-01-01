const { staffAccess } = require("../services/staffAccess");
const {
    ActionRowBuilder,
    AttachmentBuilder,
    ButtonBuilder,
    ButtonStyle,
    EmbedBuilder,
    FileUploadBuilder,
    LabelBuilder,
    MessageFlags,
    ModalBuilder,
    PermissionsBitField,
    TextInputBuilder,
    TextInputStyle
} = require("discord.js");
const { randomUUID } = require("node:crypto");
const config = require("../config/config.json");
const Wallet = require("../models/Wallet");
const WalletTransaction = require("../models/WalletTransaction");
const { withWalletTransaction, ensureWallet, debitWallet, creditWallet, creditLockedWallet, refundWithdrawalWallet } = require("../services/wallet");
const { reviewWalletRequest } = require("../services/walletAdminReview");
const { depositOfferBonus } = require("../services/depositOffer");
const { normalizePaymentReference, isDuplicatePaymentReference } = require("../services/paymentReference");
const { proofExtension, isSupportedProof, safeProofUrl, downloadProof } = require("../services/paymentProof");
const { notifyAdmins } = require("../services/gyroPushNotifications");

const MIN_DEPOSIT = 10;
const MIN_WITHDRAWAL = 40;
const MAX_AMOUNT = 100000;
const MAX_PROOF_BYTES = 8 * 1024 * 1024;
const PANEL_MARKER = "GYRO_WALLET_PANEL_V1";
const QR_FILE_NAME = "wallet-payment-qr.png";

function amountText(amount) {
    return "₹" + Number(amount).toLocaleString("en-IN");
}

function walletQrBuffer() {
    const encoded = String(process.env.WALLET_QR_IMAGE_BASE64 || "").replace(/\s/g, "");
    if (!encoded) return null;

    const buffer = Buffer.from(encoded, "base64");
    const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    return buffer.length > pngSignature.length && buffer.subarray(0, pngSignature.length).equals(pngSignature)
        ? buffer
        : null;
}

function depositInstructions() {
    const qr = walletQrBuffer();
    const upi = String(process.env.WALLET_UPI_ID || "").trim();
    const embed = new EmbedBuilder().setColor("Gold").setTitle("📲 UPI wallet deposit")
        .setDescription([
            "Minimum deposit: **" + amountText(MIN_DEPOSIT) + "**",
            qr ? "Scan the QR code to pay." : "",
            upi ? "UPI ID: `" + upi + "`" : "",
            qr || upi ? "After paying, submit your screenshot below. Staff will verify it and add the deposit to locked tournament funds. Deposits cannot be withdrawn." : "Ask staff for the payment details before making a deposit."
        ].filter(Boolean).join("\n"));
    if (qr) embed.setImage("attachment://" + QR_FILE_NAME);
    const button = new ButtonBuilder().setCustomId("wallet:deposit:proof")
        .setLabel("Submit payment screenshot").setStyle(ButtonStyle.Primary);
    return { flags: MessageFlags.Ephemeral, embeds: [embed], components: [new ActionRowBuilder().addComponents(button)],
        files: qr ? [new AttachmentBuilder(qr, {name: QR_FILE_NAME})] : [] };
}

function buildWalletPanel() {
    const embed = new EmbedBuilder().setColor("Gold").setTitle("🎮 GYRO Esports Wallet")
        .setDescription("Lobby mein milte hain, champion 🔥\nAaj kill feed mein tera naam chalega? 🎯")
        .setFooter({ text: PANEL_MARKER });

    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId("wallet:deposit").setLabel("Deposit").setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId("wallet:withdraw").setLabel("Withdraw").setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId("wallet:history").setLabel("My History").setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId("wallet:balance").setLabel("My balance").setStyle(ButtonStyle.Secondary)
    );
    return { embeds: [embed], components: [row], allowedMentions: { parse: [] } };
}

function isWalletChannel(channelId) {
    return Boolean(channelId) &&
        [config.WALLET_CHANNEL_ID, config.REFERRAL_WALLET_CHANNEL_ID].includes(channelId);
}

async function ensureWalletPanel(client) {
    const channelIds = [...new Set([config.WALLET_CHANNEL_ID, config.REFERRAL_WALLET_CHANNEL_ID].filter(Boolean))];
    for (const channelId of channelIds) {
        await ensureWalletChannelPanel(client, channelId).catch(error => {
            console.error("WALLET PANEL SETUP FAILED for " + channelId + ":", error.message || error);
        });
    }
}

async function ensureWalletChannelPanel(client, channelId) {
    if (!config.WALLET_CHANNEL_ID) {
        console.warn("WALLET_CHANNEL_ID is missing; wallet panel was not posted.");
        return;
    }

    const channel = await client.channels.fetch(channelId).catch(() => null);
    if (!channel?.isTextBased() || !channel.messages?.fetch) {
        console.warn("Wallet channel is unavailable or is not a text channel.");
        return;
    }

    const recentMessages = await channel.messages.fetch({ limit: 50 }).catch(() => null);
    const existing = recentMessages?.find(message =>
        message.author.id === client.user.id && message.embeds.some(embed => embed.footer?.text === PANEL_MARKER)
    );
    const panel = buildWalletPanel();
    if (existing) {
        await existing.edit({ ...panel, attachments: [] });
        return;
    }
    await channel.send(panel);
}

function buildDepositModal() {
    const modal = new ModalBuilder()
        .setCustomId("wallet:deposit:submit")
        .setTitle("Request a wallet deposit")
        .addLabelComponents(
            new LabelBuilder()
                .setLabel("Amount in rupees")
                .setDescription("Whole amount from ₹" + MIN_DEPOSIT + " to ₹100,000")
                .setTextInputComponent(new TextInputBuilder()
                    .setCustomId("amount")
                    .setStyle(TextInputStyle.Short)
                    .setPlaceholder("e.g. 100")
                    .setRequired(true)
                    .setMaxLength(6)),
            new LabelBuilder()
                .setLabel("UPI payer name")
                .setDescription("Enter the sender's name as shown on the payment receipt.")
                .setTextInputComponent(new TextInputBuilder()
                    .setCustomId("payer_name")
                    .setStyle(TextInputStyle.Short)
                    .setRequired(true)
                    .setMaxLength(80)),
            new LabelBuilder()
                .setLabel("UPI payment reference (UTR)")
                .setTextInputComponent(new TextInputBuilder()
                    .setCustomId("payment_reference")
                    .setStyle(TextInputStyle.Short)
                    .setRequired(true)
                    .setMinLength(8)
                    .setMaxLength(32)),
            new LabelBuilder()
                .setLabel("Payment screenshot")
                .setDescription("Upload a clear PNG, JPG, or WebP screenshot")
                .setFileUploadComponent(new FileUploadBuilder()
                    .setCustomId("proof")
                    .setMinValues(1)
                    .setMaxValues(1)
                    .setRequired(true))
        );
    return modal;
}

function buildWithdrawalModal() {
    return new ModalBuilder()
        .setCustomId("wallet:withdraw:submit")
        .setTitle("Request a withdrawal")
        .addLabelComponents(
            new LabelBuilder()
                .setLabel("Amount in rupees")
                .setDescription("From your withdrawable balance · ₹" + MIN_WITHDRAWAL + " to ₹100,000")
                .setTextInputComponent(new TextInputBuilder()
                    .setCustomId("amount")
                    .setStyle(TextInputStyle.Short)
                    .setPlaceholder("e.g. 100")
                    .setRequired(true)
                    .setMaxLength(6)),
            new LabelBuilder()
                .setLabel("Account holder name")
                .setTextInputComponent(new TextInputBuilder()
                    .setCustomId("account_name")
                    .setStyle(TextInputStyle.Short)
                    .setPlaceholder("Name for the payout")
                    .setRequired(true)
                    .setMaxLength(80)),
            new LabelBuilder()
                .setLabel("UPI ID")
                .setDescription("Staff will use this UPI ID to send your payout")
                .setTextInputComponent(new TextInputBuilder()
                    .setCustomId("upi_id")
                    .setStyle(TextInputStyle.Short)
                    .setPlaceholder("name@upi")
                    .setRequired(true)
                    .setMaxLength(100))
        );
}

function parseAmount(value, minimum) {
    const raw = String(value || "").trim();
    if (!/^\d{1,6}$/.test(raw)) return null;
    const amount = Number(raw);
    return Number.isInteger(amount) && amount >= minimum && amount <= MAX_AMOUNT ? amount : null;
}

function isWalletPanelInteraction(interaction) {
    return isWalletChannel(interaction.channelId) &&
        interaction.message?.embeds?.some(embed => embed.footer?.text === PANEL_MARKER);
}

function staffAllowed(interaction) {
    return Boolean(interaction.guildId &&
        [config.WALLET_STAFF_CHANNEL_ID, config.TOURNAMENT_STAFF_CHANNEL_ID].includes(interaction.channelId) &&
        staffAccess(interaction, "wallet", PermissionsBitField.Flags.ManageGuild));
}

async function addEsportsRole(guild, userId, role = null, reason = "First verified wallet deposit") {
    const roleId = String(config.ESPORT_ROLE_ID || "").trim();
    if (!roleId) throw new Error("ESPORT_ROLE_ID is not configured.");

    const targetRole = role || await guild.roles.fetch(roleId).catch(() => null);
    if (!targetRole) throw new Error("The configured E-Sports role was not found in this server.");

    const member = await guild.members.fetch(userId).catch(() => null);
    if (!member) throw new Error("The depositor is no longer a member of this server.");
    const alreadyHasRole = member.roles.cache.has(targetRole.id);
    if (!alreadyHasRole && !targetRole.editable) {
        throw new Error("The bot needs Manage Roles, and its highest role must be above the E-Sports role.");
    }

    if (!alreadyHasRole) await member.roles.add(targetRole, reason);
    if (config.INVITE_ROLE_ID && member.roles.cache.has(config.INVITE_ROLE_ID)) {
        await member.roles.remove(config.INVITE_ROLE_ID, "E-Sports access replaces Invite access");
    }
    return !alreadyHasRole;
}

async function syncApprovedDepositRoles(guild) {
    const roleId = String(config.ESPORT_ROLE_ID || "").trim();
    if (!roleId) {
        console.warn("ESPORT_ROLE_ID is missing; approved deposit role sync was skipped.");
        return;
    }

    const role = await guild.roles.fetch(roleId).catch(() => null);
    if (!role) {
        console.warn("Configured E-Sports role was not found; approved deposit role sync was skipped.");
        return;
    }
    if (!role.editable) {
        console.warn("The bot cannot assign the E-Sports role. Give it Manage Roles and move its highest role above E-Sports.");
        return;
    }

    const userIds = await WalletTransaction.distinct("userId", {
        guildId: guild.id,
        kind: "deposit",
        status: "approved"
    });
    let added = 0;
    let alreadyHadRole = 0;
    let failed = 0;

    for (const userId of userIds) {
        if (userId.startsWith("gyro_")) continue;
        try {
            if (await addEsportsRole(guild, userId, role, "Previously verified wallet deposit")) added++;
            else alreadyHadRole++;
        } catch (error) {
            failed++;
            console.warn("E-SPORTS ROLE SYNC FAILED FOR " + userId + ":", error.message || error);
        }
    }

    console.log("E-Sports deposit role sync complete: " + added + " added, " + alreadyHadRole + " already present, " + failed + " failed.");
}

function buildWalletReviewEmbed(transaction, status = transaction.status, proofUrl = transaction.proofUrl) {
    const color = status === "approved" || status === "paid" ? "Green" : status === "rejected" ? "Red" : "Orange";
    const title = transaction.kind === "deposit"
        ? "Wallet deposit review"
        : transaction.kind === "withdrawal" ? "Wallet withdrawal review" : "Tournament entry payment";
    const statusText = status === "paid" ? "paid" : status;
    const embed = new EmbedBuilder()
        .setColor(color)
        .setTitle(title)
        .setDescription(transaction.kind === "deposit"
            ? "Check the payment screenshot against the payment received. Approve only after confirming the money arrived. Approved deposits stay locked until used for a tournament entry."
            : transaction.kind === "withdrawal"
                ? "Send the payout to the UPI ID below, then mark it paid. Rejecting returns the held amount to the player's wallet."
                : "Tournament entry amount reserved from the player's wallet.")
        .addFields(
            { name: "Player", value: transaction.userId.startsWith("gyro_") ? "Gyro · " + transaction.userId : "<@" + transaction.userId + ">", inline: true },
            { name: "Amount", value: amountText(transaction.amount), inline: true },
            { name: "Status", value: statusText, inline: true }
        )
        .setFooter({ text: "Wallet transaction ID: " + transaction._id });

    if (transaction.payerName) embed.addFields({ name: transaction.kind === "deposit" ? "Payer name" : "Account holder", value: transaction.payerName, inline: true });
    if (transaction.paymentReference) embed.addFields({ name: "UPI reference (UTR)", value: transaction.paymentReference, inline: true });
    const depositBonus = transaction.kind !== "deposit" ? 0
        : status === "pending" ? depositOfferBonus(transaction.amount)
            : status === "approved" ? Number(transaction.bonusAmount || 0) : 0;
    if (depositBonus > 0) embed.addFields({
        name: status === "approved" ? "Bonus credited" : "Offer bonus on approval",
        value: amountText(depositBonus),
        inline: true
    });
    if (transaction.upiId) embed.addFields({ name: "UPI ID", value: transaction.upiId, inline: true });
    if (transaction.tournamentId) embed.addFields({ name: "Tournament ID", value: transaction.tournamentId });
    if (proofUrl) embed.setImage(proofUrl);
    return embed;
}

function buildWalletReviewComponents(transaction) {
    if (transaction.status !== "pending" || transaction.kind === "tournament_entry") return [];

    const row = new ActionRowBuilder();
    if (transaction.kind === "deposit") {
        row.addComponents(
            new ButtonBuilder()
                .setCustomId("wallet:review:deposit:approve:" + transaction._id)
                .setLabel("Approve & credit")
                .setStyle(ButtonStyle.Success),
            new ButtonBuilder()
                .setCustomId("wallet:review:deposit:reject:" + transaction._id)
                .setLabel("Reject deposit")
                .setStyle(ButtonStyle.Danger)
        );
    } else {
        row.addComponents(
            new ButtonBuilder()
                .setCustomId("wallet:review:withdrawal:paid:" + transaction._id)
                .setLabel("Mark paid")
                .setStyle(ButtonStyle.Success),
            new ButtonBuilder()
                .setCustomId("wallet:review:withdrawal:reject:" + transaction._id)
                .setLabel("Reject & refund")
                .setStyle(ButtonStyle.Danger)
        );
    }
    return [row];
}

function reviewProofUrl(message, channelId) {
    const file = message.attachments.first();
    const image = message.embeds?.[0]?.image;
    for (const candidate of [file?.url, file?.proxyURL, image?.url, image?.proxyURL]) {
        const url = safeProofUrl(candidate);
        if (url && new URL(url).pathname.startsWith("/attachments/" + channelId + "/")) return url;
    }
    return null;
}

async function postStaffReview(client, transaction, proofAttachment = null) {
    const staffChannel = await client.channels.fetch(config.WALLET_STAFF_CHANNEL_ID).catch(() => null);
    if (!staffChannel?.isTextBased() || staffChannel.guildId !== transaction.guildId) {
        throw new Error("The private wallet-review channel is unavailable.");
    }

    const files = proofAttachment ? [proofAttachment] : [];
    const message = await staffChannel.send({
        // Keep the receipt as a standalone attachment so the review has a durable file reference.
        embeds: [buildWalletReviewEmbed(transaction, transaction.status, null)],
        components: buildWalletReviewComponents(transaction),
        files,
        allowedMentions: transaction.userId.startsWith("gyro_") ? { parse: [] } : { users: [transaction.userId] }
    });

    let uploadedProofUrl = null;
    try {
        if (proofAttachment) {
            uploadedProofUrl = reviewProofUrl(message, staffChannel.id);
            if (!uploadedProofUrl) {
                const refreshed = await staffChannel.messages.fetch({ message: message.id, force: true });
                uploadedProofUrl = reviewProofUrl(refreshed, staffChannel.id);
            }
            if (!uploadedProofUrl) throw new Error("Payment proof could not be saved.");
        }
        const saved = await WalletTransaction.updateOne(
            { _id: transaction._id, guildId: transaction.guildId, status: "pending", reviewMessageId: null },
            { $set: { reviewMessageId: message.id, ...(uploadedProofUrl ? { proofUrl: uploadedProofUrl } : {}) } }
        );
        if (saved.modifiedCount !== 1) throw new Error("Wallet review transaction could not be linked to its staff message.");
    } catch (error) {
        await message.delete().catch(() => null);
        throw error;
    }
    transaction.reviewMessageId = message.id;
    if (uploadedProofUrl) transaction.proofUrl = uploadedProofUrl;
    return message;
}

async function handleDepositSubmit(interaction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    if (!isWalletChannel(interaction.channelId) || !interaction.guildId) {
        return interaction.editReply("Please submit wallet requests from the configured deposit channel.");
    }

    const amount = parseAmount(interaction.fields.getTextInputValue("amount"), MIN_DEPOSIT);
    const payerName = interaction.fields.getTextInputValue("payer_name").trim();
    if (!amount) return interaction.editReply("Enter a whole-rupee deposit amount from ₹10 to ₹100,000.");
    if (!payerName || payerName.length > 80) return interaction.editReply("Enter the name shown on your payment.");
    const paymentReference = normalizePaymentReference(interaction.fields.fields.has("payment_reference")
        ? interaction.fields.getTextInputValue("payment_reference") : null);
    if (!paymentReference) return interaction.editReply("Reopen the deposit form and enter the UPI reference from your receipt.");

    const uploadedFiles = interaction.fields.getUploadedFiles("proof", true);
    const proof = uploadedFiles?.first();
    const allowedTypes = new Set(["image/png", "image/jpeg", "image/webp"]);
    if (!proof || !allowedTypes.has(proof.contentType) || proof.size > MAX_PROOF_BYTES) {
        return interaction.editReply("Upload one PNG, JPG, or WebP payment screenshot up to 8 MB.");
    }

    const transactionId = randomUUID();
    let proofBuffer = null;
    for (const source of new Set([proof.url, proof.proxyURL].filter(Boolean))) {
        proofBuffer = await downloadProof(source, MAX_PROOF_BYTES).catch(() => null);
        if (proofBuffer?.length) break;
    }
    if (!proofBuffer?.length) console.warn("Discord payment proof download failed", {
        supportedPath: Boolean(safeProofUrl(proof.url, { modalUpload: true })),
        proxyAvailable: Boolean(proof.proxyURL)
    });
    if (!proofBuffer?.length) return interaction.editReply("Could not read the uploaded screenshot. Please submit the request again.");
    if (!isSupportedProof(proofBuffer, proof.contentType)) {
        return interaction.editReply("The uploaded file content does not match its PNG, JPG, or WebP image type.");
    }

    let sent;
    try {
        sent = await submitWalletDeposit(interaction.client, interaction.guildId, interaction.user.id, {
            transactionId, amount, payerName, paymentReference, proofBuffer
        });
    } catch (error) {
        if (isDuplicatePaymentReference(error)) return interaction.editReply("This payment reference already has an active deposit request.");
        throw error;
    }
    return interaction.editReply(sent
        ? "Deposit request sent. Staff will verify your screenshot before crediting " + amountText(amount) + " to your wallet."
        : "Your deposit request could not be sent to staff. Please try again later.");
}

async function submitWalletDeposit(client, guildId, userId, { transactionId, amount, payerName, paymentReference, proofBuffer }) {
    const extension = proofExtension(proofBuffer);
    if (!extension || proofBuffer.length > MAX_PROOF_BYTES || !/^[a-f0-9-]{36}$/.test(transactionId) ||
        !Number.isSafeInteger(amount) || amount < MIN_DEPOSIT || amount > MAX_AMOUNT ||
        typeof payerName !== "string" || !payerName.trim() || payerName.length > 80) {
        throw new TypeError("Invalid deposit request.");
    }
    const storedName = "deposit-" + transactionId + "." + extension;
    paymentReference = normalizePaymentReference(paymentReference);
    if (!paymentReference) throw new Error("A valid payment reference is required.");
    await WalletTransaction.init();
    const transaction = await WalletTransaction.create({
        _id: transactionId,
        guildId,
        userId,
        kind: "deposit",
        amount,
        payerName,
        paymentReference,
        proofFileName: storedName,
        status: "pending"
    });

    try {
        const attachment = new AttachmentBuilder(proofBuffer, { name: storedName });
        await postStaffReview(client, transaction, attachment);
    } catch (error) {
        await WalletTransaction.updateOne({ _id: transactionId, status: "pending" }, { $set: { status: "rejected" } });
        console.error("WALLET DEPOSIT REVIEW POST FAILED:", error.message || error);
        return false;
    }

    void notifyAdmins(guildId, "payment_request", { id: transactionId, kind: "deposit" });
    return true;
}

function validUpiId(value) {
    return typeof value === "string" && /^[a-zA-Z0-9._-]{2,80}@[a-zA-Z0-9.-]{2,40}$/.test(value);
}

async function handleWithdrawalSubmit(interaction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    if (!isWalletChannel(interaction.channelId) || !interaction.guildId) {
        return interaction.editReply("Please submit wallet requests from the configured deposit channel.");
    }

    const amount = parseAmount(interaction.fields.getTextInputValue("amount"), MIN_WITHDRAWAL);
    const accountName = interaction.fields.getTextInputValue("account_name").trim();
    const upiId = interaction.fields.getTextInputValue("upi_id").trim();
    if (!amount) return interaction.editReply("Enter a whole-rupee withdrawal amount from ₹40 to ₹100,000.");
    if (!accountName || accountName.length > 80) return interaction.editReply("Enter the account holder name.");
    if (!validUpiId(upiId)) return interaction.editReply("Enter a valid UPI ID, such as name@upi.");

    const result = await submitWalletWithdrawal(interaction.client, interaction.guildId, interaction.user.id, { amount, accountName, upiId });
    return interaction.editReply(result.message);
}

async function submitWalletWithdrawal(client, guildId, userId, { amount, accountName, upiId }) {
    if (!Number.isSafeInteger(amount) || amount < MIN_WITHDRAWAL || amount > MAX_AMOUNT ||
        typeof accountName !== "string" || !accountName.trim() || accountName.length > 80 || !validUpiId(upiId)) {
        return { ok: false, status: 400, message: "Invalid withdrawal details." };
    }
    const transactionId = randomUUID();
    const result = await withWalletTransaction(async session => {
        await ensureWallet(session, guildId, userId);
        const debit = await debitWallet(session, guildId, userId, amount);
        if (debit.modifiedCount !== 1) {
            const wallet = await Wallet.findOne({ guildId, userId }).session(session);
            return { ok: false, balance: wallet?.balance || 0 };
        }

        await WalletTransaction.create([{
            _id: transactionId,
            guildId,
            userId,
            kind: "withdrawal",
            amount,
            payerName: accountName,
            upiId,
            balancePool: "withdrawable",
            status: "pending"
        }], { session });
        return { ok: true };
    });

    if (!result.ok) {
        return { ok: false, status: 409, message: "Insufficient withdrawable balance. Available to withdraw: " + amountText(result.balance) + ". Locked referral bonus cannot be withdrawn; use it for tournament entry first." };
    }

    const transaction = await WalletTransaction.findById(transactionId);
    try {
        await postStaffReview(client, transaction);
    } catch (error) {
        await withWalletTransaction(async session => {
            const rejected = await WalletTransaction.updateOne(
                { _id: transactionId, status: "pending" },
                { $set: { status: "rejected" } },
                { session }
            );
            if (rejected.modifiedCount === 1) {
                const pending = await WalletTransaction.findById(transactionId).session(session);
                await refundWithdrawalWallet(session, guildId, userId, amount, pending?.balancePool);
            }
        });
        console.error("WALLET WITHDRAWAL REVIEW POST FAILED:", error.message || error);
        return { ok: false, status: 503, message: "Your withdrawal request could not be sent to staff. The held amount has been returned to your wallet." };
    }

    void notifyAdmins(guildId, "payment_request", { id: transactionId, kind: "withdrawal" });
    return { ok: true, transactionId, message: "Withdrawal request sent. " + amountText(amount) + " is held until staff sends the payout or rejects the request." };
}

async function handleWalletReview(interaction, parts) {
    if (!staffAllowed(interaction)) {
        return interaction.reply({ content: "You need wallet-review access to review payments in the wallet-review channel.", flags: MessageFlags.Ephemeral });
    }

    const [, , kind, decision, transactionId] = parts;
    const expectedKind = kind === "withdrawal" ? "withdrawal" : kind === "deposit" ? "deposit" : null;
    const expectedDecision = expectedKind === "deposit"
        ? ["approve", "reject"].includes(decision)
        : expectedKind === "withdrawal" && ["paid", "reject"].includes(decision);
    if (!expectedKind || !expectedDecision || !transactionId) {
        return interaction.reply({ content: "This wallet action is invalid.", flags: MessageFlags.Ephemeral });
    }

    const original = await WalletTransaction.findOne({ _id: transactionId, guildId: interaction.guildId, kind: expectedKind });
    if (!original || original.reviewMessageId !== interaction.message.id) {
        return interaction.reply({ content: "This wallet review message is no longer active.", flags: MessageFlags.Ephemeral });
    }
    if (expectedKind === "deposit" && decision === "approve" && !original.paymentReference) {
        return interaction.reply({
            content: "This older request has no UPI reference. Reject it and ask the player to resubmit with a UTR before crediting.",
            flags: MessageFlags.Ephemeral
        });
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const nextStatus = decision === "approve" ? "approved" : decision === "paid" ? "paid" : "rejected";
    const transaction = await reviewWalletRequest({
        transactionId,
        guildId: interaction.guildId,
        kind: expectedKind,
        decision,
        reviewedBy: interaction.user.id,
        reviewMessageId: interaction.message.id
    });

    if (!transaction) {
        return interaction.editReply("This wallet request has already been processed.");
    }

    let esportsRoleAdded = false;
    let esportsRoleIssue = null;
    if (transaction.kind === "deposit" && nextStatus === "approved" && !transaction.userId.startsWith("gyro_")) {
        try {
            esportsRoleAdded = await addEsportsRole(
                interaction.guild,
                transaction.userId,
                null,
                "Wallet deposit verified by " + interaction.user.tag
            );
        } catch (error) {
            esportsRoleIssue = error.message || "Unknown role assignment error.";
            console.error("E-SPORTS ROLE ASSIGNMENT FAILED:", esportsRoleIssue);
        }
    }

    await interaction.message.edit({
        embeds: [buildWalletReviewEmbed(transaction)],
        components: buildWalletReviewComponents(transaction)
    });

    const user = transaction.userId.startsWith("gyro_") ? null : await interaction.client.users.fetch(transaction.userId).catch(() => null);
    if (user) {
        const isDeposit = transaction.kind === "deposit";
        const isApproved = isDeposit && nextStatus === "approved";
        const isRejected = nextStatus === "rejected";
        const title = isDeposit
            ? isApproved ? "✅ Deposit approved" : "❌ Deposit not approved"
            : nextStatus === "paid" ? "✅ Withdrawal paid" : "↩️ Withdrawal not approved";
        const description = isDeposit
            ? isApproved
                ? "Your payment was verified. The deposit is locked for tournament entry and cannot be withdrawn."
                : "Staff could not verify this payment. Contact staff if you think this was a mistake."
            : nextStatus === "paid"
                ? "Staff marked your withdrawal as paid."
                : "The withdrawal was not paid and the held amount has been returned to your wallet.";
        const fields = [
            { name: "Amount", value: amountText(transaction.amount), inline: true },
            { name: "Status", value: isApproved ? "Approved" : isRejected ? "Rejected" : "Paid", inline: true }
        ];
        if (isApproved && transaction.bonusAmount > 0) {
            fields.push({ name: "Tournament bonus", value: amountText(transaction.bonusAmount), inline: true });
        }
        if (isApproved) {
            fields.push({
                name: "E-Sports role",
                value: esportsRoleIssue
                    ? "Staff needs to check role permissions."
                    : esportsRoleAdded ? "Added to your server profile." : "Already on your server profile.",
                inline: false
            });
        }

        await user.send({
            embeds: [new EmbedBuilder()
                .setColor(isApproved || nextStatus === "paid" ? "Green" : isRejected ? "Red" : "Orange")
                .setTitle(title)
                .setDescription(description)
                .addFields(fields)
                .setFooter({ text: "GYRO Wallet • Request " + transaction._id })
                .setTimestamp()],
            allowedMentions: { parse: [] }
        }).catch(() => null);
    }

    const roleResult = esportsRoleIssue
        ? " Deposit was credited, but the E-Sports role could not be added: " + esportsRoleIssue
        : transaction.kind === "deposit" && nextStatus === "approved"
            ? esportsRoleAdded ? " E-Sports role added." : " Member already had the E-Sports role."
            : "";
    return interaction.editReply("Wallet request marked " + nextStatus + "." + roleResult);
}

async function handleWalletInteraction(interaction) {
    if (interaction.isButton()) {
        if (interaction.customId === "wallet:deposit:proof") {
            if (!isWalletChannel(interaction.channelId)) return false;
            await interaction.showModal(buildDepositModal());
            return true;
        }
        if (/^wallet:history(?::\d+)?$/.test(interaction.customId)) {
            if (!isWalletChannel(interaction.channelId)) return false;
            await require("../services/walletHistory")(interaction);
            return true;
        }
        if (interaction.customId === "wallet:deposit" || interaction.customId === "wallet:withdraw" || interaction.customId === "wallet:balance") {
            if (!isWalletPanelInteraction(interaction)) {
                await interaction.reply({ content: "Use the wallet buttons in the configured deposit channel.", flags: MessageFlags.Ephemeral });
                return true;
            }

            if (interaction.customId === "wallet:deposit") {
                await interaction.reply(depositInstructions());
                return true;
            }
            if (interaction.customId === "wallet:withdraw") {
                await interaction.showModal(buildWithdrawalModal());
                return true;
            }

            await withWalletTransaction(session => ensureWallet(session, interaction.guildId, interaction.user.id));
            const wallet = await Wallet.findOne({ guildId: interaction.guildId, userId: interaction.user.id });
            await interaction.reply({
                content: "Withdrawable balance: " + amountText(wallet?.balance || 0) + ". Locked deposits: " + amountText(wallet?.lockedBalance || 0) + ". Locked referral bonus: " + amountText(wallet?.bonusBalance || 0) + ". Use locked funds for tournament entry.",
                flags: MessageFlags.Ephemeral
            });
            return true;
        }

        if (interaction.customId.startsWith("wallet:review:")) {
            await handleWalletReview(interaction, interaction.customId.split(":"));
            return true;
        }
    }

    if (interaction.isModalSubmit()) {
        if (interaction.customId === "wallet:deposit:submit") {
            await handleDepositSubmit(interaction);
            return true;
        }
        if (interaction.customId === "wallet:withdraw:submit") {
            await handleWithdrawalSubmit(interaction);
            return true;
        }
    }

    return false;
}

module.exports = { handleWalletInteraction, ensureWalletPanel, syncApprovedDepositRoles, addEsportsRole, submitWalletDeposit, submitWalletWithdrawal, validUpiId, walletQrBuffer, MIN_DEPOSIT, MIN_WITHDRAWAL, MAX_AMOUNT, MAX_PROOF_BYTES };
