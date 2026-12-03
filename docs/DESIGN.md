# Design: Figma locations and screens

## Files

- **Working file (use this one):** "International App Finder"
  https://www.figma.com/design/E4EWWUhbOPNbpCSEBdYB3x/International-App-Finder
  File key `E4EWWUhbOPNbpCSEBdYB3x`. Everything is on "Page 1" (page id `0:1`).
- **Spare draft (safe to delete):** "Overseas App Finder - 5 UI directions"
  https://www.figma.com/design/YNM0WjtLwJVQb0gMTU1bFH
  An earlier copy of row 1 only, made in "Mark's team" drafts before the working file was shared.

## Layout on the page

Ten frames, each 1440 wide, in two rows. Frames sit 1560 apart, starting at x 200. Row 1 is at y 200, row 2 at y 1800. All layers are editable auto-layout frames and text, not images.

### Row 1: five overall directions

| # | Frame | Node | Link | Leads with | Font |
|---|---|---|---|---|---|
| 1 | Research desk | `3:2` | [open](https://www.figma.com/design/E4EWWUhbOPNbpCSEBdYB3x/International-App-Finder?node-id=3-2) | Results, app detail and rating in three panes | IBM Plex Sans |
| 2 | Discovery wall | `3:192` | [open](https://www.figma.com/design/E4EWWUhbOPNbpCSEBdYB3x/International-App-Finder?node-id=3-192) | Big screenshots and scores, for browsing | Figtree |
| 3 | Side by side | `3:485` | [open](https://www.figma.com/design/E4EWWUhbOPNbpCSEBdYB3x/International-App-Finder?node-id=3-485) | Japan vs US, with the gap between | Archivo |
| 4 | Country matrix | `3:629` | [open](https://www.figma.com/design/E4EWWUhbOPNbpCSEBdYB3x/International-App-Finder?node-id=3-629) | Needs by countries heat map, dark | Manrope |
| 5 | Build Better workspace | `3:871` | [open](https://www.figma.com/design/E4EWWUhbOPNbpCSEBdYB3x/International-App-Finder?node-id=3-871) | The sheet, with reviews as evidence | Figtree, Source Serif 4 |

### Row 2: five deeper tools

These share one tool bar: Discover, Term lab, App profile, Review miner, US check, Build better.

| # | Frame | Node | Link | What it adds | Font |
|---|---|---|---|---|---|
| 6 | Term lab | `6:2` | [open](https://www.figma.com/design/E4EWWUhbOPNbpCSEBdYB3x/International-App-Finder?node-id=6-2) | Harvest rounds, a "same job" test per term, thrown-out terms with the reason, a term detail panel | IBM Plex Sans |
| 7 | Review miner | `6:239` | [open](https://www.figma.com/design/E4EWWUhbOPNbpCSEBdYB3x/International-App-Finder?node-id=6-239) | Filters by app, stars, period and reach; complaint groups; quotes in original and English; a do-not-break list | Figtree |
| 8 | App profile | `6:447` | [open](https://www.figma.com/design/E4EWWUhbOPNbpCSEBdYB3x/International-App-Finder?node-id=6-447) | Screens translated beside the original, rank history, new ratings per month, proof tagged Real, Estimate or No data | Archivo |
| 9 | US check | `6:676` | [open](https://www.figma.com/design/E4EWWUhbOPNbpCSEBdYB3x/International-App-Finder?node-id=6-676) | Similar tools beyond the app store, demand signals, score with rules shown, the four patterns | Manrope |
| 10 | Pro console | `6:883` | [open](https://www.figma.com/design/E4EWWUhbOPNbpCSEBdYB3x/International-App-Finder?node-id=6-883) | Side nav, stacked filters, saved searches, a dense table, multi-select to compare or build one sheet | IBM Plex Sans |

Japanese text uses Noto Sans JP. Korean text uses Noto Sans KR.

## Suggestions made, not yet decided by Mark

- From row 1: combine 2 (feed), 1 (app detail) and 5 (Build Better sheet). They follow the flow in order.
- From row 2: 6, 7 and 9 are the core of the product, because they are the parts competitors appear to lack. 10 can wait until there is a lot of data.
- **Open question for Mark: which screens go into the MVP?**

## What is fake in the mock-ups

- Every app, review, rating, rank, earnings figure, score and count is made up. Each frame carries a "Sample data" label.
- App names such as Family Ledger (かぞく家計簿), Receipt Book, Envelope Split, PairPurse and NestBudget are invented.
- The Japanese, Korean, German, French and Portuguese wording was written by AI and has not been checked by a native speaker or harvested from a store.
- Screenshots are drawn placeholders.
- Nothing is clickable. There is no prototype wiring.
- No design system or component library is used. Colours and sizes are set directly on the layers.
