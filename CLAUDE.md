# Foodbank Project

One-day team build (Sat Dec 12) for the Montgomery County Food Bank. Five people, each with their own Claude Code session. Sample data only, never real personal records. What we're building: `docs/spec.md` (if it doesn't exist yet, ask your person).

## First time on this laptop
If `CLAUDE.local.md` does not exist at the repo root, read `docs/SETUP.md` and follow it before doing anything else. If it exists, setup is done: do not open `docs/SETUP.md`.

## Stack
- Next.js (App Router) + TypeScript, Tailwind, shadcn/ui. One project, one language.
- Back end = route handlers in `src/app/api/`. No separate server.
- The app does not call the Claude API unless Tyler says so.
- `npm run dev` to run. Before every PR: `npm run build` and `npm test` must pass.
- Unsure of a Next.js API? Check `node_modules/next/dist/docs/` first; this version may differ from what you remember.

## Ownership
Your person's role is in `CLAUDE.local.md`. Edit only that role's folders.

| Role | Folders |
|---|---|
| Orchestrator (Tyler) | `CLAUDE.md`, `docs/`, `.claude/` |
| Front end | `src/app/` (not `api/`), `src/components/`, `public/` |
| Back end 1: data + API | `src/app/api/`, `src/lib/data/`, `src/types/` |
| Back end 2: logic | `src/lib/logic/` |
| Flex + video | works in another role's folders at that owner's request |

Need a change outside your folders? Don't make it. Tell your person who owns it.
Installing a package changes shared files: tell your person to announce it in the group chat, then get that PR merged right away.

## Git
- Never commit or push to `main`. Never force-push. Never commit `.env*` or keys.
- Before each task: pull `main`, then branch `<role>/<short-task>`.
- Small PRs: build passes, push the branch, `gh pr create --fill`.
- Tyler merges; Back end 1 is the backup. Nobody else merges or pushes to `main`.
- A guard in `.claude/` blocks commits on `main`, pushes to `main` and `gh pr merge` on every other laptop. If it stops you, do what its message says; don't work around it.

## Pace
- It's a time crunch: build the simplest thing that works, one small piece at a time, and commit often.
- Keep the app running. Don't open a PR that breaks the build.
- Blocked for more than 10 minutes? Tell your person to flag Tyler.
