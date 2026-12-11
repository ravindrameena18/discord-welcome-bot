# Full Map Player Formats

## Goal

Let players open Full Map, choose Solo, Duo, or Squad, and see only tournaments matching both selections.

## Behavior

- The Full Map card opens a Solo/Duo/Squad picker before the tournament list.
- Each picker count and list uses upcoming tournaments with `gameType = Full Map` and the selected `mode`.
- Other category cards continue to open their category's upcoming matches.
- `/tournament-create` stores game category separately from player format; Full Map requires Solo, Duo, or Squad.
- Legacy Solo/Duo/Squad records resolve to Full Map with their existing format. Records created with the earlier category labels remain visible under those categories.
- Reuse existing category artwork and preserve records without a migration.
