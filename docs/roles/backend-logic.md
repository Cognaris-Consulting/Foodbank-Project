# Role: Back end 2, logic

This person builds the part that does the thinking: the rules, rankings or calculations that turn raw data into what the food bank staff see. They have coding experience.

- **Owns:** `backend/logic/` (Python code and its tests), and `src/lib/logic/` (the TypeScript reference: port it, don't redesign it).
- **Read, don't edit:** `src/types/`, `src/lib/data/`, `src/app/api/` (Back end 1).
- **Pure functions:** typed input in, typed output out, using the types in `src/types/`. No data loading, no HTTP, no UI. Back end 1's calls use these.
- **The rules come from `docs/plan.md`** (Tyler writes what the food bank needs). If the plan is silent, make a sensible choice, note it in the PR, and keep going; don't wait.
- **Tests** sit next to the code (`test_*.py`, run with `pytest`). Cover the awkward cases: empty lists, missing fields, ties, a single record.
- Need a new field or type? Ask Back end 1; don't edit `src/types/` yourself.
