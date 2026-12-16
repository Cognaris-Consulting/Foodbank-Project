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

### As one double-click app

`app_main.py` runs the back end and the built screen together in one window, at one address
(the back end serves the page itself). Build it with `sh packaging/build-app.sh` (Windows:
`packaging\build-app.bat`, untested). See `docs/desktop-app.md` for where the app keeps its data
and what is still unverified. From the source folder, after `npm run build:app`:
`.venv/bin/python app_main.py --browser` (or `--no-window`).

## The calls the screen can make

All answers are JSON. Field names are the ones in `src/types/index.ts`.

| Call | Send | Get back |
|---|---|---|
| `GET /health` | nothing | `{ ok: true, engine, version }`. Use it to check the back end is running. |
| `GET /sample` | optional `?model=false` to skip the models | `EngineResult` for the invented sample files |
| `POST /analyze` | form data: `files` (one or more CSV, `.xlsx` or `.xlsm`; up to 12 files of 20 MB; the screen sends an old-format `.xls` workbook as one CSV per sheet, named `<file> (<sheet>)`, because this back end cannot open `.xls`), optional `settings` (JSON text of any `Settings` fields), optional `model` (`true`/`false`) | `EngineResult` |

| `POST /rank` | JSON of any `Settings` fields, for example `{"weights": {"timing": 60}}` | `EngineResult` for the files loaded last, without `data`. **Use this when a slider moves, and after the activity log changes:** the models are kept and not retrained, and the board's log is used as contact history |
| `GET /donor/{id}` | nothing | `{ constituent_id, row, thankFirst }`: one donor's whole ranked row (with `facts`, `factors`, every category item and the chance sentences), for an opened card |
| `GET /column-map`, `PUT /column-map` | PUT: `{ signature, mapping: { field: heading } }`, the signature from `needsColumns` | `{ columnMaps }`. The saved answers to "which column is which?"; the next `/analyze` uses them. 400 with a plain `detail` if the answer cannot be used |
| `GET /state` | nothing | What a refreshed page needs: `loaded`, `source`, the files as read (`data`), the latest `result`, `activities` and `labels`. The files are held in memory only, so a restart of the back end forgets them; the log and labels are on disk |
| `GET /labels`, `PUT /labels` | `{ all: [label...], byDonor: { donor ID: [label...] } }` | The saved labels. Staff make these up; they never change the ranking |
| `GET /export/this-week?format=csv` or `xlsx` | nothing; uses the files loaded last | This week's list, with names, as a download |
| `GET /export/activities?format=csv` or `xlsx` | nothing | Every logged activity, with names, for staff to upload to Raiser's Edge |
| `GET /export/for-claude` | optional `?detail=deidentified` | The file for Claude: CSV, never names. By default it has the donor ID and the real values. With `detail=deidentified` it has a random code and bands. The header `X-Has-Names` says `no` |
| `GET /activities` | nothing | `{ activities: [...] }`. With files loaded, each has `givenSinceContact`, which fills the Donated column |
| `POST /activities` | JSON `{ constituent_id, date, step, channel?, result?, notes?, follow_up_on? }`. `result` is `no_answer`, `left_voicemail`, `spoke` or `promised` (the donor said they will give; `follow_up_on` YYYY-MM-DD says when to check, default 30 days later) | The saved activity, with its `id` |
| `PUT /activities` | JSON list: the screen's whole log | `{ saved: n }`. The screen sends this after every change, so an Undo on screen is an undo here too |
| `DELETE /activities` | nothing | `{ cleared: n }`, for a "Clear saved activity" button |

`/rank` and the exports answer `409` until files or the sample have been loaded. Loading takes about ten seconds
with the models (show a loading state); send `model=false` to skip them and answer at once.

`EngineResult` (see `src/types/index.ts`):

