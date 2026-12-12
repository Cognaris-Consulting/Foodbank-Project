"""The back end as a local web service, for the screen to call.

It listens on this computer only (127.0.0.1). Nothing is stored: files are read in memory,
the answer is returned, and that is all. The same app can later be put on a real server
behind a login without changing the code: run it with a different host.

Start it from the backend folder:   .venv/Scripts/python run.py serve
"""

from __future__ import annotations

import hashlib
import json
import threading
from pathlib import Path

from fastapi import Body, FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response

from data import activity_log, claude_codes, exports, labels as label_store
from data.files import DonorData, read_files, read_folder
from logic.engine import ENGINE_VERSION, analyze, train
from logic.formula import DEFAULT_SETTINGS, _clean_settings
from logic.two_value import DEFAULT_WEIGHTS


def _as_of(settings: dict) -> str:
    """The as-of date the ranking will really use: a date that cannot be read falls back to the default."""
    return _clean_settings(settings, DEFAULT_WEIGHTS)[0]["asOf"]

MAX_FILE_BYTES = 20 * 1024 * 1024
MAX_FILES = 12
SAMPLE_DIR = Path(__file__).resolve().parents[2] / "public" / "sample"

app = FastAPI(title="MCFB donor engine", version=ENGINE_VERSION, docs_url=None, redoc_url=None, openapi_url=None)
# Only the tool's own page, opened on this computer, may call the engine.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://127.0.0.1:3000"],
    allow_methods=["GET", "POST", "PUT", "DELETE"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition"],
)

# The files most recently loaded, kept in memory so the Export menu and the Donated column can use them.
# One person uses this at a time, on one laptop. Nothing here is written to disk.
_loaded: dict = {"data": None, "lists": None, "trained": None, "trainedAsOf": None, "fingerprint": None,
                 "result": None, "source": None}
# One piece of work at a time. A page can ask twice at once (a double click, a reload); the second waits its turn.
_work = threading.Lock()


def _analyze_and_remember(data: DonorData, settings: dict, with_model: bool, fingerprint: str) -> dict:
    """Trains the models once per set of files and as-of date, then keeps them for fast re-ranks."""
    as_of = _as_of(settings)
    with _work:
        same = _loaded["fingerprint"] == fingerprint and _loaded["trainedAsOf"] == as_of and _loaded["trained"] is not None
        trained = _loaded["trained"] if same else train(data, as_of) if with_model else None
        result = analyze(data, settings, with_model=False, trained=trained)
        _loaded.update({"data": data, "lists": result["lists"], "trained": trained,
                        "trainedAsOf": as_of if trained is not None else None, "fingerprint": fingerprint,
                        "result": result, "source": "sample" if fingerprint == "sample" else "files"})
    return result


def _need_loaded() -> tuple[DonorData, dict]:
    if _loaded["data"] is None:
        raise HTTPException(status_code=409, detail="Load the export files (or the sample) first.")
    return _loaded["data"], _loaded["lists"]


def _settings(text: str | None) -> dict:
    if not text:
        return {}
    try:
        value = json.loads(text)
    except ValueError:
        raise HTTPException(status_code=400, detail="Settings could not be read.") from None
    if not isinstance(value, dict):
        raise HTTPException(status_code=400, detail="Settings could not be read.")
    return value


@app.get("/health")
def health() -> dict:
    return {"ok": True, "engine": "Python back end", "version": ENGINE_VERSION}


@app.post("/analyze")
async def analyze_files(files: list[UploadFile] = File(...), settings: str | None = Form(None), model: bool = Form(True)) -> dict:
    """Send the export files (CSV or Excel). Returns the lists, the tracking counts and the model's predictions."""
    if len(files) > MAX_FILES:
        raise HTTPException(status_code=400, detail=f"Too many files. Send {MAX_FILES} or fewer.")
    loaded = []
    for f in files:
        content = await f.read(MAX_FILE_BYTES + 1)
        if len(content) > MAX_FILE_BYTES:
            raise HTTPException(status_code=413, detail="A file is larger than 20 MB.")
        loaded.append((f.filename or "file", content))
    try:
        digest = hashlib.sha256()
        for name, content in sorted(loaded):
            digest.update(name.encode("utf-8") + b"\0" + hashlib.sha256(content).digest())
        return _analyze_and_remember(read_files(loaded), _settings(settings), model, digest.hexdigest())
    except HTTPException:
        raise
    except Exception:
        # Never echo file contents or a stack trace back to the page.
        raise HTTPException(status_code=500, detail="The engine could not work with these files.") from None


@app.get("/sample")
def sample(model: bool = True) -> dict:
    """The same answer for the invented sample files that ship with the tool."""
    if not SAMPLE_DIR.is_dir():
        raise HTTPException(status_code=404, detail="The sample files are not here.")
    return _analyze_and_remember(read_folder(SAMPLE_DIR), {}, model, "sample")


