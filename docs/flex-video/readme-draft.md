> **Draft of the final project README.** It follows the event's template and `docs/plan.md`, and describes the tool as planned, not as built. It is only a draft and replaces nothing. Tyler decides if and when to use it as the main `README.md`.
> Fix every `[bracket]`, and move any line marked **(check)** to "Faked or left out" if it doesn't work. Then delete these lines.

# Donors to Call

**Team:** [team name]
**Problem:** Donors to call
**Built at:** Houston Claude Code Impact Lab, December 12, 2026

## In one line

For the Montgomery County Food Bank's development team: a board that shows which donors to contact next, why, and what happened when they did.

## Who it's for

The Director of Development and the four or five people on the team. Most gifts arrive between mid-October and Christmas, when they have the least time to decide who gets a call. Today they piece that together from scheduled emails and lists pulled by hand. With this, they start with ten donors to act on, each with a one-line reason and a next step.

**Who would own it:** [staff role, once the food bank confirms]

## What it does

Staff drop in the files they can already export from Raiser's Edge. The tool ranks donors and lays them out as a board: To contact, Contacted, Responded, Donated. Staff open a card, log what happened, move it along, and export the results.

It never contacts anyone and never changes a record in Raiser's Edge. A person makes every decision.

## How to try it

Live version: [link]

1. Open the link and press **Load sample**. [check the button's name]
2. Look at the top 10 under **To contact**. Each card shows why that donor is there.
3. Open a card, log a call, and watch it move to **Contacted**.
4. Press **Export** and open the file in Excel.

To run it on your own computer, install Node.js 20 or newer, then:

1. `npm install`
2. `npm run dev`
3. Open http://localhost:3000

## What's real and what's faked

**Works today:**

- Loading the four sample donor files **(check)**
- Ranking, with a plain reason on every card **(check)**
- Leaving out "do not solicit" donors and anyone contacted in the last 30 days **(check)**
- Moving cards and logging each contact **(check)**
- The chance of giving, counted from what similar donors did last year **(check)**
- Export to a spreadsheet **(check)**
- A file for Claude with no names, addresses or contact details, and a test that guards it **(check)**

**Faked or left out:**

- **Every donor is invented.** The sample files came from the event.
- **Home values, years in the home, property counts and foundation assets are invented.** We tested the home value method on the county's public appraisal file with one public building, the food bank's own address. Counting other properties was not proven.
- **The ranking weights are placeholders** until the food bank says which signals it trusts.
- **No real Raiser's Edge export has been tried.** We worked from the event's sample columns.
- [Anything cut during the day]

**Data:** four files in `data/`, all starting with `p2_`: donors, gifts, appeals and contacts. Gifts stop on December 8, 2026, so the demo uses a fixed date.

## How it works

It is one web page and a small Python program, both running on a staff laptop. Donor files are read there and never leave it.

**Claude built it. Claude is not a step in it.** We used Claude Code to plan, write and test the tool. The ranking is plain arithmetic, so staff can see why any donor is on the list and change the weights with sliders.

- **Priority** = how the donor's giving compares with similar donors × how likely we are to lose them × a boost for capacity and connection to the food bank.
- **Chance of giving** = the share of donors in the same position last year who went on to give, always shown with the count. It describes what similar donors did. It is not a prediction about one person.

If staff want Claude's help drafting cards or a summary, the tool makes a separate file using donor codes and amount ranges, with no names.

## What the food bank would need to use this

- **An export** of donors, gifts, appeals and contacts from Raiser's Edge, about once a week. We would check its columns against a real one first.
- **Someone to run it:** a member of the development team. No new login.
- **The upload template** for Omatic, so logged contacts go into Raiser's Edge the way the team already does it.
- **A named owner** on staff.
- **Two decisions:** which signals should count most, and whether public property values may be used at all. Without that yes, the tool works on giving history alone.

## What we'd build next

1. Try it with one real export, on a food bank laptop, with staff setting the weights.
2. [The food bank's top request]

## Team

- Tyler, plan and front end
- Johann, front end
- Talal, back end
- Aarya, back end
- Angad, research, testing, README and demo video
