"""Where the tool keeps what it must remember between one launch and the next.

Run from the source folder (a developer's laptop), that is the backend folder itself, as before.
Run as the installed app, it is the person's own application-data folder, because the app's own
folder is replaced by every update and, on some systems, cannot be written to at all:

    Mac       ~/Library/Application Support/Donor Tool
    Windows   %LOCALAPPDATA%\\Donor Tool   (Local, not Roaming: a roaming profile would copy donor data to other PCs)
    Linux     ~/.local/share/donor-tool

Set DONOR_TOOL_DATA_DIR to use another folder. Everything in it stays on this computer.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import sys
from pathlib import Path

APP_NAME = "Donor Tool"
_BACKEND = Path(__file__).resolve().parents[1]


def is_app() -> bool:
    """True when this is the packaged app, not the source folder."""
    return bool(getattr(sys, "frozen", False))


def data_dir() -> Path:
    given = os.environ.get("DONOR_TOOL_DATA_DIR")
    if given:
        path = Path(given).expanduser()
    elif not is_app():
        return _BACKEND
    elif sys.platform == "darwin":
        path = Path.home() / "Library" / "Application Support" / APP_NAME
    elif sys.platform == "win32":
        # Local, never Roaming: on a work network the Roaming folder is copied to a server and to every PC the
        # person signs in to, and this folder holds a full copy of the donor export.
        path = Path(os.environ.get("LOCALAPPDATA") or Path.home() / "AppData" / "Local") / APP_NAME
    else:
        path = Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local" / "share") / "donor-tool"
    path.mkdir(parents=True, exist_ok=True)
    private(path, folder=True)
    return path


def screen_dir() -> Path | None:
    """The built screen (the web page), when there is one for the back end to serve itself."""
    given = os.environ.get("DONOR_TOOL_SCREEN_DIR")
    if given:
        path = Path(given).expanduser()
    elif is_app():
        path = Path(getattr(sys, "_MEIPASS", _BACKEND)) / "screen"
    else:
        path = _BACKEND.parent / "out"
    return path if (path / "index.html").is_file() else None


def private(path: Path, folder: bool = False) -> None:
    """Only this computer's user may open it. Does nothing where the system has no such setting (Windows)."""
    try:
        os.chmod(path, 0o700 if folder else 0o600)
    except OSError:
        pass


def write_json(path: Path, value) -> None:
    """Writes the whole file or none of it: a crash never leaves it half-written."""
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(value, indent=1, allow_nan=False), encoding="utf-8")
    private(temporary)
    temporary.replace(path)


# ---- donor IDs in the saved files ----

MAX_DONOR_ID = 64
_CONTROL = re.compile(r"[\x00-\x1f\x7f-\x9f]")


def valid_donor_id(value) -> bool:
    """Any donor ID the file reader accepts: text that is not blank, up to 64 characters, with no control
    characters. Spaces, dots and slashes are fine: a donor ID is only ever stored inside a file, never used
    as a file or folder name."""
    return isinstance(value, str) and bool(value.strip()) and len(value) <= MAX_DONOR_ID and not _CONTROL.search(value)


# ---- bringing over the files from a copy run from source ----

# What the tool remembers, file by file. A copy of the export (last-files/) is not brought over: it is
# easier and safer to drop the export again.
IMPORT_FILES = ("activity-log.json", "labels.json", "settings.json", "assignments.json", "claude-codes.json")


def import_old_files(source: Path, target: Path) -> list[str]:
    """Copies the saved files from an older folder (for example the backend folder of a copy run from
    source) into the data folder, once: only when the data folder has none of them yet, so nothing that
    is already there is ever replaced. Returns the names copied. Never searches the disk: the folder is given."""
    source, target = Path(source).expanduser(), Path(target)
    try:
        if not source.is_dir() or source.resolve() == target.resolve():
            return []
    except OSError:
        return []
    if any((target / name).exists() for name in IMPORT_FILES):
        return []  # not a first launch: keep what is here
    copied = []
    for name in IMPORT_FILES:
        old = source / name
        if not old.is_file():
            continue
        temporary = target / (name + ".import.tmp")
        try:
            shutil.copyfile(old, temporary)
            private(temporary)
            temporary.replace(target / name)
            copied.append(name)
        except OSError:
            temporary.unlink(missing_ok=True)
    return copied
