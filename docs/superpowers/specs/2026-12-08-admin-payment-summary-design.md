# Admin Payment Summary Design

## Intent

Give the Gyro owner an at-a-glance view of pending deposits, pending withdrawals, deposits completed in the selected range, and withdrawals paid in the selected range.

## Goals and constraints

- Use real wallet transaction records scoped to the configured Gyro server.
- Pending counts include all currently pending deposit and withdrawal requests, independent of the table filters.
- Completed totals include approved deposits and paid withdrawals whose `reviewedAt` falls in the selected IST date range.
- The existing date-range selector updates both the request table and completed-total cards.
- Pending counts remain the total currently pending queue, independent of the selected date range and payment type.
- Do not change review or payout behavior.

## Approaches

- Add a summary endpoint and fetch it separately: clear separation, but adds another request and duplicate loading state.
- Reuse the Overview endpoint: fewer changes, but it would not follow the Payments range selector.
- Add selected-range summary fields to the existing `/payments` response: one request updates the cards and table together. This is the selected approach.

## Design

The `/payments` API returns pending counts and selected-range completed amount/count pairs in `summary.deposits` and `summary.withdrawals`, alongside the filtered payment page. The completed totals use `reviewedAt`; table rows use `createdAt`. `renderPayments` displays four KPI cards above the payment table. The two completed-total cards show the selected period badge and use separate deposit/withdrawal accents. The page scrollbar follows the dark admin palette. In browsers with customizable-select support, dropdown popovers use rounded dark styling with a highlighted selected option; other browsers keep their native picker.

## Calls left to the implementer

Use one Mongo aggregation for summary values, keep the card layout responsive through the existing `.kpis` styles, and retain the current payment-type and pagination behavior.
