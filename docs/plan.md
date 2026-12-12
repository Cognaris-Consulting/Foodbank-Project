# Plan: Donors to call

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

- **Columns, left to right:** To call, Called, Responded, Donated, and "+ Add step" so staff can add their own steps.
- **Each column header:** the step name and a count.
- **Each card:** donor name and ID, yearly value, a status line ("Called 2 days ago, no answer"), and a next-step tag ("Next: call").
- **Foot of each column:** a total. Yearly value at stake; under Donated, the amount given since contact.
- **To call is ranked** by the formula below. A line marks the top 10.
- **Moving a card:** drag it to the next column, or use a button. Every move is logged as an activity with the date.
- **Donated** fills in by itself when the next export shows a gift after the contact.
- **A filter** switches between three lists: This week, Thank first, For the Director.
- **Bottom bar:** "Drop Excel or CSV here" on the left; **Settings** and **Export** buttons on the right.

What opens from the screen:

- **Click a card:** log what happened. Buttons: No answer, Left voicemail, Spoke, Sent email, Sent card. A notes box. A suggested next step ("emailed, so call next").
- **Settings:** the formula sliders, and the list of steps.
- **Export:** the three files below.

## Where personal information goes

The tool is a plain program that runs in the browser on a staff laptop. **Claude built it. Claude is not a step in it.** Nothing is uploaded to any server.

The CEO on names inside a local tool: "if it's local, all day, every day."

| Way out | Has names? | For |
|---|---|---|
| On screen | Yes | Staff working the list |
| Excel for Raiser's Edge (every activity) | Yes | Staff upload it with their Omatic add-on |
| This week's list (Excel) | Yes | Staff |
| File for Claude | **No** | Staff who want Claude to draft cards or a weekly summary |

Rules for builders:

- The file for Claude is built from a fixed list of allowed columns: a code such as "Donor 123", score, banded amounts, reason. Never names, addresses, contact details or ZIP.
- Add a test that fails if a name or address reaches the file for Claude.
- **We build on invented data only.** No real export goes in this repo or on a laptop running Claude Code.
- The food bank's rule for anything that goes to Claude: "Donor names, addresses and contact details" stay out; "Work on donor IDs and giving patterns."

## The formula

**Priority = size among similar donors × risk × (1 + capacity boost + connection boost)**

- **Size among similar donors:** where the donor's yearly value ranks among donors of the same kind (people, or organizations), from 0 to 100. Yearly value is the average given per fiscal year in the years they gave (fiscal year runs July to June). Monthly donors: monthly amount × 12 if higher.
- **Why not raw dollars:** in testing, raw dollars put the same giant donors in 13 of 20 slots whatever the sliders said. Ranking among similar donors left 1 to 3 fixed slots.
- **Risk (sliders, default values):**

| Situation | Default |
|---|---|
| Monthly card failed | 0.9 |
| Gave the last two fiscal years, not yet this year | 0.7 |
| Gave last fiscal year only, not yet this year | 0.5 |
| First gift this season (since October 1) | 0.4 |

- **Capacity boost, people:** home value band, executive yes or no.
- **Capacity boost, organizations:** foundation assets, employee band, matching-gift program, two or more past sponsorships.
- **Connection boost:** volunteer hours, events attended, active monthly donor, years giving.
- **Every weight is a slider.** Boosts are capped. Missing information means unknown and adds nothing; it never counts against a donor.
- **Default numbers are placeholders** until the food bank says which signals they trust.

Capacity values come from an optional "capacity file" keyed by donor ID. For today they are invented. More factors are being researched; this section will be updated.

### Three lists

| List | Who is on it |
|---|---|
| Thank first | A gift of $100 or more, or any food drive gift, not thanked after 5 days. Not scored; shown first |
| This week | People, plus a few slots for businesses and faith groups, and 2 reserved slots for new donors |
| For the Director | Donors assigned to the Director of Development, and all foundations |

### Rules the formula follows

- Leave out "do not solicit" donors.
- Leave out anyone with a real contact (call, meeting, tour) in the last 30 days. Thank-you cards do not count.
- "Gave last year, not yet this year" mostly means "due now": in the sample most of them last gave in November or December. The reason line says "Year-end giver, nothing yet this year".
- The status columns can disagree with the gift records. Check the gifts, and say "check status" when they disagree.
- In-kind gifts have no dollar amount: they count as engagement, not value.
- Suggested action: call if a phone is on file, else email, else card.
- Use a fixed "as of" date from settings, not the computer's clock, so the demo repeats exactly.

### Tracking

For each contact type, show how many contacts were followed by a gift within 60 days, as a count ("5 of 23 meetings"), beside the same donors a year earlier. It is a tracked count, not proof the contact caused the gift.

## Who builds what

No API routes. Everything runs in the browser.

| Role | Builds |
|---|---|
| Orchestrator | This plan, merging, questions to the food bank |
| Front end | The one-screen pipeline board, card pop-up, Settings, Export menu, drop area |
| Back end 1 (data) | Reading the files, the column allow-list, shared types in `src/types/`, sample loader, the invented capacity file, the three export files |
| Back end 2 (logic) | The formula, flags, reasons, next step, the three lists, tracking counts, with tests |
| Flex + video | Testing on the sample files, the README from the event's template, the 90-second demo video |

Sample data is in `data/` (the four `p2_` files). Leave the `ANSWER_KEY` files alone.

## Today

| Time | What |
|---|---|
| 11:15 | Start. Back end 1 lands the shared types first so everyone builds against the same shapes |
| 1:00 | Checkpoint 1: sample files in, ranked To call column with reasons, cards move between columns, one export works |
| 2:15 | Checkpoint 2: sliders, the three lists, activity log, all exports |
| 2:30 | Feature freeze. Bug fixes only |
| 2:40 | Record the demo video |
| 3:00 | README finished: what it does, who it is for, what is real and what is faked |
| 3:15 | Repo public, submit. Deadline 3:30 |

If we fall behind, cut in this order:

1. The file for Claude
2. Drag and drop (use buttons)
3. Excel input (ask for CSV instead; reading Excel needs one added package)
4. "+ Add step"
5. Capacity file upload (keep the built-in invented one)
6. Tracking counts
7. Separate organization factors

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
