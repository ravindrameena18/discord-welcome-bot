# Home Game Categories Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add five requested game categories to Home and let tournament creation use them.

**Architecture:** Extend the existing string-based tournament mode choices. The existing Home card route and exact-mode filter will handle the new categories; legacy modes remain in the same card grid.

**Tech Stack:** Static HTML, browser JavaScript, Node.js, Discord.js slash command definitions.

**Spec:** `docs/superpowers/specs/2026-12-11-home-game-categories.md`

## Global Constraints

- Keep current Solo, Duo, Squad, and Custom categories.
- Reuse existing mode images; do not add new image assets.
- Preserve existing tournament records without a database migration.

## Review Focus

- Exact new mode labels must match between the Home filters and Discord create choices.
- Existing mode values must still appear and filter correctly.
- Unknown historical mode values must retain the existing Custom fallback.
- Home card counts must include only upcoming tournaments.
- Startup skeleton must match the expanded card grid.

---

### Task 1: Add Home cards and matching tournament modes

**Files:**
- Modify: `gyro/public/app.html`
- Modify: `gyro/public/app.js`
- Modify: `commands/tournamentCreate.js`

- [x] Add five cards with exact-mode counts and routes.
- [x] Keep the four existing categories and reuse existing artwork.
- [x] Add the same five options to `/tournament-create`.
- [x] Refresh the player JavaScript cache key and align startup placeholders.

### Task 2: Static verification and delivery

**Files:**
- Review: `gyro/public/app.html`, `gyro/public/app.js`, `commands/tournamentCreate.js`

- [x] Check JavaScript syntax and patch whitespace.
- [ ] Commit, push to `main`, and confirm Render deployment.
