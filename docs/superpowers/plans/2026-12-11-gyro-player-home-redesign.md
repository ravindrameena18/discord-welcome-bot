# Gyro Player Home Redesign Plan

> **For agentic implementers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans and implement each task in order. Checkboxes (`- [ ]`) track progress.

**Goal:** Turn the mobile Gyro player screen into an image-led home and tournament lobby based on the approved shared mockup, using existing data and flows.

**Approach:** Keep the implementation in the current vanilla HTML/CSS/JS app. Add a Home view and five-item navigation, map the current open/closed data to Upcoming/Ongoing/Closed, and make the tournament list more compact. Use the generated original Black & Gold artwork.

**Files:**
- Modify `gyro/public/app.html` for Home, secondary Rooms navigation, and bottom-nav icons.
- Modify `gyro/public/app.js` for route switching, Home rendering, mode/status navigation, compact cards, and the join guide.
- Modify `gyro/public/gyro.css` for the banner, image cards, match cards, and responsive navigation.
- Modify the asset cache versions in `gyro/public/app.html`.
- Add `gyro/public/images/gyro-home-banner.png` and compressed per-mode images for Solo, Duo, Squad, and Custom.

### Task 1: Add the Home and Matches structure

- [ ] Add Home as the default view with hero banner, status counts, four mode cards, a filtered next-tournament preview, and existing community links.
- [ ] Replace the three-item nav with accessible Home, Matches, Rankings, Wallet, and Profile icons/labels.
- [ ] Preserve Rooms as a sub-view under Matches and keep all existing wallet/profile/leaderboard controls reachable.
- [ ] Change the visible “Player app” title into a screen-reader heading and make Refresh a compact labelled control.

### Task 2: Connect views to current dashboard data

- [ ] Render Solo, Duo, Squad, and Custom mode cards; selecting a card filters the Home preview in place, while View all carries that mode to Matches.
- [ ] Add Upcoming/Ongoing/Closed filters using `status` and `startsAt`, retaining free-entry and my-entry filters.
- [ ] Render compact cards with entry amount, progress semantics, highlighted prizes, a clear join action, and copyable ID inside collapsed details.
- [ ] Add a short accessible “How to join” dialog based on the existing join and approval flow.
- [ ] Keep Home/Matches deep links, notification links, refresh behavior, and Android room cards working.

### Task 3: Style and finish the mobile-first design

- [ ] Add responsive Black & Gold hero and four mode-card styles using the generated image assets.
- [ ] Add five-item safe-area-aware bottom navigation, clear selected/focus states, and reduced-motion behavior.
- [ ] Update the startup skeleton and cache-bust version for the new app assets.
- [ ] Run `node --check gyro/public/app.js` and `git diff --check`; inspect changed files for accidental edits. Do not add or run automated tests unless requested.

## Review Focus

- Closed means RSVP closed in the current schema; never label it Completed.
- Keep all existing routes and existing join/approval/private-room behavior reachable.
- Keep generated art text-free so visible labels remain accessible and translatable.
- Ensure long IDs and seat counts do not cause horizontal overflow.
