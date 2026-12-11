# Full Map Player Format Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a Solo/Duo/Squad step inside Full Map and filter its tournaments by category and format.

**Architecture:** Add an optional `gameType` field and keep `mode` as player format. A shared helper resolves legacy records without a database migration. The player app uses the resolved fields for category and format filtering.

**Tech Stack:** Node.js, Mongoose, Discord.js, static HTML/CSS/JavaScript.

**Spec:** `docs/superpowers/specs/2026-12-11-full-map-player-format.md`

## Global Constraints

- Preserve the existing tournament lifecycle and records.
- Keep Full Map formats exactly Solo, Duo, and Squad.
- Keep existing category images and honor reduced motion.

## Review Focus

- Legacy Solo/Duo/Squad tournaments: should appear under Full Map with the same format.
- Older category values stored in `mode`: should remain under their existing category.
- Explicit gameType + format values: should take precedence over fallback mapping.
- Full Map create command: should reject Custom as a format.
- Non-Full Map categories: should not show the Full Map format picker.

---

### Task 1: Separate stored category and player format

**Files:**
- Create: `services/tournamentGameModes.js`
- Modify: `models/Tournament.js`
- Modify: `commands/tournamentCreate.js`
- Modify: `events/tournamentInteractions.js`
- Modify: `commands/tournamentSendRoom.js`
- Modify: `gyro/server.js`

- [x] Add shared category/format values and legacy resolver.
- [x] Store and expose gameType; preserve mode as player format.
- [x] Update tournament creation and Discord tournament notices.

### Task 2: Add Full Map format selection in Home

**Files:**
- Modify: `gyro/public/app.html`
- Modify: `gyro/public/app.js`
- Modify: `gyro/public/gyro.css`

- [x] Show Solo, Duo, Squad choices on the Full Map detail view.
- [x] Filter counts and matches by category and selected format.
- [x] Keep other category and legacy match routes working.
- [x] Update the player JavaScript cache key.

### Task 3: Static verification and delivery

**Files:**
- Review: all files above

- [x] Check JavaScript syntax and patch whitespace.
- [ ] Commit, push to `main`, and confirm Render deployment.
