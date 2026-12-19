"""One call that does everything: build the lists from the files read, add the model's predictions."""

from __future__ import annotations

from data.files import DonorData, check_files

from .formula import _clean_settings, build_call_lists, merge_contacts, tracking_counts
from .models import build_model
from .new_gifts import new_gifts
from .two_value import DEFAULT_WEIGHTS

ENGINE_VERSION = "1.1"
# Said instead of "the donor and gift files are missing" when the tool is asking which column is which.
CHOOSE_COLUMNS = "Choose which column is which in the window that opened, and the tool will read the export."
COLUMN_QUESTION_REPLACES = ("No donor file was found.", "No gift file was found.")


def contact_history(data: DonorData, activities: list[dict] | None = None) -> list[dict]:
    """The export's contact log (often none, with a one-file export) plus the board's own activity log.
    A contact found in both counts once. The notes typed on the board are never used."""
    return merge_contacts(data.contacts, activities)


def train(data: DonorData, as_of: str, contacts: list[dict] | None = None) -> dict:
    """Trains the prediction models. This is the slow part, so the result is worth keeping."""
    return build_model(data, as_of, contacts=contacts)


def data_as_read(data: DonorData) -> dict:
    """The files as the reader read them, for the screen (it no longer reads the files itself)."""
    return {
        "donors": data.donors, "gifts": data.gifts, "contacts": data.contacts, "capacity": data.capacity,
        "latestGiftDate": data.latest_gift_date, "files": data.files, "warnings": data.warnings,
        "unrecognised": data.unrecognised, "columnQuestions": data.column_questions,
    }


def analyze(data: DonorData, settings: dict | None = None, with_model: bool = True, trained: dict | None = None,
            activities: list[dict] | None = None, gifts_store: dict | None = None) -> dict:
    """Returns the lists (CallLists), plus `model` on each donor and a `modelReport`.

    settings: as on the screen. No asOf (or asOf "today") means the computer's date.
    activities: the board's activity log (data/activity_log.py). Its calls, emails and letters are contact history:
    they start the quiet period and feed the model, together with any contact log in the export.
    trained: models already built for this data and date (from train()); a re-rank then does not retrain.
    gifts_store: which gifts earlier imports saw (data/gifts_seen.py), for newGifts. None (the sample): no new gifts.
    """
    contacts = contact_history(data, activities)
    lists = build_call_lists(data, settings, contacts=contacts, include_everyone=True)
    # Everyone with a reason to contact, with nobody left out for a recent contact. The board uses it to
    # show a card for donors who are sitting in Contacted or Responded.
    everyone = lists.pop("everyone")
    if trained is not None:
        model = trained
    elif with_model:
        model = train(data, lists["asOf"], contacts)
    else:
        model = {"byDonor": {}, "report": {"available": False, "why": "Not requested."}}
    # A missing donor or gift file must never give a list that looks complete: rank nobody, and say why.
    check = check_files(data)
    warnings = list(data.warnings) + [w for w in lists["warnings"] if w not in data.warnings]
    if not check["ok"]:
        for key in ("thankFirst", "thisWeek", "forDirector", "gaveThisYear", "all", "waiting"):
            lists[key] = []
        lists["gaveThisYearCount"] = 0
        everyone = []
        gifts_store = None
        if data.column_questions:
            # The files are there; the tool only needs to be told which column is which. Saying the donor and gift
            # files are missing would send staff looking for an export they already gave.
            warnings = [w for w in warnings if not w.startswith(COLUMN_QUESTION_REPLACES)
                        and "Choose the right columns on the screen" not in w]
            warnings.insert(0, CHOOSE_COLUMNS)
        else:
            missing = " and ".join(f"the {label.lower()} file" for label in check["missingRequired"])
            warnings.insert(0, f"Nobody is ranked yet: {missing} {'are' if len(check['missingRequired']) > 1 else 'is'} missing.")
    for rows in (lists["thisWeek"], lists["forDirector"], lists["gaveThisYear"], lists["all"], everyone):
        for row in rows:
            row["model"] = model["byDonor"].get(row["constituent_id"])
    big_gift = _clean_settings(settings, DEFAULT_WEIGHTS)[0]["bigGiftAmount"]
    fresh = new_gifts(data, gifts_store, contacts, activities, big_gift)
    if fresh["newGiftsSummary"] is not None:
        fresh["newGiftsSummary"]["bigGiftAmount"] = big_gift
    return {
        "engine": {"name": "Python back end", "version": ENGINE_VERSION},
        "asOf": lists["asOf"],
        "asOfIsToday": lists["asOfIsToday"],
        "lists": lists,
        "everyone": everyone,
        "tracking": tracking_counts(data, lists["asOf"], contacts),
        "modelReport": model["report"],
        "files": data.files,
        # Which files arrived and which are missing. When ok is False the lists are empty on purpose.
        "fileCheck": check,
        "warnings": warnings,
        "latestGiftDate": data.latest_gift_date,
        # The files as read, so the screen needs no reader of its own.
        "data": data_as_read(data),
        # Tables whose gift date, amount or donor ID column could not be found: the screen asks which column is which.
        "needsColumns": data.column_questions,
        # Money gifts that arrived since the last import, largest first (logic/new_gifts.py), their total, and one
        # row per donor for a card in the board's Donated column.
        **fresh,
    }


