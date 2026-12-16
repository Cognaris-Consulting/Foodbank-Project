"""Every test gets its own empty folder for the files the back end saves, so a test can never read or
overwrite the real log, labels, settings or saved export files on this laptop."""

import pytest

from api import app as app_module
from data import activity_log, column_map, gifts_seen, labels, last_files, saved

# Starlette's test client calls itself "testserver". Only the tests accept that name; the tool never does.
app_module.ALLOWED_HOSTS.add("testserver")


@pytest.fixture(autouse=True)
def _own_saved_files(tmp_path, monkeypatch):
    monkeypatch.setattr(last_files.save, "__defaults__", (tmp_path / "last-files",))
    monkeypatch.setattr(last_files.load, "__defaults__", (tmp_path / "last-files",))
    monkeypatch.setattr(last_files.clear, "__defaults__", (tmp_path / "last-files",))
    monkeypatch.setattr(saved.load_settings, "__defaults__", (tmp_path / "settings.json",))
    monkeypatch.setattr(saved.save_settings, "__defaults__", (tmp_path / "settings.json",))
    monkeypatch.setattr(saved.settings_ever_saved, "__defaults__", (tmp_path / "settings.json",))
    monkeypatch.setattr(saved.load_assignments, "__defaults__", (tmp_path / "assignments.json",))
    monkeypatch.setattr(saved.save_assignments, "__defaults__", (tmp_path / "assignments.json",))
    monkeypatch.setattr(saved.assignments_ever_saved, "__defaults__", (tmp_path / "assignments.json",))
    for name in ("load", "add", "replace_all", "clear", "ever_saved"):
        monkeypatch.setattr(getattr(activity_log, name), "__defaults__", (tmp_path / "activity-log.json",))
    for name in ("load", "save", "ever_saved"):
        monkeypatch.setattr(getattr(labels, name), "__defaults__", (tmp_path / "labels.json",))
    for name in ("load", "remember", "forget", "forget_all"):
        monkeypatch.setattr(getattr(column_map, name), "__defaults__", (tmp_path / "column-map.json",))
    for name in ("load", "record", "ever_saved"):
        monkeypatch.setattr(getattr(gifts_seen, name), "__defaults__", (tmp_path / "gifts-seen.json",))
