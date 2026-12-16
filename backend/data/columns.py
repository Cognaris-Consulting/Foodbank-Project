"""backend/data/columns.py: which column holds which piece of information, whatever the export calls it.

>>> THIS IS THE PLACE TO ADD THE FOOD BANK'S REAL HEADINGS WHEN A REAL EXPORT ARRIVES. <<<

Nobody on the team has seen the food bank's Raiser's Edge export yet. HEADINGS below lists, for each piece
of information the tool uses, the headings it is likely to have. Most come from Blackbaud Raiser's Edge 7
(export headings such as "Constituent ID", "Gift Date", "Gf_Amount", "CnBio_Name", "CnSolCd_1_01_Solicit_Code")
and Raiser's Edge NXT (query and list headings such as "Lookup ID", "Gift amount", "Payment method").
The ones marked GUESS are reasonable names nobody has confirmed. When the real export arrives, add its
exact headings to the right list (any spelling, spacing or capitals: they are compared loosely) and run
backend/test_reader_real_exports.py.

How headings are compared: lower case, with spaces, underscores and punctuation taken out, so "Gift Date",
"gift_date" and "GIFT-DATE" are the same. Raiser's Edge 7 prefixes are read as words: "Gf_" means gift and
"CnBio_", "CnPh_1_01_" and the like mean constituent. If a heading matches nothing as it is, a leading
"Gift" or "Constituent" is dropped and it is tried again ("Gift Payment Method" -> "Payment Method").

When nothing matches, the screen asks which column is which (see column_map.py) and remembers the answer.
"""

from __future__ import annotations

import re

