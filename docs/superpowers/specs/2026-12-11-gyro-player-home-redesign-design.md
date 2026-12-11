# Gyro Player Home Redesign

## Goal

Make the Gyro player app feel like a mobile esports platform while preserving the existing Black & Gold brand and tournament flows. Use the supplied shared mockup as visual direction: a promotional hero, image-led supported modes, quick match-status navigation, compact tournament cards, and a five-item bottom bar.

## Current Constraints

- The dashboard sends tournament `status` as `open` or `closed`; it has no completed/finished state. The UI will use Upcoming, Ongoing, and Closed. A true Completed tab needs a future backend lifecycle state.
- Solo, Duo, and Squad are the supported standard modes. Add a Custom filter that groups any other mode labels without changing the backend's tournament modes.
- Existing wallet, notifications, join approval, private-room credentials, leaderboard, and community links remain reachable.
- Room information moves under Matches so the bottom navigation can use Home, Matches, Rankings, Wallet, and Profile.

## Design

- Home opens by default and shows an original Black & Gold hero image with a short welcome message and actions to browse matches or read a compact “How to join” guide.
- Show Upcoming, Ongoing, and Closed counts as direct links into the corresponding Matches filter.
- Show image cards for Solo, Duo, Squad, and Custom. Selecting a card opens a separate mode view with every upcoming tournament for that mode and a clear link back to all game modes. “See all matches” carries the selected filter into Matches. Custom groups all non-standard mode labels. The generated artwork is original and contains no brand or game logos.
- Keep the Home overview focused on the hero, match-status counts, game modes, and community links. Use separate compressed image files for each mode card so the images load quickly.
- Matches keeps the existing mode/free-entry/my-entry filters and adds visible status tabs. Tournament cards prioritize map, mode, start time, entry fee, seat availability, prize details, and an obvious join action. Put the long tournament ID inside a collapsed details row with a copy action.
- Use five accessible bottom-navigation items: Home, Matches, Rankings, Wallet, and Profile. Keep Rooms as a Matches sub-view.
- Preserve the manual refresh action as a small, labelled control; the dashboard already refreshes automatically every 30 seconds.

## Assets

- `gyro/public/images/gyro-home-banner.png`: original arena banner, black/gold, character on the right, empty dark copy space on the left; no text or logos.
- `gyro/public/images/gyro-mode-solo.jpg`, `gyro/public/images/gyro-mode-duo.jpg`, and `gyro/public/images/gyro-mode-squad.jpg`: original per-mode artwork, resized and compressed for mobile; no text or logos.
- `gyro/public/images/gyro-mode-custom.jpg`: original matching art for the Custom filter, resized and compressed for mobile; no text or logos.

## Out of Scope

- Admin-managed banner uploads or campaign scheduling.
- New game modes or tournament backend status changes.
- Replacing the existing brand mark or third-party game art.
