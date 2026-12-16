"""backend/data/vocab.py: what the words inside the cells mean (gift types, payment methods, contact types,
donor types, solicit codes, yes/no). It sits next to columns.py, which says what the headings mean.

>>> ADD THE FOOD BANK'S OWN WORDS HERE WHEN A REAL EXPORT ARRIVES. <<<

Words are matched loosely: lower case, punctuation read as spaces, and a phrase counts when it appears as
whole words anywhere in the cell ("Recurring Gift Pay-Cash" contains "recurring"). Each list is checked in
order and the first match wins, so put the more specific phrase first.

Raiser's Edge 7 gift types (Cash, Pledge, Pay-Cash, Recurring Gift, Recurring Gift Pay-Cash, Stock/Property,
Gift-in-Kind, MG Pay-Cash, Write Off) and NXT's (Donation, Pledge payment, Recurring gift payment, Matching
gift payment) are standard. The food bank's own action types, solicit codes and constituent codes are set
up by each organization, so those lists are GUESSES until we see the real ones.

Anything not in these lists is still read (as "other") and is counted in DonorData.unrecognised, so the
screen can say which words were new.
"""

from __future__ import annotations

import re


def words(text: str) -> str:
    """' gift in kind ' from 'Gift-in-Kind': lower case, single spaces, a space at each end."""
    return " " + " ".join(re.sub(r"[^a-z0-9]+", " ", str(text).lower()).split()) + " "


def _first(text: str, rules: list[tuple[str, list[str]]]) -> str | None:
    w = words(text)
    for result, phrases in rules:
        if any(f" {p} " in w for p in phrases):
            return result
    return None


# ---------------------------------------------------------------- gifts
# The kind of each gift row. "pledge" and "write_off" are promises or cancelled promises, not money received.
GIFT_TYPE_RULES: list[tuple[str, list[str]]] = [
    ("refund", ["refund", "refunded", "reversal", "reversed", "returned", "bounced", "nsf", "chargeback", "charge back",
                "void", "voided"]),
    ("write_off", ["write off", "writeoff", "written off"]),
    ("in_kind", ["in kind", "inkind", "gik", "non cash", "noncash", "donated goods", "goods", "food drive"]),
    # A payment on a recurring gift is money received.
    ("recurring", ["recurring gift pay", "recurring gift payment", "recurring payment", "rg pay"]),
    # A payment on a pledge (RE "Pay-Cash", "MG Pay-Cash", NXT "Pledge payment") is money received.
    ("one_time", ["pay cash", "pay stock", "pay property", "pay other", "pledge payment", "pledge pay", "mg pay",
                  "matching gift payment", "payment"]),
    # The promise itself is not money. (GUESS: in RE the "Recurring Gift" row is the schedule, its payments are
    # "Recurring Gift Pay-Cash"; that one is matched exactly, below.)
    ("pledge", ["pledge", "mg pledge", "matching gift pledge", "planned gift", "bequest", "commitment", "promise"]),
    ("recurring", ["recurring", "monthly", "sustainer", "sustaining", "automatic", "quarterly"]),
    ("event", ["event", "registration", "ticket", "tickets", "gala", "auction", "golf", "tournament", "raffle"]),
    ("sponsorship", ["sponsorship", "sponsor"]),
    ("grant", ["grant"]),
    ("one_time", ["matching gift", "matching", "mg"]),
    ("one_time", ["stock", "securities", "shares", "property"]),
    ("one_time", ["cash", "check", "cheque", "credit card", "card", "one time", "onetime", "single", "gift", "donation",
                  "contribution", "general", "annual", "online", "unrestricted", "ach", "eft", "wire", "paypal", "daf",
                  "donor advised"]),
    ("other", ["other", "misc", "miscellaneous"]),
]
RECURRING_SCHEDULE_ROWS = (" recurring gift ",)  # matched as the whole cell
STOCK_WORDS = ("stock", "securities", "shares", "property")

PAYMENT_METHOD_RULES: list[tuple[str, list[str]]] = [
    ("in_kind", ["in kind", "inkind", "gik", "goods"]),
    ("stock", ["stock", "securities", "shares", "property"]),
    ("daf", ["daf", "donor advised"]),
    ("workplace", ["workplace", "payroll", "employer", "united way", "cfc", "combined federal campaign"]),
    ("check", ["check", "cheque", "money order"]),
    ("card", ["card", "credit", "debit", "visa", "mastercard", "amex", "american express", "discover"]),
    ("online", ["online", "paypal", "venmo", "web", "website", "bbms", "merchant", "apple pay", "google pay"]),
    ("eft", ["ach", "eft", "direct debit", "bank", "wire", "transfer"]),
    ("cash", ["cash", "coin", "currency"]),
    ("other", ["other", "none", "n a", "unknown"]),
]

