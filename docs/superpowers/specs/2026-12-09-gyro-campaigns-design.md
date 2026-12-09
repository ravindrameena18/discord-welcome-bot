# Gyro Campaigns Design

## Goal and approach

Add an Owner-only **Campaigns** page to the admin dashboard with two tabs: send a player announcement and create/manage redeem codes. Announcements are broadcast through the existing notification delivery and saved inbox. Redeem codes credit a configurable amount to the player's existing locked tournament bonus balance; a player can redeem each code once, while each code may have a total-use limit or be unlimited.

## Alternatives

- Add controls inside Payments: rejected because campaigns are not payment reviews.
- Add a separate Campaigns page: selected because notifications and promotions share an audience but stay distinct from payments and referrals.
- Start with arbitrary tournament-room grants: deferred because room entry currently requires a tournament RSVP, game identity, seat reservation, and wallet settlement. Wallet bonus is safe to deliver using existing wallet transactions.

## Constraints and safety

- Only the configured server owner can view or call campaign management endpoints. Web Admin remains limited to existing read-only areas.
- Announcement titles and bodies have strict length bounds; no raw HTML is rendered.
- Redeem codes use normalized uppercase alphanumeric codes, are single-use per player, can be disabled/expired, and optionally have a total redemption limit.
- Bonus is credited atomically with the redemption record and a wallet ledger entry, using the existing locked tournament bonus balance.
- This campaign code system is separate from player-to-player referral codes.

## UI and scope

Admin sidebar: **Campaigns**. Page: **Send notification** form and **Redeem codes** form/list. Player profile: a separate **Redeem code** action. This first version sends text/emoji announcements and creates locked wallet-bonus codes; image uploads and free-room entry are deferred.

## Verification

Use JavaScript syntax checks and `git diff --check`; do not run automated tests in this task.
