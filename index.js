require("dotenv").config();

process.on("unhandledRejection", error => {
    console.error("UNHANDLED PROMISE REJECTION:", error?.code || error?.name || "Error");
});

// Express HTTP Server (Required for Render Web Service port detection)
const express = require("express");
const app = express();
app.disable("x-powered-by");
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

client.rest.on("response", (request, response) => {
    console.info("DISCORD REST RESPONSE:", request.method, response.status);
    if (response.status === 429) {
        console.warn(
            "DISCORD REST 429 DETAILS; retry-after:", response.headers.get("retry-after"),
            "scope:", response.headers.get("x-ratelimit-scope"),
            "global:", response.headers.get("x-ratelimit-global"),
            "attempt:", request.retries
        );
    }
});
client.rest.on("rateLimited", info => {
    console.warn("DISCORD REST RATE LIMITED; retry ms:", info.retryAfter, "scope:", info.scope, "global:", info.global);
});

function logDiscordConnectionError(label, error) {
    console.error(`${label}:`, error?.code || error?.name || "Error");
}

client.on("error", error => logDiscordConnectionError("DISCORD CLIENT ERROR", error));
client.on("shardError", (error, shardId) => logDiscordConnectionError(`DISCORD GATEWAY SHARD ${shardId} ERROR`, error));
client.on("shardDisconnect", (closeEvent, shardId) => {
    console.error("DISCORD GATEWAY SHARD DISCONNECTED:", shardId, "close code:", closeEvent.code, "reason:", closeEvent.reason?.toString?.() || "none");
});
client.on("shardReconnecting", shardId => console.warn("DISCORD GATEWAY SHARD RECONNECTING:", shardId));
client.on("shardReady", shardId => console.info("DISCORD GATEWAY SHARD READY:", shardId));
client.on("shardResume", (shardId, replayedEvents) => console.info("DISCORD GATEWAY SHARD RESUMED:", shardId, "replayed events:", replayedEvents));
client.on("debug", message => {
    if (message === "Preparing to connect to the gateway...") {
        console.info("DISCORD GATEWAY STEP: requesting gateway metadata");
    } else if (message.startsWith("Fetched Gateway Information")) {
        console.info("DISCORD GATEWAY STEP: gateway metadata received");
    }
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

const discordToken = process.env.TOKEN?.trim();
console.info("DISCORD LOGIN STARTING; token configured:", Boolean(discordToken));

if (!discordToken) {
    console.error("DISCORD LOGIN FAILED: TOKEN environment variable is missing.");
} else {
    const readyTimeout = setTimeout(() => {
        if (!client.isReady()) {
            const statusNames = ["READY", "CONNECTING", "RECONNECTING", "IDLE", "NEARLY", "DISCONNECTED", "WAITING_FOR_GUILDS", "IDENTIFYING", "RESUMING"];
            const shardStates = [...client.ws.shards.values()].map(shard => `${shard.id}:${statusNames[shard.status] || shard.status}/ping=${shard.ping}`);
            console.error(
                "DISCORD GATEWAY NOT READY AFTER 30 SECONDS; gateway metadata received:",
                Boolean(client.ws.gateway),
                "shards:",
                shardStates.length ? shardStates.join(", ") : "none"
            );
        }
    }, 30_000);
    readyTimeout.unref();

    client.login(discordToken).catch(error => {
        clearTimeout(readyTimeout);
        logDiscordConnectionError("DISCORD LOGIN REJECTED", error);
    });
}
