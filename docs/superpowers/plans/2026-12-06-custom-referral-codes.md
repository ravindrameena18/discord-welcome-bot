# Custom Referral Codes Implementation Plan

**Goal:** Let authorized staff assign a unique custom referral code to a Discord member or Gyro account, with only the current code accepted across the bot and player app.

**Architecture:** Keep `ReferralProfile` keyed by guild and canonical account ID. Add an admin slash command that resolves a selected Discord member or a Gyro account handle/email/phone, then delegates validation and atomic code assignment to the referral service. Stop resolving legacy codes so future deposits and displayed codes use only the current code; pending deposits already attributed by account ID remain intact.

**Tech Stack:** Node.js, discord.js slash commands, Mongoose, shared Gyro API.

## Work

1. Update `services/referrals.js` with custom code validation/assignment and remove legacy-code matching/rotation.
2. Add an administrator-only `/referral-code` command, restricted to the configured admin commands channel. Accept either a Discord member or a Gyro identifier (handle, email, or phone) and a desired code.
3. Keep website/app display on the existing `/referral` endpoint, which reads the same profile record. Confirm Discord/app callers use the canonical IDs.
4. Run JavaScript syntax checks and `git diff --check`; deploy via the existing GitHub-to-Render workflow.

## Review Focus

- Reject malformed and already-used codes without changing the current code.
- Require exactly one target selector and administrator permission.
- Ensure previous codes no longer resolve, while pending deposits retain their already recorded referrer ID.
- Keep responses ephemeral so account identifiers are not exposed in the staff channel.
