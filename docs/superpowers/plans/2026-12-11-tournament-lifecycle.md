# Tournament Lifecycle Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make tournament status manual: open → ongoing when staff closes entries → closed only after staff confirms prize distribution is complete.

**Architecture:** Persist `ongoing` and completion metadata on the tournament. A small lifecycle helper recognizes legacy `closed` records without completion metadata as ongoing. Discord controls and app/admin projections use the same state; the app stops deriving state from `startsAt`.

**Tech Stack:** Node.js, discord.js, Mongoose, browser JavaScript.

**Spec:** `docs/superpowers/specs/2026-12-11-tournament-lifecycle.md`

## Global Constraints

- Keep entry submission restricted to `open` tournaments.
- Preserve existing ledger idempotency, room credential expiry, and staff/channel authorization.
- Do not mark a tournament complete on an individual payout page.
- Do not add or run automated tests unless the user requests tests or verification.

## Review Focus

- A scheduled time passes while the tournament is still open: it must remain Upcoming.
- A legacy closed record with no completion timestamp: it must be treated as Ongoing and remain payable.
- A completed tournament: `/add` must refuse further credits.
- A paginated payout: the first page must not complete the tournament.
- A non-staff interaction: it must not close or complete a tournament.

---

### Task 1: Lifecycle persistence and shared rules

**Files:**
- Modify: `models/Tournament.js`
- Create: `services/tournamentLifecycle.js`

**Interfaces:**
- Produce `effectiveTournamentStatus(tournament)`, returning `ongoing` for legacy `closed` records without `completedAt`, otherwise the persisted status.
- Produce `incompleteTournamentFilter(id, guildId)` for ongoing and legacy-closed records only.

- [ ] Extend the status enum with `ongoing` and add nullable `completedAt` and `completedBy` fields.
- [ ] Implement the two lifecycle helpers and use the exact legacy rule from the spec.

### Task 2: Discord close, room, payout, and completion controls

**Files:**
- Modify: `commands/tournamentClose.js`
- Modify: `commands/tournamentSendRoom.js`
- Modify: `commands/add.js`

**Interfaces:**
- Consume `effectiveTournamentStatus` and `incompleteTournamentFilter` from Task 1.
- After at least one prize is credited, the final roster page exposes a `Finish tournament` button with a confirmation step. Confirmation changes the tournament to `closed`, records `completedAt` and `completedBy`, refreshes its Discord announcement, and leaves the wallet unchanged.

- [ ] Change `/tournament-close` from `open` to `ongoing` and update its response.
- [ ] Allow room delivery only for ongoing or legacy incomplete tournaments.
- [ ] Allow `/add` only for ongoing or legacy incomplete tournaments and expose completion on the final page only after a prize was credited.
- [ ] Preserve duplicate-credit prevention and payout-proof behavior.

### Task 3: Effective status on player and admin surfaces

**Files:**
- Modify: `events/tournamentInteractions.js`
- Modify: `gyro/server.js`
- Modify: `gyro/adminApi.js`
- Modify: `gyro/public/app.js`

**Interfaces:**
- Consume `effectiveTournamentStatus` from Task 1 for server-side projections.
- Public tournament API `status` is always the effective state.

- [ ] Show RSVP open, in-progress, or completed state in the Discord post.
- [ ] Project effective status in dashboard, match history, and admin tournament details.
- [ ] Derive browser status buckets directly from status; remove `startsAt` time-based bucketing.
- [ ] Show distinct in-progress and completed messages on match cards.

### Task 4: Static verification

**Files:**
- No additional files.

- [ ] Run `node --check` on changed JavaScript files.
- [ ] Inspect the final diff for lifecycle queries, authorization, and completion state transitions.
