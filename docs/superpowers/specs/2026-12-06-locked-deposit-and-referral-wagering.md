# Locked Deposits and Referral Wagering

## Goal

Make tournament deposits and referral bonuses playable but non-withdrawable until used to enter a tournament, while all tournament winnings remain withdrawable across Discord and Gyro web, Android, and Windows clients.

## Approaches

1. **Separate balance pools (selected):** keep withdrawable winnings, locked approved deposits, and locked referral bonuses in separate wallet fields. Debit tournament entries from locked pools first and refund each source to its original pool if entry is rejected. This allows precise enforcement and visible balances.
2. **One total plus transaction-history calculation:** infer the withdrawable amount from the ledger on every read and withdrawal. This would make every wallet operation depend on a complete and correctly ordered history, which the current pooled balance does not provide.

The separate-pool approach was selected. The user also selected migrating every existing wallet's current `balance` into locked funds, even if that historic balance included winnings.

## Design

- `Wallet.balance` remains withdrawable winnings.
- `Wallet.lockedBalance` stores approved deposit principal not yet used for tournament entry.
- `Wallet.bonusBalance` stores referral bonuses not yet used for tournament entry.
- Approving a deposit credits `lockedBalance`; the same approval continues to settle the inviter's and invitee's existing ₹5 referral bonuses into `bonusBalance`.
- Tournament entry consumes `bonusBalance`, then `lockedBalance`, then `balance`; the entry ledger records each source split. Winnings continue to credit `balance`.
- Rejected tournament entries and failed entry-post workflows refund each source to its original field. Withdrawals debit only `balance`; rejected withdrawals return to `balance`.
- At deployment, every legacy wallet with no `lockedBalance` field has its complete current `balance` moved to `lockedBalance`, and `balance` set to zero. Existing `bonusBalance` remains locked.
- Discord wallet balance views and `/wallet-balance`, plus Gyro web wallet views (also consumed by APK/EXE), display withdrawable winnings, locked deposits, and locked referral bonuses separately. The wallet header total includes all three pools.
- Deposit and referral copy explains that locked funds must enter a tournament and only match winnings are withdrawable.

## Boundaries

- No change to the existing ₹5 referral reward, first approved deposit qualification, tournament prize amounts, or ₹40 minimum withdrawal.
- No client-specific wallet rules: both Discord and Gyro use shared server-side wallet and tournament services.
- No SMS/provider or payment-flow changes.

## Operational note

The legacy migration is one-way by design: choosing this option locks every old withdrawable balance. Once migrated, those funds return to withdrawable balance only as tournament winnings.
