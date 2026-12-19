# Plan: Donors to call

> **A working document from the build day, kept as a record.** It is behind the finished tool in places (for example, it describes a re-sync feature that was not merged, and an earlier ranking formula). The current description is the main `README.md`.

This is the team's plan, copied from the whiteboard so every Claude session can read it.
Whiteboard (the visual version): https://claude.ai/artifact/PXfez2Dor6dLPK5vfjQtMK

Problem 2 from the event: "Knowing which donors to call next". Brief: https://github.com/Houston-Claude-Community/impact-labs-december-2026/blob/main/problems/2-donors-to-call.md

Submissions close at 3:30 PM.

## The job

The Montgomery County Food Bank's development team needs to know which donors to contact next, and to keep track of what happened when they did.

- **Who it is for:** the Director of Development and four or five team members. They call, email or send a card.
- **What they get:** the top 10 donors to act on right now, then the rest of this week's list, each with a one-line reason and a next step.
- **What the CEO asked for:** "I want something that will drive action." A list he can act on, not a dashboard to dig through.

## The tool is one screen

The pipeline is the whole tool. One page, laid out like a sales pipeline board.

- **Columns, left to right:** To contact, Contacted, Responded, Donated, Thanked. (Changed by Talal, 1:20: "+ Add step" is gone. Staff customise with their own **labels** on donors instead, such as "Board contact", which they can filter by. Labels never change the ranking.)
- **Thanked:** a Donated card moves there when staff log a thank-you or press "Mark as thanked".
- **A refresh loses nothing:** the back end keeps the files loaded last (until it is restarted), and the activity log and labels are saved on the laptop.
- **Contacted covers every channel.** A tag on the card says how: Called, Emailed or Mailed (card or letter). Columns are stages, not channels, so a donor who was emailed and then called still sits in one place, with both shown in their history.
- **Each column header:** the step name and a count.
- **Each card:** donor name and ID, yearly value, chance of giving, a status line ("Called 2 days ago, no answer"), and a next-step tag ("Next: call").
- **Foot of each column:** two totals, yearly value and expected value (yearly value × chance of giving); under Donated, the amount given since contact.
- **To contact is ranked** by the formula below. A line marks the top 10.
- **Moving a card:** drag it to the next column, or use a button. Every move is logged as an activity with the date.
- **Donated** fills in by itself when the next export shows a gift after the contact. See "Re-sync" below.
- **A filter** switches between three lists: This week, Thank first, For the Director.
- **Bottom bar:** "Drop Excel or CSV here" on the left; **Settings** and **Export** buttons on the right.

What opens from the screen:

- **Click a card:** log what happened. Buttons: Called (no answer, left voicemail, spoke), Emailed, Mailed a card or letter. A notes box. A suggested next step ("emailed, so call next").
- **Settings:** the formula sliders, and the list of steps.
- **Export:** the three files below.

## Where personal information goes

The tool is a plain program that runs on a staff laptop: a Python back end and a web page, both on that one machine. **Claude built it. Claude is not a step in it.** Nothing leaves the laptop.

The CEO on names inside a local tool: "if it's local, all day, every day."

| Way out | Has names? | For |
|---|---|---|
| On screen | Yes | Staff working the list |
| Excel for Raiser's Edge (every activity) | Yes | Staff upload it with their Omatic add-on |
| This week's list (Excel) | Yes | Staff |
| File for Claude | **No** | Staff who want Claude to draft cards or a weekly summary |

Rules for builders:

- The file for Claude is built from a fixed list of allowed columns. Never names, addresses, contact details or ZIP. By default it keeps the donor ID and the real scores, amounts and dates, because the food bank's rule is "work on donor IDs and giving patterns" (changed from codes and bands at Talal's request, 12:20). A stricter form with a random code and banded amounts is one option away, if the food bank's final rules need it.
- Add a test that fails if a name or address reaches the file for Claude.
- **We build on invented data only.** No real export goes in this repo or on a laptop running Claude Code.
- The food bank's rule for anything that goes to Claude: "Donor names, addresses and contact details" stay out; "Work on donor IDs and giving patterns."

## The formula: two values

The food bank wants to know two things about each donor: will they give, and how much. So the formula produces two values, **Likelihood** and **Size**. Each is built from categories, and every item in a category is scored 0 to 100.

