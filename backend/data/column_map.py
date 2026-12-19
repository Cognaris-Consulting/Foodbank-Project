"""The answers staff gave to "which column is which?", kept on this computer so each export is asked about once.

    column-map.json   { heading signature: { field: heading as it appears in the export } }

A heading signature is the export's headings, compared loosely (see columns.compact), sorted and joined by "|".
The same export run again next month has the same signature, so the saved answer is used without asking.
The file holds headings only, never a donor's details.

For the API:
    load() -> dict                                   every saved answer
    remember(signature, mapping) -> dict             save one answer (checked first); returns all of them
    forget(signature) -> dict                        remove one answer; returns the rest
    forget_all() -> int                              remove every answer; returns how many there were
    apply_column_map(header, maps) -> dict | None    pure: {field: column position} for a header, or None
Pass load() to data.files.read_files(files, column_maps=...) so saved answers are used before recognition.
"""

from __future__ import annotations

import json
import threading
from pathlib import Path

from . import store
from .columns import MAPPABLE_FIELDS, compact

PATH = store.data_dir() / "column-map.json"
MAX_EXPORTS = 100
MAX_SIGNATURE_CHARS = 8_000
MAX_HEADING_CHARS = 200
_lock = threading.Lock()


class BadColumnMap(ValueError):
    pass


def signature(header: list[str]) -> str:
    """The same for the same export, whatever the column order, spacing or capitals."""
    return "|".join(sorted({compact(h) for h in header if str(h or "").strip() and compact(h)}))


def _checked_one(sig, mapping) -> dict[str, str]:
    if not isinstance(sig, str) or not sig or len(sig) > MAX_SIGNATURE_CHARS:
        raise BadColumnMap("The export's headings could not be read.")
    if not isinstance(mapping, dict) or not mapping or len(mapping) > len(MAPPABLE_FIELDS):
        raise BadColumnMap("Choose at least one column.")
    known = set(sig.split("|"))
    cleaned: dict[str, str] = {}
    used: set[str] = set()
    for field, heading in mapping.items():
        if field not in MAPPABLE_FIELDS:
            raise BadColumnMap(f'"{field}" is not something the tool reads.')
        if not isinstance(heading, str) or not heading.strip() or len(heading) > MAX_HEADING_CHARS:
            raise BadColumnMap("A column name is missing or too long.")
        if compact(heading) not in known:
            raise BadColumnMap(f'The export has no column called "{heading.strip()}".')
        if compact(heading) in used:
            raise BadColumnMap(f'The column "{heading.strip()}" was chosen twice.')
        used.add(compact(heading))
        cleaned[field] = heading.strip()
    return cleaned


def _checked(value) -> dict:
    if not isinstance(value, dict) or len(value) > MAX_EXPORTS:
        raise BadColumnMap("The saved column choices could not be read.")
    return {sig: _checked_one(sig, m) for sig, m in value.items()}


def load(path: Path = PATH) -> dict:
    try:
        return _checked(json.loads(path.read_text(encoding="utf-8")))
    except (OSError, ValueError):
        return {}


def remember(sig, mapping, path: Path = PATH) -> dict:
    """Saves one export's answer over any earlier one for the same headings."""
    cleaned = _checked_one(sig, mapping)
    with _lock:
        maps = load(path)
        maps.pop(sig, None)
        maps[sig] = cleaned
        while len(maps) > MAX_EXPORTS:  # the oldest answer goes first
            maps.pop(next(iter(maps)))
        store.write_json(path, maps)
    return maps


def forget(sig, path: Path = PATH) -> dict:
    with _lock:
        maps = load(path)
        if maps.pop(sig, None) is not None:
            store.write_json(path, maps)
    return maps


def forget_all(path: Path = PATH) -> int:
    with _lock:
        count = len(load(path))
        store.write_json(path, {})
    return count


def apply_column_map(header: list[str], maps: dict | None) -> dict[str, int] | None:
    """{field: column position} from the saved answer for this header, or None when there is none. Pure."""
    if not maps:
        return None
    mapping = maps.get(signature(header))
    if not mapping:
        return None
    position = {}
    for i, h in enumerate(header):
        position.setdefault(compact(h or ""), i)
    out = {f: position[compact(h)] for f, h in mapping.items() if compact(h) in position}
    return out or None
