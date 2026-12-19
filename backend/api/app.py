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
import time
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import Body, FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, PlainTextResponse, Response
from fastapi.staticfiles import StaticFiles

from data import activity_log, claude_codes, column_map, exports, gifts_seen, labels as label_store, last_files, saved, store
from data.files import DonorData, check_files, read_files, read_folder
from logic.engine import ENGINE_VERSION, analyze, contact_history, donor_detail, for_screen, train
from logic import formula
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
RANKING_KEYS = ("asOf", "quietDays", "shortQuietDays", "thankMinAmount", "thankAfterDays", "thankWithinDays", "listSize",
                "topCount", "organizationSlots", "newDonorSlots", "restDaysAfterGift", "orderBy", "weights", "bigGiftAmount")

# The files most recently loaded, kept in memory so the Export menu and the Donated column can use them.
# One person uses this at a time, on one laptop. A copy of real export files is also kept on disk
# (data/last_files.py) so they come back after a restart; the sample never is.
_loaded: dict = {"data": None, "lists": None, "trained": None, "trainedAsOf": None, "fingerprint": None,
                 "result": None, "source": None, "settings": None, "activityVersion": None}
# Goes up by one whenever the activity log changes, so a ranking made before a call was logged is redone.
_activity = {"version": 0}
# One piece of work at a time. A page can ask twice at once (a double click, a reload); the second waits its turn.
_work = threading.Lock()
_restored = threading.Event()
_restore = {"started": False}
# How long /state waits for the start-up restore before answering "still restoring" (the screen then asks again).
STATE_WAIT_SECONDS = 20


@asynccontextmanager
async def _lifespan(_: FastAPI):
    """When the program starts: bring back the files loaded last. In the background, so the page can open
    while the models are being rebuilt. /state waits for it."""
    _restore["started"] = True
    threading.Thread(target=restore_last_files, daemon=True).start()
    yield


app = FastAPI(title="MCFB donor engine", version=ENGINE_VERSION, docs_url=None, redoc_url=None, openapi_url=None,
              lifespan=_lifespan)

# Answer only when addressed as this computer. A web page elsewhere that points its own name at
# 127.0.0.1 is refused, so it cannot read donor data through the browser. (The tests add their own
# stand-in name, "testserver", in conftest.py; the tool itself never accepts it.)
ALLOWED_HOSTS = {"127.0.0.1", "localhost"}
# The paths that read or change donor data. A request for one of them from another website is refused.
_DATA_PATHS = ("/analyze", "/sample", "/rank", "/state", "/settings", "/assignments", "/labels", "/export", "/activities",
               "/donor", "/column-map")


def dev_origins() -> tuple[str, ...]:
    """The screen run from source (npm run dev) is a page on port 3000 that calls this program. The
    installed app serves its own page, so it trusts no other address at all."""
    return () if store.is_app() else ("http://localhost:3000", "http://127.0.0.1:3000")


# Only the tool's own page, opened on this computer, may call the engine. Run from source that includes the
# development screen on port 3000; the installed app needs no such rule, so it has none.
if dev_origins():
    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(dev_origins()),
        allow_methods=["GET", "POST", "PUT", "DELETE"],
        allow_headers=["*"],
        expose_headers=["Content-Disposition"],
    )


def from_another_site(method: str, path: str, host: str, headers) -> bool:
    """True for a request that another website made the browser send. A browser always says where a request
    came from: an Origin header on anything that can change something, and Sec-Fetch-Site on the rest.
    A program that is not a browser (the tests, curl) sends neither and is let through, as before."""
    origin = headers.get("origin")
    if origin is not None:
        return origin not in (f"http://{host}", *dev_origins())
    if headers.get("sec-fetch-site", "").lower() != "cross-site":
        return False
    is_data = any(path == p or path.startswith(p + "/") for p in _DATA_PATHS)
    if not is_data:
        return method not in ("GET", "HEAD")  # the page itself, its scripts and pictures
    # Run from source, the Export menu's download links go from the screen on port 3000 straight to this
    # program, as a plain download. Another site can start a download too, but can never read the file.
    dev_download = bool(dev_origins()) and method == "GET" and path.startswith("/export/") \
        and headers.get("sec-fetch-mode", "").lower() == "navigate"
    return not dev_download