MONEY_KINDS = {"one_time", "recurring", "event", "sponsorship", "grant", "other", "refund"}  # money in (or back out)


def payment_method(text: str) -> tuple[str | None, bool]:
    """(canonical method or None when blank, recognised?)."""
    if not str(text).strip():
        return None, True
    found = _first(text, PAYMENT_METHOD_RULES)
    return found or "other", found is not None


def gift_kind(gift_type: str, method_text: str, amount: float | None) -> tuple[str, bool]:
    """(kind, recognised?) for one gift row. A negative amount is always a refund."""
    if amount is not None and amount < 0:
        return "refund", True
    method, _ = payment_method(method_text)
    if not str(gift_type).strip():
        # No gift type: the payment method is the only hint, and a plain gift is the safe reading.
        if method == "in_kind":
            return "in_kind", True
        return ("recurring" if " recurring " in words(method_text) else "one_time"), True
    if words(gift_type) in RECURRING_SCHEDULE_ROWS:
        return "pledge", True
    kind = _first(gift_type, GIFT_TYPE_RULES)
    if kind not in ("refund", "write_off", "pledge") and method == "in_kind":
        return "in_kind", True
    return (kind, True) if kind else ("other", False)


def is_stock(gift_type: str) -> bool:
    return any(f" {w} " in words(gift_type) for w in STOCK_WORDS)


# ---------------------------------------------------------------- contacts
CONTACT_RULES: list[tuple[str, list[str]]] = [
    ("tour", ["tour", "warehouse tour", "facility tour", "site tour"]),
    ("call", ["call", "calls", "phone", "phoned", "telephone", "phonathon", "voicemail", "voice mail",
              "failed card follow up"]),
    ("email", ["email", "e mail", "emailed"]),
    ("meeting", ["meeting", "meet", "met", "visit", "lunch", "coffee", "breakfast", "dinner", "in person", "face to face",
                 "zoom", "video"]),
    ("mail", ["letter", "card", "mailing", "mail", "mailed", "postcard", "direct mail", "thank you note",
              "handwritten note"]),
    ("event", ["event", "gala", "reception", "open house"]),
    ("other", ["task", "other", "stewardship", "cultivation", "solicitation", "text", "text message", "sms",
               "social media", "follow up", "note"]),
]
CONTACT_KINDS = ("call", "meeting", "tour", "email", "mail", "event", "other")


def contact_kind(contact_type: str, action_type: str = "") -> tuple[str, bool]:
    """(kind, recognised?). In Raiser's Edge the category (Phone Call, Meeting) is the channel and the action type
    is the food bank's own label; a "Warehouse Tour" action type makes a meeting a tour."""
    main = _first(contact_type, CONTACT_RULES) if str(contact_type).strip() else None
    extra = _first(action_type, CONTACT_RULES) if str(action_type).strip() else None
    if extra == "tour":
        return "tour", True
    if main:
        return main, True
    if extra:
        return extra, True
    if not str(contact_type).strip() and not str(action_type).strip():
        return "other", True  # blank: nothing to report
    return "other", False


NOT_REACHED = ["no answer", "voicemail", "voice mail", "left message", "left a message", "left vm", "vm", "bounced",
               "bounce", "no reply", "no response", "not reached", "unable to reach", "could not reach", "couldn t reach",
               "wrong number", "disconnected", "busy", "undeliverable", "returned mail", "return to sender", "attempted",
               "not home", "no show"]
REACHED = ["spoke", "spoken", "talked", "conversation", "reached", "connected", "met", "completed", "interested",
           "will give", "asked for", "updated", "good", "positive", "declined", "pledged", "agreed", "attended", "toured",
           "thanked", "yes", "replied", "responded"]
UNKNOWN_IF_REACHED = ["sent", "mailed", "delivered", "scheduled"]


def reached(outcome: str, kind: str) -> bool | None:
    """True = they were reached, False = tried and not reached, None = cannot tell (a card was sent)."""
    w = words(outcome)
    if any(f" {p} " in w for p in NOT_REACHED):
        return False
    if any(f" {p} " in w for p in REACHED):
        return True
    if any(f" {p} " in w for p in UNKNOWN_IF_REACHED):
        return None
    return True if kind in ("meeting", "tour") else None  # a meeting or tour that happened reached them


# ---------------------------------------------------------------- donors
TYPES = ["Individual", "Household", "Business", "Faith or civic group", "Foundation"]
CONSTITUENT_TYPE_RULES: list[tuple[str, list[str]]] = [
    ("Household", ["household", "family", "couple"]),
    ("Foundation", ["foundation", "trust", "donor advised fund", "daf"]),
    ("Faith or civic group", ["faith", "church", "civic", "religious", "congregation", "synagogue", "mosque", "temple",
                              "parish", "ministry", "rotary", "lions", "kiwanis", "club", "service club", "community group"]),
    ("Business", ["business", "corporation", "corporate", "company", "corp", "vendor", "retailer", "restaurant",
                  "organization", "organisation"]),
    ("Individual", ["individual", "person", "board member", "board", "volunteer", "friend", "alumni", "alumnus", "staff",
                    "employee", "trustee", "major donor", "donor", "i"]),
    ("Other", ["government", "agency", "school", "university", "college", "nonprofit", "non profit", "association", "other"]),
]
PERSON_TYPES = ("Individual", "Household")


