# Best practices for the food bank build

Drawn from the event repo (`Houston-Claude-Community/impact-labs-december-2026`) and the MCFB builder pack. Read this again before opening a PR.

**We picked problem 2, "Donors to call". The plan is `docs/plan.md`. Where this page and the plan disagree, the plan wins.**

## The one idea

A good-looking demo isn't enough. The food bank wants something staff could try on Monday: it reads a file they can already export, and it hands back a file, a draft or a printout that a person approves. Every practice below follows from that.

## Deadlines today

| Time | What |
|---|---|
| 2:30 PM | Stop adding features. Record the video, finish the README. |
| 3:30 PM | Submissions close. One per team; resubmitting is allowed, so submit early and update. |
| 4:00 PM | Finalist demos: three minutes to show it, two for questions. |

The 2:30 cutoff is our own rule, taken from the event's advice that the last hour goes to the video and submission.

## How we're judged

Four areas, scored 1 to 5, equal weight. Ties go to the higher Impact score.

| Area | What it means for us |
|---|---|
| Impact | Could the food bank use it next month? Name one real staff role it's for. |
| Works | One path runs start to finish in the demo. Plain and working beats polished and broken. |
| Scale | Say the believable next step. |
| Innovation | Look at the problem in a way the other teams on it won't. Each brief lists several angles; pick one. |

## The food bank's eight rules, as build rules

| Their rule | What we do in this repo |
|---|---|
| Start from an export that exists | Input is the CSV files in `data/`, loaded as files. No live connections, no invented feeds. Keep the column names exactly as exported so a real export drops in. |
| Hand back something usable on Monday | Every screen ends in a download (CSV or spreadsheet), a copyable email or text draft, or a page that prints cleanly on one sheet. |
| Acknowledge the constraints | Read "What you can't change" in the brief first. The tool never writes into Raiser's Edge. It makes an Excel sheet that staff may upload themselves. |
| A person checks before anything goes out | The app produces lists, drafts and flags. It never sends, orders or changes a record. Show an approve step in the UI. |
| Know who runs it | Office staff have Claude. Warehouse staff and drivers don't: their part is paper. Partners are on phones, with no new login and no new app. |
| Use IDs, not names | Key everything on `constituent_id`. The CEO agreed names may show on screen and in the Excel export because the tool runs on the staff laptop. The file meant for Claude never carries names, addresses or contact details. |
| Name the owner | The README names the staff role whose job this helps. |
| Show input and output | The demo shows what went in, what came out, and what a person still decides. |

## Data rules

- **Sample and made-up data only.** Never real personal records. If we need more rows, generate them.
- **Can go into Claude:** public information, operations data with no personal details (inventory, pounds, order totals, schedules), partner records by partner ID, totals, and de-identified records.
- **Stays out of Claude:** anything identifying a neighbor or household, benefits or health information, check images, bank, card and ID numbers, and donor names, addresses and contact details.
- **Don't look up real people.** The names in the donor and check files are invented for testing matching.
- **Leave the answer keys alone until the build works.** `data/p4a_ANSWER_KEY_seeded_issues.csv` and `data/p4b_ANSWER_KEY_check_matches.csv` are for checking a finished build. Don't load them in the app or read them while building.
- **No API keys in any commit, ever.** Environment variables only. The submission repo must be public, and earlier commits count.

## How to build it here

**Shape.** One direction of flow, matching our folders:

1. `src/types/`: one type per CSV, fields named as the columns are. Land these first.
2. `backend/data/` (Python): load and parse the files. No rules here.
3. `backend/logic/` (Python): pure functions that score, rank and flag. Each one tested with pytest.
4. `backend/api/` (Python): the calls the screen makes, on `127.0.0.1` only.
5. `src/app/`: one screen, the pipeline board, ending in a download.

**Rules before AI.** Ranking, matching and arithmetic checks are plain code: fast, testable and explainable. Use Claude only where language is the job, such as turning a comment box into order lines or drafting a message. Our team rule still applies: the app doesn't call the Claude API unless Tyler says so.

**Every row carries its reason.** A ranked pallet, a donor to call or a flagged report each shows a one-line "why" in plain words. Flags show a confidence level, and low-confidence ones go to a person.

**Pin the date.** The files are a snapshot: inventory is as of Friday, Dec 11, 2026 at 6:30 AM, and gifts run to Dec 8. Pass "today" in as a value. Don't read the system clock, or the demo changes tomorrow.

**Blank means unknown, not no.** The data is messy on purpose. Handle these:

- `date_on_label` is often blank; `est_days_left` is an estimate, not a food bank rule. Show `est_basis` beside it.
- Sorted boxes keep the original donation date, so "oldest first" picks the wrong pallet. Use `sorted_on`.
- `can_take_same_day_offer` blank means nobody knows.
- `pounds` of 0 means the pickup was skipped.
- `cancelled` distributions are still in the calendar.
- `amount_numeric` and `amount_written` don't always agree on checks.
- Order lines added from the comment box have a blank `cases_ordered`.
- The fiscal year runs July to June.
- Files marked `ILLUSTRATIVE` are guesses. Don't build the core of the demo on them.

## How to work today

- **Pick one person and one path.** Build that path end to end before a second feature.
- **Say out loud what we're not building.**
- **Get it ugly and working, then improve it.**
- **Ask the food bank early.** Find the two Claude Corps fellows, Jacob and Francisco, first; they bring in staff when needed. Each brief has a "Not known yet" list of good questions.
- **Show staff the build while there's time to change it.**
- **Keep `main` running.** Small PRs; `npm run build`, `npm test` and `pytest` pass before each.

## Submission checklist

- [ ] `README.md` replaced with the event's team template: one line, who it's for, how to try it, what's real and what's faked, what the food bank would need, what's next.
- [ ] "What's real and what's faked" is honest. Judges ask for it.
- [ ] Repo is public and opens for someone not signed in. It is private right now.
- [ ] No keys and no real personal data anywhere, including history.
- [ ] Demo video, about 90 seconds, two minutes at most, link opens for anyone: who we are (10 s), the problem (20 s), one path working on sample data (45 s), how it works (15 s), what's next (10 s).
- [ ] The demo ends on the person it helps and what's different for them.
- [ ] Form submitted before 3:30 PM, with the problem number, project link and video link.
