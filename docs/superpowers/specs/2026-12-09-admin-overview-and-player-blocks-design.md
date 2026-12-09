# Admin Overview Role and Player Account Blocks

## Goal
Let the Discord Web Admin role see only aggregate Overview metrics, and let the server owner block or unblock an individual player account from that player's profile.

## Design
- Reuse the existing admin dashboard and role resolution.
- Make `/overview` available to authenticated owner and Web Admin sessions; its response stays aggregate-only.
- Restrict payment rows, player details, IP blocks, security data, audit data, and all review/block actions to the server owner at the API layer.
- In the UI, Web Admin navigation contains only Overview and defaults to that view. A direct API request for any owner-only section must return 403.
- Add a per-player account-block record keyed by guild and player ID, with reason and admin attribution. Owner-only block/unblock endpoints validate and audit each action, and revoke that player's active Gyro sessions when blocked.
- Enforce the account block during player session authentication so existing sessions cannot continue using protected Gyro APIs. Keep existing IP blocking separate and unchanged.
- Show the current account status and owner-only Block/Unblock control in Player Details.

## Security and scope
- Web Admin does not receive payment transaction rows, UTR/UPI IDs, contact details, player-level data, security records, or audit records.
- Account blocking targets one player ID, never a shared IP.
- Existing IP blocks remain owner-only and continue to be temporary.
- This is a dashboard/API change; no Android or desktop package changes are needed.
