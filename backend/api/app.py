"""The back end as a local web service, for the screen to call.

It listens on this computer only (127.0.0.1). What it remembers between launches is kept in the tool's
own data folder on this computer (data/store.py): the activity log, the labels, the settings, the
assignments and a copy of the export files loaded last. Nothing is sent anywhere.

When a built copy of the screen is present (the installed app), this program serves the screen too, so the
whole tool is one program at one address.

Start it from the backend folder:   .venv/Scripts/python run.py serve
"""

from __future__ import annotations

import hashlib
import json
import threading
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import Body, FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from fastapi.staticfiles import StaticFiles
from starlette.middleware.trustedhost import TrustedHostMiddleware

from data import activity_log, claude_codes, exports, labels as label_store, last_files, saved, store
from data.files import DonorData, read_files, read_folder
from logic.engine import ENGINE_VERSION, analyze, train
from logic.formula import DEFAULT_SETTINGS, _clean_settings
from logic.two_value import DEFAULT_WEIGHTS


def _as_of(settings: dict) -> str:
    """The as-of date the ranking will really use: a date that cannot be read falls back to the default."""
    return _clean_settings(settings, DEFAULT_WEIGHTS)[0]["asOf"]

MAX_FILE_BYTES = 20 * 1024 * 1024
MAX_FILES = 12
SCREEN_DIR = store.screen_dir()
# The installed app carries the sample inside its copy of the screen; the source folder has it in public/.
SAMPLE_DIR = (SCREEN_DIR if store.is_app() and SCREEN_DIR else Path(__file__).resolve().parents[2] / "public") / "sample"
# What the screen sends for a ranking (forEngine in use-board.ts). The saved settings hold more than this.
RANKING_KEYS = ("asOf", "quietDays", "thankMinAmount", "thankAfterDays", "listSize", "topCount",
                "organizationSlots", "newDonorSlots", "weights")

# The files most recently loaded, kept in memory so the Export menu and the Donated column can use them.
# One person uses this at a time, on one laptop. A copy of real export files is also kept on disk
# (data/last_files.py) so they come back after a restart; the sample never is.
_loaded: dict = {"data": None, "lists": None, "trained": None, "trainedAsOf": None, "fingerprint": None,
                 "result": None, "source": None}
# One piece of work at a time. A page can ask twice at once (a double click, a reload); the second waits its turn.
_work = threading.Lock()
_restored = threading.Event()
_restore = {"started": False}


@asynccontextmanager
async def _lifespan(_: FastAPI):
    """When the program starts: bring back the files loaded last. In the background, so the page can open
    while the models are being rebuilt. /state waits for it."""
    _restore["started"] = True
    threading.Thread(target=restore_last_files, daemon=True).start()
    yield


app = FastAPI(title="MCFB donor engine", version=ENGINE_VERSION, docs_url=None, redoc_url=None, openapi_url=None,
              lifespan=_lifespan)
# Only the tool's own page, opened on this computer, may call the engine.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://127.0.0.1:3000"],
    allow_methods=["GET", "POST", "PUT", "DELETE"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition"],
)
# Answer only when addressed as this computer. A web page elsewhere that points its own name at
# 127.0.0.1 is refused, so it cannot read donor data through the browser.
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost", "testserver"])


@app.middleware("http")
async def _page_rules(request, call_next):
    """The same rules next.config.ts sets when Next.js serves the page: it may talk only to this program."""
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("Referrer-Policy", "no-referrer")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
    if response.headers.get("content-type", "").startswith("text/html"):
        response.headers.setdefault("Cache-Control", "no-store")
        response.headers.setdefault("Content-Security-Policy", "; ".join([
            "default-src 'self'", "script-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline'",
            "img-src 'self' data: blob:", "font-src 'self' data:", "connect-src 'self'", "object-src 'none'",
            "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'"]))
    return response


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


def _fingerprint(files: list[tuple[str, bytes]]) -> str:
    digest = hashlib.sha256()
    for name, content in sorted(files):
        digest.update(name.encode("utf-8") + b"\0" + hashlib.sha256(content).digest())
    return digest.hexdigest()


def _ranking_settings() -> dict:
    """The saved settings, cut down to what a ranking uses."""
    settings = saved.load_settings() or {}
    return {key: settings[key] for key in RANKING_KEYS if key in settings}


def restore_last_files() -> bool:
    """After a restart: reads the export files loaded last and ranks them with the saved settings, so the
    board opens where it was left. Runs once, when the program starts. True if files came back."""
    try:
        if _loaded["data"] is not None:
            return False
        kept = last_files.load()
        if kept is None:
            return False
        files, fingerprint = kept
        if _fingerprint(files) != fingerprint:
            return False  # the copy was changed or cut short: better an empty board than a wrong one
        _analyze_and_remember(read_files(files), _ranking_settings(), True, fingerprint)
        return True
    except Exception:
        return False  # never stop the tool from opening
    finally:
        _restored.set()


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
        fingerprint = _fingerprint(loaded)
        result = _analyze_and_remember(read_files(loaded), _settings(settings), model, fingerprint)
        if result["fileCheck"]["ok"]:
            try:
                last_files.save(loaded, fingerprint)  # so the board comes back after a restart
            except OSError:
                result["warnings"].append("These files could not be saved on this computer, so they will need loading again after the tool is closed.")
        return result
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
    """What the page needs when it opens: the files loaded last (as read), the latest lists, the log, the labels,
    the settings and the assignments. All of it is also on disk, so the answer is the same after this program
    is restarted: at start-up the files loaded last are read back, and this call waits for that to finish."""
    if _restore["started"]:
        _restored.wait(timeout=110)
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
        # None until something has been saved: the screen then keeps its own defaults.
        "settings": saved.load_settings(),
        "assignments": saved.load_assignments(),
    }


@app.get("/settings")
def get_settings() -> dict:
    return {"settings": saved.load_settings()}


@app.put("/settings")
def put_settings(settings: dict = Body(...)) -> dict:
    """Send the screen's settings whenever one changes. They are read back when the tool next opens."""
    try:
        return {"settings": saved.save_settings(settings)}
    except saved.BadSaved as problem:
        raise HTTPException(status_code=400, detail=str(problem)) from None


@app.get("/assignments")
def get_assignments() -> dict:
    return {"assignments": saved.load_assignments()}


@app.put("/assignments")
def put_assignments(assignments: dict = Body(...)) -> dict:
    """Send { donor ID: staff name, or null for nobody }. Replaces what is saved."""
    try:
        return {"assignments": saved.save_assignments(assignments)}
    except saved.BadSaved as problem:
        raise HTTPException(status_code=400, detail=str(problem)) from None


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


# Last, so every call above wins over a file of the same name: the built screen, when there is one.
if SCREEN_DIR is not None:
    app.mount("/", StaticFiles(directory=SCREEN_DIR, html=True), name="screen")
