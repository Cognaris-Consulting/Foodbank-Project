# Testing checklist

For the 1:00 and 2:15 checkpoints. Click through like someone on the development team would. Expected numbers are in [Donor file checks](donor-file-checks.md).

## Checkpoint 1 (1:00)

**Loading**
- [ ] The sample files load
- [ ] The wrong file gives a clear message instead of a blank screen
- [ ] Refreshing the page doesn't lose work, or the app says that it will

**To contact column**
- [ ] No "do not solicit" donor appears
- [ ] None of the five recently contacted donors appears
- [ ] The top 10 line shows
- [ ] Every card has a reason a person would understand
- [ ] The next step fits the contact details: C107456 says email, not call
- [ ] C106237 says "check status" instead of only "card failed"
- [ ] The order is the same every time the files load

**Moving cards**
- [ ] A card moves to the next column, by button as well as by dragging
- [ ] The move is logged with a date, and the card says Called, Emailed or Mailed
- [ ] Column counts and totals update
- [ ] A card can be moved back after a mistake

**Export**
- [ ] One export downloads and opens in Excel
- [ ] `constituent_id` is in it

## Checkpoint 2 (2:15)

- [ ] Moving a slider changes the order, and there's a way back to the defaults
- [ ] Thank first shows the expected donors (8 or 9, depending on the 5-day rule)
- [ ] For the Director shows foundations and donors assigned to the Director
- [ ] Logging "No answer" suggests a sensible next step
- [ ] Donated totals leave out in-kind gifts
- [ ] **The file for Claude has no names, addresses, contact details or ZIP codes.** Open it and read it
- [ ] Invented capacity values are labeled as invented
- [ ] Chance of giving always shows how many similar donors it is based on, and never fewer than 20
- [ ] Each column shows two totals: yearly value and expected value

## Looks and access

- [ ] Readable at the size people will see it in the video
- [ ] Works with the keyboard, not only a mouse
- [ ] Nothing depends on color alone
- [ ] No spelling mistakes

## Reporting a problem

Say what you did, what you expected and what happened, with the donor ID.

- **Screen, buttons, layout:** Johann or Tyler
- **Ranking, reasons, loading, exports:** Talal or Aarya
