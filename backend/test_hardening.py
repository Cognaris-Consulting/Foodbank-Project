"""The fixes from the review of saving and the desktop app: one bad entry never blocks saving, other websites
are refused, a second launch opens no second window, the first launch can bring over older files, /state tells
"saved but empty" from "never saved" and says when the start-up restore is still running.
All donor IDs, names and notes here are invented. No window is opened."""

from __future__ import annotations

import subprocess
import sys
import threading
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import app_main
from api import app as app_module
from api.app import app
from data import activity_log, last_files, store

BACKEND = Path(__file__).resolve().parent
SAMPLE = BACKEND.parent / "public" / "sample"
EMPTY = {"data": None, "lists": None, "trained": None, "trainedAsOf": None, "fingerprint": None, "result": None, "source": None}
EVIL = {"Origin": "https://evil.example", "Sec-Fetch-Site": "cross-site"}


def _activity(cid: str, notes: str = "", aid: str = "a1") -> dict:
    return {"id": aid, "constituent_id": cid, "date": "2026-12-11", "step": "Contacted", "channel": "called",
            "result": "spoke", "notes": notes}


def _sample_files():
    return [("files", (p.name, p.read_bytes(), "text/csv")) for p in sorted(SAMPLE.glob("p2_*.csv"))]


# ---- 1. one bad entry never blocks saving ----

def test_any_donor_id_the_reader_accepts_is_saved():
    client = TestClient(app)
    odd = ["C 1002", "1002.5", "AB/123", "../x", "x" * 64, "Ünïcode-7"]
    log = [_activity(cid, aid=f"a{n}") for n, cid in enumerate(odd)]
    assert client.put("/activities", json=log).json() == {"saved": len(odd)}
    assert [a["constituent_id"] for a in client.get("/state").json()["activities"]] == odd
    assert client.put("/assignments", json={cid: "Dana Reyes" for cid in odd}).status_code == 200
    assert client.put("/labels", json={"all": ["Board"], "byDonor": {cid: ["Board"] for cid in odd}}).status_code == 200
    state = client.get("/state").json()
    assert set(state["assignments"]) == set(odd) and set(state["labels"]["byDonor"]) == set(odd)


def test_one_bad_entry_is_left_out_and_the_rest_are_saved():
    client = TestClient(app)
    log = [_activity("C1001", aid="a1"), _activity("C1\x002", aid="a2"), _activity("x" * 65, aid="a3"),
           {"constituent_id": "C1003", "date": "not a date", "step": "Contacted"}, _activity("C1004", "y" * 2500, aid="a5")]
    answer = client.put("/activities", json=log).json()
    assert answer == {"saved": 2, "skipped": 3}
    kept = client.get("/state").json()["activities"]
    assert [a["id"] for a in kept] == ["a1", "a5"]
    assert len(kept[1]["notes"]) == activity_log.MAX_NOTES  # cut to the limit, the call itself kept
    # A list where nothing can be used replaces nothing.
    assert client.put("/activities", json=[_activity("\x07")]).status_code == 400
    assert len(client.get("/state").json()["activities"]) == 2
    # Labels: one donor that cannot be read is left out, the others are saved.
    labels = client.put("/labels", json={"all": ["Board"], "byDonor": {"C1001": ["Board"], "\x01": ["Board"], "C1004": "Board"}}).json()
    assert labels == {"all": ["Board"], "byDonor": {"C1001": ["Board"]}}


def test_a_single_activity_with_long_notes_is_still_refused_with_a_plain_message():
    with pytest.raises(activity_log.BadActivity, match="2000 characters"):
        activity_log.add(_activity("C1001", "z" * 2001))


# ---- 2. other websites are refused ----