# Saves still on their way, so the app can let them finish before it stops (see wait_until_idle).
_busy = {"count": 0}
_busy_lock = threading.Lock()


def wait_until_idle(seconds: float = 1.5) -> bool:
    """Waits up to `seconds` for every save or load in progress to finish. True if none is left."""
    until = time.monotonic() + seconds
    while True:
        with _busy_lock:
            if _busy["count"] == 0:
                return True
        if time.monotonic() >= until:
            return False
        time.sleep(0.02)


@app.middleware("http")
async def _guard(request, call_next):
    """Checks every request before anything else: addressed to this computer, and not sent by another website."""
    host = request.headers.get("host", "")
    if host.split(":")[0] not in ALLOWED_HOSTS:
        return PlainTextResponse("Invalid host header", status_code=400)
    if from_another_site(request.method, request.url.path, host, request.headers):
        return JSONResponse({"detail": "This tool only answers its own page."}, status_code=403)
    if request.method in ("GET", "HEAD", "OPTIONS"):
        return await call_next(request)
    with _busy_lock:
        _busy["count"] += 1
    try:
        return await call_next(request)
    finally:
        with _busy_lock:
            _busy["count"] -= 1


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


def _rank(data: DonorData, settings: dict, trained: dict | None) -> dict:
    """One ranking with the board's activity log as contact history, so a call logged today starts the quiet
    period. Call with _work held."""
    version = _activity["version"]
    if "bigGiftAmount" not in settings:
        # The screen may not send it with each ranking: the saved Settings value is used then (default $1,000).
        kept = (saved.load_settings() or {}).get("bigGiftAmount")
        settings = {**settings, **({"bigGiftAmount": kept} if kept is not None else {})}
    # New gifts since the last import come from real export files only, never the sample.
    store_now = gifts_seen.load() if _loaded["source"] == "files" else None
    result = analyze(data, settings, with_model=False, trained=trained, activities=activity_log.load(), gifts_store=store_now)
    _loaded.update({"lists": result["lists"], "result": result, "settings": dict(settings), "activityVersion": version})
    return result


def _train(data: DonorData, as_of: str) -> dict:
    """The models, trained with the export's contact log and the board's activity log as contact history."""
    return train(data, as_of, contacts=contact_history(data, activity_log.load()))


def _analyze_and_remember(data: DonorData, settings: dict, with_model: bool, fingerprint: str) -> dict:
    """Trains the models once per set of files and as-of date, then keeps them for fast re-ranks."""
    as_of = _as_of(settings)
    with _work:
        same = _loaded["fingerprint"] == fingerprint and _loaded["trainedAsOf"] == as_of and _loaded["trained"] is not None
        trained = _loaded["trained"] if same else _train(data, as_of) if with_model else None
        _loaded.update({"data": data, "trained": trained, "trainedAsOf": as_of if trained is not None else None,
                        "fingerprint": fingerprint, "source": "sample" if fingerprint == "sample" else "files"})
        return _rank(data, settings, trained)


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
        _analyze_and_remember(read_files(files, column_maps=column_map.load()), _ranking_settings(), True, fingerprint)
        return True
    except Exception:
        return False  # never stop the tool from opening
    finally:
        _restored.set()


def _need_loaded() -> tuple[DonorData, dict]:
    if _loaded["data"] is None:
        raise HTTPException(status_code=409, detail="Load the export files (or the sample) first.")
    _current_result()  # brings the lists up to date with the activity log first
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


def _plain(value):
    """For json.dumps: a NumPy number or array from the models as plain JSON."""
    if hasattr(value, "item"):
        return value.item()
    if hasattr(value, "tolist"):
        return value.tolist()
    raise TypeError(f"{type(value).__name__} cannot be sent")


def _json(body: dict) -> Response:
    """The answer written straight to JSON. A 20,000-donor answer is tens of megabytes, and FastAPI's own encoder
    walked every value of it first (1.4 s for each slider move, 3.6 s for a load); json.dumps takes a tenth of that."""
    return Response(content=json.dumps(body, ensure_ascii=False, allow_nan=False, separators=(",", ":"), default=_plain),
                    media_type="application/json")


