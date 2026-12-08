# Admin Payment Summary Design

## Intent

Give the Gyro owner an at-a-glance view of pending deposits, pending withdrawals, deposits completed this month, and withdrawals paid this month.

## Goals and constraints

- Use real wallet transaction records scoped to the configured Gyro server.
- Pending counts include all currently pending deposit and withdrawal requests, independent of the table filters.
- Monthly amounts include approved deposits and paid withdrawals whose `reviewedAt` falls in the current IST calendar month.
- Keep the existing payment type, date-range, and pagination controls scoped to the request table.
- Do not change review or payout behavior.

## Approaches

- Add a summary endpoint and fetch it separately: clear separation, but adds another request and duplicate loading state.
- Reuse the Overview endpoint: fewer changes, but its date-range semantics do not represent a calendar month.
- Add summary fields to the existing `/payments` response: one request for cards and table, while the server can keep summary semantics independent of list filters. This is the selected approach.

## Design

The `/payments` API returns pending counts and monthly completed amount/count pairs in a `summary` object alongside the filtered payment page. `renderPayments` displays four existing KPI cards above the payment table. The month label uses India time.

## Calls left to the implementer

Use one Mongo aggregation for summary values, keep the card layout responsive through the existing `.kpis` styles, and retain the current table filters unchanged.
