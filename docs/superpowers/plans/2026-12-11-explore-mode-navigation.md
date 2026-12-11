# Explore Mode Navigation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the redundant tournament lobby destination with direct navigation to game mode cards.

**Architecture:** Keep the existing Home mode cards and mode-specific upcoming lists as the only match discovery flow. Route Explore and legacy tournament links to those cards, while preserving separate Room information and Wallet routes for notification links.

**Tech Stack:** Static HTML, CSS, and browser JavaScript.

**Spec:** `docs/superpowers/specs/2026-12-11-explore-mode-navigation.md`

## Global Constraints

- Keep the existing dark Gyro visual style and responsive navigation.
- Respect reduced-motion preferences and keep keyboard focus visible.
- Do not change server APIs or tournament state semantics.

## Review Focus

- Legacy `#tournaments` links: should resolve to the mode cards without rendering a blank view.
- Tournament notifications: should open Explore; room-ready and wallet notifications should retain their destinations.
- Explore scrolling: should focus the mode heading and avoid smooth motion when reduced motion is enabled.
- Mode detail back navigation: should return to the game mode cards.
- Removed lobby references: no runtime handlers should query elements removed from the HTML.

---

### Task 1: Update player navigation and markup

**Files:**
- Modify: `gyro/public/app.html`
- Modify: `gyro/public/app.js`

- [x] Point Explore and mode-detail back navigation to the game mode cards.
- [x] Remove the redundant tournament lobby markup.
- [x] Retarget tournament notifications and keep legacy `#tournaments` links working.
- [x] Remove JavaScript that only served the deleted lobby.

### Task 2: Remove obsolete lobby styling and update asset cache keys

**Files:**
- Modify: `gyro/public/gyro.css`
- Modify: `gyro/public/app.html`

- [x] Remove styles used only by the deleted sub-navigation, status tabs, and filters.
- [x] Add reduced-motion-aware scrolling and mode-section focus spacing.
- [x] Bump static app asset query versions.

### Task 3: Static verification and delivery

**Files:**
- Review: `gyro/public/app.html`, `gyro/public/app.js`, `gyro/public/gyro.css`

- [x] Check JavaScript syntax and patch whitespace.
- [ ] Commit, push to `main`, and confirm Render deployment.
