"""What the tool remembers between one launch and the next: the settings, the assignments and the files loaded last."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from api import app as app_module
from api.app import app
from data import last_files, saved

SAMPLE = Path(__file__).resolve().parents[1] / "public" / "sample"
EMPTY = {"data": None, "lists": None, "trained": None, "trainedAsOf": None, "fingerprint": None, "result": None, "source": None}


def _sample_files():
    return [("files", (p.name, p.read_bytes(), "text/csv")) for p in sorted(SAMPLE.glob("p2_*.csv"))]


def _restart():
    """What closing and reopening the tool does to the back end: everything in memory is gone."""
    app_module._loaded.update(EMPTY)
    app_module._restored.clear()


def test_settings_are_saved_and_come_back():
    client = TestClient(app)
    assert client.get("/state").json()["settings"] is None  # nothing saved yet: the screen keeps its defaults
    sent = {"asOf": "2026-12-11", "listSize": 12, "orderBy": "expected_value", "bigGiftAmount": 2500,
            "weights": {"givingHabit": 10, "timing": 60, "connection": 30, "pastGiving": 50, "capacity": 50}}
    assert client.put("/settings", json=sent).json() == {"settings": sent}
    _restart()
    assert client.get("/state").json()["settings"] == sent
    assert client.get("/settings").json() == {"settings": sent}
    # A save that cannot be used replaces nothing.
    assert client.put("/settings", json=["not", "settings"]).status_code in (400, 422)
    assert client.put("/settings", json={"notes": "x" * 30_000}).status_code == 400
    assert client.get("/settings").json() == {"settings": sent}


def test_assignments_are_saved_and_checked():
    client = TestClient(app)
    assert client.get("/state").json()["assignments"] == {}
    answer = client.put("/assignments", json={"C106405": "  Dana   Reyes ", "C100001": None}).json()
    assert answer == {"assignments": {"C106405": "Dana Reyes", "C100001": None}}
    _restart()
    assert client.get("/state").json()["assignments"] == answer["assignments"]
    # A map in which nothing can be used replaces nothing.
    assert client.put("/assignments", json={"C1": 7}).status_code == 400
    assert client.put("/assignments", json={"C1\n": "Dana"}).status_code == 400
    assert client.get("/assignments").json() == answer
    # One entry that cannot be used is left out; it never stops the others being saved. A long name is cut.
    mixed = client.put("/assignments", json={"C106405": "Dana Reyes", "C1": 7, "C2": "x" * 41}).json()["assignments"]
    assert mixed == {"C106405": "Dana Reyes", "C2": "x" * 40}


def test_the_board_comes_back_after_a_restart():
    """Load an export, change a setting, log a call, close the tool, open it: everything is where it was."""
    _restart()
    client = TestClient(app)
    assert client.post("/analyze", files=_sample_files(), data={"model": "false"}).status_code == 200
    client.put("/settings", json={"asOf": "2026-12-11", "listSize": 7, "steps": ["To contact"], "orderBy": "priority"})
    client.put("/activities", json=[{"id": "a1", "constituent_id": "C106405", "date": "2026-12-11", "step": "Contacted",
                                     "channel": "called", "result": "spoke", "notes": "will give in January"}])
    _restart()
    assert client.get("/state").json()["loaded"] is False  # memory really is empty
    assert app_module.restore_last_files() is True
    after = client.get("/state").json()
    assert after["loaded"] is True and after["source"] == "files"
    assert len(after["data"]["donors"]) == 906 and len(after["data"]["gifts"]) == 3021
    assert len(after["result"]["lists"]["thisWeek"]) == 7  # ranked with the saved settings, not the defaults
    assert after["activities"][0]["notes"] == "will give in January"
    # The export still works straight after a restart, with nothing dropped again.
    assert client.get("/export/this-week?format=csv").status_code == 200


def test_progress_carries_over_to_the_next_export():
    """A call logged against one export is still on the donor when next week's export is loaded."""
    _restart()
    client = TestClient(app)
    client.post("/analyze", files=_sample_files(), data={"model": "false"})
    logged = [{"id": "a1", "constituent_id": "C106405", "date": "2026-12-11", "step": "Contacted", "channel": "called", "result": "spoke", "notes": ""}]
    client.put("/activities", json=logged)
    # Next week's export: the same donors, read again from new files.
    newer = [("files", (f"next-week-{p.name}", p.read_bytes(), "text/csv")) for p in sorted(SAMPLE.glob("p2_*.csv"))]
    assert client.post("/analyze", files=newer, data={"model": "false"}).status_code == 200
    state = client.get("/state").json()
    assert [a["id"] for a in state["activities"]] == ["a1"]
    kept, _ = last_files.load()
    assert all(name.startswith("next-week-") for name, _ in kept)  # the saved copy is the newest export


def test_a_damaged_copy_is_not_read_back(tmp_path):
    _restart()
    client = TestClient(app)
    client.post("/analyze", files=_sample_files(), data={"model": "false"})
    folder = last_files.load.__defaults__[0]
    first = folder / "00.dat"
    first.write_bytes(first.read_bytes() + b"C999999,Changed\n")
    _restart()
    assert app_module.restore_last_files() is False
    assert client.get("/state").json()["loaded"] is False


def test_the_sample_and_an_incomplete_load_are_never_saved():
    _restart()
    client = TestClient(app)
    assert client.get("/sample?model=false").status_code == 200
    assert last_files.load() is None
    only_donors = [f for f in _sample_files() if "constituents" in f[1][0]]
    assert client.post("/analyze", files=only_donors, data={"model": "false"}).json()["fileCheck"]["ok"] is False
    assert last_files.load() is None


def test_only_this_computer_is_answered():
    client = TestClient(app)
    assert client.get("/health", headers={"Host": "127.0.0.1:8000"}).status_code == 200
    assert client.get("/health", headers={"Host": "localhost:8000"}).status_code == 200
    assert client.get("/health", headers={"Host": "evil.example"}).status_code == 400


def test_saved_settings_survive_a_file_that_cannot_be_read(tmp_path):
    path = tmp_path / "broken.json"
    path.write_text("{ not json", encoding="utf-8")
    assert saved.load_settings(path) is None and saved.load_assignments(path) == {}
