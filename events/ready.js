module.exports = {
    name: "clientReady",
    once: true,

    async execute(client) {
        console.log(`✅ ${client.user.tag} is online!`);

        const {
            expireExpiredRoomCredentials,
            scheduleActiveRoomCredentialExpiries
        } = require("../services/roomCredentialExpiry");
        try {
            const cleaned = await expireExpiredRoomCredentials();
            if (cleaned) console.log(`Expired room credentials cleared for ${cleaned} tournament(s).`);
            const scheduled = await scheduleActiveRoomCredentialExpiries();
            if (scheduled) console.log(`Scheduled expiry for ${scheduled} active tournament room credential set(s).`);
        } catch (error) {
            console.error("ROOM CREDENTIAL EXPIRY SETUP FAILED:", error.message || error);
        }

        await require("../services/referrals").ensureReferralPanel(client).catch(error => console.error("Referral panel:", error.message));
        const { ensureWalletPanel } = require("./walletInteractions");
        await ensureWalletPanel(client).catch(error => {
            console.error("WALLET PANEL SETUP FAILED:", error.message || error);
        });

        const { ensureRoomDetailsPanel } = require("./roomDetailsInteractions");
        await ensureRoomDetailsPanel(client).catch(error => {
            console.error("ROOM DETAILS PANEL SETUP FAILED:", error.message || error);
        });

        const config = require("../config/config.json");
        const staffChannel = await client.channels.fetch(config.TOURNAMENT_STAFF_CHANNEL_ID).catch(() => null);
        if (staffChannel?.guild) {
            const { syncApprovedDepositRoles } = require("./walletInteractions");
            await syncApprovedDepositRoles(staffChannel.guild).catch(error => {
                console.error("E-SPORTS ROLE BACKFILL FAILED:", error.message || error);
            });
        } else {
            console.warn("Could not find the staff channel guild for E-Sports role backfill.");
        }
    }
};
