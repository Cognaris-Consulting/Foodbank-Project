"""The back end as a local web service, for the screen to call.

It listens on this computer only (127.0.0.1). Nothing is stored: files are read in memory,
the answer is returned, and that is all. The same app can later be put on a real server
behind a login without changing the code: run it with a different host.

Start it from the backend folder:   .venv/Scripts/python run.py serve
"""

from __future__ import annotations

import json
from pathlib import Path

from fastapi import Body, FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response

from data import activity_log, claude_codes, exports
from data.files import DonorData, read_files, read_folder
from logic.engine import ENGINE_VERSION, analyze

MAX_FILE_BYTES = 20 * 1024 * 1024
MAX_FILES = 12
SAMPLE_DIR = Path(__file__).resolve().parents[2] / "public" / "sample"

app = FastAPI(title="MCFB donor engine", version=ENGINE_VERSION, docs_url=None, redoc_url=None, openapi_url=None)
# Only the tool's own page, opened on this computer, may call the engine.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://127.0.0.1:3000"],
    allow_methods=["GET", "POST", "DELETE"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition"],
)

# The files most recently loaded, kept in memory so the Export menu and the Donated column can use them.
# One person uses this at a time, on one laptop. Nothing here is written to disk.
_loaded: dict = {"data": None, "lists": None}


def _remember(data: DonorData, result: dict) -> dict:
    _loaded["data"], _loaded["lists"] = data, result["lists"]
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
        data = read_files(loaded)
        return _remember(data, analyze(data, _settings(settings), with_model=model))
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
    data = read_folder(SAMPLE_DIR)
    return _remember(data, analyze(data, {}, with_model=model))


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


@app.delete("/activities")
def clear_activities() -> dict:
    """For a "Clear saved activity" button. Export the activities first."""
    return {"cleared": activity_log.clear()}
