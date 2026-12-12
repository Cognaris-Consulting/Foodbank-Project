# Submission and judging

From the [event repo](https://github.com/Houston-Claude-Community/impact-labs-december-2026). One submission per team by **3:30 PM**: https://forms.gle/TWQzDJJZhM32Wtwo8

You can submit more than once and the latest counts, so send a rough one early.

## What the form asks

| It asks for | Our answer |
|---|---|
| Team name | [needed] |
| Full names, up to five | Angad, Tyler, Johann, Talal, Aarya [full names needed] |
| LinkedIn links | Optional |
| Which problem | 2, Donors to call |
| Project link | This repo, **public** |
| What it does, and how Claude powers it | See below |
| Who it's for | The food bank's development team |
| What's real and what's faked | From the README |
| Live link | Optional [needed] |
| Demo video link | [needed] Anyone with the link can open it |
| OK to share publicly? | [team decides] |

**"How Claude powers your solution"** needs a clear answer, because the tool doesn't call Claude. Suggested: "Claude Code planned, wrote and tested the tool with us. It runs without Claude on purpose, so donor names never leave the laptop. For drafting cards, staff can export a file with no names and give that to Claude."

## Before making the repo public

- [ ] No keys or passwords, including in old commits
- [ ] No real personal data. The county's property file must never be in here
- [ ] The README is the final one, not the setup guide
- [ ] Open the repo and the video in a private window to check that anyone can

## How judges score

Impact, Works, Scale and Innovation, 1 to 5 each. Impact breaks a tie.

| Area | Our strongest point |
|---|---|
| Impact | Starts from a file they already export; ten donors with a reason and a next step |
| Works | One path, start to finish, on their sample files |
| Scale | Try it with one real export, then let staff set the weights |
| Innovation | A board that drives action, with names kept on the laptop |

## If we're picked: three minutes to show it, two for questions

Decide now who presents and who drives the laptop. Questions to expect:

- **"Couldn't they do this with a spreadsheet?"** They could sort a list. This gives a reason for each donor, a next step, and a record of what happened.
- **"How do you know the ranking is right?"** We don't yet. The weights are placeholders that staff set, and every score shows its reason.
- **"Is this predicting who will give?"** It shows what share of similar donors gave last year, and how many that is based on.
- **"Where does capacity come from?"** Today it's invented. We tested the method on the county's public property file with one public building. Using it on donors would need the food bank's approval.
- **"What about donor privacy?"** Files are read by a program on the staff laptop and never leave it. The file for Claude has no names.
- **"What if the list is full of people who were about to give anyway?"** Good question, and the reason the tool shows the chance of giving beside the rank. See [the check](chance-of-giving-check.md).
- **"Who runs it on Monday?"** [The owner, once the food bank names one]
