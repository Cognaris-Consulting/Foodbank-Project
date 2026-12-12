"""One call that does everything: read the files, build the lists, add the model's predictions."""

from __future__ import annotations

from .formula import DEFAULT_SETTINGS, build_call_lists, tracking_counts
from data.files import DonorData, check_files
from .models import build_model

ENGINE_VERSION = "1.0"


def train(data: DonorData, as_of: str) -> dict:
    """Trains the prediction models. This is the slow part (about ten seconds), so the result is worth keeping."""
    return build_model(data, as_of)


def analyze(data: DonorData, settings: dict | None = None, with_model: bool = True, trained: dict | None = None) -> dict:
    """Returns the same shape the screen already uses (CallLists), plus `model` on each donor and a `modelReport`.

    Pass `trained` (from train()) to reuse models already built for this data and as-of date: the
    models depend only on the gift history, not on the sliders, so a re-rank does not need to retrain.
    """
    merged = {**DEFAULT_SETTINGS, **(settings or {})}
    lists = build_call_lists(data, merged)
    if trained is not None:
        model = trained
    elif with_model:
        model = train(data, merged["asOf"])
    else:
        model = {"byDonor": {}, "report": {"available": False, "why": "Not requested."}}
    # Everyone with a reason to contact, with nobody left out for a recent contact. The board uses it to
    # show a card for donors who are sitting in Contacted or Responded.
    everyone = build_call_lists(data, {**merged, "quietDays": -1})["all"]
    # A missing donor or gift file must never give a list that looks complete: rank nobody, and say why.
    check = check_files(data)
    warnings = list(data.warnings)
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
        "lists": lists,
        "everyone": everyone,
        "tracking": tracking_counts(data, merged["asOf"]),
        "modelReport": model["report"],
        "files": data.files,
        # Which files arrived and which are missing. When ok is False the lists are empty on purpose.
        "fileCheck": check,
        "warnings": warnings,
        "latestGiftDate": data.latest_gift_date,
    }
