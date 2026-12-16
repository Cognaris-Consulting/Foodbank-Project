"""Every test gets its own empty folder for the files the back end saves, so a test can never read or
overwrite the real log, settings or saved export files on this laptop."""

import pytest

from data import last_files, saved


@pytest.fixture(autouse=True)
def _own_saved_files(tmp_path, monkeypatch):
    monkeypatch.setattr(last_files.save, "__defaults__", (tmp_path / "last-files",))
    monkeypatch.setattr(last_files.load, "__defaults__", (tmp_path / "last-files",))
    monkeypatch.setattr(last_files.clear, "__defaults__", (tmp_path / "last-files",))
    monkeypatch.setattr(saved.load_settings, "__defaults__", (tmp_path / "settings.json",))
    monkeypatch.setattr(saved.save_settings, "__defaults__", (tmp_path / "settings.json",))
    monkeypatch.setattr(saved.load_assignments, "__defaults__", (tmp_path / "assignments.json",))
    monkeypatch.setattr(saved.save_assignments, "__defaults__", (tmp_path / "assignments.json",))
