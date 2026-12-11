# Room Information Navigation and Header Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Open Room information directly from the second primary tab, relocate profile actions to Profile, make header balance/logo display-only, and reduce Home art transfer size.

**Architecture:** Keep the existing `#rooms` data view and `renderRooms()` filtering, map the new Room information nav item to that view, and treat `#tournaments` as a Home subview. Move existing account action controls into `#profile-view`; use non-interactive markup for the logo and header balance. Serve compressed JPEG assets at unique paths and preload them in the page head.

**Tech Stack:** Existing static HTML, CSS, vanilla JavaScript, and Node service.

**Spec:** `docs/superpowers/specs/2026-12-11-room-info-navigation-header-design.md`

## Global Constraints

- Keep five primary navigation items and preserve the Black & Gold visual style.
- Room credentials remain limited to the signed-in player's approved entries that have room data.
- Preserve tournament browsing and join behavior reachable from Home.
- Add no runtime dependencies or automated tests unless requested.

## Review Focus

- Direct `#rooms` navigation must show Room information without a second tab click.
- Signed-out players and players without ready rooms need an explanatory empty state.
- The top balance and brand must have no keyboard or pointer action; bottom Wallet and Profile tabs remain usable.
- Profile action visibility must follow sign-in/provider/referral state as before.
- Compressed art must retain its aspect ratio and visual readability on mobile.

---

### Task 1: Reduce and preload Home images

**Files:**
- Create/replace: `gyro/public/images/gyro-home-banner.jpg` and `gyro/public/images/gyro-mode-{solo,duo,squad,custom}.jpg`.
- Delete: superseded PNG banner and previous larger mode JPEGs.
- Modify: `gyro/public/app.html`, `gyro/public/gyro.css`.

- [x] Resize/compress the banner to at most 1200×675 and game-mode images to at most 512×512 (Custom may remain portrait), keeping total Home artwork below 300 KB.
- [x] Point CSS to the JPEG banner; preload the banner and mode artwork in `app.html`; bump the static asset cache version.

### Task 2: Make Room information the second primary tab

**Files:**
- Modify: `gyro/public/app.html`, `gyro/public/app.js`, `gyro/public/gyro.css`.

- [x] Replace the Matches primary link with Room information → `#rooms`; use a key/room icon, visible desktop label, and compact mobile label.
- [x] Make `showSection()` display `#rooms` directly and keep `#tournaments` reachable from Home with Home shown as its parent tab.
- [x] Remove the redundant subnav from `#rooms` and show helpful signed-out/no-room messages while retaining the existing credential filter.

### Task 3: Move profile controls and disable header shortcuts

**Files:**
- Modify: `gyro/public/app.html`, `gyro/public/app.js`, `gyro/public/gyro.css`.

- [x] Convert the header brand to static markup and the top wallet shortcut to a non-interactive balance group.
- [x] Move account identity, push notification control, Change name, referral, Redeem code, and Sign out controls into `#profile-view`.
- [x] Remove popover-only event handlers/styles and preserve the existing visibility and focus behavior for account actions.

### Task 4: Verify the shipped flows

**Files:** none.

- [x] Run `node --check gyro/public/app.js` and `git diff --check`.
- [ ] Manually inspect Home, direct Room information, Home → Tournaments, and Profile on a mobile viewport; confirm the wallet display and brand do not navigate.
- [ ] Confirm the published images return successfully and fit within the planned size budget.
