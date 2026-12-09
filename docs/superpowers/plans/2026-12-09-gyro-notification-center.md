# Gyro Notification Center Implementation Plan

**Goal:** Add persistent bell-based notification inboxes for Gyro players and admins across the shared player app, Android, Windows EXE, and admin dashboard.

**Architecture:** Store idempotent notification events in MongoDB and expose authenticated player/admin list and read-state APIs. Reuse the existing push event construction and shared player HTML so push alerts and saved history describe the same event; add a guild-scoped admin feed with per-admin read state.

**Tech Stack:** Node.js/Express, Mongoose, vanilla HTML/CSS/JavaScript, existing Web Push and FCM.

**Spec:** `docs/superpowers/specs/2026-12-09-gyro-notification-center-design.md`

## Global Constraints

- Preserve Discord owner and Web Admin permissions; Web Admin cannot make payment decisions.
- Never include UTR/UPI, email, phone, screenshots, room credentials, or push tokens in inbox text.
- Player website/PWA, Android WebView, and Windows EXE use the same player UI and server-backed feed.
- Push delivery failure must not block persistence or payment/tournament business flows.
- No new runtime dependency; do not change notification permission prompts.

## Review Focus

- A notification is retried or observed via polling more than once: stable event keys prevent duplicates.
- One admin marks a guild event read: other admins retain independent unread state.
- A player switches between web/Android/EXE: all clients query the same user feed and read state.
- A push provider is unavailable: the notification still appears in the inbox.
- A malicious or malformed notification ID is submitted to read APIs: authorization and input bounds prevent cross-user access.

## File Map

- Create `models/GyroNotification.js` for player/admin notification persistence and indexes.
- Modify `services/gyroPushNotifications.js` to persist events and provide safe admin-event creation.
- Modify `gyro/pushApi.js` and `gyro/adminApi.js` for authenticated feed/read routes.
- Modify `gyro/server.js`, `events/walletInteractions.js`, and `events/tournamentInteractions.js` to emit admin review activity only after the underlying request succeeds.
- Modify `gyro/public/app.html`, `app.js`, `gyro.css`, and `sw.js` for the player bell/inbox, badge, polling, and push reconciliation.
- Modify `gyro/public/admin.html`, `admin.js`, and `admin.css` for the role-aware admin bell/inbox.
- Bump player asset/service-worker cache versions and document the inbox endpoints/behavior in README.

## Implementation

- [ ] Add the notification schema with bounded fields, stable event key, guild/audience/recipient scope, safe target, and per-reader state.
- [ ] Persist player notifications from the existing push event builder; store broadcast tournament notices once and scope their read state per player.
- [ ] Add authenticated player list, unread count, older-page, mark-one, and mark-all endpoints. Reject unknown targets/types and bound page sizes.
- [ ] Add guild admin notification persistence and authenticated list/read routes; enforce owner/Web Admin role middleware and independent reader state.
- [ ] Emit admin notices for accepted deposit/withdrawal/entry requests and completed tournament/payment reviews without changing transactional success/failure semantics.
- [ ] Add responsive player bell panel with accessible labels, unread count, All/Unread filter, safe text, mark-read actions, and existing destination links.
- [ ] Add admin bell panel with the same interactions for owner and read-only Web Admin.
- [ ] Reconcile foreground push with inbox history and refresh the player/admin badge on open, focus, and bounded polling.
- [ ] Bump asset/cache keys and update docs.
- [ ] Run syntax/build-level checks (not automated tests), inspect the diff, commit only the feature files, and push the feature branch to `origin/main` only after fast-forward-safe integration.

## Verification

- `node --check` on modified server/service/client JavaScript files.
- Inspect the built-in HTTP route changes and UI in a browser locally; confirm owner and Web Admin receive the proper navigation/access and unread badges.
- Inspect `git diff --check`, confirm only feature-related paths are staged, and verify the pushed commit SHA.