- **A blank means unknown.** It is left out of the average. It never counts as zero.
- **Every weight and every score band is a setting** staff can change. The numbers below are starting guesses until the food bank says which signals they trust.
- **"Similar donors"** means people are compared with people, and organizations with organizations.
- **Past giving is scored in dollars.** Each past-giving item (typical gift, largest gift, given in a usual year) is a dollar figure on a ratio scale: $25 or less is 0, $50,000 or more is 100, and each doubling adds about 9 points ($100 = 18, $1,000 = 49, $10,000 = 79). Place among similar donors is shown in the note but does not set the score, because it reads the same for a $1,200-a-year donor and a $36,000-a-year one. Back-tested on the sample against the gifts that followed five past dates: this order found more dollars than place did in the top 100 on four of the five (level on the fifth) and in the top 50 on four of the five. In the top 20 it found more dollars on three of the five, with up to three fewer donors who gave. The sample is invented, so this shows the direction, not a promise.
- **On screen the two values are called "Chance to give" and "Gift size"**, and the result "Score". The field names in the code stay `likelihood`, `size` and `priority`.
- **Facts per donor.** Every listed donor carries about 20 plain facts (gifts on record, last gift, usual time between gifts, last contact and so on), worked out from the loaded files. Nothing new is collected, and no name, address, phone or email is in them.
- **Capacity with few signs known.** A person has five possible capacity signs. When only some are known, the Capacity bar is pulled toward the middle by that share (one "yes" of five reads 60, one "no" reads 40) and is labelled "1 of 5 signs known". Size is still worked out from the known signs, weighted by how much is known.
- This replaces the earlier "size × risk × boosts" formula. The risk situations are now the Timing category.

### Value 1: Likelihood (will they give?)

| Category | Item | From | 100 when | Low end |
|---|---|---|---|---|
| **Giving habit** (weight 40%) | How recently they gave | Gift ledger | Gave in the last 12 months | 0: last gift over 3 years ago |
| | How often | Gift ledger | Monthly donor, or 4+ gifts a year | 20: one gift ever |
| | Years in a row | Gift ledger (not the `gave_fy` columns) | 3+ fiscal years running | 0: no two years in a row |
| | Giving up or down | Gift ledger | Last year above the two before | 0: last year well below |
| **Timing** (weight 35%) | Usual giving month is this month or next | Gift ledger | Yes | 0: their month just passed |
| | Gave last year, nothing yet this year | Gift ledger | Yes, and their month is near | 0: already gave this year |
| | Monthly card failed | `monthly_status`, checked against the ledger | Failed in the last 90 days | Blank: no monthly gift |
| | First gift this season | Gift ledger | Yes, in the last 90 days | Blank: not a new donor |
| **Connection** (weight 25%) | Warehouse tour | Contact log | Toured in the last 12 months | 0: never |
| | Volunteering | `volunteer_hours_last_12_mo` | 12+ hours | 0: none |
| | Events attended | `events_attended` | 2+ events | 0: none |
| | A good recent conversation | Contact log outcome | "Will give at year end", "Asked for a tour" | 0: no contact or no answer |
| | Sponsored, or ran a food drive | Gift ledger | Yes, in the last 2 years | 0: no |

### Value 2: Size (how much?)

| Category | Item | From | 100 when | Low end |
|---|---|---|---|---|
| **Past giving** (weight 60%) | Typical gift (median one-time gift) | Gift ledger | $50,000 or more (see below) | 0: $25 or less |
| | Largest gift | Gift ledger | $50,000 or more (see below) | 0: $25 or less |
| | Yearly total | Gift ledger | $50,000 or more (see below) | 0: $25 or less |
| **Capacity** (weight 40%) | Gave by stock, donor-advised fund or workplace giving | `payment_method` | Has done so | 0: never |
| | Home value | Capacity file | `2m_plus` | 0: `under_200k` |
| | Other properties owned | Capacity file | 3 or more | 0: just the home |
| | Large land | Capacity file | `yes` | 0: `no` |
| | Years in the home | Capacity file | `20_plus` | 0: `under_3` |
| | Foundation assets and grants paid (foundations only) | Capacity file | Top band | 0: bottom band |
| | ZIP median household income. **Off by default (weight 0).** Can only raise a score, never lower it, and is used only when there is no home value | Public Census table by ZIP | Top band | Blank |

Between the two ends, score by bands in even steps.