@app.get("/health")
def health() -> dict:
    return {"ok": True, "engine": "Python back end", "version": ENGINE_VERSION}


@app.post("/analyze")
async def analyze_files(files: list[UploadFile] = File(...), settings: str | None = Form(None), model: bool = Form(True)) -> Response:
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
        chosen = _settings(settings)
        data = read_files(loaded, column_maps=column_map.load())
        if not check_files(data)["ok"]:
            # A file that fails the check (no gifts found, or columns to choose) never replaces files already
            # loaded: the answer says what is wrong, and the board keeps what it had.
            result = analyze(data, chosen, with_model=False, activities=activity_log.load())
            result["keptEarlierFiles"] = _loaded["data"] is not None
            if result["keptEarlierFiles"]:
                result["warnings"].append("The files loaded before are still in use until these can be read.")
            return _json(for_screen(result, with_data=True))
        try:
            # Notes every money gift in these files, so the answer can say which gifts are new since the last import.
            gifts_seen.record([gifts_seen.gift_key(g) for g in data.gifts if formula.is_money(g)], formula.today_iso())
        except OSError:
            pass  # the list of new gifts is then out of date, never wrong about the files themselves
        result = _analyze_and_remember(data, chosen, model, fingerprint)
        try:
            last_files.save(loaded, fingerprint)  # so the board comes back after a restart
        except OSError:
            result["warnings"].append("These files could not be saved on this computer, so they will need loading again after the tool is closed.")
        return _json(for_screen(result, with_data=True))
    except HTTPException:
        raise
    except Exception:
        # Never echo file contents or a stack trace back to the page.
        raise HTTPException(status_code=500, detail="The engine could not work with these files.") from None


@app.get("/sample")
def sample(model: bool = True) -> Response:
    """The same answer for the invented sample files that ship with the tool."""
    if not SAMPLE_DIR.is_dir():
        raise HTTPException(status_code=404, detail="The sample files are not here.")
    return _json(for_screen(_analyze_and_remember(read_folder(SAMPLE_DIR), {}, model, "sample"), with_data=True))


@app.post("/rank")
def rank(settings: dict = Body(default={})) -> Response:
    """Re-ranks the files loaded last with new settings (for the sliders). Fast: the models are not retrained
    unless the as-of date changed."""
    data, _ = _need_loaded()
    if not isinstance(settings, dict):
        raise HTTPException(status_code=400, detail="Settings could not be read.")
    as_of = _as_of(settings)
    try:
        with _work:
            if _loaded["trained"] is not None and _loaded["trainedAsOf"] != as_of:
                _loaded.update({"trained": _train(data, as_of), "trainedAsOf": as_of})
            result = _rank(data, settings, _loaded["trained"])
    except Exception:
        raise HTTPException(status_code=400, detail="Those settings could not be used.") from None
    # The files as read do not change with the settings, so they are not sent again (see /analyze and /state).
    return _json(for_screen(result, with_data=False))


def _current_result() -> dict | None:
    """The latest ranking, redone first if the activity log has changed since it was made."""
    if _loaded["data"] is None or _loaded["result"] is None:
        return None
    if _loaded["activityVersion"] != _activity["version"]:
        with _work:
            if _loaded["activityVersion"] != _activity["version"]:
                _rank(_loaded["data"], _loaded["settings"] or {}, _loaded["trained"])
    return _loaded["result"]


@app.get("/donor/{constituent_id}")
def donor(constituent_id: str) -> dict:
    """Everything worked out for one donor in the latest ranking, for an opened card: the full row (facts, factors,
    each scoring item, the chance sentences) and any Thank first rows."""
    if _loaded["data"] is None:
        raise HTTPException(status_code=409, detail="Load the export files (or the sample) first.")
    found = donor_detail(_current_result() or {"lists": {}}, constituent_id)
    if found is None:
        raise HTTPException(status_code=404, detail="That donor is not on any list right now.")
    return found