# field -> likely headings, most likely first. Several fields share a heading on purpose ("Date" is the gift date
# in a gift export and the contact date in a contact log): the kind of table decides which one it is.
HEADINGS: dict[str, list[str]] = {
    # ---- in every table ----
    "constituent_id": ["constituent_id", "Constituent ID", "Constit ID", "Cons ID", "Cnst ID", "ID", "Donor ID",
                       "Lookup ID", "Constituent Lookup ID",  # NXT
                       "Donor Number", "Constituent Number", "Account ID", "Account Number"],  # GUESS (last four)
    # ---- gifts ----
    "gift_id": ["gift_id", "Gift ID", "Gift Lookup ID", "Gift System ID", "Gift Record ID",
                "Gift Number", "Gift Reference", "Transaction ID", "Receipt Number"],  # GUESS (last four)
    "gift_date": ["gift_date", "Gift Date", "Date", "Date Received", "Received Date",
                  "Donation Date", "Transaction Date", "Payment Date"],  # GUESS (last three)
    "amount": ["amount", "Gift Amount", "Amount", "Gf_Amount", "Donation Amount", "Received Amount",
               "Payment Amount", "Gift Receipt Amount", "Receipt Amount", "Total Amount"],  # GUESS (from Donation Amount on)
    "gift_type": ["gift_type", "Gift Type", "Type", "Gift Subtype", "Donation Type", "Transaction Type"],  # GUESS (last three)
    "payment_method": ["payment_method", "Payment Method", "Pay Method", "Pay_method", "Payment Type",
                       "Method", "Tender Type"],  # GUESS (last two)
    "fund": ["fund", "Fund", "Fund Description", "Fund ID", "Fund Name", "Designation"],
    "appeal_code": ["appeal_code", "Appeal ID", "Appeal", "Appeal Code", "Appeal Description"],
    "acknowledged": ["acknowledged", "Acknowledge", "Acknowledge Status", "Acknowledged Status", "Acknowledgement Status",
                     "Acknowledgment Status", "Acknowledgement", "Acknowledgment", "Thanked"],  # GUESS (Thanked)
    "acknowledged_on": ["acknowledged_on", "Acknowledge Date", "Acknowledged Date", "Acknowledgement Date",
                        "Acknowledgment Date", "Date Acknowledged", "Thank You Date"],  # GUESS (last two)
    # Recognised so it is not mistaken for something else. A letter code does not say whether the letter went out.
    "letter_code": ["Letter Code", "Letter", "Acknowledgement Letter"],
    # ---- donors (constituents) ----
    "display_name": ["display_name", "Name", "Full Name", "Constituent Name", "Donor Name", "Display Name",
                     "Sort Name"],
    "first_name": ["First Name", "First", "Given Name"],
    "last_name": ["Last Name", "Last", "Surname", "Family Name"],
    "org_name": ["Organization Name", "Organisation Name", "Org Name", "Organization", "Company Name", "Company"],
    "key_indicator": ["Key Indicator", "Record Type", "Constituent Record Type"],  # GUESS (last two)
    "constituent_type": ["constituent_type", "Constituent Type", "Constituent Code", "Constituency Code",
                         "Primary Constituent Code", "Constituent Code Description", "Code", "Donor Type",
                         "Constituency Code Long", "CodeLong"],  # GUESS (last two: RE7 CnCnstncy_1_01_CodeLong)
    "has_email": ["has_email", "Has Email"],  # the event's sample only
    "has_phone": ["has_phone", "Has Phone"],  # the event's sample only
    "do_not_solicit": ["do_not_solicit", "Do Not Solicit", "No Solicit", "DNS", "Do Not Contact"],
    "solicit_codes": ["Solicit Code", "Solicit Codes", "Solicit Code(s)", "Solicitation Code", "Solicitation Codes",
                      "Solicit Code Description", "Communication Restrictions", "Contact Restrictions"],  # GUESS (last two)
    "deceased": ["Deceased", "Is Deceased"],
    "inactive": ["Inactive", "Is Inactive"],
    "assigned_to": ["assigned_to", "Assigned Solicitor", "Assigned To", "Solicitor", "Primary Solicitor", "Solicitor Name",
                    "Fundraiser", "Primary Fundraiser", "Relationship Manager", "Prospect Manager", "Gift Officer"],
    "monthly_status": ["monthly_status", "Recurring Gift Status", "Monthly Status", "Recurring Status",
                       "Sustainer Status"],  # GUESS (last two)
    "monthly_amount": ["monthly_amount", "Recurring Gift Amount", "Monthly Amount", "Recurring Amount",
                       "Installment Amount"],  # GUESS (last two)
    "giving_society_fy26": ["giving_society_fy26", "Giving Society"],  # GUESS
    "volunteer_hours_last_12_mo": ["volunteer_hours_last_12_mo", "Volunteer Hours (Last 12 Months)", "Volunteer Hours"],
    "events_attended": ["events_attended", "Events Attended", "Events"],
    "phone": ["phone", "phone_number", "Phone Number", "Preferred Phone", "Preferred Phone Number", "Phone",
              "home_phone", "Home Phone", "Mobile", "Mobile Phone", "Cell Phone", "Cell", "Primary Phone", "Business Phone"],
    "email": ["email", "email_address", "Email Address", "E-mail", "E-mail Address", "Preferred Email",
              "Preferred Email Address", "Primary Email"],
    # ---- contact log (Raiser's Edge "actions") ----
    "contact_date": ["date", "Action Date", "Contact Date", "Activity Date", "Interaction Date", "Date Contacted"],
    "contact_type": ["contact_type", "Contact Type", "Action Category", "Contact Method", "Channel",
                     "Interaction Type", "Activity Type"],  # GUESS (from Channel on)
    "action_type": ["Action Type", "Action Purpose"],  # RE: the food bank's own list (Stewardship, Warehouse Tour ...)
    "outcome": ["outcome", "Action Status", "Outcome", "Result", "Contact Result", "Action Outcome", "Status"],
    "staff_role": ["staff_role", "Solicitor Name", "Staff", "Staff Member", "Contacted By", "Action Solicitor",
                   "Solicitor", "Fundraiser", "Owner"],  # GUESS (from Staff on)
    # ---- the invented capacity file and the appeals list (the event's own formats, unchanged) ----
    "home_value_band": ["home_value_band"], "years_in_home_band": ["years_in_home_band"], "property_count": ["property_count"],
    "large_land": ["large_land"], "match_confidence": ["match_confidence"], "foundation_assets_band": ["foundation_assets_band"],
    "foundation_grants_band": ["foundation_grants_band"], "appeal_name": ["appeal_name"],
}

# Which fields each kind of table keeps. Every other column is dropped on reading (ZIP codes, street addresses,
# summary columns), so it never reaches the screen, the saved copy or any export.
TABLE_FIELDS = {
    "gifts": ["constituent_id", "gift_id", "gift_date", "amount", "gift_type", "payment_method", "fund", "appeal_code",
              "acknowledged", "acknowledged_on"],
    "donors": ["constituent_id", "display_name", "first_name", "last_name", "org_name", "key_indicator", "constituent_type",
               "has_email", "has_phone", "do_not_solicit", "solicit_codes", "deceased", "inactive", "assigned_to",
               "monthly_status", "monthly_amount", "giving_society_fy26", "volunteer_hours_last_12_mo", "events_attended",
               "phone", "email"],
    "contacts": ["constituent_id", "contact_date", "contact_type", "action_type", "outcome", "staff_role"],
    "capacity": ["constituent_id", "home_value_band", "years_in_home_band", "property_count", "large_land", "match_confidence",
                 "foundation_assets_band", "foundation_grants_band"],
    "appeals": ["appeal_code", "appeal_name"],
}
DONOR_DETAIL_FIELDS = [f for f in TABLE_FIELDS["donors"] if f != "constituent_id"]
REQUIRED = {"gifts": ["constituent_id", "gift_date", "amount"], "contacts": ["constituent_id", "contact_date", "contact_type"],
            "donors": ["constituent_id"], "capacity": ["constituent_id"], "appeals": ["appeal_code"]}
