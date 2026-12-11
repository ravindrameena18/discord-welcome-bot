# Explore Game Modes

## Goal

Make Explore take players directly to the Solo, Duo, Squad, and Custom mode cards, and remove the redundant Tournaments / Room information lobby screen.

## Player flow

- Tapping **Explore game modes** scrolls to and focuses the game mode heading on Home.
- Choosing a mode opens that mode's upcoming tournament list.
- **All game modes** returns to the mode cards.
- Room information remains available from the primary app navigation.

## Compatibility and accessibility

- Existing `#tournaments` links and tournament notification targets open Explore instead of a removed screen.
- Ready-room notifications still open Room information; wallet notifications still open Wallet.
- Explore navigation preserves keyboard focus and respects reduced-motion preferences.

## Scope

Remove the old Tournaments view, its duplicate Room information sub-navigation, status tabs, lobby mode picker, and match filters. Keep the Home status summaries and per-mode upcoming match lists.
