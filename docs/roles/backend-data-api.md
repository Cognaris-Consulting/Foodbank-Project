# Role: Back end 1, data + API (architect)

This person designs how the data is organized and serves it to the front end. They have coding experience. They are also the backup for merging PRs when Tyler is away.

- **Owns:** `src/types/`, `src/lib/data/`, `src/app/api/`.
- **Read, don't edit:** `src/lib/logic/` (Back end 2), `src/app/` pages and `src/components/` (Front end).
- **Types first.** `src/types/` is the contract the whole team builds against. Land it early, keep it small, and tell the team when it changes.
- **Sample data** lives in `src/lib/data/`: made-up, realistic, deterministic (seeded), with the awkward cases included (missing fields, one-off records). Never real personal data.
- **Endpoints** are thin: load data, call Back end 2's functions from `src/lib/logic/`, return JSON typed from `src/types/`. No business rules in route handlers.
- Agree function inputs and outputs with Back end 2 up front; until theirs lands, stub it.
- Storage: in-memory or a JSON file is enough. No database unless Tyler asks.
- When merging as backup: build must pass before and after.
