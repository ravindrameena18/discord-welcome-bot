require("dotenv").config();

process.on("unhandledRejection", error => {
    console.error("UNHANDLED PROMISE REJECTION:", error);
});

// Express HTTP Server (Required for Render Web Service port detection)
const express = require("express");
const app = express();
const PORT = process.env.PORT || 3000;

const connectDB = require("./database/mongoose");
const databaseReady = connectDB().then(async () => {
    const migrated = await require("./services/gyroHandle").migrateGyroHandles();
    if (migrated) console.log(`Updated ${migrated} Gyro username(s).`);
    const migration = await require("./services/wallet").migrateLegacyWalletBalances();
    if (migration.wallets) console.log(`Moved ${migration.wallets} legacy wallet balance(s) to locked tournament funds.`);
    if (migration.returnedWithdrawals) console.log(`Returned ${migration.returnedWithdrawals} legacy pending withdrawal(s) to locked tournament funds.`);
});
app.use("/gyro/api", (req, res, next) => {
    databaseReady.then(() => next()).catch(next);
});

const fs = require("fs");
const path = require("path");
const { Client, Collection, GatewayIntentBits } = require("discord.js");

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildMembers
    ]
});

require("./gyro/server").mountGyro(app, client);

app.listen(PORT, "0.0.0.0", () => {
    console.log(`Gyro web server listening on port ${PORT}`);
});

client.commands = new Collection();

// Load Commands
const commandsPath = path.join(__dirname, "commands");
const commandFiles = fs.readdirSync(commandsPath).filter(file => file.endsWith(".js"));

for (const file of commandFiles) {
    const command = require(`./commands/${file}`);
    client.commands.set(command.data.name, command);
}

// Load Events
const eventsPath = path.join(__dirname, "events");
const eventFiles = fs.readdirSync(eventsPath).filter(file => file.endsWith(".js"));

for (const file of eventFiles) {
    const event = require(`./events/${file}`);

    if (event.once) {
        client.once(event.name, (...args) => event.execute(...args));
    } else {
        client.on(event.name, (...args) => event.execute(...args));
    }
}

// Keep guild slash commands in sync after every deployment/restart.
if (process.env.AUTO_DEPLOY_COMMANDS !== "false") {
    require("./deploy-commands");
}

// YouTube Notifier
const youtubeNotifier = require("./youtube/youtubeNotifier");

client.once("clientReady", () => {
    console.log(`✅ ${client.user.tag} is online!`);

    youtubeNotifier(client);
});

client.login(process.env.TOKEN);
