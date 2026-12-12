"""One call that does everything: read the files, build the lists, add the model's predictions."""

from __future__ import annotations

from .formula import DEFAULT_SETTINGS, build_call_lists, tracking_counts
from data.files import DonorData
from .models import build_model

ENGINE_VERSION = "1.0"


def analyze(data: DonorData, settings: dict | None = None, with_model: bool = True) -> dict:
    """Returns the same shape the screen already uses (CallLists), plus `model` on each donor and a `modelReport`."""
    merged = {**DEFAULT_SETTINGS, **(settings or {})}
    lists = build_call_lists(data, merged)
    model = build_model(data, merged["asOf"]) if with_model else {"byDonor": {}, "report": {"available": False, "why": "Not requested."}}
    for key in ("thisWeek", "forDirector", "all"):
        for row in lists[key]:
            row["model"] = model["byDonor"].get(row["constituent_id"])
    return {
        "engine": {"name": "Python back end", "version": ENGINE_VERSION},
        "lists": lists,
        "tracking": tracking_counts(data, merged["asOf"]),
        "modelReport": model["report"],
        "files": data.files,
        "warnings": data.warnings,
        "latestGiftDate": data.latest_gift_date,
    }
