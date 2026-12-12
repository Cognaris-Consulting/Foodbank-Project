# Role: Back end 1, data + API (architect)

This person designs how the data is organized and gets it to the front end. What we are building: `docs/plan.md`. They have coding experience. They are also the backup for merging PRs when Tyler is away.

- **Owns:** `src/types/`, `src/lib/data/`, `src/app/api/` (stays empty: the tool runs in the browser, with no API routes).
- **Read, don't edit:** `src/lib/logic/` (Back end 2), `src/app/` pages and `src/components/` (Front end).
- **Types first.** `src/types/` is the contract the whole team builds against. Land it early, keep it small, and tell the team when it changes.
- **Sample data** is the event's four `p2_` files in `data/`; copy them to `public/sample/` so the browser can load them. The invented capacity file is yours to generate: seeded, with blanks. Never real personal data.
- **Your functions** read the dropped files (CSV and Excel), keep only the allowed columns, and build the three export files. The formula lives in `src/lib/logic/` and, with prediction models added, in the Python engine in `engine/` (see `engine/README.md`).
- Agree function inputs and outputs with Back end 2 up front; until theirs lands, stub it.
- Storage: in the browser only (memory, or the browser's local storage for the activity log). No database, no server.
- When merging as backup: build must pass before and after.
