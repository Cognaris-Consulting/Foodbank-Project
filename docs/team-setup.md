# Team setup (how the team got started on the day)

Team build for the Montgomery County Food Bank (Houston Claude Code Impact Lab, Dec 12). The screen is Next.js + TypeScript + Tailwind + shadcn/ui; the back end is Python. Both run on one laptop. Sample data only.

## Before you start (each teammate, once, ideally the night before)

Install these four things. All are free.

1. **Node.js 20 or newer:** https://nodejs.org, and **Python 3.11 or newer:** https://www.python.org (back end roles)
2. **Git:** https://git-scm.com (on Windows this is "Git for Windows"; Claude Code needs it)
3. **GitHub CLI:** https://cli.github.com, then run `gh auth login` and sign in with the GitHub account that was invited to this repo. Accept the invite first, from the email or at https://github.com/Cognaris-Consulting.
4. **Claude Code:**
   - Mac: `curl -fsSL https://claude.ai/install.sh | bash`
   - Windows (PowerShell): `irm https://claude.ai/install.ps1 | iex`

   Then run `claude` and sign in. If you are using API credits, pick the Console account option. Run `claude doctor` to check it is healthy.

## Getting started (each teammate, once)

1. Clone: `gh repo clone Cognaris-Consulting/Foodbank-Project`
2. Open the folder in Claude Code. In a terminal: `cd Foodbank-Project`, then `claude`.
3. Say: **"Set me up."** Claude walks you through the rest (it follows `docs/SETUP.md`).
4. When setup finishes, start a new Claude Code session before doing real work.

## Event links

- **Event repo** (the four problem briefs, submission and judging rules, README template): https://github.com/Houston-Claude-Community/impact-labs-december-2026
- **MCFB builder pack** (how the food bank works today, data rules, every column explained): https://claude.ai/artifact/Mf748SfWgM36TQgaUY8AxN

Submissions close at 3:30 PM.

## Where things are

- `data/`: the event's 22 sample CSV files, all invented. Leave the two `ANSWER_KEY` files alone until the build is done; they are for testing afterwards.

- `CLAUDE.md`: team rules every Claude session follows
- `docs/roles/`: what each role owns
- `docs/plan.md`: **what we're building. Read this first.** Problem 2, "Donors to call"
- Whiteboard of the plan: https://claude.ai/artifact/PXfez2Dor6dLPK5vfjQtMK

Run locally with `npm run dev`, then open http://localhost:3000.
