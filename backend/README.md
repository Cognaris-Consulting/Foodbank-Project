# The back end (Python)

Runs on the staff laptop and listens on `127.0.0.1` only, so no other machine can reach it.
Nothing is uploaded anywhere. The screen (Next.js) calls it at `http://127.0.0.1:8000`.

## Run it

Two commands, in two terminals, from the repo root:

    backend\start-backend.bat        (Mac or Linux: sh backend/start-backend.sh)
    npm run dev

The first run of the back end sets up its own Python environment (Python 3.12 or newer, and an
internet connection once). It then prints `Donor tool back end: http://127.0.0.1:8000`.

To run it once on a folder of exports with no screen:  `.venv/Scripts/python run.py run ../public/sample out`

## The calls the screen can make

All answers are JSON. Field names are the ones in `src/types/index.ts`.

| Call | Send | Get back |
|---|---|---|
| `GET /health` | nothing | `{ ok: true, engine, version }`. Use it to check the back end is running. |
| `GET /sample` | optional `?model=false` to skip the models | `EngineResult` for the invented sample files |
| `POST /analyze` | form data: `files` (one or more CSV, `.xlsx` or `.xlsm`; up to 12 files of 20 MB), optional `settings` (JSON text of any `Settings` fields), optional `model` (`true`/`false`) | `EngineResult` |
| `POST /rank` | JSON of any `Settings` fields, for example `{"weights": {"timing": 60}}` | `EngineResult` for the files loaded last. **Use this when a slider moves:** it answers in under a second, because the models are kept and not retrained |
| `GET /export/this-week?format=csv` or `xlsx` | nothing; uses the files loaded last | This week's list, with names, as a download |
| `GET /export/activities?format=csv` or `xlsx` | nothing | Every logged activity, with names, for staff to upload to Raiser's Edge |
| `GET /export/for-claude` | optional `?detail=deidentified` | The file for Claude: CSV, never names. By default it has the donor ID and the real values. With `detail=deidentified` it has a random code and bands. The header `X-Has-Names` says `no` |
| `GET /activities` | nothing | `{ activities: [...] }`. With files loaded, each has `givenSinceContact`, which fills the Donated column |
| `POST /activities` | JSON `{ constituent_id, date, step, channel?, result?, notes? }` | The saved activity, with its `id` |
| `PUT /activities` | JSON list: the screen's whole log | `{ saved: n }`. The screen sends this after every change, so an Undo on screen is an undo here too. It replaces staff's records only: records re-sync wrote (`source` `export`, `crm`, `undo`) are kept |
| `DELETE /activities` | nothing | `{ cleared: n }`, for a "Clear saved activity" button |
| `POST /activities/{id}/undo` | nothing | The undo record. The card goes back to the column it had without that activity. `404` if the id is unknown, `400` if already undone |
| `GET /sample/next-week` | optional `?model=false` | `EngineResult` for an invented "next week's export" (see Re-sync below) |
| `POST /review/dismiss` | JSON `{ key }` from `changes.needsReview` | `{ dismissed: key }`, or `404` |
| `POST /reset-sync` | nothing | `{ reset: true }`. Forgets the previous export; the next load is a fresh baseline. The activity log is kept |

`/rank` and the exports answer `409` until files or the sample have been loaded. Loading takes about ten seconds
with the models (show a loading state); send `model=false` to skip them and answer at once.

`EngineResult` (see `src/types/index.ts`):

- `lists`: `CallLists` with `thankFirst`, `thisWeek`, `forDirector`, `all` and `leftOut`. Each donor is a `RankedDonor` with `priority`, `likelihood`, `size`, `categories` (the five category scores and every item behind them), `chance`, `likelyGift`, `expectedValue`, `reason`, `nextStep`, and `model` (see below).
- Send `settings` with `weights` to move the sliders, for example `{"weights": {"timing": 60, "capacity": 0}}`. Any weight left out keeps its default.
- `everyone`: every donor with a reason to contact, with nobody left out for a recent contact. The board uses it for cards that have moved past the first column.
- `tracking`: `TrackingCount[]`, for example "5 of 23 meetings were followed by a gift within 60 days".
- `modelReport`: how the prediction models did when tested against the same date last year. Show it on screen.
- `files`, `warnings`, `latestGiftDate`: what was read, and plain sentences to show if something was wrong with a file.

