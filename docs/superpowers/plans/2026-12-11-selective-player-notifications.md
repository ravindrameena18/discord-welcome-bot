# Selective Player Notifications Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Let the owner send a campaign notification to all Gyro players or to a selected set of up to 100 Gyro accounts.

**Architecture:** Extend the existing campaign admin API with a minimal account search and targeted send path. Reuse `notifyUser` to persist each selected player’s inbox message and attempt push delivery; leave the all-player broadcast path intact. Add an audience selector and searchable multi-select to the existing campaign composer, and include the audience in its grouped history.

**Tech Stack:** Node.js, Express, Mongoose, browser JavaScript, HTML, CSS.

**Spec:** `docs/superpowers/specs/2026-12-11-selective-player-notifications-design.md`

## Global Constraints

- Keep the current all-player broadcast as the default and preserve its behavior.
- Search Gyro accounts only; expose player ID, display name, username, and handle, never contact details or sign-in data.
- Accept 1–100 unique account IDs for selected sends and verify that every ID still exists.
- Store selected messages in each recipient’s inbox and attempt push only for those recipients.
- Preserve per-recipient save and push outcomes so only unresolved recipients remain selected after a partial result.
- Use a campaign-specific event ID prefix so other `campaign_announcement` system notices do not enter campaign history.
- Add no new dependencies.

## Review Focus

1. An empty selected audience must be rejected before any notification is sent.
2. Unknown, duplicate, malformed, or more than 100 recipient IDs must not send a partial campaign.
3. Duplicate display names must remain distinguishable using username or handle.
4. Existing all-player campaign sends and their deletions must continue to work for saved history.
5. Account-block and network-block notices must not appear in campaign history or be deleted with a campaign.
6. A push failure after a successful inbox save must not mark that recipient unresolved or encourage a duplicate retry.

---

### Task 1: Add account search and selected delivery

**Files:**
- Modify: `gyro/adminApi.js`
- Modify: `services/gyroPushNotifications.js`

**Interfaces:**
- Consumes: existing `Account`, `GyroNotification`, `notifyUser`, `notifyAllPlayers`, and owner-only API middleware.
- Produces: `GET /campaigns/players?q=<text>` returns `{ players: [{ id, name, username, handle }] }`; `POST /campaigns/notify` accepts `{ title, body, audience, recipientIds? }`; campaign history returns audience and recipient count for selected campaigns.

- [x] Add owner-only `GET /campaigns/players` that searches `displayName`, `username`, and `handle`, returns at most 20 matching Gyro accounts, and selects only `_id`, `displayName`, `username`, and `handle`.
- [x] Extend `POST /campaigns/notify` to accept `audience: "all" | "selected"`, default missing audience to `"all"`, and reject selected requests unless they contain 1–100 unique IDs that all resolve to `Account` records.
- [x] Keep the existing `notifyAllPlayers` behavior for `audience: "all"`; for `"selected"`, call `notifyUser` once per validated ID using a shared `admin-campaign:<32-hex-id>` details ID, and include audience and recipient count in the audit record and response.
- [x] Preserve `notifyUser`'s inbox `stored` result when later push lookup or dispatch fails; return retry IDs only for recipients with neither a saved inbox copy nor a delivered push.
- [x] Extend campaign history to combine existing wildcard broadcast rows with groups of selected rows sharing that campaign event key. Return `audience` and `recipientCount` for each row; keep old 24-character notification IDs valid for history deletion and delete targeted rows by their shared event key.
- [x] Review the six input cases in **Review Focus** against route validation, query filters, and retry outcomes before proceeding.

### Task 2: Add the searchable recipient picker

**Files:**
- Modify: `gyro/public/admin.html`
- Modify: `gyro/public/admin.js`
- Modify: `gyro/public/admin.css`

**Interfaces:**
- Consumes: `GET /campaigns/players?q=...`, `POST /campaigns/notify`, and selected campaign history from Task 1.
- Produces: a campaign composer with all-player and selected-player modes, selected-recipient chips, and audience labels in sent history.

- [x] Add an audience control to the existing notification form, default it to all players, and reveal a searchable recipient picker only in selected mode.
- [x] Debounce recipient searches, render escaped names with username/handle to distinguish duplicates, add selected players as removable chips, prevent duplicate selections, and enforce the 100-recipient cap in the UI.
- [x] Submit `title`, `body`, `audience`, and selected `recipientIds`; disable sending when selected mode has no recipients; reset the selection after a successful send.
- [x] Show `All players` or `Selected · N players` in notification history, and bump the admin JS/CSS cache version in `admin.html`.
- [x] Add responsive styling for the audience control, result list, and selected-recipient chips.

### Task 3: Check syntax and review the changed behavior

**Files:**
- Review: `gyro/adminApi.js`, `services/gyroPushNotifications.js`, `gyro/public/admin.js`, `gyro/public/admin.html`, `gyro/public/admin.css`

- [x] Run `node --check gyro/adminApi.js`, `node --check services/gyroPushNotifications.js`, and `node --check gyro/public/admin.js`; all must exit successfully.
- [x] Review the resulting diff for server validation, escaped player display, preserved broadcast behavior, and targeted history deletion.
