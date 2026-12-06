# Simple Gyro Usernames Implementation Plan

**Goal:** Give every Gyro account a readable username derived from its display name, adding four digits only when the plain name is taken, and migrate existing accounts.

**Architecture:** Keep each account's stable `_id` unchanged. Assign the readable handle to both `username` and `handle`, mark migrated accounts with a handle version, and run a one-time idempotent migration before serving authenticated API traffic. Email/phone login and active sessions continue to use the same account ID.

**Tech Stack:** Node.js, Express, Mongoose, MongoDB.

## Work

1. Update `services/gyroHandle.js` to normalize names and allocate unique handles.
2. Add a version marker to `models/GyroAccount.js` and migrate old accounts during startup.
3. Update `gyro/auth.js` to assign simple unique usernames at registration and on legacy session hydration.
4. Gate API requests on Mongo connection and username migration completion; run JS syntax and diff checks.

## Review Focus

- Plain name is used when free; duplicates receive numeric suffixes.
- Existing account IDs, sessions, email/phone, wallets, and referral identity remain unchanged.
- Username and handle uniqueness conflicts are retried without overwriting another account.
- Empty or non-Latin names receive a valid fallback handle.
