# GYRORISHABH Discord Welcome & Community Bot

A full-featured Discord community bot built with [Discord.js v14](https://discord.js.org/) and Node.js. It provides automated member greetings, direct message onboarding, server auto-roles, self-verification buttons, moderation utility commands, and automatic YouTube video upload notifications backed by MongoDB.

## Gyro Esports

**[Install GYRO on iPhone](https://discord-welcome-bot-nnox.onrender.com/gyro/#iphone-install)**

Open the link in Safari, tap Share, choose Add to Home Screen, and tap Add. Leave Open as Web App on if shown. Launch GYRO from the Home Screen to play. For optional alerts on iOS 16.4 or later, sign in and select Profile → Enable notifications.

[Downloads](https://discord-welcome-bot-nnox.onrender.com/gyro/) · [Code signing policy](CODE_SIGNING.md) · [Privacy policy](https://discord-welcome-bot-nnox.onrender.com/gyro/privacy.html)

The project's original software, including the server, web, Android and Windows source, is available under the [ISC license](LICENSE). Keep the copyright and permission notices in copies. Third-party libraries, SDKs and media retain their own terms. The license grants no trademark rights or access to production accounts or player data.

## Gyro player app

The bot hosts the download page at `/gyro/`, the installable app at `/gyro/app.html`, and a health check at `/health`. Use the existing Node service and MongoDB deployment. After installing dependencies with `npm ci`, run `npm start`. The local download page is at http://localhost:3000/gyro/ when using the default port. On the public service, use HTTPS for browser installation and secure session cookies. **Download Gyro** opens the browser install prompt on supported devices. On iOS, use Safari's **Share → Add to Home Screen**.

- Keep `GUILD_ID`, `TOKEN`, `MONGODB_URI` and the configured staff channels set for the same Discord server. Paid entries and wallet approvals require a MongoDB replica set or Atlas cluster that supports transactions.
- Set `WALLET_UPI_ID`, `WALLET_QR_IMAGE_BASE64` or both to enable the deposit form. The existing Discord wallet approval buttons process app deposits. Match the screenshot against the actual bank payment and check for reused receipts before approving.
- Gyro's Announcements tab shows tournament payout confirmations. Discord tournament creation feeds the Tournaments tab through MongoDB.
- Discord sign-in requires membership of the configured server and uses the player's existing Discord ID, tournament entries and wallet. Set `GYRO_PUBLIC_ORIGIN` to the Node service's public HTTPS origin and `GYRO_DISCORD_CLIENT_SECRET` to the Discord application secret for `CLIENT_ID`. In the Discord Developer Portal, register the exact redirect URL `<GYRO_PUBLIC_ORIGIN>/gyro/api/auth/discord/callback`.
- Gyro account signup uses a unique Indian mobile number and password. Phone numbers are format-checked and must not already be registered; no OTP or carrier status lookup is used.
- Players can enter a referral code while creating a Gyro account. The new player receives ₹10 once and the inviter receives a random whole ₹5–₹10 per successful referral in locked tournament funds. Every five new successful referrals credit the inviter a random ₹15–₹25 in the same transaction. Each approved deposit of ₹100 or more submitted after referral earns the direct inviter 2% of the deposit principal as locked bonus. Fractional rupees accumulate across friends until a whole rupee can be credited. Legacy credits remain in lifetime earnings without advancing the new challenge. Owners can adjust the offer under Campaigns → Referral settings. The progress counter uses all successful referrals since challenge launch, so changing the target re-groups that count. No deposit is required, and referral codes are no longer collected with deposits.
- Both account types send wallet requests to the existing staff review channel. Closing RSVPs moves a tournament to Ongoing; `/tournament-send-room` makes room credentials available to approved Gyro players for the same five-minute window. After prizes are paid, staff confirms completion from `/add` to move it to Closed.
- Set the web service health check to `/health`. If the service sits behind exactly one trusted reverse proxy that overwrites forwarded headers, set `GYRO_TRUST_PROXY=1`.
- Background player notifications use FCM for the Android APK and Web Push for installed browser apps. In Render, set `GYRO_FCM_SERVICE_ACCOUNT_JSON` to a Firebase service-account JSON, and set `GYRO_WEB_PUSH_PUBLIC_KEY`, `GYRO_WEB_PUSH_PRIVATE_KEY`, and `GYRO_WEB_PUSH_SUBJECT` (a `mailto:` or HTTPS contact URL). Keep private values in Render secrets only. Android/browser notification permission must be granted for background push delivery.
- The player header's bell opens a server-saved notification inbox shared by the website, Android WebView app, and Windows EXE. It stores payment, referral, tournament, and room-entry updates even when push permission is off or the device was offline. The admin dashboard has a separate bell for payment/entry review activity; each admin's read state is independent. Existing Android/browser permission settings continue to control background push delivery.
- The owner-only **Campaigns** admin page sends a text/emoji notification to player inboxes and creates redeem codes for locked tournament bonus funds. Codes can have an expiry and total use limit; each Gyro account can redeem a code once. Player-to-player referral codes remain a separate feature.

### Secure admin dashboard

- Open `/gyro/admin.html` on the hosted Gyro service and choose **Continue with Discord**. Only the current owner of the `GUILD_ID` server can sign in. It reuses the Discord OAuth callback already configured above; no shared admin password or new Render secret is needed.
- The dashboard reads Gyro accounts, wallets, tournaments, and wallet transactions from MongoDB. Email and phone are masked in player lists; opening a player profile reveals them and writes an audit record. Admin sessions are separate from player sessions and expire after eight hours.
- Payment review actions require a reason and confirmation. Deposit approval credits the player's locked tournament balance. **Mark paid** records a payout you already sent manually; it does not transfer money. A rejected withdrawal returns the held amount.
- A recent IP is stored only on newly created player sessions and disappears with the existing seven-day session expiry. Historical IPs are not available, and websites cannot read a device MAC address. IP blocks last 1, 7, or 30 days and can affect multiple people using one shared or mobile network.
- Use the configured Discord server owner's account to sign in. If the owner changes, admin access follows the new owner; previous owner sessions are denied.

### GitHub Android and Windows releases

The Android APK and Windows x64 EXE display the hosted Gyro app inside their own windows. A signed Windows release checks for updates on launch and every 30 minutes while running. It downloads updates automatically, notifies players, and installs on quit or when they choose to restart and install. Android and Windows show notifications according to the device's notification settings. While the APK is under review, the download page offers the installable web app for Android. Run the **Gyro Android and Windows release** workflow manually on `main` to build a signed Android review artifact without publishing a release.

After deploying the Node service, set the repository Actions variable `GYRO_PUBLIC_ORIGIN` to the same public origin. Add the Android signing secrets `GYRO_ANDROID_KEYSTORE_BASE64`, `GYRO_ANDROID_STORE_PASSWORD`, `GYRO_ANDROID_KEY_ALIAS` and `GYRO_ANDROID_KEY_PASSWORD`. Keep that key for future updates. For Windows, configure `GYRO_WINDOWS_CSC_LINK` and `GYRO_WINDOWS_CSC_KEY_PASSWORD` with a trusted Authenticode signing certificate in password-protected PFX format and its password. Push an increasing tag such as `gyro-v1.3.0` to publish both apps. The pipeline checks the Windows installer signature and the updater publisher before publishing the automatic update feed. With neither Windows secret set it builds a manual-install demo and omits the feed. With only one secret set the Windows build stops. Install the first signed version manually on previously unsigned clients.

Deploy the updated player page and scripts before distributing the Android build. The native ads and notification channels require an Android System WebView with WebMessageListener support. On older WebViews these channels stay disabled. Check notification registration, the payment image picker, banner layout, and Discord sign-in on a device before release.

Player IP blocks and login throttles use the IP resolved by Express. Check the reverse proxy configuration before enabling IP blocks so a proxy address is never mistaken for an individual player.

For Android background push, also set GitHub Actions variables `GYRO_FIREBASE_API_KEY`, `GYRO_FIREBASE_APP_ID`, `GYRO_FIREBASE_PROJECT_ID`, and `GYRO_FIREBASE_SENDER_ID` from the Firebase Android app settings before creating a release tag. The Firebase Admin service-account JSON is a separate Render secret; never put it in GitHub variables or source files. When Gyro is open, payment and tournament events use the bundled sounds; closed Android apps use the matching Android notification-channel sound. Browser push uses the browser's system notification sound while closed.

---

## 📋 Table of Contents

- [Features](#-features)
- [Architecture & Tech Stack](#-architecture--tech-stack)
- [Folder Structure](#-folder-structure)
- [Prerequisites](#-prerequisites)
- [Discord Bot Setup](#-discord-bot-setup)
- [MongoDB Setup](#-mongodb-setup)
- [YouTube API Setup](#-youtube-api-setup)
- [Environment Variables](#-environment-variables)
- [Configuration File](#-configuration-file)
- [Local Installation & Running](#-local-installation--running)
- [Deploying Slash Commands](#-deploying-slash-commands)
- [Deploying on Render](#-deploying-on-render)
- [Troubleshooting & Common Issues](#-troubleshooting--common-issues)

---

## ✨ Features

- **Automated Member Onboarding:**
  - **Server Welcome Channel:** Posts a rich welcome embed with member avatar, server member count, and important channel bookmarks when a new user joins.
  - **Direct Message (DM) Greeting:** Automatically sends the newcomer a direct message with an overview of the server, quick-start guide, and clickable link buttons (Server invite, YouTube, Instagram).
  - **Auto-Role:** Automatically grants a default role (such as `Unverified`) when a member joins.
- **Interactive Verification System:**
  - `/setupverify` command posts a persistent verification panel with a green button.
  - Clicking the button verifies the user, assigns the verified member role, and strips the unverified role.
- **Automated YouTube Upload Notifications:**
  - Periodically polls the YouTube channel for new video uploads.
  - Prevents duplicate alerts by persisting announced video IDs in MongoDB.
  - Automatically posts an announcement with `@everyone` mention and video preview in the configured alerts channel.
- **Utility Slash Commands:**
  - `/ping`: Check bot response latency and connection status.
  - `/userinfo`: Display detailed information about a user (avatar, ID, join date, account creation date).
  - `/help`: Quick command overview for server members.
  - `/setupverify`: Administrator command to deploy the verification panel in any channel.
- **Tournament RSVP:**
  - Staff create a tournament announcement with `/tournament-create`. Enter `0` in the entry amount field for a free event, or a whole rupee amount for a paid event. Enter map and mode together (for example, `Bermuda, Squad`).
  - The bot posts the fee with the map, mode, IST start time, capacity, and Join Now button in the configured tournament-info channel.
  - Players use the wallet panel in the configured deposit channel to submit a deposit screenshot or request a withdrawal. Staff verify deposits and credit the wallet; payouts are sent manually by staff.
  - For paid events, Join Now checks the player's available wallet balance and reserves the entry amount before sending the RSVP for staff approval. A rejected request refunds the fee.
  - Run `/tournament-close` in the admin commands channel to lock the roster. `/tournament-send-room` takes the tournament ID, room ID, and room password there, then privately DMs the details to approved players only.
  - Approved players can use `/my-room` or the **My Room Details** button to privately retrieve credentials for five minutes after staff sends them. The bot clears stored credentials at expiry; already delivered DMs cannot be recalled.

---

## 🛠 Architecture & Tech Stack

- **Runtime:** Node.js (v18.x or v20.x recommended)
- **Library:** [discord.js v14](https://discord.js.org/)
- **Database:** [MongoDB](https://www.mongodb.com/) via [Mongoose](https://mongoosejs.com/)
- **HTTP Client:** [Axios](https://axios-http.com/)
- **API:** Google YouTube Data API v3

---

## 📁 Folder Structure

```text
Discord welcome MSG/
├── buttons/
│   └── verify.js               # Standalone verify button interaction handler
├── commands/
│   ├── help.js                 # /help slash command
│   ├── ping.js                 # /ping slash command
│   ├── setupverify.js          # /setupverify slash command (deploys verify panel)
│   └── userinfo.js             # /userinfo slash command (lookup user metadata)
├── config/
│   └── config.json             # Channel snowflakes and role IDs
├── database/
│   └── mongoose.js             # MongoDB connection initialization
├── events/
│   ├── guildMemberAdd.js       # Handles join DM notification with link buttons
│   ├── interactionCreate.js    # Routes slash commands and button clicks
│   ├── memberJoin.js           # Handles server welcome embed and auto-role
│   └── ready.js                # Bot ready event listener
├── models/
│   └── YouTubeVideo.js         # Mongoose schema for announced YouTube videos
├── youtube/
│   └── youtubeNotifier.js      # YouTube poller and announcement dispatcher
├── .env                        # Private environment variables (git-ignored)
├── .env.example                # Example environment variable template
├── .gitignore                  # Git ignore rules
├── deploy-commands.js          # Script to register slash commands with Discord REST API
├── index.js                    # Bot entry point and event/command loader
├── package.json                # Project dependencies and npm scripts
├── README.md                   # Project documentation
├── task.md                     # Project task tracker
├── implementation_plan.md      # Architecture refactoring plan
└── walkthrough.md              # Workflow and operational walkthrough
```

---

## ⚙ Prerequisites

Before running or deploying the bot, ensure you have:
1. **Node.js**: Version 18.0.0 or higher ([Download Node.js](https://nodejs.org/)).
2. **Discord Account & Server**: With "Manage Server" or Administrator permissions.
3. **Discord Developer Application**: A registered bot application on the Discord Developer Portal.
4. **MongoDB Database**: Free MongoDB Atlas cluster or local MongoDB instance.
5. **Google Cloud Console Account**: For YouTube Data API v3 credentials.

---

## 🤖 Discord Bot Setup

1. **Create an Application:**
   - Go to the [Discord Developer Portal](https://discord.com/developers/applications).
   - Click **New Application** and enter a name (e.g. `GYRO Bot`).
2. **Create Bot User:**
   - Navigate to the **Bot** tab on the left sidebar.
   - Click **Add Bot**.
   - Under the bot username, click **Reset Token** and copy your bot token. Store this securely for the `TOKEN` variable.
3. **Enable Privileged Gateway Intents (CRITICAL):**
   - In the **Bot** tab, scroll down to **Privileged Gateway Intents**.
   - Enable **Server Members Intent** (required for `guildMemberAdd` event, member counts, and auto-roles).
   - Enable **Message Content Intent** (required if reading messages or mentions).
   - Click **Save Changes**.
4. **Retrieve Client ID & Guild ID:**
   - In the Developer Portal, go to **General Information** and copy the **Application ID** (`CLIENT_ID`).
   - In Discord, enable Developer Mode (*User Settings* -> *Advanced* -> *Developer Mode*).
   - Right-click your Discord server's icon and click **Copy Server ID** (`GUILD_ID`).
5. **Invite Bot to Server:**
   - In Developer Portal, go to **OAuth2** -> **URL Generator**.
   - Select scopes: `bot`, `applications.commands`.
   - Select permissions: `Administrator` (or granular permissions: *Manage Roles, Send Messages, Embed Links, Attach Files, Read Message History, Mention Everyone*).
   - Copy the generated URL, open it in your browser, and authorize it for your server.
6. **Role Hierarchy Check:**
   - In Discord Server Settings -> **Roles**, ensure the bot's role is positioned **higher** than the roles it needs to assign (e.g. `Member` and `Unverified`). If the bot's role is below them, Discord will deny permission to assign or remove roles.

---

## 🍃 MongoDB Setup

1. Sign up or log in at [MongoDB Atlas](https://www.mongodb.com/cloud/atlas).
2. Create a free shared cluster (M0 sandbox).
3. Under **Database Access**, create a database user with username and password (e.g., `botuser`). Set permissions to "Read and write to any database".
4. Under **Network Access**, click **Add IP Address** and choose **Allow Access from Anywhere (`0.0.0.0/0`)** so your local machine and cloud hosts (Render) can connect.
5. Go to **Clusters** -> click **Connect** -> choose **Drivers** (Node.js).
6. Copy the connection string. Replace `<db_password>` with your database user password and specify a database name:
   ```text
   mongodb+srv://<username>:<password>@cluster0.abcde.mongodb.net/discord_bot?retryWrites=true&w=majority
   ```
   Save this as `MONGODB_URI`.

---

## 📺 YouTube API Setup

1. Go to the [Google Cloud Console](https://console.cloud.google.com/).
2. Create a new project or select an existing one.
3. Go to **APIs & Services** -> **Library**.
4. Search for **YouTube Data API v3** and click **Enable**.
5. Go to **APIs & Services** -> **Credentials**.
6. Click **Create Credentials** -> **API Key**.
7. Copy the generated key. (Optional but recommended: Restrict the API key to "YouTube Data API v3").
8. Save this key as `YOUTUBE_API_KEY`.
9. **Find your YouTube Channel ID (`YOUTUBE_CHANNEL_ID`):**
   - Open YouTube and navigate to the target channel.
   - If the URL looks like `youtube.com/channel/UCxxxxxxxxxxxxxxxxxxxxxx`, `UCxxxxxxxxxxxxxxxxxxxxxx` is your Channel ID.
   - If the URL has a handle (e.g. `youtube.com/@GYRORISHABH`), view the page source (`Ctrl+U`), search for `browse_id` or `channelId`, or use a free online YouTube Channel ID finder.

---

## 🔐 Environment Variables

Create a file named `.env` in the root folder of the project. **Never share or commit this file.**

```env
# Discord Bot Credentials
TOKEN=your_bot_token_here
CLIENT_ID=your_discord_application_id_here
GUILD_ID=your_target_discord_server_id_here

# Database Configuration
MONGODB_URI=mongodb+srv://username:password@cluster0.abcde.mongodb.net/discord_bot?retryWrites=true&w=majority

# YouTube API Configuration
YOUTUBE_API_KEY=your_google_cloud_youtube_api_key_here
YOUTUBE_CHANNEL_ID=UCxxxxxxxxxxxxxxxxxxxxxx
```

### Environment Variable Explanations

| Variable | Description |
|---|---|
| `TOKEN` | Discord Bot secret token used for gateway connection and authorization. |
| `CLIENT_ID` | Discord Application ID used for deploying slash commands. |
| `GUILD_ID` | Discord Server ID where guild slash commands are registered instantly. |
| `MONGODB_URI` | MongoDB connection URI used by Mongoose. |
| `YOUTUBE_API_KEY` | Google API key with YouTube Data API v3 enabled. |
| `YOUTUBE_CHANNEL_ID` | 24-character YouTube Channel ID to monitor for new video uploads. |

---

## 📝 Configuration File

The `config/config.json` file contains Discord snowflake IDs for server roles and channels:

```json
{
  "WELCOME_CHANNEL_ID": "1517417811792760903",
  "AUTO_ROLE_ID": "1517399367546437744",
  "MEMBER_ROLE_ID": "1534125683976962118",
  "UNVERIFIED_ROLE_ID": "1517399367546437744",
  "VERIFY_CHANNEL_ID": "1517417840737517631",
  "YOUTUBE_NOTIFICATION_CHANNEL_ID": "1517417805744574505",
  "TOURNAMENT_STAFF_CHANNEL_ID": "1576813761283760169",
  "TOURNAMENT_INFO_CHANNEL_ID": "1576813311159177257",
  "WALLET_CHANNEL_ID": "1576813417342181486",
  "WALLET_STAFF_CHANNEL_ID": "1576878436641804359"
}
```

- `WELCOME_CHANNEL_ID`: Channel where welcome cards/messages are sent.
- `AUTO_ROLE_ID`: Role added when a member joins the server.
- `MEMBER_ROLE_ID`: Verified member role assigned upon clicking verify.
- `UNVERIFIED_ROLE_ID`: Unverified role removed upon clicking verify.
- `VERIFY_CHANNEL_ID`: Channel designated for the verification prompt.
- `YOUTUBE_NOTIFICATION_CHANNEL_ID`: Channel where YouTube upload announcements are sent.
- `TOURNAMENT_STAFF_CHANNEL_ID`: Private channel where staff receive and review tournament Join Now requests.
- `TOURNAMENT_INFO_CHANNEL_ID`: Public channel where tournament announcements and Join Now buttons are posted.
- `WALLET_CHANNEL_ID`: Channel where the bot posts the deposit, withdrawal, and balance panel.
- `WALLET_STAFF_CHANNEL_ID`: Private channel where deposit and withdrawal requests are sent for staff review.
- `WALLET_ADMIN_CHANNEL_ID`: Channel where the server owner or an Administrator may run `/wallet-balance`.
- `ROOM_DETAILS_CHANNEL_ID`: Channel where the bot posts the private **My Room Details** button panel.
- `ESPORT_ROLE_ID`: Role granted after a staff-approved wallet deposit; the bot needs **Manage Roles**, and its highest role must be above this role.

### Tournament RSVP Commands

Use `/tournament-create` in the admin commands channel. Choose the game category separately from the player format (for example, `Full Map` + `Solo`, `Duo`, or `Squad`), then enter the map, date/time in IST (for example, `2026-12-05 9:30` or `05/12/2026 21:30`), and player slots. Enter today's time to start now, or set a future time. Enter `0` for a free tournament or a whole-rupee amount from ₹1 to ₹100,000 for a paid tournament. Players press **Join Now** in the tournament-info channel. Scheduled time is informational; RSVPs stay open until staff runs `/tournament-close`, which moves the tournament to Ongoing. For a paid tournament, the bot checks and holds the fee from the player's available wallet balance before sending the RSVP to staff. Staff approval in the staff-control channel confirms the seat; rejection refunds the held fee. When all RSVPs are resolved, run `/tournament-close` in the admin commands channel to move the tournament to Ongoing, then `/tournament-send-room tournament-id room-id room-password`. After prize distribution, run `/add` with the tournament ID and confirm **Finish tournament** to move it to Closed. The bot DMs credentials to approved players, which remain retrievable with `/my-room` or the **My Room Details** button for five minutes. After five minutes, stored credentials are cleared and retrieval shows the tournament start time. Already delivered DMs cannot be recalled.

When a player presses **Join Now**, they submit their Gaming ID name and UID in a private form. Staff sees both details in the RSVP review. Approval assigns the next slot in approval order and DMs the player their game details and slot number. The approval DM, room-details DM, `/my-room`, and **My Room Details** button show the Gaming ID, UID, and assigned slot.

The bot posts a wallet panel in `WALLET_CHANNEL_ID` when it starts. Set `WALLET_UPI_ID` and `WALLET_QR_IMAGE_BASE64` in Render to show the deposit UPI ID and QR in the panel. The QR variable must contain Base64-encoded PNG bytes; keep the payment image in Render configuration rather than this public repository. Players submit a deposit amount, payer name, and screenshot; staff must verify the payment before approving and crediting funds. On approval, the bot grants `ESPORT_ROLE_ID` to the depositor; at startup it also syncs this role to current members with a previously approved deposit. Players submit a withdrawal amount, account name, and UPI ID; staff pay it manually and mark it complete, or reject it to return the held balance. The bot does not initiate UPI payments or payouts. After reviewing tournament requests, run `/tournament-close` with the tournament ID to move the match to Ongoing, then `/tournament-send-room` with the ID, custom-room ID, and password. After all prizes are distributed, finish the tournament from `/add` to mark it Closed. The bot sends credentials only to approved players; they are retrievable with `/my-room` and the **My Room Details** button for five minutes, after which the stored ID/password are cleared. Already delivered DMs cannot be recalled.

The server owner and Administrators can check a player's available balance with `/wallet-balance player:@member` in `WALLET_ADMIN_CHANNEL_ID`. The result is ephemeral and visible only to the person who ran the command. Pending deposits are excluded, and fees already held for tournament entries or withdrawals are deducted from the available balance.

The bot posts a **My Room Details** button panel in `ROOM_DETAILS_CHANNEL_ID`. An approved player can click it to privately retrieve room credentials for tournaments they were selected for. Credentials are available for five minutes from `/tournament-send-room`; afterward the stored ID/password are cleared and the button or `/my-room` shows that the window expired and when the tournament starts. Before staff sends details, approved players see a wait message with the start time. Pending join requests are reported as awaiting staff approval.

The owner or an Administrator can run `/delete` in `WALLET_ADMIN_CHANNEL_ID` and confirm to reset tournament records, RSVP data, room credentials, staff review posts, and tournament-entry ledger rows. Tournament announcement messages in `TOURNAMENT_INFO_CHANNEL_ID` stay visible, but their old Join Now buttons no longer have backing records. Create a fresh tournament post for new registrations. Pending tournament-entry holds are refunded first. Wallet balance documents and deposit/withdrawal transactions are preserved. Credentials already delivered by DM cannot be recalled.

The bot needs permission to view and send messages in all configured tournament and wallet channels, read message history in the wallet channel to reuse its panel, upload attachments and embed links, and send direct messages to players. Tournament-management commands require **Manage Server** in `WALLET_ADMIN_CHANNEL_ID`; tournament RSVP reviews require **Manage Server** in the private `TOURNAMENT_STAFF_CHANNEL_ID`. Deposit and withdrawal reviews require **Manage Server** in `WALLET_STAFF_CHANNEL_ID`. Tournament, wallet, and ledger records are stored in MongoDB; wallet changes use MongoDB transactions.

---

## 🚀 Local Installation & Running

1. **Clone repository:**
   ```bash
   git clone https://github.com/ravindrameena18/discord-welcome-bot.git
   cd discord-welcome-bot
   ```

2. **Install dependencies:**
   ```bash
   npm install
   ```

3. **Configure Environment:**
   Create `.env` following the [Environment Variables](#-environment-variables) section and customize `config/config.json` with your server's IDs.

4. **Register Slash Commands:**
   ```bash
   node deploy-commands.js
   ```

5. **Start Bot:**
   ```bash
   node index.js
   ```

---

## 📡 Deploying Slash Commands

Whenever you add, modify, or delete commands in the `commands/` directory, register them with Discord by running:

```bash
node deploy-commands.js
```

This updates guild-specific slash commands instantly for the server specified by `GUILD_ID`.

---

## ☁ Deploying on Render

[Render](https://render.com/) allows running Node.js services. You can deploy this bot using one of two methods:

### Method A: Web Service (Free Tier)

Render's Free Tier offers **Web Services**, which expect an active HTTP server that listens on a port (`process.env.PORT`). If the service does not bind to an HTTP port, Render marks the deployment as failed.

1. **Ensure HTTP Keep-Alive is configured:**
   The project can include a minimal Express ping server in `index.js`:
   ```javascript
   const express = require("express");
   const app = express();
   const PORT = process.env.PORT || 3000;
   app.get("/", (req, res) => res.send("Bot is online!"));
   app.listen(PORT, () => console.log(`HTTP server listening on port ${PORT}`));
   ```
2. **Push your code to GitHub.**
3. **Log into Render:**
   - Go to [dashboard.render.com](https://dashboard.render.com/).
   - Click **New +** -> **Web Service**.
   - Connect your GitHub repository.
4. **Configure Service:**
   - **Name:** `gyro-discord-bot`
   - **Runtime:** `Node`
   - **Build Command:** `npm install`
   - **Start Command:** `node index.js` (or `npm start`)
   - **Plan:** Free
5. **Add Environment Variables:**
   Under **Environment Variables**, add:
   - `TOKEN`
   - `CLIENT_ID`
   - `GUILD_ID`
   - `MONGODB_URI`
   - `YOUTUBE_API_KEY`
   - `YOUTUBE_CHANNEL_ID`
6. **Prevent Sleep (Render Free Web Services):**
   Render free web services sleep after 15 minutes of inbound HTTP inactivity. To keep your Discord bot connected:
   - Use a free uptime monitoring service like [UptimeRobot](https://uptimerobot.com/) or [Cron-Job.org](https://cron-job.org/).
   - Point an HTTP monitor to your Render service URL (`https://your-service-name.onrender.com/`) every 5 to 10 minutes.

### Method B: Background Worker (Paid Plan)

If using a paid Render plan, you can select **Background Worker**. Background Workers run continuously in the background without needing an open HTTP port or uptime pings.

---

## ❓ Troubleshooting & Common Issues

- **`Used disallowed intents` error:**
  Go to the Discord Developer Portal -> Bot -> enable **Server Members Intent** and **Message Content Intent**.
- **`Missing Permissions` when assigning roles:**
  The bot's role in Discord Server Settings -> Roles must be higher than the role it is trying to assign or remove.
- **Commands not appearing in Discord:**
  Run `node deploy-commands.js`. Note that guild commands update instantly, whereas global commands can take up to an hour to cache.
- **YouTube API quota error (`quotaExceeded` / 403):**
  The YouTube Data API free tier provides 10,000 units per day. The search endpoint costs 100 units per call. Polling every 60 seconds consumes 144,000 units/day. See `implementation_plan.md` for recommended optimizations (e.g. RSS feed polling or `playlistItems` API).
- **Direct message not delivered:**
  The user may have server DMs turned off in their Discord privacy settings. The bot safely catches this error and logs it in the console without crashing.