@app.get("/column-map")
def get_column_map() -> dict:
    """Every saved answer to "which column is which?": { heading signature: { field: heading } }."""
    return {"columnMaps": column_map.load()}


@app.put("/column-map")
def put_column_map(body: dict = Body(...)) -> dict:
    """Send { signature, mapping: { field: heading } } (the signature from needsColumns). Saved on this computer;
    the same export, and next month's export with the same headings, is then read without asking. Send the
    file to /analyze again afterwards."""
    if not isinstance(body, dict):
        raise HTTPException(status_code=400, detail="The column choices could not be read.")
    try:
        return {"columnMaps": column_map.remember(body.get("signature"), body.get("mapping"))}
    except column_map.BadColumnMap as problem:
        raise HTTPException(status_code=400, detail=str(problem)) from None


@app.delete("/column-map")
def delete_column_map(signature: str | None = None) -> dict:
    """"Choose the columns again": forgets the saved answer for one export (?signature=...) or, without one, every
    saved answer. The next time the export is loaded the tool asks which column is which (when it cannot tell)."""
    if signature is None:
        forgotten = column_map.forget_all()
        return {"columnMaps": {}, "forgotten": forgotten}
    before = column_map.load()
    rest = column_map.forget(signature)
    return {"columnMaps": rest, "forgotten": len(before) - len(rest)}


@app.get("/state")
def state() -> Response:
    """What the page needs when it opens: the files loaded last (as read), the latest lists, the log, the labels,
    the settings and the assignments. All of it is also on disk, so the answer is the same after this program
    is restarted: at start-up the files loaded last are read back, and this call waits for that to finish."""
    restoring = _restore["started"] and not _restored.wait(timeout=STATE_WAIT_SECONDS)
    data = _loaded["data"]
    current = None if restoring else _current_result()
    loaded = not restoring and data is not None and current is not None
    return _json({
        "loaded": loaded,
        # True while the files loaded last are still being read back after a start: the screen keeps showing
        # that it is loading and asks again, instead of opening the sample over them.
        "restoring": restoring,
        "source": _loaded["source"] if loaded else None,
        # The files as read (the same shape as "data" in the /analyze answer).
        "data": current["data"] if loaded else None,
        # The latest ranking, in the same shape as the /rank answer (no "data" inside: it is above).
        "result": for_screen(current, with_data=False) if loaded else None,
        "activities": activity_log.load(),
        "labels": label_store.load(),
        # None until something has been saved: the screen then keeps its own defaults.
        "settings": saved.load_settings(),
        "assignments": saved.load_assignments(),
        # Whether each has ever been saved on this computer, so "saved, and empty now" (the last label was
        # removed) is told apart from "never saved" (the first launch after an upgrade).
        "saved": {
            "activities": activity_log.ever_saved(),
            "labels": label_store.ever_saved(),
            "settings": saved.settings_ever_saved(),
            "assignments": saved.assignments_ever_saved(),
        },
    })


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
        added = activity_log.add(activity)
    except activity_log.BadActivity as problem:
        raise HTTPException(status_code=400, detail=str(problem)) from None
    _activity["version"] += 1  # the next /rank or /state uses it (a call logged today starts the quiet period)
    return added


@app.put("/activities")
def replace_activities(activities: list = Body(...)) -> dict:
    """Send the screen's whole log. The back end keeps the same copy, so exports and Undo stay in step.
    An entry that cannot be used is left out (and counted in "skipped") rather than stopping the save."""
    try:
        count = activity_log.replace_all(activities)
    except activity_log.BadActivity as problem:
        raise HTTPException(status_code=400, detail=str(problem)) from None
    _activity["version"] += 1
    skipped = len(activities) - count
    return {"saved": count, **({"skipped": skipped} if skipped else {})}


@app.delete("/activities")
def clear_activities() -> dict:
    """For a "Clear saved activity" button. Export the activities first."""
    cleared = activity_log.clear()
    _activity["version"] += 1
    return {"cleared": cleared}


# Last, so every call above wins over a file of the same name: the built screen, when there is one.
if SCREEN_DIR is not None:
    app.mount("/", StaticFiles(directory=SCREEN_DIR, html=True), name="screen")
