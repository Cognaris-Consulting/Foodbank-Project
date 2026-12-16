"""The donor tool as one program: what runs when someone double-clicks the app.

It starts the back end on this computer only (127.0.0.1), waits until it answers, and shows the tool's
page in a window of its own. Closing the window stops the back end and ends the program. Nothing is
sent anywhere.

    Donor Tool                 the window
    Donor Tool --browser       no window: open the page in the usual web browser and keep serving
    Donor Tool --no-window     serve only and print the address (for tests)
    Donor Tool --port 8765     use this port and no other (for tests)
    Donor Tool --self-test     check every part of the app can be loaded, show nothing, and stop
    Donor Tool --import-from FOLDER   on the first launch, bring over the saved files from that folder
                               (for example the backend folder of a copy run from source)

From the source folder:  .venv/bin/python app_main.py   (run `npm run build:app` first, so there is a page to show)
"""

from __future__ import annotations

import argparse
import json
import logging
import multiprocessing
import os
import signal
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

HOST = "127.0.0.1"  # this computer only. Never anything else: the answers contain donor names.
PORTS = tuple(range(8000, 8011))  # 8000 first, then 8001 to 8010 if something else already has it
TITLE = "Donor Tool"
LOG_NAME = "donor-tool.log"
START_WAIT_SECONDS = 60
# How long a closing window waits for saves still on their way before the back end stops.
CLOSE_WAIT_SECONDS = 1.5

log = logging.getLogger("donor-tool")
# Never through a proxy: the address is this computer.
_direct = urllib.request.build_opener(urllib.request.ProxyHandler({}))


# ---- the log ----

