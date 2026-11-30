module.exports = {
    name: "clientReady",
    once: true,

    async execute(client) {
        console.log(`✅ ${client.user.tag} is online!`);

        const { ensureWalletPanel } = require("./walletInteractions");
        await ensureWalletPanel(client).catch(error => {
            console.error("WALLET PANEL SETUP FAILED:", error.message || error);
        });
    }
};