REQUIRED_GIFT_FIELDS = REQUIRED["gifts"]
# Fields read from every matching column (a Raiser's Edge 7 export repeats them: CnSolCd_1_01_, CnSolCd_1_02_ ...).
MULTI = {"solicit_codes", "phone", "email"}

# Plain names for the screen's "which column is which?" question.
FIELD_LABELS = {
    "constituent_id": "Donor ID", "gift_id": "Gift ID", "gift_date": "Gift date", "amount": "Gift amount",
    "gift_type": "Gift type", "payment_method": "Payment method", "fund": "Fund", "appeal_code": "Appeal",
    "acknowledged": "Acknowledged (thanked)", "acknowledged_on": "Date acknowledged", "display_name": "Donor name",
    "first_name": "First name", "last_name": "Last name", "org_name": "Organization name",
    "key_indicator": "Individual or organization", "constituent_type": "Donor type", "do_not_solicit": "Do not solicit",
    "solicit_codes": "Solicit codes", "deceased": "Deceased", "inactive": "Inactive", "assigned_to": "Assigned staff",
    "monthly_status": "Monthly gift status", "monthly_amount": "Monthly gift amount", "phone": "Phone", "email": "Email",
    "volunteer_hours_last_12_mo": "Volunteer hours", "events_attended": "Events attended",
    "contact_date": "Contact date", "contact_type": "Contact type", "action_type": "Action type", "outcome": "Outcome",
    "staff_role": "Staff",
}
MAPPABLE_FIELDS = set(FIELD_LABELS)

# Raiser's Edge 7 export prefixes, read as words. Related people (CnRelInd_) and addresses are given their own words
# so that, for example, a spouse's name is never taken for the donor's name.
_RE7_PREFIXES = {"gf": "gift", "cnbio": "constituent", "cnph": "constituent", "cnsolcd": "constituent",
                 "cncnstncy": "constituent", "cnprsol": "solicitor", "cnsol": "solicitor", "cnadrprf": "address",
                 "cnadr": "address", "cnrelind": "relationship", "cnrelorg": "relationship", "cnattrcat": "attribute"}
_STRIP_LEADING = ("gift", "constituent")


def compact(heading: str) -> str:
    """'Gift Date', 'gift_date' and 'GIFT-DATE' all become 'giftdate'. Raiser's Edge 7 prefixes become words."""
    words = []
    for token in re.split(r"[_\s]+", str(heading).strip().lower()):
        if token in _RE7_PREFIXES:
            words.append(_RE7_PREFIXES[token])
        elif re.fullmatch(r"\d+", token) and words and words[-1] in _RE7_PREFIXES.values():
            continue  # the repeat numbers in CnPh_1_01_Phone_number
        else:
            words.append(token)
    return re.sub(r"[^a-z0-9]", "", "".join(words))


_EXACT: dict[str, list[tuple[str, int]]] = {}
for _field, _names in HEADINGS.items():
    for _rank, _name in enumerate(_names):
        _EXACT.setdefault(compact(_name), []).append((_field, _rank))


def candidates(heading: str) -> list[tuple[str, int, int]]:
    """(field, quality, rank) for one heading. Quality 0 = exact match, 1 = after dropping a leading Gift/Constituent."""
    key = compact(heading)
    if not key:
        return []
    found = [(f, 0, r) for f, r in _EXACT.get(key, [])]
    if not found:
        for lead in _STRIP_LEADING:
            if key.startswith(lead) and len(key) > len(lead):
                found = [(f, 1, r) for f, r in _EXACT.get(key[len(lead):], [])]
                if found:
                    break
    return found


def recognise(header: list[str], forced: dict[str, int] | None = None) -> dict[str, list[int]]:
    """field -> column positions (best first). `forced` (from a saved answer) wins over recognition."""
    best: dict[str, list[tuple[tuple, int]]] = {}
    for i, h in enumerate(header):
        for f, quality, rank in candidates(h or ""):
            best.setdefault(f, []).append(((quality, rank, i), i))
    out = {f: list(dict.fromkeys(i for _, i in sorted(v))) for f, v in best.items()}
    for f, i in (forced or {}).items():
        out[f] = [i] + [j for j in out.get(f, []) if j != i]
        for other, cols in list(out.items()):  # a column the person named for one field is not also used for another
            if other != f and i in cols and other not in (forced or {}):
                cols.remove(i)
                if not cols:
                    del out[other]
    return out