@app.post("/rank")
def rank(settings: dict = Body(default={})) -> dict:
    """Re-ranks the files loaded last with new settings (for the sliders). Fast: the models are not retrained
    unless the as-of date changed."""
    data, _ = _need_loaded()
    if not isinstance(settings, dict):
        raise HTTPException(status_code=400, detail="Settings could not be read.")
    as_of = _as_of(settings)
    try:
        with _work:
            if _loaded["trained"] is not None and _loaded["trainedAsOf"] != as_of:
                _loaded.update({"trained": train(data, as_of), "trainedAsOf": as_of})
            result = analyze(data, settings, with_model=False, trained=_loaded["trained"])
            _loaded["lists"] = result["lists"]
            _loaded["result"] = result
    except Exception:
        raise HTTPException(status_code=400, detail="Those settings could not be used.") from None
    return result


@app.get("/state")
def state() -> dict:
    """What the page needs after a refresh: the files loaded last (as read), the latest lists, the log and the labels.
    The files are held in memory only, so they are gone if this program is restarted; the log and the labels are on disk."""
    data = _loaded["data"]
    loaded = data is not None and _loaded["result"] is not None
    return {
        "loaded": loaded,
        "source": _loaded["source"] if loaded else None,
        "data": {
            "donors": data.donors, "gifts": data.gifts, "contacts": data.contacts, "capacity": data.capacity,
            "latestGiftDate": data.latest_gift_date, "files": data.files, "warnings": data.warnings,
        } if loaded else None,
        "result": _loaded["result"] if loaded else None,
        "activities": activity_log.load(),
        "labels": label_store.load(),
    }


@app.get("/labels")
def get_labels() -> dict:
    return label_store.load()


@app.put("/labels")
def put_labels(labels: dict = Body(...)) -> dict:
    """Send { all: [label...], byDonor: { donor ID: [label...] } }. Replaces what is saved."""
    try:
        return label_store.save(labels)
    except label_store.BadLabels as problem:
        raise HTTPException(status_code=400, detail=str(problem)) from None


@app.get("/export/{kind}")
def export(kind: str, format: str = "csv", detail: str = "full") -> Response:
    """kind: this-week, activities or for-claude. format: csv or xlsx (the file for Claude is always CSV).
    detail (for-claude only): full = donor IDs and real values; deidentified = random codes and bands."""
    data, lists = _need_loaded()
    if format not in ("csv", "xlsx"):
        raise HTTPException(status_code=400, detail="The format must be csv or xlsx.")
    if detail not in ("full", "deidentified"):
        raise HTTPException(status_code=400, detail="The detail must be full or deidentified.")
    try:
        # Random codes, the same for a donor every week. The key stays in one file on this laptop.
        codes = claude_codes.codes_for([t["constituent_id"] for t in lists["thankFirst"]] + [r["constituent_id"] for r in lists["all"]]
                                       + [r["constituent_id"] for r in lists.get("gaveThisYear", [])])
        if kind == "this-week":
            built = exports.this_week_file(lists, format, codes)
        elif kind == "activities":
            built = exports.activities_file(activity_log.load(), data.donors, lists["asOf"], format)
        elif kind == "for-claude":
            built = exports.file_for_claude(lists, data.donors, detail, codes)
        else:
            raise HTTPException(status_code=404, detail="There is no export by that name.")
    except exports.NamesInClaudeFile as problem:
        raise HTTPException(status_code=500, detail=str(problem)) from None
    return Response(content=built["content"], media_type=built["mediaType"], headers={
        "Content-Disposition": f'attachment; filename="{built["fileName"]}"',
        "Cache-Control": "no-store",
        "X-Has-Names": "yes" if built["hasNames"] else "no",
    })


@app.get("/activities")
def list_activities() -> dict:
    """Every logged activity. When files are loaded, each also carries `givenSinceContact`, which fills the Donated column."""
    activities = activity_log.load()
    if _loaded["data"] is not None:
        activities = activity_log.with_gifts_since(activities, _loaded["data"].gifts)
    return {"activities": activities}


@app.post("/activities")
def add_activity(activity: dict = Body(...)) -> dict:
    """Send { constituent_id, date, step, channel?, result?, notes? }. Returns it with its id."""
    try:
        return activity_log.add(activity)
    except activity_log.BadActivity as problem:
        raise HTTPException(status_code=400, detail=str(problem)) from None


@app.put("/activities")
def replace_activities(activities: list = Body(...)) -> dict:
    """Send the screen's whole log. The back end keeps the same copy, so exports and Undo stay in step."""
    try:
        return {"saved": activity_log.replace_all(activities)}
    except activity_log.BadActivity as problem:
        raise HTTPException(status_code=400, detail=str(problem)) from None


@app.delete("/activities")
def clear_activities() -> dict:
    """For a "Clear saved activity" button. Export the activities first."""
    return {"cleared": activity_log.clear()}
