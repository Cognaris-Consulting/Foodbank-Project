# -*- mode: python ; coding: utf-8 -*-
"""How PyInstaller builds the donor tool into an app. Run it through build-app.sh or build-app.bat.

One folder, not one file: a one-file app unpacks itself to a temporary folder at every start, which is slow.
Windowed: no console. The built screen (out/, from `npm run build:app`) goes in as "screen", where
backend/data/store.py looks for it. No icon: none exists that we clearly may use.
"""

import sys
from pathlib import Path

from PyInstaller.utils.hooks import collect_data_files, collect_submodules

ROOT = Path(SPECPATH).resolve().parent
BACKEND = ROOT / "backend"
SCREEN = ROOT / "out"
NAME = "Donor Tool"
VERSION = "1.0.0"

if not (SCREEN / "index.html").is_file():
    raise SystemExit("The screen has not been built. Run `npm run build:app` first (build-app.sh does this).")


def without_tests(name: str) -> bool:
    return ".tests" not in name and not name.endswith(".conftest")


hidden = [
    # Our own code, named in case an import is only reached at run time.
    "api.app", "data.files", "data.exports", "data.saved", "data.last_files", "data.activity_log",
    "data.labels", "data.claude_codes", "logic.engine", "logic.models", "logic.formula", "logic.two_value",
    # FastAPI reads uploaded files with python-multipart and imports it by name at run time.
    "python_multipart", "multipart",
    # The donor-lifetime model and what it needs. lifetimes.datasets is left out: it is sample data
    # that needs setuptools and is never used here.
    "lifetimes", "lifetimes.fitters", "lifetimes.fitters.beta_geo_fitter", "lifetimes.utils", "dill",
]
hidden += collect_submodules("uvicorn")
hidden += collect_submodules("autograd", filter=without_tests)
# scikit-learn loads many compiled parts by name; take them all (without its tests) so no model is missing one.
hidden += collect_submodules("sklearn", filter=without_tests)
hidden += collect_submodules("openpyxl")
if sys.platform == "darwin":
    hidden += ["webview.platforms.cocoa"]
elif sys.platform == "win32":
    hidden += ["webview.platforms.winforms", "webview.platforms.edgechromium", "clr"]
else:
    hidden += ["webview.platforms.gtk", "webview.platforms.qt"]

datas = [
    (str(SCREEN), "screen"),
    (str(BACKEND / "data" / "claude_vocabulary.json"), "data"),
]
datas += collect_data_files("sklearn", excludes=["**/tests/**"])
datas += collect_data_files("tzdata")

a = Analysis(
    [str(BACKEND / "app_main.py")],
    pathex=[str(BACKEND)],
    binaries=[],
    datas=datas,
    hiddenimports=hidden,
    hookspath=[],
    runtime_hooks=[],
    # Not used by the tool; leaving them out keeps the app smaller.
    excludes=["tkinter", "matplotlib", "IPython", "pytest", "_pytest", "httpx", "watchfiles", "PyInstaller",
              "setuptools", "pip", "lifetimes.datasets", "lifetimes.plotting"],
    noarchive=False,
)
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,  # one folder
    name=NAME,
    debug=False,
    strip=False,
    upx=False,
    console=False,  # windowed
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,  # unsigned: see docs/desktop-app.md
    entitlements_file=None,
)
coll = COLLECT(exe, a.binaries, a.datas, strip=False, upx=False, name=NAME)

if sys.platform == "darwin":
    app = BUNDLE(
        coll,
        name=f"{NAME}.app",
        icon=None,
        bundle_identifier="org.cognaris.donortool",
        version=VERSION,
        info_plist={
            "CFBundleDisplayName": NAME,
            "CFBundleShortVersionString": VERSION,
            "NSHighResolutionCapable": True,
            "LSMinimumSystemVersion": "11.0",
            # The window loads the page from this computer (http://127.0.0.1) and nowhere else.
            "NSAppTransportSecurity": {"NSAllowsLocalNetworking": True},
        },
    )