def table_kind(found: dict[str, list[int]]) -> str:
    """What kind of table this is, from the fields found in its header."""
    f = set(found)
    if f & {"home_value_band", "match_confidence", "foundation_assets_band"}:
        return "capacity"
    if "appeal_name" in f and "constituent_id" not in f:
        return "appeals"
    dated = bool(f & {"contact_date", "gift_date"})
    if "amount" not in f and "gift_id" not in f and f & {"contact_type", "action_type"} and dated:
        return "contacts"
    if f & {"amount", "gift_id", "payment_method", "gift_date"}:
        return "gifts"
    if "constituent_id" in f and f & set(DONOR_DETAIL_FIELDS):
        return "donors"
    return "unknown"


def columns_for(kind: str, found: dict[str, list[int]]) -> dict[str, list[int]]:
    """Only the fields this kind of table uses, with the shared headings settled ("Date", "Type", "Solicitor")."""
    found = dict(found)
    if kind == "contacts" and "contact_date" not in found and "gift_date" in found:
        found["contact_date"] = found["gift_date"]
    if kind == "donors" and "constituent_type" not in found and "gift_type" in found:
        found["constituent_type"] = found["gift_type"]  # "Type" in a donor file is the donor's type
    allowed = set(TABLE_FIELDS.get(kind, []))
    if kind == "gifts":
        allowed |= set(DONOR_DETAIL_FIELDS)  # one-file export: the donor's details repeated on every gift row
    out: dict[str, list[int]] = {}
    used: set[int] = set()
    # Settle each column once. Gift fields first, so "Gift Type" is never read as the donor's type.
    for f in sorted(allowed & set(found), key=lambda f: (f not in TABLE_FIELDS.get(kind, []), f)):
        cols = [i for i in found[f] if i not in used]
        if cols:
            out[f] = cols if f in MULTI else cols[:1]
            used.update(out[f])
    return out


# Cells that only a data row has: a date, an amount or plain number (a ZIP too), a phone number, an email
# address, or an ID such as "C104311" or "X-5010". A heading is never one of these.
_DATE_CELL = re.compile(r"\d{4}-\d{1,2}-\d{1,2}([T ].*)?|\d{1,2}[/-]\d{1,2}[/-]\d{2,4}([ T].*)?"
                        r"|\d{1,2}[- ][A-Za-z]{3,9}\.?[- ,]+\d{2,4}|[A-Za-z]{3,9}\.? \d{1,2},? \d{4}")
_NUMBER_CELL = re.compile(r"\(?\s*-?\s*(usd|\$)?\s*-?[\d,]*\d(\.\d+)?\s*\)?-?", re.I)
_PHONE_CELL = re.compile(r"\+?[\d\s().\-]+((x|ext\.?)\s*\d+)?", re.I)
_ID_CELL = re.compile(r"[A-Za-z]{1,3}-?\d{3,}")
_EMAIL_CELL = re.compile(r"[^@\s]+@[^@\s]+\.[^@\s]+")


def _is_data_cell(text: str) -> bool:
    if _DATE_CELL.fullmatch(text) or _NUMBER_CELL.fullmatch(text) or _ID_CELL.fullmatch(text) or _EMAIL_CELL.fullmatch(text):
        return True
    return bool(_PHONE_CELL.fullmatch(text)) and sum(ch.isdigit() for ch in text) >= 7


def looks_like_data(row: list[str]) -> bool:
    """True when any cell is a date, an amount, a phone number, an email address or an ID: a data row, not headings."""
    return any(_is_data_cell(str(cell or "").strip()) for cell in row if str(cell or "").strip())


def find_header(rows: list[list[str]], forced_for: callable = lambda header: None, look: int = 20) -> int:
    """Which row holds the headings. Title rows and blank rows above it are skipped.

    A row whose cells read as dates, amounts, phone numbers, email addresses or IDs is data and is never taken
    for the headings, even when some of its words ("Organization", "Acknowledged") look like headings. When no row
    has two recognised headings, the headings are taken to be the first row as wide as the table (title rows
    above it are narrower) that is not data; failing that, the first non-blank row. So the screen's question
    shows the export's real headings, and the saved answer matches next month's export with the same headings."""
    window = rows[:look]
    best, best_score = None, 1
    for n, row in enumerate(window):
        if forced_for(row):
            return n
        if looks_like_data(row):
            continue
        score = len(recognise(row))
        if score > best_score:
            best, best_score = n, score
    if best is not None:
        return best
    filled = [sum(1 for c in row if str(c or "").strip()) for row in window]
    width = max(filled, default=0)
    for n, row in enumerate(window):
        if filled[n] >= max(2, width / 2) and not looks_like_data(row):
            return n
    for n, count in enumerate(filled):
        if count:
            return n
    return 0