Today, only "gave by stock, donor-advised fund or workplace giving" is real in Capacity. The rest comes from the invented capacity file.

### How they combine

| Step | Rule |
|---|---|
| Category score | Average of its items that have data |
| Likelihood, Size | Weighted average of their categories. The weights are sliders |
| Priority (the rank) | Likelihood × Size ÷ 100 |
| Chance on the card | The share of similar donors who, a year ago, gave in the following 12 months (see Chance of giving). Always show the count behind it |
| Likely gift on the card | Median of their past one-time gifts. Suggested ask: that, up to 1.5 times it |
| Expected value | Chance × likely gift |

Average inside a value so missing data does not punish a donor. Multiply the two values so that a donor needs both: a wealthy donor who never gives should not rank beside a loyal one.

A staff rating is **not** an item: staff would have to remember to fill it in. If a real export already carries a rating column, the tool may read it; it never asks for one.

Other properties: find the donor's home in the appraisal file by address, read that parcel's owner ID, and count the parcels with the same ID. No name matching. Renters are fine: home value is the value of the address.

### The capacity file (optional)

Factors 4 to 7 arrive in a separate CSV, one row per donor, keyed by `constituent_id`. Back end 1 ships an invented one for the demo. A blank cell means unknown and adds nothing.

| Column | Allowed values |
|---|---|
| `constituent_id` | The donor ID |
| `home_value_band` | `under_200k`, `200k_400k`, `400k_700k`, `700k_1m`, `1m_2m`, `2m_plus`, blank |
| `years_in_home_band` | `under_3`, `3_9`, `10_19`, `20_plus`, blank |
| `property_count` | Whole number, 1 or more (includes the home), blank |
| `large_land` | `yes`, `no`, blank (10 acres or more) |
| `match_confidence` | `high`, `medium`, `low`, blank. Ignore the four columns above unless `high` or `medium` |
| `foundation_assets_band` | `under_1m`, `1m_10m`, `10m_100m`, `100m_plus`, blank |
| `foundation_grants_band` | `under_50k`, `50k_250k`, `250k_1m`, `1m_plus`, blank |
| `capacity_file_date` | `YYYY-MM-DD`, the date the file was built |

### Never used in the score

- Income or job status. No lawful public source exists for one person's income or employment.
- Political donation records and the voter file. The law limits using them to ask for money.
- Age, disability, race, ethnicity or religion, or anything that stands in for them (including the over-65 and disability flags in the appraisal file).
- ZIP income is the one exception above: off by default, and only the food bank turns it on. It can stand in for race in this area, and it says little about one donor. Nothing else from `docs/county-data/` is read by the app.
- LinkedIn, people-search sites, or any online lookup that sends a donor's name or address off the laptop.

### Chance of giving

The food bank wants more than a rank: they want the chance a donor will give. The tool works it out from the food bank's own history, with no model and no outside data.

- **How (changed December 2026):** look one year back from today. Find donors who were in the same position on that date, and count how many gave in the following 12 months. That share is the chance. The window never shrinks through the year (the old "by June 30" did).
- **Position means:** fixed facts about giving that the sliders do not change: gave this fiscal year, last fiscal year or earlier, or a first gift in the last 90 days; monthly or not; years of giving; one gift or several; usual month ahead or past. If a group has fewer than 50 donors it is widened one fact at a time. Under 100 donors the figure comes with a range ("likely between 55% and 78%").
- **A donor who had not given by the look-back date** is compared only with donors who were in their first year of giving on that date. If there are fewer than 50 of those, no figure is shown.
- **History needed:** at least one full year of gifts before the look-back date. The text says how much history the figure rests on ("It rests on 1.9 years of gifts before that date"). The sample has enough.
- **On the card:** "About 2 in 3 similar donors gave in the following 12 months (46 of 68)". Always show the count.
- **Column foot:** show two totals, like a sales pipeline: yearly value, and expected value (yearly value × chance).
- **It is not the same as priority.** A donor certain to give anyway does not need the call most. Show the chance beside the rank; do not replace the rank with it.
- **Say it plainly in the README:** it is what similar donors did last year, not a prediction about one person.

### Three lists

