"""Every test writes the activity log, last-load.json and the code key to its own temporary folder, never to backend/."""

import pytest


@pytest.fixture(autouse=True)
def _local_files_in_tmp(tmp_path, monkeypatch):
    from data import activity_log, claude_codes, resync

    monkeypatch.setattr(activity_log, "LOG_PATH", tmp_path / "activity-log.json")
    monkeypatch.setattr(resync, "LAST_LOAD_PATH", tmp_path / "last-load.json")
    if claude_codes.codes_for.__defaults__:
        monkeypatch.setattr(claude_codes.codes_for, "__defaults__", (tmp_path / "claude-codes.json",))
