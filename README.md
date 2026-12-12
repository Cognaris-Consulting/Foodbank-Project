# Donors to Call

**Problem:** Donors to call
**Built at:** Houston Claude Code Impact Lab, December 12, 2026, for the Montgomery County Food Bank

## In one line

For the food bank's development team: a board that shows which donors to contact next, why, and what happened when they did.

## Who it's for

The Director of Development and the four or five people on the team. Most gifts arrive between mid-October and Christmas, which is when they have the least time to decide who gets a call. Today they piece that together from scheduled emails and lists pulled by hand.

With this, they open one screen and start at the top: every donor worth a call, email or card, in order, each with a plain reason. They log what happened, and the card moves along.

The food bank's CEO put it this way on the day: "I want something that will drive action."

**Who would own it:** the Director of Development, once the food bank confirms.

## What it does

Staff drop in the export they already get from their donor system, Raiser's Edge. The tool ranks the donors and lays them out as a board: To contact, Contacted, Responded, Donated, and Donated, thanked. Staff open a card, see the donor's phone and email and why they rank where they do, log a call, email or letter, and the card moves to the next column.

It never contacts anyone and never changes a record in Raiser's Edge. A person makes every decision.

## How to try it

Everything runs on your own computer. You need Node.js 20 or newer and Python 3.12 or newer.

1. In one terminal, from this folder: `sh backend/start-backend.sh` (on Windows: `backend\start-backend.bat`). The first run sets itself up and needs the internet once.
2. In a second terminal: `npm install`, then `npm run dev`.
3. Open http://localhost:3000. The top right should say **Full ranking**. If it says "Simple ranking", the first terminal is not running.

The page opens on 906 invented donors. Things to try:

- **Click a card** to see the donor's profile, log what happened, and move it on.
- **Drag in an export.** `docs/flex-video/test-files/drag-in/` has one in today's Excel format and one in the old `.xls` format that Raiser's Edge produces.
- **Assigned to**, in the top bar, shows one person's donors.
- **Settings** has "What matters most?", including "Highest return per call".
- **Other files**, bottom right, has the exports.

## What's real and what's faked

**Works today:**

- Reading an export as CSV, `.xlsx` or the old `.xls`, as one workbook or as separate files, with a plain message when a file is missing or not recognised.
- Ranking every donor, with a one-line reason on each card and a panel showing how the rank was reached.
- A chance of giving on each card, counted from what similar donors did last year, with the number of donors behind it.
- Leaving out donors marked do not solicit, anyone contacted in the last 30 days, and anyone who gave in the last six months.
- Logging calls, emails and letters; cards move between columns; a card moved by hand stays where it was put.
- Showing who each donor is assigned to, filtering by that person, and reassigning a donor on that laptop.
- Putting gifts of $1,000 or more at the top of Donated, marked for a thank-you call from the CEO.
- Three exports: the call list, a sheet of every logged contact for Raiser's Edge, and a file for Claude.
- The file for Claude carries no names, addresses, phone numbers or emails. Every cell must be a number, a date, a code the tool made, or a word from the tool's own list. Anything a person typed becomes "other". A last check refuses to build the file if it finds anything shaped like a name, email, phone or address.
- 139 tests on the screen side and 97 on the back end.

**Faked or left out:**

- **Every donor is invented.** The donor files came from the event. The phone numbers, email addresses and staff names were invented by us.
- **Home value, years in the home, other properties and foundation assets are invented.** We proved the home value method separately on one county's public appraisal file, using a public building's address (`tools/appraisal/`). It is not connected to the tool.
- **The ranking weights are starting guesses** until the food bank says which signals it trusts.
- **No real Raiser's Edge export has been tried.** If its column headings differ from the sample's, the tool will say so and stop; it will not guess.
- **The sheet for Raiser's Edge uses plain column names.** The food bank uploads through an add-on called Omatic, and we do not have its template.
- **It is for one person on one laptop.** The contact log and assignments are kept on that laptop. Two people's boards do not see each other's changes until the next export from Raiser's Edge.
- **A contact logged in the tool does not yet count toward the 30-day rest** until it comes back in an export.
- **Known gaps with messy data**, found by our own test files (`docs/flex-video/test-files/`): a gift dated in the future is counted, text typed into a phone column is shown as a phone number, and a donor ID in the wrong letter case loses its gifts.
- **The prediction model is an extra view, not the ranking.** On the sample it is good at knowing monthly donors will give next month, which staff already know, and no better than chance for one-off donors.
- **The food bank's logo is on the screen.** We have not confirmed we may use it.

**Data:** the event's sample files are in `data/`. The tool's own copy of the donor files, with the invented phone numbers and emails added, is in `public/sample/`.

## How it works

It is one web page and a small Python program, both running on a staff laptop. The program listens on that laptop only, so no other machine can reach it. Donor files are read there and never leave it.

**Claude built it. Claude is not a step in it.** We used Claude Code to plan, write, test and review the tool. Nothing in the running tool calls an AI model.

- **Priority** = likelihood × size. Likelihood comes from giving habit, timing and connection to the food bank. Size comes from past gifts in dollars and signs of capacity. Each piece is scored 0 to 100, and a blank is left out, never counted as zero.
- **Chance of giving** is the share of donors with a similar likelihood score who went on to give by the end of last fiscal year. It describes what similar donors did. It is not a prediction about one person.
- **Staff choose what matters.** "What matters most?" in Settings changes the weights, and "Highest return per call" orders the list by chance × likely gift.

If staff want Claude's help drafting cards or a summary, the tool makes a separate file with donor codes and no personal details. That is the only thing meant to leave the laptop, and only if a person chooses to send it.

The food bank's rule, which we built to: donor names, addresses and contact details stay out of AI; donor IDs and giving patterns may be used.

## What the food bank would need to use this

- **One export** from Raiser's Edge with donors, gifts and contacts, as often as they want the list refreshed. We would check its columns against a real one first.
- **A laptop with Node.js and Python**, set up once.
- **Someone to run it:** a member of the development team. No new login.
- **The Omatic upload template**, so logged contacts go back into Raiser's Edge the way the team already does it.
- **A named owner** on staff.
- **Two decisions:** which signals should count most, and whether public property values may be used at all. Without that yes, the tool works on giving history alone.

## What we'd build next

1. Try it with one real export, on a food bank laptop, with staff setting the weights.
2. One shared copy the whole team signs in to, so everyone sees the same board as it changes.
3. Connect the public property records, if the food bank agrees, so home value stops being invented.

## Team

- Tyler: plan, coordination and merging
- Johann: the board's design and front end
- Talal: back end and ranking
- Aarya: settings
- Angad: research, test data, and the demo video

The plan we worked from during the day is in `docs/plan.md`. It is a working document and is behind the finished tool in places; this page is the current description.
