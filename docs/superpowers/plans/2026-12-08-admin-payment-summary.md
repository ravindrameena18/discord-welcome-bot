# Admin Payment Summary Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show four real payment summary cards above the Gyro admin payment request table.

**Architecture:** Extend the existing owner-protected `/payments` response with summary aggregates independent of its list filters. Render those values using the existing KPI card helper and responsive grid.

**Tech Stack:** Express 5, Mongoose aggregation, plain browser JavaScript, existing admin CSS.

**Spec:** `docs/superpowers/specs/2026-12-08-admin-payment-summary-design.md`

## Global Constraints

- Every summary query is scoped to the configured `guildId`.
- Completed totals use `reviewedAt` within the selected Today / Last 7 / Last 30 / Last 90 IST date range.
- Pending counts represent all currently pending requests; the selected period does not hide older pending items.
- Payment-type filtering and payment actions retain their current behavior.
- Do not add or run tests unless the user asks for testing or verification.

## Review Focus

- Table filters must not change summary values.
- A transaction counts toward monthly totals only when it completed this IST calendar month.
- Only pending requests count in the pending cards.
- The four-card row must use the existing responsive `.kpis` grid.

---

### Task 1: Return real summary values with payment data

**Files:**
- Modify: `gyro/adminApi.js`

**Interfaces:**
- `/payments` returns `summary.pendingDeposits`, `summary.pendingWithdrawals`, `summary.deposits`, `summary.withdrawals`, and `summary.periodLabel` in addition to existing pagination fields.
- Each selected-range completed-total object contains `amount` and `count`.

- [x] Use the existing IST date-range start for approved/paid selected-range values using `reviewedAt`; attach the result to the existing filtered response.

### Task 2: Render the four cards

**Files:**
- Modify: `gyro/public/admin.js`
- Reuse: `gyro/public/admin.css` `.kpis` and `.kpi` styles

**Interfaces:**
- `renderPayments` consumes the `summary` object returned by `/payments` and displays the cards before the request table.

- [x] Render pending deposit and withdrawal counts plus selected-range deposit and paid-withdrawal totals and counts.
- [x] Preserve payment-type filtering and pagination.

### Task 3: Improve settlement card and scrollbar styling

**Files:**
- Modify: `gyro/public/admin.js`
- Modify: `gyro/public/admin.css`

- [x] Give the deposit and withdrawal total cards distinct accents and a selected-period badge.
- [x] Style the browser scrollbar to match the dark admin dashboard.

### Task 4: Round the select popup

**Files:**
- Modify: `gyro/public/admin.css`

- [x] Use customizable native-select styling where supported so the opened options panel has rounded corners; retain the native fallback elsewhere.