# ---------------------------------------------------------------- the answer the screen gets over HTTP
#
# A 20,000-donor export ranks about 17,000 donors. Sending every detail of every row (each factor, fact and
# scoring item) made each answer about 150 MB. The screen gets a short row for each donor instead, and asks
# GET /donor/{id} for the rest when a card is opened. The full rows stay in the back end, for the exports.

# Fields of a ranked row that are only shown when a card is opened: sent by GET /donor/{id}, not in the lists.
# (riskWeight, capacityBoost and connectionBoost are the old card view's copies of the category scores.)
DETAIL_FIELDS = ("facts", "factors", "categories", "likelyGiftBasis", "riskWeight", "capacityBoost", "connectionBoost",
                 "talkingPoints")
# Of `chance`, the card face needs the figure and the count behind it; the sentences come with the detail.
# What the card face prints: the figure, its range and count, the words ("about 3 in 5"), the window and what "similar" means.
CHANCE_SHORT_KEYS = ("percent", "lowPercent", "highPercent", "similarCount", "inWords", "window", "basis", "group")
MODEL_SHORT_KEYS = ("band", "rank", "rankOf", "chance60Pct")


def short_row(row: dict) -> dict:
    """A ranked row without what only an opened card shows (the talking points, the scoring items and the reason
    for the next step all come with GET /donor/{id}). `nextStepDetail` keeps action and text (the card face);
    `chance` keeps the figure and count; `suggestedAsk` keeps low and high; `model` keeps band, rank, rankOf and
    chance60Pct. `promiseDue` stays, so a promise due is seen on the list."""
    out = {k: v for k, v in row.items() if k not in DETAIL_FIELDS}
    if isinstance(row.get("nextStepDetail"), dict):
        out["nextStepDetail"] = {k: row["nextStepDetail"].get(k) for k in ("action", "text")}
    if isinstance(row.get("chance"), dict):
        out["chance"] = {k: row["chance"].get(k) for k in CHANCE_SHORT_KEYS}
    if isinstance(row.get("suggestedAsk"), dict):
        out["suggestedAsk"] = {"low": row["suggestedAsk"].get("low"), "high": row["suggestedAsk"].get("high")}
    if isinstance(row.get("model"), dict):
        # The board shows the model's band only; the gift range and the rest come with the detail.
        out["model"] = {k: row["model"].get(k) for k in MODEL_SHORT_KEYS}
    out["detailOmitted"] = True
    return out


def for_screen(result: dict, with_data: bool) -> dict:
    """The answer as sent to the screen.

    - lists.thisWeek and lists.thankFirst: full rows (the cards on screen first).
    - lists.all, lists.forDirector, lists.gaveThisYear: short rows (short_row), with "detailOmitted": true.
    - everyoneElse: short rows for the donors in "everyone" who are NOT in lists.all (those left off only for the
      quiet period). The old "everyone" is lists.all + everyoneElse; it is no longer sent.
    - data: only when with_data (from /analyze, /sample and /state, never from /rank).
    """
    lists = dict(result["lists"])
    for key in ("all", "forDirector", "gaveThisYear"):
        lists[key] = [short_row(r) for r in lists.get(key, [])]
    listed = {r["constituent_id"] for r in result["lists"].get("all", [])}
    out = {k: v for k, v in result.items() if k not in ("lists", "everyone", "data")}
    out["lists"] = lists
    out["everyoneElse"] = [short_row(r) for r in result.get("everyone", []) if r["constituent_id"] not in listed]
    if with_data:
        out["data"] = result.get("data")
    return out


def donor_detail(result: dict, constituent_id: str) -> dict | None:
    """Everything the back end worked out for one donor in the latest ranking: their full ranked row (with facts,
    factors, scoring items and the chance sentences) and any Thank first rows. None if they are on no list."""
    row = None
    for rows in (result["lists"].get("thisWeek", []), result["lists"].get("all", []), result.get("everyone", []),
                 result["lists"].get("gaveThisYear", []), result["lists"].get("forDirector", [])):
        row = next((r for r in rows if r["constituent_id"] == constituent_id), None)
        if row is not None:
            break
    thanks = [t for t in result["lists"].get("thankFirst", []) if t["constituent_id"] == constituent_id]
    if row is None and not thanks:
        return None
    return {"constituent_id": constituent_id, "row": row, "thankFirst": thanks}
