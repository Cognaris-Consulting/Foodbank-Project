"""One call that does everything: build the lists from the files read, add the model's predictions."""

from __future__ import annotations

from data.files import DonorData, check_files

from .formula import build_call_lists, merge_contacts, tracking_counts
from .models import build_model

ENGINE_VERSION = "1.1"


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
            activities: list[dict] | None = None) -> dict:
    """Returns the lists (CallLists), plus `model` on each donor and a `modelReport`.

    settings: as on the screen. No asOf (or asOf "today") means the computer's date.
    activities: the board's activity log (data/activity_log.py). Its calls, emails and letters are contact history:
    they start the quiet period and feed the model, together with any contact log in the export.
    trained: models already built for this data and date (from train()); a re-rank then does not retrain.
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
        for key in ("thankFirst", "thisWeek", "forDirector", "gaveThisYear", "all"):
            lists[key] = []
        lists["gaveThisYearCount"] = 0
        everyone = []
        missing = " and ".join(f"the {label.lower()} file" for label in check["missingRequired"])
        warnings.insert(0, f"Nobody is ranked yet: {missing} {'are' if len(check['missingRequired']) > 1 else 'is'} missing.")
    for rows in (lists["thisWeek"], lists["forDirector"], lists["gaveThisYear"], lists["all"], everyone):
        for row in rows:
            row["model"] = model["byDonor"].get(row["constituent_id"])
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
    }
