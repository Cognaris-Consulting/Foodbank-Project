# Donor file checks

Counts from the four `data/p2_` files, to check code against. "As of" date: **December 11, 2026**.

## File basics

- 906 donors, 3,021 gifts, 30 appeals, 675 contacts. Every gift and contact matches a donor.
- Plain CSV, CRLF line endings, no byte-order mark, no special characters.
- Fiscal year runs July to June. FY27 is July 2026 to June 2027.
- Gifts run from January 2, 2024 to December 8, 2026, so FY24 is a half year.

## Counts the app should match

| Check | Count |
|---|---|
| Do not solicit | 33 |
| Real contact (call, meeting or warehouse tour) in the last 30 days | 5 |
| Left after removing both | 868 |
| Of those, gave FY25 and FY26, not yet FY27 | 299 |
| Of those, gave FY26 but not FY25 or FY27 | 55 |
| Of those, first gift since October 1, 2026 | 31 |
| Monthly card failed | 9 |
| Assigned to the Development Director (includes all 9 foundations) | 36 |
| In-kind gifts (amount 0) | 61 |

The groups overlap: 3 of the 9 failed cards are also in a "gave before, not yet this year" group.

The five donors contacted recently: C106373, C106384, C106401, C106413, C106437.

## Thank first

$100 or more, or any food drive gift, with no thank-you recorded. Nine are 5 or more days old:

| Donor | Gift date | Amount |
|---|---|---|
| C106405 | Nov 30 | $700 |
| C106078 | Dec 1 | $100 (monthly) |
| C104483 | Dec 2 | $250 |
| C107549 | Dec 2 | $750 |
| C107380 | Dec 3 | Food drive, 1,578 lb |
| C104311 | Dec 4 | $705 |
| C106150 | Dec 5 | $100 (monthly) |
| C106311 | Dec 5 | $355 |
| C105937 | Dec 6 | $210, a first gift |

"After 5 days" needs a decision: C105937 is exactly 5 days old, so it's 9 donors with "5 or more" and 8 with "more than 5".

## Cases where the status and the gifts disagree

The plan says to check the gifts and show "check status". These are the ones:

- **Card failed, but a recurring gift since October 25:** C106211 (Nov 27), C106237 (Dec 8)
- **Ended by donor, but a recurring gift since October 25:** C106035, C106062, C106073, C106082, C106108, C106120, C106157
- All 45 "Active" monthly donors have a recurring gift since October 25.

## Other surprises

- **Use the gift file, not the summary columns, for anything exact.** `gift_count` leaves out in-kind gifts (44 donors differ from a plain count of rows), and `last_gift_date` differs from the last row for 16 donors. The `gave_fy` columns match the gift file once in-kind gifts are left out.
- **9 donors have no gifts at all.** 12 have no dollar value. Don't divide by zero.
- **Contact details:** of the donors in at least one risk group, 270 have a phone, 91 have only an email, and 30 have neither, so the next step is a card.
- **December givers:** 105 of the 356 donors who gave last fiscal year but not this one last gave between December 9 and 31. They may not be late.
- **Display names** can hold two people joined with `&`.

## Good donors to test or demo with

| Donor | Why |
|---|---|
| C106201 | $100 a month for 20 gifts. Card failed, last gift December 2025, no follow-up logged |
| C107456 | Foundation. Said it would give at year end (April), asked for a tour (September), nothing logged since. Email only, so "call" would be wrong |
| C105937 | First gift December 6, $210, not thanked |
| C107595 | 60 volunteer hours, one $30 gift in March |
| C106237 | Says "Card failed" but gave December 8. Should say "check status" |
