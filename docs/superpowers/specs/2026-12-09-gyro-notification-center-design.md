# Gyro Notification Center Design

## Goal

Give Gyro players and authorized admins a persistent notification inbox opened from a familiar bell icon, shared across the website, Android app, Windows EXE, and admin dashboard.

## Current behavior

- Player-facing payment, tournament, and room-entry updates are built in `services/gyroPushNotifications.js` and sent to FCM/Web Push subscriptions.
- Android/website foreground notifications use an in-app toast and existing sound assets. Windows EXE renders the same `/gyro/app.html` player UI.
- Push messages are transient; there is no durable inbox, unread count, or read state.
- The admin dashboard uses Discord-authenticated owner and read-only Web Admin sessions and has no notification center.

## Design

- Store safe notification records in MongoDB, keyed by guild, audience, recipient, and stable event key so polling or retries do not create duplicates.
- Player records target one user or the player-wide audience. Keep each player's read state on the record without duplicating broadcast events for every account.
- Admin records target the guild; each authorized admin has an independent read state. Admin APIs continue to enforce the existing Discord role middleware.
- Extend the existing push event creation path so persistence and FCM/Web Push use the same title, body, type, and destination. Inbox history remains available when push permission is off or a device was offline.
- Add authenticated list, unread-count, mark-one-read, and mark-all-read APIs for players and admins. Bound page sizes and support older-page pagination.
- Place an accessible bell button with badge in the player header and admin topbar. Clicking it opens a scrollable responsive inbox with All/Unread filters and Mark all read. Each item uses safe text rendering and opens the existing app section.
- The player UI is shared by browser/PWA, Android WebView, and Windows EXE. Admin inbox uses the separate admin API and admin UI.
- Keep browser/native OS push permission behavior unchanged; this feature adds saved history rather than requesting new permissions.

## Event coverage

Player inbox: deposit approved/rejected, withdrawal paid/rejected, new tournament, tournament entry approved/rejected. Existing audio/toast behavior remains and refreshes the unread count.

Admin inbox: new deposit, withdrawal, and tournament-entry review requests; tournament created; payment review result. Admin events are visible in the dashboard to owner and Web Admin; read state is per admin.

## Safety and constraints

- Do not include UTR, UPI ID, phone, email, proof image, room password, or other private/payment credentials in notification text.
- Validate notification IDs and page sizes; never accept arbitrary title/body from the player API.
- Use `textContent` for client rendering and safe, allowlisted section targets.
- No new runtime dependency. No changes to admin decision permissions.
- Push delivery failures must not prevent saving an inbox notification or completing the underlying business action.

## Acceptance

- The same signed-in player sees notification history and unread state across browser, Android, and Windows EXE.
- A web admin can open the admin bell and read dashboard notifications but retains the existing read-only payment permissions.
- Owner and web admin read states do not affect each other.
- Opening/marking a notice updates the badge and read filter; push failure does not erase inbox history.