| List | Who is on it |
|---|---|
| Thank first | A gift of $100 or more, or any in-kind gift, not thanked after 5 days and received in the last 90 days (a setting, `thankWithinDays`), newest first. Older unthanked gifts are counted in a warning, not listed. Pledges and recurring-gift schedule rows are never listed. Not scored; shown first |
| This week | People, plus a few slots for businesses and faith groups, and 2 reserved slots for new donors |
| For the Director | Donors assigned to the Director of Development, and all foundations |
| Gave this year (added by Talal, 12:50) | Donors who gave earlier this fiscal year and have had six months' rest. The tab shows only when someone is on it, so it is empty from July to December |

**Six months' rest after a gift (Talal, 1:35).** A donor who has given is not asked again for six months, on any list. A failed monthly card (a fix) and a first gift (a welcome) still show, with no suggested ask. A card in Donated or Thanked leaves that column by itself six months after the gift, and staff can put it back sooner with one button.

**Who can be listed.** Everyone who has ever given a dollar gift and is not do-not-solicit, not reached in the quiet period and not resting. Donors who last gave more than two fiscal years ago are listed too, low down, because Likelihood scores them low. From then on the donor is ranked like anyone else, and earlier contacts and gifts no longer pull the card back to Donated.

### Rules the formula follows

- Leave out "do not solicit" donors.
- Leave out anyone contacted in the quiet period: 30 days after a call, meeting or tour that reached them, or an email or letter; 7 days (`shortQuietDays`) after a try that did not reach them (no answer, voicemail). The board's own activity log counts as contact history, so a call logged today takes the donor off To contact at once.
- Pledges and write-offs are promises, not money: never counted as giving. A refund is taken off the donor's giving and is never a gift.
- "Gave last year, not yet this year" mostly means "due now": in the sample most of them last gave in November or December. The reason line says "Year-end giver, nothing yet this year".
- The status columns can disagree with the gift records. Check the gifts, and say "check status" when they disagree.
- In-kind gifts have no dollar amount: they count as engagement, not value.
- Suggested action: call if a phone is on file, else email, else card.
- "Today" is the computer's date. A fixed "as of" date in the settings shows the list as of that day (tests use one).

### Tracking

For each contact type, show how many contacts were followed by a gift within 60 days, as a count ("5 of 23 meetings"), beside the same donors a year earlier. It is a tracked count, not proof the contact caused the gift.

## Re-sync: what happens each time a new export is loaded

### What it is for

Each Raiser's Edge export is a full snapshot, so the board has to catch up with it. If a donor was left on Responded and then gave $250, the next export shows the gift and the card moves to Donated by itself, with the dollars on the card.

### The rules

| What the new export shows | What the tool does | What is recorded |
|---|---|---|
| A new one-time gift, grant or sponsorship, dated after the contact that started this round of asking, for a donor in Contacted, Responded or a custom middle step | Moves the card to Donated | Activity with `source: "export"`, gift ID and amount. Can be undone |
| A gift dated the same day as that contact, or an event or other kind of gift | Nothing moves | Review item |
| A recurring charge, an in-kind gift, a $0 gift or a gift with no ID | Nothing | Nothing |
| A phone call, meeting or warehouse tour in Raiser's Edge, newer than the last export, for a donor still in To contact, with no staff entry within 3 days | Moves the card to Contacted | Activity with `source: "crm"` |
| A donor gone from the export, or newly do not solicit | Holds the card off the board, history kept | Review item and summary count. A blank do-not-solicit cell is reviewed only |
| A gift that moved someone is gone or $0 | Never reversed by itself | Review item |
| New donors, new names on the call list, gave on their own, failed card working again, thank-first gift thanked | Counts them | Summary only. A fixed card for a donor in progress goes to review |

The very first load only saves a baseline: nobody is moved.

### What is kept on the laptop

The activity log, and `backend/last-load.json`: donor IDs, gift IDs, dates, counts and open review items. Never names, contact details, scores or the files. Both are git-ignored. The board's column is never stored; it is worked out from the log each time.

### What the screen gets

**Answer shape (December 2026).** `/analyze` and `/sample` send `data` (the files as read) and the lists; `/rank` sends the lists only. `lists.thisWeek` and `lists.thankFirst` carry whole rows; `lists.all`, `lists.forDirector` and `lists.gaveThisYear` carry short rows (`detailOmitted: true`: no `facts`, no `factors`, no category items, chance figure without its sentences). `everyoneElse` holds only the donors left off for the quiet period. `GET /donor/{id}` gives one donor's whole row when a card is opened. `needsColumns` asks which column is which; `PUT /column-map {signature, mapping}` saves the answer and `GET /column-map` lists them. A file that fails its check never replaces files already loaded (`keptEarlierFiles: true`).

