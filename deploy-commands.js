require("dotenv").config();

const fs = require("fs");
const path = require("path");
const { REST, Routes } = require("discord.js");

function snowflake(value) {
    // Accept a bare ID or a copied value such as "Application ID=123...".
    const match = String(value || "").match(/(?:^|\D)(\d{17,20})\s*$/);
    return match?.[1] || "";
}

const clientId = snowflake(process.env.CLIENT_ID);
const guildId = snowflake(process.env.GUILD_ID);

const commands = [];

const commandsPath = path.join(__dirname, "commands");
const commandFiles = fs.readdirSync(commandsPath).filter(file => file.endsWith(".js"));

for (const file of commandFiles) {
    const command = require(`./commands/${file}`);
    commands.push(command.data.toJSON());
}

if (!process.env.TOKEN?.trim() || !clientId || !guildId) {
    console.warn("⚠️ Slash-command sync skipped: TOKEN, CLIENT_ID and GUILD_ID are required.");
} else {
    const rest = new REST({ version: "10" }).setToken(process.env.TOKEN);

    // Render runs this CLI during build. index.js also syncs on startup.
    // Never terminate the running bot or a manual command sync.
    const deadline = require.main === module && process.env.RENDER === "true" &&
        process.env.AUTO_DEPLOY_COMMANDS !== "false" ? setTimeout(() => {
            console.warn("Discord sync timed out during build. Retrying on bot startup.");
            process.exit(0);
        }, 30000) : null;

    (async () => {
        try {
            console.log("Deploying Slash Commands...");

            await rest.put(
                Routes.applicationGuildCommands(clientId, guildId),
                { body: commands }
            );

            console.log("✅ Slash Commands Deployed!");
        } catch (error) {
            console.error("❌ Slash-command sync failed:", error.message || error);
        } finally {
            if (deadline) clearTimeout(deadline);
        }
    })();
}
