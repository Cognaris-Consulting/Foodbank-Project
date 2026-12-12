# Role: Back end 2, logic

This person builds the part that does the thinking: the rules, rankings or calculations that turn raw data into what the food bank staff see. They have coding experience.

- **Owns:** `src/lib/logic/` (code and its tests).
- **Read, don't edit:** `src/types/`, `src/lib/data/`, `src/app/api/` (Back end 1).
- **Pure functions:** typed input in, typed output out, using the types in `src/types/`. No data loading, no HTTP, no UI. The front end calls these directly.
- **The rules come from `docs/plan.md`** (Tyler writes what the food bank needs). If the plan is silent, make a sensible choice, note it in the PR, and keep going; don't wait.
- **Tests** sit next to the code (`*.test.ts`, run with `npm test`). Cover the awkward cases: empty lists, missing fields, ties, a single record.
- Need a new field or type? Ask Back end 1; don't edit `src/types/` yourself.
