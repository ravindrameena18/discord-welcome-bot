# Locked Deposits and Referral Wagering Implementation Plan

> **For agentic workers:** Inline implementation in this session. Steps use checkbox syntax.

**Goal:** Keep approved deposits and referral bonuses locked until tournament entry, and make winnings withdrawable consistently across Discord, website, APK, and EXE.

**Architecture:** Use three wallet fields: withdrawable balance, locked deposit balance, and locked referral bonus balance. Shared wallet services enforce debit, refund, and prize-credit rules; a one-time lazy plus startup migration moves every legacy balance into locked deposits. Discord and Gyro clients show the same three values.

**Tech Stack:** Node.js, Mongoose/MongoDB, Discord.js, existing static HTML/CSS/JS player app.

**Spec:** `docs/superpowers/specs/2026-12-06-locked-deposit-and-referral-wagering.md`

## Global Constraints

- Existing current wallet balances are fully locked on migration, per user's explicit choice.
- ₹5 referral bonuses remain locked and are awarded to both players after first approved referred deposit.
- Only tournament winnings enter the withdrawable pool; withdrawals debit that pool only.
- Discord and Gyro clients must share the same backend rules.
- Do not add or run automated tests unless asked; run syntax checks and inspect diffs instead.

## Review Focus

- A newly approved deposit must never increase withdrawable balance.
- A legacy wallet must migrate once without losing or duplicating its total.
- Tournament entries must consume locked funds first, then withdrawable winnings.
- Any rejected entry must restore the exact source pools.
- Discord and web clients must present matching pool names and amounts.

## File Structure

- `models/Wallet.js`: persist the locked deposit pool.
- `models/WalletTransaction.js`: record locked deposit amount consumed by each entry.
- `services/wallet.js`: initialize and migrate old wallets, credit deposits, debit/refund exact entry pools.
- `index.js`: finish legacy migration before serving Gyro API requests.
- `events/walletInteractions.js`: credit approved deposits to locked funds; report pools in Discord wallet interactions and deposit notices.
- `events/tournamentInteractions.js`: persist source split and explain available pools on insufficient balance.
- `commands/walletBalance.js`, `services/walletHistory.js`: expose all pools to Discord users/staff.
- `gyro/server.js`, `gyro/public/app.html`, `gyro/public/app.js`: expose and display all pools in player app on web/APK/EXE.

## Tasks

### Task 1: Model and migration

**Files:** Modify `models/Wallet.js`, `services/wallet.js`, `index.js`.

- [x] Add `lockedBalance` with a zero default.
- [x] Initialize new wallets with all three fields.
- [x] In `ensureWallet`, atomically move a legacy wallet's entire `balance` to `lockedBalance` when the latter is absent.
- [x] Add startup `migrateLegacyWalletBalances()` and await it from `databaseReady` before API requests pass the database gate.
- [x] Check migration code and index startup order manually.

### Task 2: Shared ledger enforcement

**Files:** Modify `models/WalletTransaction.js`, `services/wallet.js`, `events/walletInteractions.js`, `events/tournamentInteractions.js`.

- [x] Add `lockedDepositAmount` to tournament-entry ledger schema.
- [x] Add `creditLockedWallet()` and credit approved deposits there; update the deposit approval notice.
- [x] Debit referral bonus, then locked deposits, then withdrawable balance for an entry; store all three amounts.
- [x] Refund new and legacy entries to their correct pools when staff rejects entry or review posting fails.
- [x] Keep prize awards and withdrawal refunds in `balance`; keep withdrawals limited to `balance`.
- [x] Update insufficient-balance messaging with all three pools.
- [x] Inspect each balance mutation and transaction status boundary.

### Task 3: Discord and Gyro wallet presentation

**Files:** Modify `commands/walletBalance.js`, `services/walletHistory.js`, `events/walletInteractions.js`, `gyro/server.js`, `gyro/public/app.html`, `gyro/public/app.js`.

- [x] Include locked deposit funds in Discord balance responses, admin account lookup, and wallet history summary.
- [x] Return the locked deposit amount and three-pool total from `/dashboard`.
- [x] Display withdrawable winnings, locked deposits, and locked referral bonus distinctly in Gyro wallet.
- [x] Update cache key and player-facing copy so web/APK/EXE render the new labels.
- [x] Check all clients call the shared endpoints/commands; review relevant HTML and message copy.

### Task 4: Review and delivery

- [x] Run `node --check` on every modified JavaScript file.
- [x] Run `git diff --check` and inspect complete diff for unintended balance changes.
- [ ] Commit the implementation and push the feature branch; do not run the production legacy-balance migration outside the deployed startup path.
- [ ] Confirm hosted deployment and report the legacy balance policy and required app update behavior.