- `changes`, `steps`, `offList`: re-sync on each new export (below). Every `RankedDonor` also has `stage` and `givenSinceContact`.
  `POST /rank` carries `stage`, `steps` and `offList` too, and repeats the last load's `changes`; it never re-syncs.

Requests are handled one at a time, and loading the same files again reuses the trained models, so a page that asks twice is safe.

Errors come back as `{ "detail": "plain sentence" }` with status 400, 413 or 500. File contents are never echoed.

From the screen, use the helpers already in `src/lib/data/engine.ts`: `engineIsRunning()`, `engineSample()`,
`engineAnalyze(files, settings)`, `engineRerank(settings)`, `engineExportUrl(kind, format, detail)`, `engineActivities()`,
`engineLogActivity(activity)`, `engineSaveActivities(activities)`, `engineClearActivities()`, `engineUndoActivity(id)`,
`engineDismissReview(key)`, `engineSampleNextWeek()` and `engineResetSync()`. Each returns `null` (or `false`) if the back end is not running.

### What the file for Claude holds

The food bank's rule for anything that goes to Claude: names, addresses and contact details stay out;
"work on donor IDs and giving patterns". So the default file keeps what Claude needs to be useful:

| | Default (`full`) | `deidentified` |
|---|---|---|
| Who | The donor ID (`constituent_id`) | A random code such as `D-7KQ2MX`, the same every week |
| Scores, amounts, dates | The real values, and the reason line | Bands only; no dates, no reason line |
| Names, addresses, contact details, ZIP, assigned staff, property notes | Never | Never |

The random code is not worked out from the ID, so it cannot be reversed. The staff list carries the same code
in `code_in_file_for_claude`, so Claude's output can be matched back. Use `deidentified` if the food bank's
final rules for donor data in AI turn out stricter than today's.

The activity log is one file on the laptop, `backend/activity-log.json`. It holds donor IDs and staff notes,
so it is never committed. The same goes for `backend/claude-codes.json`, which is the key to the random codes.

## Re-sync on each new export

Staff may load a new export every day. Each export is a full snapshot: the lists are rebuilt from it. What carries
over is what staff did in the tool (the activity log) and `backend/last-load.json`, a small record of the previous
export: donor IDs, gift IDs, the do-not-solicit, card-failed, this-week and thank-first IDs, dates, counts and open
review items. Never names, contact details, scores or the files themselves. Both files are git-ignored.

On each load (`/analyze`, `/sample`, `/sample/next-week`), `data/resync.py`:

1. **Guards.** A load without the donor, gift or contact file is read-only (lists show, nothing is written). The same
   export again (same parsed content, even renamed or re-saved) changes nothing. An export whose latest gift is
   older than the last one warns and changes nothing. The very first load only saves a baseline. Gifts dated more
   than a month ahead are left out of the sync and counted in a warning.
2. **Gift after contact.** A donor in any column between To contact and Donated moves to Donated when the export has a
   new gift (an ID not in the previous export, not already used) dated after the contact that started this round of
   asking. Only one-time gifts, grants and sponsorships move a card; an event ticket or unknown kind goes to review;
   recurring monthly charges and in-kind gifts never move anyone. A gift on the same day as the contact goes to
   review. The record has `source: "export"`, the gift ID and amount, and can be undone.
3. **Contact made in Raiser's Edge.** A phone call, meeting or warehouse tour newer than the last export moves a donor
   from To contact to Contacted (`source: "crm"`), unless staff logged an activity for that donor within 3 days.
   Never for a donor already further along.
4. **Holds.** A donor on the board who is no longer in the export is held as `missing` (history kept); a donor now
   marked do not solicit is held. Holds are recomputed on every load. A blank do-not-solicit cell is reviewed, not
   counted as "now marked".
5. **Summary.** `changes.sentences`, for example "3 donors you contacted gave $1,750 since the last file and moved to
   Donated." Also new donors, gave on their own, failed cards working again, thank-first gifts now thanked.
   `needsReview` items stay until `POST /review/dismiss`, and each is raised once.

The board stage is never stored: it is folded from the activity log in the order written, so an undo always wins.
If no file sets `asOf`, or the screen sends the default, the lists are scored as of the export's latest gift date
(send `asOfLocked: true` to keep an earlier date). The activities export for Raiser's Edge holds only what staff
did: re-sync's own records and undone moves are left out.

