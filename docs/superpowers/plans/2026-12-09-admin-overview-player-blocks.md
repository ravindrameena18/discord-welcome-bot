# Admin Overview Role and Player Account Blocks Implementation Plan

> **For agentic workers:** Use native inline execution for this plan. Do not add or run tests unless requested.

**Goal:** Let Web Admins see only aggregate Overview metrics, and let the owner block/unblock a specific player account.

**Architecture:** Keep the existing Express/Mongoose admin APIs and dashboard. Change access guards server-side, add a guild-scoped player block model and enforce it in the Gyro session middleware, then add owner-only controls to Player Details.

**Tech Stack:** Node.js, Express, Mongoose, vanilla JavaScript and CSS.

**Spec:** `docs/superpowers/specs/2026-12-09-admin-overview-and-player-blocks-design.md`

## Global Constraints
- Account blocks target one player ID and do not block an IP.
- Web Admin receives aggregate Overview data only.
- Payment, Players, Security, Audit and mutation APIs remain owner-only.
- Do not modify Android/desktop packaging.
- Do not add or run tests unless the user requests verification.

## Review Focus
- Direct Web Admin API requests to owner-only endpoints must still return 403.
- Blocking revokes existing Gyro sessions and subsequent API requests cannot authenticate them.
- Unblocking removes the account restriction without touching IP blocks.
- Discord-backed players and Gyro accounts are both represented by the same user ID boundary.

---

### Task 1: Enforce Web Admin overview-only access

**Files:** `gyro/adminApi.js`, `gyro/public/admin.js`, `gyro/public/admin.html`

- [ ] Add a middleware that allows `/overview` for owner and Web Admin sessions.
- [ ] Change `/payments` to owner-only and confirm Players, Security, Audit and review/block routes remain owner-only.
- [ ] Render only the Overview navigation item for Web Admin; default them to Overview and update login copy.
- [ ] Review every admin API route guard and ensure Web Admin cannot fetch detail or payment rows directly.

### Task 2: Add account-level player blocks

**Files:** Create `models/GyroPlayerBlock.js`; modify `gyro/adminApi.js`, `gyro/auth.js`, `gyro/public/admin.js`, `gyro/public/admin.html`, `gyro/public/admin.css`.

- [ ] Add a block model indexed uniquely by guild and user ID, storing reason, actor and timestamps.
- [ ] Add owner-only status, block and unblock API endpoints; validate reason, record audit events, and delete active sessions/push subscriptions on block.
- [ ] Reject blocked player sessions in the auth middleware before populating `req.gyroUser` and clear their cookie.
- [ ] Return block status from Player Details and add a confirmation dialog action with Block/Unblock controls.
- [ ] Keep IP block endpoints and UI independent.

### Task 3: Review the change

**Files:** `gyro/adminApi.js`, `gyro/auth.js`, `gyro/adminAuth.js`, `gyro/public/admin.js`, `gyro/public/admin.html`, `gyro/public/admin.css`, `models/GyroPlayerBlock.js`

- [ ] Inspect the final diff and `git diff --check` output.
- [ ] Trace route guards for Web Admin and owner, plus block enforcement for fresh and existing sessions.
- [ ] Do not claim production deployment unless a push/release is completed and confirmed.
