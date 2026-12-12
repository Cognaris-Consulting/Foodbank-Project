# Role: Back end 1, data + API (architect)

This person designs how the data is organized and gets it to the front end. What we are building: `docs/plan.md`. They have coding experience. They are also the backup for merging PRs when Tyler is away.

- **Owns:** `backend/data/`, `backend/api/`, `backend/README.md`, `src/types/`, and `src/lib/data/` (the TypeScript reference).
- **The back end is Python**, running on the staff laptop and listening on `127.0.0.1` only. Write the list of calls the screen can make in `backend/README.md` and land it first. Keep the field names in `src/types/index.ts`.
- **Read, don't edit:** `src/lib/logic/` (Back end 2), `src/app/` pages and `src/components/` (Front end).
- **Types first.** `src/types/` is the contract the whole team builds against. Land it early, keep it small, and tell the team when it changes.
- **Sample data** is the event's four `p2_` files in `data/`; Python reads them from there. The invented capacity file is yours to generate: seeded, with blanks. Never real personal data.
- **Your functions** read the dropped files (CSV, and Excel if time allows), keep only the allowed columns, and build the three export files. No business rules here; those are Back end 2's.
- Agree function inputs and outputs with Back end 2 up front; until theirs lands, stub it.
- Storage: a file on the laptop next to the program (JSON or SQLite) for the activity log. No outside database, nothing hosted.
- When merging as backup: build must pass before and after.
