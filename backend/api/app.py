"""The back end as a local web service, for the screen to call.

It listens on this computer only (127.0.0.1). Export files are read in memory and never saved. Two small files on
this laptop carry over between loads: the activity log (what staff did) and last-load.json (IDs and dates from the
previous export, so the board can re-sync; see data/resync.py). The same app can later be put on a real server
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

from data import activity_log, claude_codes, exports, resync
from data.next_week import make_next_week
from data.files import DonorData, read_files, read_folder
from logic.engine import ENGINE_VERSION, analyze, train
from logic.formula import DEFAULT_SETTINGS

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
_loaded: dict = {"data": None, "lists": None, "trained": None, "trainedAsOf": None, "fingerprint": None, "changes": None}
# One piece of work at a time. A page can ask twice at once (a double click, a reload); the second waits its turn.
_work = threading.Lock()


def _analyze_and_remember(data: DonorData, settings: dict, with_model: bool, fingerprint: str) -> dict:
    """Trains the models once per set of files and as-of date, then keeps them for fast re-ranks."""
    as_of = settings.get("asOf", DEFAULT_SETTINGS["asOf"])
    with _work:
        same = _loaded["fingerprint"] == fingerprint and _loaded["trainedAsOf"] == as_of and _loaded["trained"] is not None
        trained = _loaded["trained"] if same else train(data, as_of) if with_model else None
        result = analyze(data, settings, with_model=False, trained=trained)
        _loaded.update({"data": data, "lists": result["lists"], "trained": trained,
                        "trainedAsOf": as_of if trained is not None else None, "fingerprint": fingerprint})
    return result


def _steps(settings: dict) -> list[str] | None:
    steps = settings.get("steps")
    return steps if isinstance(steps, list) and len(steps) >= 2 and all(isinstance(x, str) for x in steps) else None


def _digest(files: list[tuple[str, bytes]]) -> str:
    """Which files these are, for reusing the trained models. (Re-sync has its own fingerprint, from the content.)"""
    digest = hashlib.sha256()
    for name, content in sorted(files):
        digest.update(name.encode("utf-8") + b"\0" + hashlib.sha256(content).digest())
    return digest.hexdigest()


def _load(data: DonorData, settings: dict, model: bool, fingerprint: str) -> dict:
    """Score the export, then re-sync the board with it. Gifts after the default as-of date move the lists too."""
    settings = resync.effective_settings(settings, data)
    result = _analyze_and_remember(data, settings, model, fingerprint)
    resync.sync(data, result, steps=_steps(settings))
    _loaded["changes"] = result["changes"]
    return result


def _sample_files() -> list[tuple[str, bytes]]:
    return [(p.name, p.read_bytes()) for p in sorted(SAMPLE_DIR.iterdir())
            if p.suffix.lower() in (".csv", ".xlsx", ".xlsm") and "ANSWER_KEY" not in p.name.upper()]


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
        return _load(read_files(loaded), _settings(settings), model, _digest(loaded))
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
    return _load(read_folder(SAMPLE_DIR), {}, model, "sample")


@app.get("/sample/next-week")
def sample_next_week(model: bool = True) -> dict:
    """An invented "next week's export": the sample plus a few new gifts, so donors staff moved to Contacted or
    Responded move to Donated by themselves. Load /sample first, move some cards, then call this."""
    if not SAMPLE_DIR.is_dir():
        raise HTTPException(status_code=404, detail="The sample files are not here.")
    files, _plan = make_next_week(_sample_files(), activity_log.load())
    return _load(read_files(files), {}, model, _digest(files))


@app.post("/rank")
def rank(settings: dict = Body(default={})) -> dict:
    """Re-ranks the files loaded last with new settings (for the sliders). Fast: the models are not retrained
    unless the as-of date changed. Carries the board (stage, offList) and the last load's `changes`; it never re-syncs."""
    data, _ = _need_loaded()
    if not isinstance(settings, dict):
        raise HTTPException(status_code=400, detail="Settings could not be read.")
    try:
        settings = resync.effective_settings(settings, data)
        as_of = settings.get("asOf", DEFAULT_SETTINGS["asOf"])
        with _work:
            if _loaded["trained"] is not None and _loaded["trainedAsOf"] != as_of:
                _loaded.update({"trained": train(data, as_of), "trainedAsOf": as_of})
            result = analyze(data, settings, with_model=False, trained=_loaded["trained"])
            _loaded["lists"] = result["lists"]
        resync.attach_board(result, data, activity_log.load(), _steps(settings))
    except Exception:
        raise HTTPException(status_code=400, detail="Those settings could not be used.") from None
    result["changes"] = _loaded.get("changes")
    return result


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
        codes = claude_codes.codes_for([t["constituent_id"] for t in lists["thankFirst"]] + [r["constituent_id"] for r in lists["all"]])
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
    """Send the screen's whole log. The back end keeps the same copy of staff's records, so exports and Undo stay in
    step. Records re-sync wrote (source export, crm or undo) are kept even though the screen does not send them."""
    try:
        return {"saved": activity_log.replace_all(activities)}
    except activity_log.BadActivity as problem:
        raise HTTPException(status_code=400, detail=str(problem)) from None


@app.post("/activities/{activity_id}/undo")
def undo_activity(activity_id: str) -> dict:
    """Cancels one move (for example a move to Donated made by re-sync). Returns the undo record."""
    try:
        return resync.undo(activity_id)
    except KeyError:
        raise HTTPException(status_code=404, detail="There is no activity with that id.") from None
    except ValueError as problem:
        raise HTTPException(status_code=400, detail=str(problem)) from None


@app.post("/review/dismiss")
def dismiss_review(body: dict = Body(...)) -> dict:
    """Send { key } from changes.needsReview once a person has looked at it."""
    key = body.get("key")
    if not isinstance(key, str) or not resync.dismiss_review(key):
        raise HTTPException(status_code=404, detail="There is no open review item with that key.")
    return {"dismissed": key}


@app.post("/reset-sync")
def reset_sync() -> dict:
    """Forgets the previous export, so the next load is a fresh baseline. The activity log is kept."""
    resync.reset()
    return {"reset": True}


@app.delete("/activities")
def clear_activities() -> dict:
    """For a "Clear saved activity" button. Export the activities first."""
    return {"cleared": activity_log.clear()}
