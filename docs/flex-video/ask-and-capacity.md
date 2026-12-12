# Suggested ask and capacity

Aarya reports that the food bank wants to predict how much someone could give. That can mean three things:

| Question | Today |
|---|---|
| What might this donor give next? | Roughly, as a range |
| How much should we ask for? | Yes, from past gifts |
| How much could they afford? | No. It needs wealth data, which the sample files don't have |

**Still to confirm with the food bank:** which one do they mean, and do they already hold wealth ratings in Raiser's Edge?

## What fundraisers mean by capacity

- Capacity is the ability to give, judged from signs of wealth. One research firm defines its rating as a gift range over five years and says it is not an amount to ask for ([Filla](https://www.jenniferfilla.com/capacity-and-ask-amount-magic-numbers/)).
- It is usually looked at beside **affinity** (how close someone is to the cause) and **propensity** (how likely they are to give). Our file says something about those two: volunteer hours, events, contacts and gift history.

## A simple suggested ask

A common starting point is the donor's highest or latest gift, then 1.5 and 2 times that ([Agitator](https://agitator.thedonorvoice.com/what-ask-string-works-best/)). Another guide suggests 1.25 to 1.5 times the previous gift for annual donors ([Fund](https://gowithfund.com/blog/donor-ask-ladder-amounts-right-ask-by-tier)).

Suggested rule, if Tyler wants it:

1. Take the donor's past gifts of type One-time, Sponsorship or Grant. Skip recurring gifts, event tickets and in-kind gifts.
2. Typical gift = the median.
3. Suggested ask = typical gift to 1.5 times typical gift.
4. Round: nearest $5 under $100, $25 under $1,000, $100 under $10,000, $500 above.
5. Show the reason: "Usually gives $245. Largest gift $280."

| Donor | Past gifts | Suggested ask |
|---|---|---|
| C104206 | $130, $280, $245 | $250 to $375 |
| C105937 | $210 | $200 to $325 |
| C107595 | $30 | $30 to $45 |
| C107456 | $12,105, $14,815 | $13,500 to $20,000 |

Where it doesn't apply:

- **120 donors have no gift of those types.** Show nothing rather than a guess.
- **Card failed:** the ask is to update the card, not a new amount.
- **Not thanked yet:** thank them first. No ask.
- **One past gift:** say "based on one gift".

## How well it works

Using gifts before July 2025 to set a range, then checking each donor's next gift (402 donors): 25% landed in the range, 51% were below it and 24% above.

So it's a **starting point for a conversation, not a prediction**. The donors are also invented, so this says little about real ones.

## Capacity, if the food bank has ratings

The plan's optional capacity file covers this: one row per donor ID with a band, loaded by staff on their own laptop. Today's values are invented, so label them that way on screen and in the README.

Please don't:

- look up real people's homes, jobs or wealth (the event rules don't allow outside data about individuals)
- use ZIP code income from `docs/county-data/` to guess what one person can give
- say "predicts capacity" in the video or README. "Suggests a starting ask from past giving" is accurate
