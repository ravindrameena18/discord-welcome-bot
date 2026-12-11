# Selective Player Notifications — Design

## Intent
Let the Gyro admin send a campaign notification either to all players, as today, or to a hand-picked set of players by name.

## Goals
- Keep the current all-player broadcast as the default and preserve its behavior.
- Add an audience choice for all players or selected players.
- Let the owner search Gyro accounts by display name, username, or handle, then select multiple accounts (up to 100 per message).
- Show selected recipients by name/handle and make the selected count clear before sending.
- Validate selected account IDs on the server. Store the campaign message in each selected player’s inbox and attempt push delivery only for those accounts; delivery still follows each device’s notification permission.
- If a selected send is partial, preserve per-player save and push outcomes so only players with neither a saved inbox message nor a delivered push remain selected for retry.
- Keep campaign history usable for both audiences. Show whether a campaign went to everyone or a selected count, and make deleting a campaign remove its inbox copies. Already-delivered device pop-ups cannot be recalled.

## Non-goals
- Scheduled campaigns, player segments or roles, per-player message personalization, and selection of Discord-only accounts without Gyro app accounts.

## Constraints
- Use the Campaigns dashboard and existing owner-only admin API, notification model, audit log, and push pipeline already present in `origin/main`.
- Recipient search returns only player ID, display name, username, and handle; it must not expose contact details or sign-in data.
- Add no new dependencies.

## Approaches
1. **Searchable multi-select in the existing composer (chosen):** add an audience selector and a name/handle search picker to the current Campaigns form. The backend validates account IDs and stores/sends targeted notifications, while the existing broadcast path remains available. This matches the request and avoids a second composer.
2. **Comma-separated names:** shorter UI, but misspellings and duplicate display names make the intended audience unclear. Not chosen.
3. **A separate targeted-campaign page:** keeps the current form untouched but duplicates title/message/history behavior. Not chosen.

## Builder calls
- Search Gyro accounts only, matching the account-backed player names shown in the app.
- Use a 100-recipient maximum for targeted sends to bound one request while comfortably covering the stated small groups.
- Display audience and recipient count in history; delete every inbox copy for that campaign ID.
- Use a campaign-specific event ID prefix for selected sends so account-block and network-block notices, which share the same push type, do not appear in campaign history.
- Preserve a successful inbox-save result if a later push lookup or dispatch fails.