def start_log(folder: Path) -> Path | None:
    """Sends the program's own messages to one small file in the data folder, started fresh at every launch
    (the previous launch's file is kept once, as donor-tool.old.log, in case it ended with a problem).
    A windowed program has no console: on Windows sys.stdout and sys.stderr are then None, and anything
    that prints would crash."""
    path = folder / LOG_NAME
    try:
        if path.exists():
            path.replace(path.with_suffix(".old.log"))  # one older file, no more
        stream = open(path, "w", encoding="utf-8", buffering=1)  # noqa: SIM115  (open for the life of the program)
        os.chmod(path, 0o600)  # this computer's user only, like the other saved files
    except OSError:
        stream = None
    if sys.stdout is None or sys.stderr is None:
        fallback = stream or open(os.devnull, "w", encoding="utf-8")  # noqa: SIM115
        sys.stdout = sys.stdout or fallback
        sys.stderr = sys.stderr or fallback
    handlers: list[logging.Handler] = [logging.StreamHandler(sys.stderr)]
    if stream is not None and stream is not sys.stderr:
        handlers.append(logging.StreamHandler(stream))
    logging.basicConfig(level=logging.WARNING, handlers=handlers, force=True,
                        format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    log.setLevel(logging.INFO)
    return path if stream is not None else None


# ---- which port ----

def _get(port: int, path: str, timeout: float) -> tuple[int, str, bytes] | None:
    try:
        with _direct.open(f"http://{HOST}:{port}{path}", timeout=timeout) as answer:
            return answer.status, answer.headers.get("content-type", ""), answer.read(64_000)
    except (OSError, urllib.error.URLError, ValueError):
        return None


def is_this_tool(port: int, timeout: float = 1.0) -> bool:
    """True when this tool's back end is already answering on the port."""
    answer = _get(port, "/health", timeout)
    if answer is None or answer[0] != 200:
        return False
    try:
        said = json.loads(answer[2])
    except ValueError:
        return False
    return isinstance(said, dict) and said.get("ok") is True and said.get("engine") == "Python back end"


def shows_the_page(port: int, timeout: float = 2.0) -> bool:
    """True when that back end also serves the screen (a back end started for development may not)."""
    answer = _get(port, "/", timeout)
    return answer is not None and answer[0] == 200 and answer[1].startswith("text/html")


def listen_on(port: int) -> socket.socket | None:
    """Takes the port on this computer only, or returns None if something else has it."""
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        if sys.platform == "win32":
            # On Windows SO_REUSEADDR would let two programs share a port. Ask for the opposite.
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        else:
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        sock.bind((HOST, port))
        sock.listen(128)
        sock.set_inheritable(False)
        return sock
    except OSError:
        sock.close()
        return None


def find_place(ports=PORTS, reuse: bool = True, same_tool=is_this_tool, has_page=shows_the_page,
               listen=listen_on) -> tuple[str, int, socket.socket | None] | None:
    """Where the tool will be reached.

    ("open", port, None)    a copy of the tool is already open there: show that one, start nothing
    ("new", port, socket)   the port is free and now held for a new back end
    None                    every port is taken by something else
    """
    for port in ports:
        sock = listen(port)
        if sock is not None:
            return "new", port, sock
        if reuse and same_tool(port) and has_page(port):
            return "open", port, None
    return None


# ---- the back end ----

class BackEnd:
    """The web service, running in a background thread so the window can have the main one."""

    def __init__(self, app, sock: socket.socket):
        import uvicorn

        self.port = sock.getsockname()[1]
        self._sock = sock
        # log_config=None: uvicorn's messages go to the log set up above, not to a console that may not exist.
        self._server = uvicorn.Server(uvicorn.Config(app, host=HOST, port=self.port, log_level="warning",
                                                     access_log=False, log_config=None))
        self._thread = threading.Thread(target=self._run, name="back-end", daemon=True)
        self.failed: BaseException | None = None

    def _run(self) -> None:
        try:
            self._server.run(sockets=[self._sock])
        except BaseException as problem:  # noqa: BLE001  (uvicorn ends with SystemExit when it cannot start)
            self.failed = problem
            log.exception("The back end stopped.")

    def start(self) -> None:
        self._thread.start()

    def alive(self) -> bool:
        return self._thread.is_alive()

    def stop(self, wait: float = 10) -> None:
        self._server.should_exit = True
        self._thread.join(timeout=wait)
        if self._thread.is_alive():  # a long piece of work is still running: do not wait for it
            self._server.force_exit = True
        try:
            self._sock.close()
        except OSError:
            pass


def wait_until_answering(port: int, seconds: float = START_WAIT_SECONDS, still_starting=lambda: True) -> bool:
    """Waits for /health. False if it never answered, or the back end gave up first."""
    until = time.monotonic() + seconds
    while time.monotonic() < until:
        if is_this_tool(port, timeout=1.0):
            return True
        if not still_starting():
            return False
        time.sleep(0.1)
    return False


# ---- what the person sees ----

def tell(message: str, windowed: bool) -> None:
    """A plain message for the person, and the same in the log."""
    log.error(message)
    if not windowed:
        return
    try:
        if sys.platform == "darwin":
            script = 'display dialog (item 1 of argv) with title (item 2 of argv) buttons {"OK"} default button 1 with icon stop'
            subprocess.run(["/usr/bin/osascript", "-e", f"on run argv\n{script}\nend run", message, TITLE],
                           timeout=300, check=False, capture_output=True)
        elif sys.platform == "win32":
            import ctypes

            ctypes.windll.user32.MessageBoxW(None, message, TITLE, 0x10)
    except Exception:  # noqa: BLE001  (the message is in the log either way)
        pass


def bring_forward() -> None:
    """A second launch while the tool is open: show the window that is already open, then stop.
    On a Mac the system does this by itself (it never starts a second copy of an open app). On Windows the
    open window is found by its title and brought to the front. If that fails, nothing else happens:
    a second window on the same data would overwrite the first one's saves."""
    if sys.platform != "win32":
        return
    try:
        import ctypes

        user32 = ctypes.windll.user32
        handle = user32.FindWindowW(None, TITLE)
        if handle:
            user32.ShowWindow(handle, 9)  # SW_RESTORE: un-minimise it
            user32.SetForegroundWindow(handle)
    except Exception:  # noqa: BLE001
        log.exception("The open window could not be brought forward.")


def show_window(url: str, before_close=None) -> bool:
    """Shows the page in the tool's own window and returns when the window is closed.
    before_close: called as the window starts to close, to let saves still on their way arrive.
    False if this computer cannot show one (the caller then opens the web browser instead)."""
    try:
        import webview
    except Exception:  # noqa: BLE001
        log.exception("The window could not be loaded. Opening the web browser instead.")
        return False
    shown = threading.Event()
    try:
        # The Export menu's links are ordinary downloads: the window must be allowed to save them.
        webview.settings["ALLOW_DOWNLOADS"] = True
        window = webview.create_window(TITLE, url, width=1400, height=900, min_size=(1000, 640), text_select=True)
        window.events.shown += lambda *_: shown.set()
        if before_close is not None:
            def closing(*_) -> None:
                # Returns nothing on purpose: a closing handler that returns False would keep the window open.
                before_close()

            window.events.closing += closing
        # private_mode: the window keeps nothing of its own between launches. What must last is saved by the
        # back end in the data folder, so there is one copy and it does not depend on the port.
        webview.start(private_mode=True)
        return True
    except Exception:  # noqa: BLE001
        log.exception("The window could not be shown.")
        return shown.is_set()  # shown, then failed: the person has closed or lost it; do not also open a browser


def open_browser(url: str) -> None:
    import webbrowser

    try:
        webbrowser.open(url)
    except Exception:  # noqa: BLE001
        log.exception("The web browser could not be opened. The address is %s", url)


def serve_until_stopped(back_end: BackEnd) -> None:
    stop = threading.Event()
    for name in ("SIGINT", "SIGTERM", "SIGBREAK"):
        if hasattr(signal, name):
            try:
                signal.signal(getattr(signal, name), lambda *_: stop.set())
            except (ValueError, OSError):
                pass
    while back_end.alive() and not stop.wait(0.25):
        pass


def self_test(store) -> int:
    """For whoever builds the app: loads the back end and the window's code without showing a window or
    listening on a port, and says what it found. A part left out of the build shows up here.
    A windowed Windows build has no console (sys.stdout is None): the results then go to
    donor-tool-self-test.log in the data folder."""
    import builtins
    import importlib

    out = sys.stdout
    if out is None:
        try:
            out = open(store.data_dir() / "donor-tool-self-test.log", "w", encoding="utf-8")  # noqa: SIM115
        except OSError:
            out = open(os.devnull, "w", encoding="utf-8")  # noqa: SIM115

    def print(*words) -> None:  # noqa: A001  (every line below goes to `out`)
        builtins.print(*words, file=out)

    wrong = 0
    gui = {"darwin": "webview.platforms.cocoa", "win32": "webview.platforms.edgechromium"}.get(sys.platform)
    for name in ["api.app", "uvicorn", "webview", *([gui] if gui else []), "sklearn.ensemble", "lifetimes", "openpyxl",
                 "python_multipart"]:
        try:
            importlib.import_module(name)
            print(f"ok       {name}")
        except Exception as problem:  # noqa: BLE001
            wrong += 1
            print(f"MISSING  {name}: {problem!r}")
    try:
        import webview

        print(f"ok       downloads can be allowed: {'ALLOW_DOWNLOADS' in webview.settings}")
        wrong += "ALLOW_DOWNLOADS" not in webview.settings
    except Exception:  # noqa: BLE001
        pass
    screen = store.screen_dir()
    print(f"{'ok      ' if screen else 'MISSING '} the page: {screen}")
    print(f"ok       packaged app: {store.is_app()}; data folder: {store.data_dir()}")
    try:
        out.flush()
        if out is not sys.stdout:
            out.close()
    except Exception:  # noqa: BLE001
        pass
    return 1 if wrong or screen is None else 0


# ---- the program ----

def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog=TITLE, description="The donor tool. Runs on this computer only.")
    parser.add_argument("--browser", action="store_true", help="open the page in the web browser, not in a window")
    parser.add_argument("--no-window", action="store_true", help="serve only and print the address")
    parser.add_argument("--port", type=int, help="use this port and no other")
    parser.add_argument("--self-test", action="store_true", help="check the app's parts can be loaded, then stop")
    parser.add_argument("--import-from", metavar="FOLDER",
                        help="on the first launch, bring over the saved files from this folder (or set DONOR_TOOL_IMPORT_FROM)")
    options, _ = parser.parse_known_args(sys.argv[1:] if argv is None else argv)  # the system may add words of its own
    windowed = not (options.no_window or options.self_test)

    from data import store

    if options.self_test:
        return self_test(store)

    log_path = start_log(store.data_dir())
    started = time.monotonic()
    try:
        import_from = options.import_from or os.environ.get("DONOR_TOOL_IMPORT_FROM")
        if import_from:
            copied = store.import_old_files(Path(import_from), store.data_dir())
            if copied:
                log.info("Brought over %s from %s.", ", ".join(copied), import_from)
        if store.screen_dir() is None and windowed:
            tell("The tool's page is missing from this copy of the app. Build it again (see docs/desktop-app.md).", windowed)
            return 1

        place = find_place((options.port,) if options.port else PORTS, reuse=windowed and not options.port)
        if place is None:
            which = f"Port {options.port} is" if options.port else f"Ports {PORTS[0]} to {PORTS[-1]} are all"
            tell(f"{TITLE} could not start. {which} in use by other programs on this computer. "
                 "Close them, or restart the computer, and open the tool again.", windowed)
            return 1
        kind, port, sock = place
        url = f"http://{HOST}:{port}/"

        if kind == "open":
            # Never a second window on the same back end: two windows would each save their own copy of the
            # log and the settings over the other's, and the second would stop working when the first closed.
            log.info("A copy is already open at %s. Showing that one and stopping.", url)
            if options.browser:
                open_browser(url)  # it was started in the web browser: a tab is how it is shown
            else:
                bring_forward()
            return 0

        from api.app import app, wait_until_idle  # the whole back end: slow the first time, so only once a port is held

        back_end = BackEnd(app, sock)
        back_end.start()
        if not wait_until_answering(port, still_starting=back_end.alive):
            back_end.stop(wait=2)
            where = f" The details are in {log_path}." if log_path else ""
            tell(f"{TITLE} could not start its back end.{where}", windowed)
            return 1
        log.info("Ready at %s after %.1f seconds.", url, time.monotonic() - started)

        try:
            if options.no_window:
                print(f"{TITLE}: {url}  (this computer only; press Ctrl+C to stop)", flush=True)
                serve_until_stopped(back_end)
            elif options.browser or not show_window(url, before_close=lambda: wait_until_idle(CLOSE_WAIT_SECONDS)):
                open_browser(url)
                serve_until_stopped(back_end)
        finally:
            # A closing page sends its last save: let it arrive, and let any save still on its way finish.
            time.sleep(0.3)
            wait_until_idle(CLOSE_WAIT_SECONDS)
            back_end.stop()
        return 0
    except Exception:  # noqa: BLE001
        log.exception("The tool stopped because of a problem.")
        where = f" The details are in {log_path}." if log_path else ""
        tell(f"{TITLE} stopped because of a problem.{where}", windowed)
        return 1


if __name__ == "__main__":
    multiprocessing.freeze_support()  # first: a packaged program that starts helper processes needs it
    code = main()
    logging.shutdown()
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.flush()
        except Exception:  # noqa: BLE001
            pass
    # Not sys.exit: a piece of work still running in the back end must not keep a closed app alive.
    os._exit(code)