The re-sync design below is older and not on this branch:

`/analyze`, `/sample` and `/sample/next-week` return `changes` (`sentences`, `movedToDonated`, `donatedTotal`, `droppedOff`, `needsReview` and counts), `steps` and `offList` (cards on no list, each with a `hold`). Every ranked row has `stage` and `givenSinceContact`. Other routes: `POST /activities/{id}/undo`, `POST /review/dismiss` with `{ key }`, and `POST /reset-sync`, which forgets the last export and keeps the log. Types are in `src/types/index.ts`.

### Safety

- Same file twice (even renamed): "Nothing changed." Nothing written.
- Older file: a warning; nobody moved, nothing saved.
- A load missing the donor, gift or contact file: read-only.
- Undo puts the card back, and that gift never moves the donor again.
- The Raiser's Edge activities export holds only staff entries, without undone moves.

### How to try it

From `backend/`: `python run.py serve`. Load the sample (`GET /sample`), move a few cards to Contacted or Responded, then call `GET http://127.0.0.1:8000/sample/next-week`. The first three donors moved give and go to Donated. Or run `python run.py next-week` and load the files from `out/next-week`. The data is invented.

### Not built yet

- The screen does not show the sentences, the review count, Undo or held cards yet.
- Refunds are not reversed automatically.
- Pledges are not matched, and donors merged in Raiser's Edge are not followed.
- One user and one last load.
- A Raiser's Edge contact for a donor already past To contact is not recorded.

Status: built and tested on branch `backend-data-api/resync`, pull request #30. Not on `main` yet: it is being brought up to date with the board wiring that landed after it. The screen does not show it yet.

## Card help: next step, talking points, promises, new gifts (back end built December 16, 2026)

Tyler asked for these four ("suggest next step, talking points on the card, and one click logging"; "reminders for promises"; new gifts overnight "at the top for the ceo"). The back end does all four and has tests (`backend/test_features.py`). The screen does not show them yet.

### Suggested next step

Every listed donor carries `nextStepDetail: {action, text, why}`; action is call, email, card or wait. It is worked out from the export's contacts plus the board's log, counting only the tries since the donor was last reached or last gave. The rules are one table in `backend/logic/outreach.py` (`NEXT_STEP_RULES`), first match wins:

| Situation | Next step |
|---|---|
| Said they would give, date not come | Wait until the date |
| Said they would give, date has come, no gift | Call (or email, or a card) |
| Two calls and two emails or letters unanswered | A card |
| Two emails or letters, no reply | Call; a card if there is no phone (the CEO: "If I've been emailing, the next step is a call") |
| Two unanswered calls | Email |
| One unanswered call or voicemail | Call again, from 3 days after it |
| One email, no reply | Call |
| Reached, no gift | Wait 30 days, then a follow-up call (or a card) |
| Nothing tried | Call if there is a phone and calling is allowed, else email, else a card |

Do not call, do not email and do not mail are respected; with no allowed way the step is "wait". A thank-you call is not a try. The old `nextStep` (call, email or card) still comes, now matching the suggestion.

### Talking points

`talkingPoints`: up to three short sentences, from the loaded files and the log only: an open promise or the last conversation, a first gift or the giving pattern ("Gave $500 each December for three years"), a connection (warehouse tour, volunteering, events), how they give (monthly, by check, a donor-advised fund). Never padded. Staff notes, home value and other capacity signs are never used.

### Promises

The log accepts the result `promised`, with an optional `follow_up_on` date (default: 30 days after the contact). The export's "will give at year end" is a promise due December 15 of that year. Until the date the donor is off To contact and on `lists.waiting`; from the date, with no money gift on or after the day of the promise, they are first on To contact with "Said on <date> they would give; no gift yet" and `promiseDue: true`, quiet period or not. A gift the same day as the promise counts as the promise kept. A promise more than 180 days past its date is dropped. Do not solicit still wins.

### New gifts since the last import

