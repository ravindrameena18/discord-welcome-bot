# Full Map Player Formats

## Goal

Let players open Full Map, choose Solo, Duo, or Squad, and see only tournaments matching both selections.

## Behavior

- The Full Map card opens a Solo/Duo/Squad picker before the tournament list.
- Each picker count and list uses upcoming tournaments with `gameType = Full Map` and the selected `mode`.
- Other category cards continue to open their category's upcoming matches.
- `/tournament-create` stores game category separately from player format; Full Map requires Solo, Duo, or Squad.
- The active game category list contains Full Map, Lone Wolf, 2 vs 2, and Custom. Clash Squad and 4 vs 4 are no longer offered; stored legacy records keep their original category.
- New tournament creation asks for a per-kill prize and one total prize pool instead of individual 1st, 2nd, and 3rd prizes. Older tournaments continue displaying their saved placement prizes.
- Legacy Solo/Duo/Squad records resolve to Full Map with their existing format. Records created with earlier category labels keep those labels and are not misclassified.
- Reuse existing category artwork and preserve records without a migration.
