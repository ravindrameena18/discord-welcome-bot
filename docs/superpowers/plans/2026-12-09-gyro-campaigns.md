# Gyro Campaigns Implementation Plan

> Inline implementation in this session. Keep changes to the Campaigns feature and do not run automated tests.

**Goal:** Add owner-managed announcements and redeemable locked wallet bonus codes.

**Architecture:** Add a campaign code model and owner-only admin endpoints. Reuse the existing notification inbox/push pipeline for broadcasts, and redeem codes inside existing wallet transactions. Add the Campaigns admin view and a separate player profile redemption action.

**Tech Stack:** Express, Mongoose, existing wallet services, vanilla HTML/CSS/JavaScript, Firebase/Web Push.

**Spec:** `docs/superpowers/specs/2026-12-09-gyro-campaigns-design.md`

## Global Constraints

- Only the server owner can manage campaigns.
- Codes are separate from referral codes and apply once per player.
- Wallet awards stay in locked tournament bonus funds.
- No image uploads or room-entry codes in this first version.
- No automated tests; use syntax and diff checks only.

## Review Focus

- Repeated redemption, expired/paused/exhausted codes, malformed codes, and concurrent claims must not double-credit.
- Web Admin must not see Campaigns or call campaign write APIs.
- Notification text must be bounded and rendered as text, not HTML.

## Implementation

- [x] Add the campaign-code schema and atomic locked-bonus redemption service/API.
- [x] Add owner-only announcement and code create/list/pause APIs with audit entries.
- [x] Add the Campaigns navigation/view and forms, including copyable codes and usage status.
- [x] Add a separate player Redeem code action, ledger display, and success notification.
- [x] Update player/admin asset versions, service-worker/native event allowlists, and README.
- [ ] Run syntax checks and `git diff --check`; inspect changed paths.