- `lists`: `CallLists` with `thankFirst`, `thisWeek`, `forDirector`, `gaveThisYear`, `all` and `leftOut`. `gaveThisYear` holds donors who have already given this fiscal year and have had a rest (`restDaysAfterGift`, 30 days by default): they are still possible donors, for a second gift or a monthly gift. Each donor is a `RankedDonor` with `priority`, `likelihood`, `size`, `categories` (the five category scores and every item behind them), `chance`, `likelyGift`, `expectedValue`, `reason`, `nextStep`, and `model` (see below).
- Send `settings` with `weights` to move the sliders, for example `{"weights": {"timing": 60, "capacity": 0}}`. Any weight left out keeps its default.
- Short rows: in `lists.all`, `lists.forDirector` and `lists.gaveThisYear` each row has `detailOmitted: true` and no `facts`, `factors`, category `items` or chance sentences (`chance` keeps `percent`, `lowPercent`, `highPercent`, `similarCount`, `gaveCount`, `inWords`, `group`). Ask `GET /donor/{id}` for the rest. `lists.thisWeek` and `lists.thankFirst` rows are whole. This keeps a 20,000-donor answer small.
- `everyoneElse`: the donors with a reason to contact who were left off only for the quiet period (short rows). `lists.all` plus `everyoneElse` is everyone; the board uses it for cards that have moved past the first column. (The old `everyone`, which repeated `lists.all`, is no longer sent.)
- `data`: the files as read (from `/analyze`, `/sample` and `/state` only). `needsColumns`: tables whose columns must be chosen. `keptEarlierFiles`: true when a file failed its check and the files loaded before are still in use.
- `tracking`: `TrackingCount[]`, for example "5 of 23 meetings were followed by a gift within 60 days".
- `modelReport`: how the prediction models did when tested against the same date last year. Show it on screen.
- `files`, `warnings`, `latestGiftDate`: what was read, and plain sentences to show if something was wrong with a file.

Requests are handled one at a time, and loading the same files again reuses the trained models, so a page that asks twice is safe.

Errors come back as `{ "detail": "plain sentence" }` with status 400, 413 or 500. File contents are never echoed.

From the screen, use the helpers already in `src/lib/data/engine.ts`: `engineIsRunning()`, `engineSample()`,
`engineAnalyze(files, settings)`, `engineRerank(settings)`, `engineExportUrl(kind, format, detail)`, `engineActivities()`, `engineLogActivity(activity)`
and `engineClearActivities()`. Each returns `null` if the back end is not running.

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

## Layout

| Folder | What |
|---|---|
| `data/files.py` | Reads CSV and Excel. Files are recognised by their columns. Only allow-listed columns are kept; ZIP codes are dropped. Macros are never run. Files named `ANSWER_KEY` are never opened. |
| `data/exports.py` | The three export files. The file for Claude is built from a fixed column list and refuses to build if a donor name is found in it. |
| `data/claude_codes.py` | The random codes for the de-identified file, kept in `backend/claude-codes.json` on the laptop so a donor has the same code every week. |
| `data/activity_log.py` | The activity log, kept in one file on the laptop. |
| `data/gifts_seen.py` | Which gift keys each real import has seen, and when (for "new gifts since the last import"). |
| `logic/outreach.py` | The suggested next step (its rules table), talking points and promises. |
| `logic/new_gifts.py` | New gifts since the last import, largest first, with the CEO's thank-you flag. |
| `logic/two_value.py` | **The two-value formula in `docs/plan.md`.** Likelihood (Giving habit, Timing, Connection) and Size (Past giving, Capacity), every item scored 0 to 100, blanks left out of the average. Priority = Likelihood x Size / 100. |
| `logic/formula.py` | The three lists, who is left out, reasons, next step, chance of giving by Likelihood band, likely gift, suggested ask, tracking counts. |
| `logic/models.py` | The prediction models (below). |
| `logic/engine.py` | One function, `analyze`, that does all of it. |
| `api/app.py` | The three calls above. |
| `run.py` | `serve`, or `run <folder>`. |

## What Python adds: prediction models

1. **Chance of a gift in the next 60 days**, per donor: gradient boosting, calibrated so "30%" means about 30 in 100.
2. **A likely gift range** for those 60 days (low, likely, high): quantile regression.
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

## What differs from the TypeScript in `src/lib/logic`

The TypeScript is the earlier formula (size x risk x boosts). It still runs in the browser when this back end
is not running, so the tool always shows a list. The two-value formula exists only here.

One choice to check with Tyler: donors with no reason to contact now (they already gave this year, and are
not new and have no failed card) are scored but not listed, as before. Without that, people who gave last
week would top a call list.
