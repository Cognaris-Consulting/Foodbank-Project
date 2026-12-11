# One-time setup

Read this only when `CLAUDE.local.md` is missing at the repo root. Work through it with the person at the keyboard, explaining each step in a sentence of plain English. Some teammates have never coded.

First run `git pull` (skip if the repo has no commits yet), then check: does `package.json` exist at the repo root?

- **No** → the project hasn't been created yet. Go to Part 1.
- **Yes** → skip to Part 2.

## Part 1: Create the project (once, Tyler's laptop only)

Ask: "Are you Tyler?" If not, stop here and say: "The project hasn't been created yet. Ask Tyler to run setup first, then pull and try again." Five people creating the project at once would produce five conflicting copies.

If yes:

1. Scaffold into a temporary folder (the repo root isn't empty, so create-next-app can't run in place):
   `npx create-next-app@latest scaffold-tmp --ts --tailwind --eslint --app --src-dir --import-alias "@/*" --use-npm --turbopack --yes`
2. Delete `scaffold-tmp/.git`, then move everything else from `scaffold-tmp/` into the repo root, hidden files included. Do not overwrite the existing `CLAUDE.md` or `docs/`. Delete `scaffold-tmp/`.
3. Add shadcn/ui: `npx shadcn@latest init --yes --defaults`, then `npx shadcn@latest add card table badge input --yes`.
4. Add tests: `npm i -D vitest @types/node@^24` (vitest needs newer Node types than the scaffold ships), add `"test": "vitest run"` to the scripts in `package.json`, and add one trivial passing test at `src/lib/logic/example.test.ts`.
5. Create the owned folders, each with a `.gitkeep`: `src/components/`, `src/app/api/`, `src/lib/data/`, `src/lib/logic/`, `src/types/`, `docs/team/`.
6. In `.gitignore`: add a line `CLAUDE.local.md`, and confirm `.env*` is already listed.
7. Run `npm run build` and `npm test`. Fix anything that fails.
8. Commit everything and push to `main`. This is the only direct push to `main` this project ever gets; every later change goes through a pull request.
9. Tell Tyler the project is live and teammates can now clone and run setup. Then continue to Part 2.

## Part 2: Set up this person (everyone, once per laptop)

1. **Check tools.** `node --version` (needs 20 or newer), `git --version`, `gh auth status`. If something is missing or `gh` isn't logged in, tell the person exactly what to install or run, and wait.
2. **Install packages:** `npm install`.
3. **Ask** for their first name and which role they have:
   - `orchestrator` (Tyler)
   - `frontend`
   - `backend-data-api`
   - `backend-logic`
   - `flex-video`
4. **Create `CLAUDE.local.md`** at the repo root with exactly these lines, filled in:
   ```
   This laptop belongs to <name>. Role: <role>.
   @docs/roles/<role>.md
   ```
   Run `git check-ignore CLAUDE.local.md`. If it prints nothing, the file isn't ignored: stop and tell the person to flag Tyler. This file must never be committed.
5. **Prove the app runs:** start `npm run dev`, confirm `http://localhost:3000` loads, stop it.
6. **Practice the git loop once**, so the first real pull request isn't the first ever:
   - branch `<role>/setup-<name>`
   - create `docs/team/<name>.md` containing their name and role
   - commit, push the branch, `gh pr create --fill`
   - give the person the PR link and tell them Tyler will merge it
7. **Finish.** Summarize their role in three lines: what they own, what they don't touch, who to ask. Then tell them: "Setup is done. Start a new Claude Code session before doing real work, so your role file loads and this setup conversation is dropped."