def test_another_website_cannot_load_read_or_change_anything():
    client = TestClient(app, base_url="http://127.0.0.1:8000")
    app_module._loaded.update(EMPTY)
    refused = [
        client.post("/analyze", files=_sample_files(), data={"model": "false"}, headers=EVIL),
        client.post("/analyze", files=_sample_files(), data={"model": "false"}, headers={"Origin": "https://evil.example"}),
        client.get("/sample?model=false", headers={"Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "no-cors"}),
        client.post("/rank", json={}, headers=EVIL),
        client.get("/state", headers=EVIL),
        client.get("/state", headers={"Sec-Fetch-Site": "cross-site"}),
        client.put("/settings", json={"listSize": 3}, headers=EVIL),
        client.put("/assignments", json={"C1": "Eve"}, headers=EVIL),
        client.put("/labels", json={"all": [], "byDonor": {}}, headers=EVIL),
        client.put("/activities", json=[], headers=EVIL),
        client.delete("/activities", headers=EVIL),
        client.get("/state", headers={"Origin": "null"}),
        client.get("/state", headers={"Origin": "http://localhost:8000"}),  # not this address
    ]
    assert [r.status_code for r in refused] == [403] * len(refused)
    assert last_files.load() is None and app_module._loaded["data"] is None  # nothing was loaded or saved


def test_the_tools_own_page_and_programs_without_a_browser_still_work():
    client = TestClient(app, base_url="http://127.0.0.1:8000")
    same = {"Origin": "http://127.0.0.1:8000", "Sec-Fetch-Site": "same-origin"}
    assert client.put("/settings", json={"listSize": 9}, headers=same).status_code == 200
    assert client.get("/state", headers={"Sec-Fetch-Site": "same-origin"}).status_code == 200
    assert client.get("/state").status_code == 200  # curl, the tests
    # The screen run from source, on port 3000.
    dev = {"Origin": "http://localhost:3000", "Sec-Fetch-Site": "cross-site"}
    assert client.put("/settings", json={"listSize": 9}, headers=dev).status_code == 200
    # ... and its Export menu's download links (nothing is loaded here, so the answer is 409, not 403).
    download = {"Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "navigate"}
    assert client.get("/export/this-week", headers=download).status_code == 409


def test_the_installed_app_trusts_no_development_address(monkeypatch):
    monkeypatch.setattr(store, "is_app", lambda: True)
    assert app_module.dev_origins() == ()
    client = TestClient(app, base_url="http://127.0.0.1:8000")
    assert client.get("/state", headers={"Origin": "http://localhost:3000"}).status_code == 403
    download = {"Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "navigate"}
    assert client.get("/export/this-week", headers=download).status_code == 403


def test_the_development_screen_gets_cors_only_when_run_from_source():
    client = TestClient(app, base_url="http://127.0.0.1:8000")
    answer = client.get("/health", headers={"Origin": "http://localhost:3000"})
    assert answer.headers.get("access-control-allow-origin") == "http://localhost:3000"
    # The rule is added only when the program is not the installed app.
    source = (BACKEND / "api" / "app.py").read_text(encoding="utf-8")
    assert "if dev_origins():\n    app.add_middleware(\n        CORSMiddleware" in source


def test_the_test_name_testserver_is_not_accepted_by_the_tool_itself():
    shown = subprocess.run([sys.executable, "-c", "from api.app import ALLOWED_HOSTS; print(sorted(ALLOWED_HOSTS))"],
                           cwd=BACKEND, capture_output=True, text=True, timeout=120, check=True).stdout.strip()
    assert shown == "['127.0.0.1', 'localhost']"


# ---- 3. the Windows data folder, and --self-test with no console ----

def test_windows_keeps_the_data_in_local_not_roaming(tmp_path, monkeypatch):
    monkeypatch.delenv("DONOR_TOOL_DATA_DIR", raising=False)
    monkeypatch.setattr(sys, "frozen", True, raising=False)
    monkeypatch.setattr(sys, "platform", "win32")
    monkeypatch.setenv("LOCALAPPDATA", str(tmp_path / "Local"))
    monkeypatch.setenv("APPDATA", str(tmp_path / "Roaming"))
    assert store.data_dir() == tmp_path / "Local" / "Donor Tool"
    assert not (tmp_path / "Roaming").exists()


def test_self_test_with_no_console_writes_its_results_to_a_file(tmp_path, monkeypatch):
    monkeypatch.setenv("DONOR_TOOL_DATA_DIR", str(tmp_path))
    monkeypatch.setattr(sys, "stdout", None)
    code = app_main.self_test(store)
    assert code in (0, 1)
    text = (tmp_path / "donor-tool-self-test.log").read_text(encoding="utf-8")
    assert "api.app" in text and "data folder" in text


# ---- 4 and 5. a second launch, and bringing over older files ----

@pytest.fixture
def launch(tmp_path, monkeypatch):
    """Runs main() as far as it goes when a copy is already open. Nothing is shown and no port is taken."""
    import logging

    data = tmp_path / "data"
    monkeypatch.setenv("DONOR_TOOL_DATA_DIR", str(data))
    monkeypatch.delenv("DONOR_TOOL_IMPORT_FROM", raising=False)
    seen: list[str] = []
    monkeypatch.setattr(app_main, "find_place", lambda *a, **k: ("open", 8000, None))
    monkeypatch.setattr(app_main, "show_window", lambda *a, **k: seen.append("window") or True)
    monkeypatch.setattr(app_main, "open_browser", lambda url: seen.append("browser"))
    monkeypatch.setattr(app_main, "bring_forward", lambda: seen.append("forward"))
    monkeypatch.setattr(app_main, "tell", lambda *a, **k: seen.append("message"))
    monkeypatch.setattr(store, "screen_dir", lambda: tmp_path)
    before = (logging.root.handlers[:], logging.root.level, sys.stdout, sys.stderr)
    yield data, seen
    for handler in logging.root.handlers[:]:
        logging.root.removeHandler(handler)
        handler.close()
    for handler in before[0]:
        logging.root.addHandler(handler)
    logging.root.setLevel(before[1])
    sys.stdout, sys.stderr = before[2], before[3]


def test_a_second_launch_opens_no_second_window(launch):
    _, seen = launch
    assert app_main.main([]) == 0
    assert seen == ["forward"]
    seen.clear()
    assert app_main.main(["--browser"]) == 0  # started in the web browser: a tab, as before
    assert seen == ["browser"]


def _old_folder(tmp_path: Path) -> Path:
    old = tmp_path / "old-backend"
    old.mkdir()
    for name in store.IMPORT_FILES:
        (old / name).write_text(f'{{"from": "{name}"}}', encoding="utf-8")
    (old / "unrelated.txt").write_text("not ours", encoding="utf-8")
    return old


def test_the_first_launch_brings_over_the_older_files_once(tmp_path):
    old, new = _old_folder(tmp_path), tmp_path / "new"
    new.mkdir()
    assert store.import_old_files(old, new) == list(store.IMPORT_FILES)
    assert (new / "labels.json").read_text(encoding="utf-8") == '{"from": "labels.json"}'
    assert not (new / "unrelated.txt").exists()
    # Never again, and never over what is already there.
    (new / "labels.json").write_text('{"newer": true}', encoding="utf-8")
    (old / "labels.json").write_text('{"older": true}', encoding="utf-8")
    assert store.import_old_files(old, new) == []
    assert (new / "labels.json").read_text(encoding="utf-8") == '{"newer": true}'
    assert store.import_old_files(tmp_path / "missing", tmp_path / "empty") == []
    assert store.import_old_files(new, new) == []


def test_import_from_on_the_command_line_and_in_the_environment(tmp_path, launch, monkeypatch):
    data, _ = launch
    old = _old_folder(tmp_path)
    assert app_main.main(["--import-from", str(old)]) == 0
    assert (data / "activity-log.json").is_file() and (data / "claude-codes.json").is_file()
    other = tmp_path / "data2"
    monkeypatch.setenv("DONOR_TOOL_DATA_DIR", str(other))
    monkeypatch.setenv("DONOR_TOOL_IMPORT_FROM", str(old))
    assert app_main.main([]) == 0
    assert (other / "settings.json").is_file()


# ---- 6. saved but empty is not never saved ----

def test_state_says_what_has_ever_been_saved():
    client = TestClient(app)
    assert client.get("/state").json()["saved"] == {"activities": False, "labels": False, "settings": False, "assignments": False}
    client.put("/labels", json={"all": [], "byDonor": {}})
    client.put("/activities", json=[])
    client.put("/assignments", json={})
    state = client.get("/state").json()
    assert state["saved"] == {"activities": True, "labels": True, "settings": False, "assignments": True}
    assert state["activities"] == [] and state["assignments"] == {}


# ---- 7. the start-up restore still running ----

def test_state_says_when_the_restore_is_still_running(monkeypatch):
    client = TestClient(app)
    app_module._loaded.update(EMPTY)
    monkeypatch.setitem(app_module._restore, "started", True)
    monkeypatch.setattr(app_module, "STATE_WAIT_SECONDS", 0.05)
    app_module._restored.clear()
    try:
        state = client.get("/state").json()
        assert state["restoring"] is True and state["loaded"] is False
        app_module._restored.set()
        state = client.get("/state").json()
        assert state["restoring"] is False
    finally:
        app_module._restored.set()


# ---- 8. saves still on their way when the window closes ----

def test_closing_waits_for_saves_still_on_their_way(monkeypatch):
    assert app_module.wait_until_idle(0.1) is True
    with app_module._busy_lock:
        app_module._busy["count"] += 1

    def finish():
        time.sleep(0.2)
        with app_module._busy_lock:
            app_module._busy["count"] -= 1

    threading.Thread(target=finish).start()
    started = time.monotonic()
    assert app_module.wait_until_idle(1.5) is True
    assert 0.15 < time.monotonic() - started < 1.4
    # A save that never finishes does not hold the closing app for long.
    with app_module._busy_lock:
        app_module._busy["count"] += 1
    try:
        started = time.monotonic()
        assert app_module.wait_until_idle(0.2) is False
        assert time.monotonic() - started < 0.6
    finally:
        with app_module._busy_lock:
            app_module._busy["count"] -= 1


def test_a_save_is_counted_only_while_it_runs():
    client = TestClient(app)
    assert client.put("/settings", json={"listSize": 4}).status_code == 200
    assert app_module._busy["count"] == 0
