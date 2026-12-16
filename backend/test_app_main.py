"""The app's entry point: which port it takes, and how it knows a copy is already open. No window is opened."""

from __future__ import annotations

import json
import socket
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest
from fastapi import FastAPI

import app_main


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _serve(health: bytes | None, page: bool):
    """A stand-in for another program on a port: answers /health and / as told."""
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            if self.path == "/health" and health is not None:
                body, kind = health, "application/json"
            elif self.path == "/" and page:
                body, kind = b"<!doctype html><title>x</title>", "text/html; charset=utf-8"
            else:
                self.send_response(404)
                self.end_headers()
                return
            self.send_response(200)
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *_):
            pass

    server = HTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


@pytest.fixture
def other_program():
    servers = []

    def start(health=None, page=False):
        server = _serve(health, page)
        servers.append(server)
        return server.server_address[1]

    yield start
    for server in servers:
        server.shutdown()
        server.server_close()


OURS = json.dumps({"ok": True, "engine": "Python back end", "version": "1"}).encode()


def test_it_only_ever_listens_on_this_computer():
    assert app_main.HOST == "127.0.0.1"
    assert app_main.PORTS == tuple(range(8000, 8011))
    sock = app_main.listen_on(_free_port())
    try:
        assert sock.getsockname()[0] == "127.0.0.1"
    finally:
        sock.close()


def test_a_free_port_is_taken_and_held():
    port = _free_port()
    kind, got, sock = app_main.find_place((port,))
    try:
        assert (kind, got) == ("new", port)
        assert app_main.listen_on(port) is None  # held: nothing else can take it now
    finally:
        sock.close()


def test_a_port_used_by_another_program_is_skipped(other_program):
    busy = other_program(health=b'{"ok": true, "engine": "something else"}', page=True)
    free = _free_port()
    assert not app_main.is_this_tool(busy)
    kind, got, sock = app_main.find_place((busy, free))
    sock.close()
    assert (kind, got) == ("new", free)


def test_a_copy_already_open_is_shown_and_no_second_one_started(other_program):
    open_copy = other_program(health=OURS, page=True)
    assert app_main.is_this_tool(open_copy) and app_main.shows_the_page(open_copy)
    assert app_main.find_place((open_copy, _free_port())) == ("open", open_copy, None)
    # ... also when it is not on the first port, because another program had that one.
    busy = other_program()
    assert app_main.find_place((busy, open_copy)) == ("open", open_copy, None)


def test_a_back_end_with_no_page_is_not_mistaken_for_the_app(other_program):
    """A developer's back end (run.py serve, no built screen) answers /health but has nothing to show."""
    dev = other_program(health=OURS, page=False)
    free = _free_port()
    kind, got, sock = app_main.find_place((dev, free))
    sock.close()
    assert (kind, got) == ("new", free)


def test_with_a_port_given_an_open_copy_is_not_reused(other_program):
    open_copy = other_program(health=OURS, page=True)
    assert app_main.find_place((open_copy,), reuse=False) is None


def test_nothing_free_means_no_place(other_program):
    assert app_main.find_place((other_program(), other_program())) is None


def test_health_answers_that_are_not_ours(other_program):
    assert not app_main.is_this_tool(_free_port())  # nothing there
    assert not app_main.is_this_tool(other_program(health=b"not json"))
    assert not app_main.is_this_tool(other_program(health=b'["ok"]'))
    assert not app_main.is_this_tool(other_program(health=b'{"ok": false, "engine": "Python back end"}'))


def test_the_back_end_starts_answers_and_stops():
    small = FastAPI()

    @small.get("/health")
    def health():
        return {"ok": True, "engine": "Python back end"}

    kind, port, sock = app_main.find_place((_free_port(),))
    back_end = app_main.BackEnd(small, sock)
    back_end.start()
    try:
        assert app_main.wait_until_answering(port, seconds=20, still_starting=back_end.alive)
    finally:
        back_end.stop()
    assert not back_end.alive()
    assert not app_main.is_this_tool(port)


def test_waiting_gives_up_when_the_back_end_has_stopped():
    assert app_main.wait_until_answering(_free_port(), seconds=30, still_starting=lambda: False) is False


def test_the_log_starts_fresh_each_launch_and_keeps_one_older_file(tmp_path):
    import logging
    import sys

    before = (logging.root.handlers[:], logging.root.level, sys.stdout, sys.stderr)
    try:
        (tmp_path / app_main.LOG_NAME).write_text("the launch before", encoding="utf-8")
        path = app_main.start_log(tmp_path)
        app_main.log.error("something went wrong")
        logging.shutdown()
        assert path == tmp_path / app_main.LOG_NAME
        assert "something went wrong" in path.read_text(encoding="utf-8")
        assert "the launch before" not in path.read_text(encoding="utf-8")
        assert (tmp_path / "donor-tool.old.log").read_text(encoding="utf-8") == "the launch before"
    finally:
        for handler in logging.root.handlers[:]:
            logging.root.removeHandler(handler)
            handler.close()
        for handler in before[0]:
            logging.root.addHandler(handler)
        logging.root.setLevel(before[1])
        sys.stdout, sys.stderr = before[2], before[3]


def test_a_windowed_program_with_no_console_gets_one(tmp_path, monkeypatch):
    """On Windows a windowed program has sys.stdout and sys.stderr set to None: printing would crash."""
    import logging
    import sys

    before = (logging.root.handlers[:], logging.root.level)
    monkeypatch.setattr(sys, "stdout", None)
    monkeypatch.setattr(sys, "stderr", None)
    try:
        app_main.start_log(tmp_path)
        print("a line that would have crashed")
        sys.stderr.write("so would this\n")
        logging.shutdown()
        text = (tmp_path / app_main.LOG_NAME).read_text(encoding="utf-8")
        assert "a line that would have crashed" in text and "so would this" in text
    finally:
        for handler in logging.root.handlers[:]:
            logging.root.removeHandler(handler)
            handler.close()
        for handler in before[0]:
            logging.root.addHandler(handler)
        logging.root.setLevel(before[1])