def key_indicator(text: str) -> str | None:
    """'person', 'organization' or None, from Raiser's Edge's Key Indicator (I / O)."""
    w = words(text).strip()
    if w in ("i", "individual", "person"):
        return "person"
    if w in ("o", "organization", "organisation", "org"):
        return "organization"
    return None


def constituent_type(text: str, key: str = "") -> tuple[str, str, bool]:
    """(type shown, 'person' or 'organization', recognised?)."""
    by_key = key_indicator(key)
    raw = str(text).strip()
    if raw:
        found = next((t for t in TYPES if t.lower() == raw.lower()), None) or _first(raw, CONSTITUENT_TYPE_RULES)
        ctype, recognised = found or "Other", found is not None
    else:
        ctype, recognised = ("Individual" if by_key == "person" else "Other"), True
    if by_key:
        kind = by_key
    elif ctype in PERSON_TYPES or (ctype == "Other" and (not raw or not recognised)):
        kind = "person"  # most constituents are people; a blank or unknown word does not make them a business
    else:
        kind = "organization"
    return ctype, kind, recognised


MONTHLY_STATUS_RULES: list[tuple[str, list[str]]] = [
    ("Card failed", ["fail", "failed", "card failed", "declined", "held", "on hold", "expired"]),  # GUESS: RE "Held"
    ("Ended by donor", ["ended", "cancelled", "canceled", "terminated", "stopped", "completed", "lapsed", "inactive"]),
    ("Active", ["active", "current", "ongoing"]),
]


def monthly_status(text: str) -> str | None:
    return _first(text, MONTHLY_STATUS_RULES) if str(text).strip() else None


# ---------------------------------------------------------------- yes / no and solicit codes
YES = {"yes", "y", "true", "t", "1", "x", "checked", "on", "✓", "✔"}
NO = {"no", "n", "false", "f", "0", "unchecked", "off"}


def yes_no(text: str) -> bool | None:
    t = str(text).strip().lower()
    if t in YES:
        return True
    if t in NO:
        return False
    return None


ACK_DONE = ["acknowledged", "thanked", "sent", "done", "complete", "completed", "do not acknowledge",
            "don t acknowledge", "dont acknowledge", "no acknowledgement needed", "no acknowledgment needed"]
ACK_NOT_DONE = ["not acknowledged", "unacknowledged", "not thanked", "pending", "not sent", "to be acknowledged"]


def acknowledged(text: str) -> bool | None:
    """True = thanked (or needs no thank-you), False = still to thank, None = cannot tell."""
    yn = yes_no(text)
    if yn is not None:
        return yn
    w = words(text)
    if any(f" {p} " in w for p in ACK_NOT_DONE):
        return False
    if any(f" {p} " in w for p in ACK_DONE):
        return True
    return None


SOLICIT_RULES: list[tuple[str, list[str]]] = [
    ("do_not_call", ["no phone", "no phone calls", "no calls", "do not call", "dnc", "no telephone", "no phonathon",
                     "no telemarketing", "no phone solicitation"]),
    ("do_not_email", ["no email", "no e mail", "do not email", "do not e mail", "email opt out", "unsubscribed"]),
    ("do_not_mail", ["no mail", "do not mail", "no mailings", "no direct mail", "no postal mail", "no paper mail"]),
    ("do_not_solicit", ["do not solicit", "no solicit", "no solicitation", "no solicitations", "do not contact",
                        "no contact", "remove from all", "opt out of all", "dns", "do not ask", "no appeals"]),
    ("harmless", ["anonymous", "no newsletter", "no newsletters", "no event invitations", "no premiums", "no surveys",
                  "no annual report", "ok to solicit", "ok to contact", "none"]),
]


def solicit_flags(cells: list[str]) -> tuple[dict, list[str]]:
    """({do_not_solicit, do_not_call, do_not_email, do_not_mail}, codes not recognised)."""
    flags = {"do_not_solicit": False, "do_not_call": False, "do_not_email": False, "do_not_mail": False}
    unknown = []
    for cell in cells:
        for code in re.split(r"[;,|\n]+", str(cell)):
            if not code.strip():
                continue
            found = _first(code, SOLICIT_RULES)
            if found is None:
                unknown.append(code.strip())
            elif found != "harmless":
                flags[found] = True
    return flags, unknown
