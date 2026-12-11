# Room Information Navigation and Header Design

## Intent

Make room IDs and passwords reachable with one tap from the main navigation, while moving account actions into the Profile page and keeping the header's logo and balance display-only. Reduce image transfer size so the Home screen art appears sooner on mobile connections.

## Goals

- Replace the main-nav Matches item with Room information, linking directly to `#rooms` and the player's available room credentials.
- Remove the extra Tournaments/Room information tab switch from the Room information destination.
- Keep tournament browsing reachable from Home so the existing join flow remains available.
- Show the top-right wallet balance without a click action; keep the bottom Wallet tab as the interactive route.
- Make the Gyro logo/name static and move profile tools into the bottom Profile page.
- Compress the Home banner and four game-mode images; preload the mode art while letting the Home banner load only when Home is shown.

## Non-goals and constraints

- Do not change tournament data, approval rules, room credential visibility, or wallet actions.
- `renderRooms()` already limits credentials to the signed-in player's approved entries that have room data; retain that rule and show a useful empty state when no room is ready.
- Keep the five-item primary navigation and existing Black & Gold visual style.
- Add no runtime dependencies or automated tests unless requested.

## Approaches

- **Chosen:** Point the second primary navigation item directly to the existing `#rooms` view; keep the tournaments view reachable through Home actions, with Home highlighted when that secondary view is open. Move the existing profile actions into the Profile page, and make header display elements non-interactive. Compress the existing images and preload the mode art from the page head.
- **Rejected:** Remove the tournaments screen and its Home routes entirely. That would remove the existing tournament discovery/join path beyond what the request asks.
- **Rejected:** Keep the header profile popover and duplicate its controls in Profile. That would leave two account entry points and would not move the actions as requested.

## Experience

Primary tabs: Home · Room information · Rankings · Wallet · Profile. Opening Room information shows the current player's ready room IDs and passwords immediately. If the player is signed out or has no room ready, show a short explanation. The header keeps the logo/name and balance visible as display-only elements; existing notification, app-update, and sign-in actions retain their behavior.
