# Tournament Lifecycle

## Goal

Make Upcoming, Ongoing, and Closed follow staff actions and prize completion, not the scheduled start time.

## Lifecycle

- `open` means Upcoming and accepts entries.
- `/tournament-close <id>` locks entries and changes the tournament to `ongoing`.
- `/tournament-send-room` is available while the tournament is ongoing.
- `/add` credits winners while ongoing. Since awards are paginated and some players may not receive prizes, each payout page must not automatically complete the match. The final roster page exposes **Finish tournament**; staff explicitly confirms it after reviewing the full roster and distributing prizes. This sets `closed` and records completion time and staff ID without changing wallets.
- Legacy records with `status: closed` and no completion timestamp represented RSVP closure in the old model. Treat those as ongoing, allow payout, and let staff finish them through `/add`.
- Start time remains informational and never changes a lifecycle status.

## Surfaces

The public app, home counts, match filters, match history, Discord tournament announcement, and admin tournament detail display the same effective lifecycle state. Entry submission stays limited to `open`; room lookup remains available to approved entrants according to its existing expiry rules.

## Safety

Only authorized staff in the configured admin channel can close, distribute winnings, or finish a tournament. Completion is an explicit confirmation and does not itself move money. Existing wallet-credit idempotency remains in place.