Each load of real export files notes every money gift's key (gift ID, or donor ID + date + amount) and the day it was first seen, in `gifts-seen.json` in the tool's data folder. Nothing else is kept; the sample never touches it. The first load is the baseline: only gifts from the 7 days before it are new. Later, a gift is new if first seen at that load and dated no more than 60 days before it. A new gift stays listed until thanked (the export marks it acknowledged, or the board logs a Thanked step on or after the gift date); gifts from the latest load stay even once thanked, marked. Pledges, write-offs, refunds and in-kind gifts are never new gifts. The CEO's flag uses the Settings value "big gift" (default $1,000).

### What the screen gets (new fields)

On every ranked row (short rows too): `nextStepDetail`, `talkingPoints`, `promiseDue`, `promisedOn`, `followUpOn`. A row listed only because of a promise has `situation: "promised"`. In `lists`: `waiting` and `leftOut.waitingOnPromise`. At the top of `/analyze`, `/rank` and `/state.result`: `newGifts`, `newGiftsSummary` and `newGiftDonors` (one row per donor for a Donated card). Exact shapes are in `backend/logic/new_gifts.py`.

## Who builds what

**The back end is built in Python** (Tyler, noon). The screen stays Next.js. Both run on the same laptop.

- **Python lives in `backend/`.** It reads the dropped files, runs the formula, keeps the activity log and writes the export files.
- **The screen talks to Python over a local address** (`http://127.0.0.1:8000`). The Python program must listen on `127.0.0.1` only, never `0.0.0.0`, so no other machine can reach it. That is what keeps "nothing leaves the laptop" true.
- **Back end 1 writes the list of calls** the screen can make in `backend/README.md` and lands it first, the way the shared types landed first. Keep the same field names as `src/types/index.ts` so the front end's work so far still fits.
- **The TypeScript code in `src/lib/data/` and `src/lib/logic/` is the working reference.** It is tested and it runs. Port it to Python piece by piece; do not redesign it on the way. Leave it in place until the Python version passes the same checks, so `main` always has a formula that works.
- **Tests:** `pytest` in `backend/`. `npm run build` and `npm test` still have to pass for the screen.
- **To run:** two commands, one for Python and one for the screen. Put both in the README.

| Role | Builds |
|---|---|
| Orchestrator | This plan, merging, questions to the food bank |
| Front end | The one-screen pipeline board, card pop-up, Settings, Export menu, drop area. Builds on placeholder data shaped like `src/types/` until the Python calls land |
| Back end 1 (data) | In Python, `backend/data/` and `backend/api/`: reading the files (CSV and Excel), the column allow-list, the calls the screen makes, the invented capacity file, the three export files |
| Back end 2 (logic) | In Python, `backend/logic/`: the two-value formula, chance of giving, reasons, next step, the three lists, tracking counts, with tests |
| Flex + video | Testing on the sample files, the README from the event's template, the 90-second demo video |

Sample data is in `data/` (the four `p2_` files); Python reads them from there for the "load sample" button. Leave the `ANSWER_KEY` files alone.

## Today

| Time | What |
|---|---|
| 11:15 | Start. Back end 1 lands the shared types first so everyone builds against the same shapes |
| 1:00 | Checkpoint 1: sample files in, ranked To contact column with reasons, cards move between columns, one export works |
| 2:15 | Checkpoint 2: sliders, the three lists, activity log, all exports |
| 2:30 | Feature freeze. Bug fixes only |
| 2:40 | Record the demo video |
| 3:00 | README finished: what it does, who it is for, what is real and what is faked |
| 3:15 | Repo public, submit. Deadline 3:30 |

**The switch to Python at noon puts checkpoint 1 at risk.** If the Python back end cannot serve a ranked list by 1:30, demo on the TypeScript formula already on `main` and say so in the README.

If we fall behind, cut in this order:

1. The file for Claude
2. Drag and drop (use buttons)
3. Excel input (ask for CSV instead)
4. "+ Add step"
5. Capacity file upload (keep the built-in invented one)
6. Tracking counts
7. Separate organization factors
8. Chance of giving (keep the rank)

## Open questions for the food bank

- Which signals do you trust most?
- What does a real Raiser's Edge export look like? Nobody in the room has exported one.
- What columns does the Omatic upload need?
- Does a sheet that staff upload themselves fit the "nothing writes back into Raiser's Edge" limit?
- Do you already have wealth ratings in Raiser's Edge?
- May we use the food bank's logo and colours on the tool?
- Who maintains it after today?

## How it is judged

Impact, Works, Scale, Innovation, equal weight. "A plain thing that works beats a polished thing that doesn't."