To try it: start the back end, load the sample, move a few cards to Contacted or Responded, then call
`GET /sample/next-week` (or run `python run.py next-week` and load the files from `out/next-week`). The first three
donors you moved get a new gift and move to Donated by themselves.

## Layout

| Folder | What |
|---|---|
| `data/files.py` | Reads CSV and Excel. Files are recognised by their columns. Only allow-listed columns are kept; ZIP codes are dropped. Macros are never run. Files named `ANSWER_KEY` are never opened. |
| `data/exports.py` | The three export files. The file for Claude is built from a fixed column list and refuses to build if a donor name is found in it. |
| `data/claude_codes.py` | The random codes for the de-identified file, kept in `backend/claude-codes.json` on the laptop so a donor has the same code every week. |
| `data/activity_log.py` | The activity log, kept in one file on the laptop. Append-only; `stage_by_donor` folds it into the board. |
| `data/resync.py` | Re-sync on each new export (above), and `backend/last-load.json`. |
| `data/next_week.py` | The invented "next week's export" for the demo and the tests. |
| `logic/two_value.py` | **The two-value formula in `docs/plan.md`.** Likelihood (Giving habit, Timing, Connection) and Size (Past giving, Capacity), every item scored 0 to 100, blanks left out of the average. Priority = Likelihood x Size / 100. |
| `logic/formula.py` | The three lists, who is left out, reasons, next step, chance of giving by Likelihood band, likely gift, suggested ask, tracking counts. |
| `logic/models.py` | The prediction models (below). |
| `logic/engine.py` | One function, `analyze`, that does all of it. |
| `api/app.py` | The three calls above. |
| `run.py` | `serve`, or `run <folder>`. |

## What Python adds: prediction models

1. **Chance of a gift in the next 60 days**, per donor: gradient boosting, calibrated so "30%" means about 30 in 100.
2. **A likely gift range** for those 60 days (low, likely, high): quantile regression.
3. **"Still active"**: the chance a donor has not stopped giving for good, from a donor-lifetime model (BG/NBD).
4. **A back-test, every time.** The model is trained only on what was known before the same date last year, then checked against what donors actually did.

The model is **learned from whatever export is loaded**, on the laptop, in about ten seconds. Nothing
trained on the invented sample ships with the tool. It never uses names, ZIP codes, age, income, or
anything about a person other than their giving.

### How well it works, honestly (invented sample, tested on December 11, 2025)

| Check | Result |
|---|---|
| Of the model's top 20, how many gave within 60 days | 19 (25% of all donors gave) |
| The same for a simple rule, "most recent donors first" | 4 |
| How often the actual gift fell inside the predicted range | 58% (the range is built to catch about half) |
| **With monthly donors left out:** of the model's top 20, how many gave | **3 (20% of those donors gave)** |

Read the last row carefully. The model is very good at knowing monthly donors will give next month, which
staff already know. For one-off donors on this sample it is **no better than chance**. So the formula's
ranking stays the main list and the model is an extra view, labelled as a model. The sample is invented;
real history may hold more signal, and the back-test will say so each time it runs.

## Putting it on a server later

`api/app.py` is a standard FastAPI app, so nothing in the code assumes a laptop. Before hosting it:
**add a login** (today the only protection is that it listens on `127.0.0.1`, and the answers contain
donor names), serve it over HTTPS, and change `allow_origins` in `api/app.py` to the screen's real address.

## Tests

    .venv/Scripts/python -m pip install pytest httpx
    .venv/Scripts/python -m pytest -q

Tests run on the sample files: reading, the two-value formula (ranges, blanks, weights, priority),
do-not-solicit, chance of giving, the models' sanity and repeatability, Excel, the answer keys, and the service's limits.
`test_resync.py` covers re-sync with the next-week file. `conftest.py` points the activity log, `last-load.json` and
the code key at a temporary folder for every test, so tests never touch the real files in `backend/`.

## What differs from the TypeScript in `src/lib/logic`

The TypeScript is the earlier formula (size x risk x boosts). It still runs in the browser when this back end
is not running, so the tool always shows a list. The two-value formula exists only here.

One choice to check with Tyler: donors with no reason to contact now (they already gave this year, and are
not new and have no failed card) are scored but not listed, as before. Without that, people who gave last
week would top a call list.
