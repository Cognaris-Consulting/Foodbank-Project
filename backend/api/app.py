"""The back end as a local web service, for the screen to call.

It listens on this computer only (127.0.0.1). Nothing is stored: files are read in memory,
the answer is returned, and that is all. The same app can later be put on a real server
behind a login without changing the code: run it with a different host.

Start it from the backend folder:   .venv/Scripts/python run.py serve
"""

from __future__ import annotations

import json
from pathlib import Path

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware

from data.files import read_files, read_folder
from logic.engine import ENGINE_VERSION, analyze

MAX_FILE_BYTES = 20 * 1024 * 1024
MAX_FILES = 12
SAMPLE_DIR = Path(__file__).resolve().parents[2] / "public" / "sample"

app = FastAPI(title="MCFB donor engine", version=ENGINE_VERSION, docs_url=None, redoc_url=None, openapi_url=None)
# Only the tool's own page, opened on this computer, may call the engine.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://127.0.0.1:3000"],
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)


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
        return analyze(read_files(loaded), _settings(settings), with_model=model)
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
    return analyze(read_folder(SAMPLE_DIR), {}, with_model=model)
