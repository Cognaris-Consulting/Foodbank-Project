# Raiser's Edge and Omatic

How our activity export could get into Raiser's Edge, from the vendors' public help pages. We haven't seen the food bank's own setup, so **confirm the columns with them**.

## What a contact is called

In Raiser's Edge, a call, email, card or meeting is an **Action** on the donor's record.

## Columns Blackbaud lists for importing actions

From [How to import actions](https://kb.blackbaud.com/articles/Article/46457):

| Header | Meaning | Needed? |
|---|---|---|
| `ImportID` | The donor's import ID | Required |
| `ACImpID` | Import ID for the action | Sometimes |
| `ACDate` | Action date | Sometimes |
| `ACCat` | Category, such as a phone call or mailing | Optional |
| `ACType` | Type, from the food bank's own list | Optional |
| `ACStatus` | Status | Optional |
| `ACComplete` | Done or not | Optional |
| `ACCompleteDate` | Date done | Optional |

- **The import ID may not be the constituent ID.** Our files have only `constituent_id`. Ask which one their upload uses.
- Notes are imported separately as [action notepads](https://kb.blackbaud.com/articles/Article/40196).
- Excel drops leading zeros, so keep ID columns as text.

## Omatic (ImportOmatic)

- It reads Excel or CSV files. A saved **profile** maps each column in the file to a field in Raiser's Edge, so our headers don't need to match Blackbaud's, but they must stay the same every time ([Blackbaud](https://www.blackbaud.co.uk/products/importomatic)).
- It matches donors by constituent ID, import ID or a few other IDs. If no ID matches, it can search for likely duplicates ([Omatic](https://support.omaticsoftware.com/s/article/ImportOmatic-Configuration-Profiles-Profile-Configuration-Screens-Constituents-Duplicate-Search)). **So always include `constituent_id`.**

## Suggested activity export

One row per contact, with steady column names:

`constituent_id, action_date, action_category, action_type, outcome, notes, completed, logged_by`

A staff member uploads it. The tool never writes to Raiser's Edge, which is one of the food bank's hard limits.

## Ask the food bank

1. Which ID does your Omatic profile match on: constituent ID or import ID?
2. What action categories and types do you use?
3. Could you share a blank template with the headers only, and no donor rows?
4. Is a file that staff upload themselves OK under "nothing writes back into Raiser's Edge"?
