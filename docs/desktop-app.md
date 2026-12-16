# The donor tool as a desktop app

The tool can be built into one program that opens with a double-click, like any other app. Inside it are both halves of the tool: the screen (the board) and the Python back end that ranks donors. It runs only on the laptop it is opened on. Nothing is sent over the internet, and no web browser or "localhost" address is needed: the app opens its own window.

## Building it

You need Node.js and Python 3.12 or newer on the laptop, and an internet connection the first time.

- **Mac:** open Terminal in the project folder and run `sh packaging/build-app.sh`. It takes several minutes. The app appears as `dist-app/Donor Tool.app`. Drag it into Applications if you like.
- **Windows:** double-click `packaging\build-app.bat` (or run it from a Command Prompt in the project folder). The app appears in `dist-app\Donor Tool\`; start `Donor Tool.exe` inside it. **This script has never been run.** It was written on a Mac. Expect to fix something the first time.

Build on the kind of computer you want the app for: a Mac build runs only on Macs, a Windows build only on Windows.

## Where it keeps its data

Everything the tool remembers (the activity log, labels, settings, who is assigned to whom, and a copy of the export files loaded last) is kept in one folder:

- **Mac:** `~/Library/Application Support/Donor Tool` (in Finder: Go menu, hold Option, Library, then Application Support, then Donor Tool)
- **Windows:** `%LOCALAPPDATA%\Donor Tool` (type that into the File Explorer address bar). This is the Local folder, not Roaming, so on a work network the donor data is never copied to a server or to other PCs.

The folder also has a small `donor-tool.log`, which is useful if the app ever fails to start. Deleting or replacing the app does not touch this folder.

This folder holds donor names and gift history. Keep it on the laptop, and treat any copy of it the same way you treat the export files.

## Moving from the version run from source

If staff already used the tool run from source (with `npm run dev`), their log, labels, settings and assignments are in the project's `backend` folder. To bring them into the app, start it the first time with `--import-from` and that folder (for example `"Donor Tool.app/Contents/MacOS/Donor Tool" --import-from ~/path/to/Foodbank-Project/backend`), or set `DONOR_TOOL_IMPORT_FROM` to it; the files are copied only while the app's data folder has none of its own, so nothing already there is replaced.

## Backing it up, or moving to a new laptop

1. Close the app.
2. Copy the whole `Donor Tool` folder above to a USB drive or another safe place that the food bank approves for donor data.
3. On the new laptop, install the app, open it once and close it again (that creates the folder), then replace its `Donor Tool` folder with your copy.

## Each laptop is separate

Every laptop that runs the app has its own data. If two staff members each use the app, they each have their own board, log and assignments; nothing is shared between them yet. Pick one laptop as the one that holds the real log, or move the folder as above when the person changes.

## What has not been checked yet

- **The app's window on a Mac.** The built Mac app was tested without its window (its back end answered, ranked the sample files with the models, and remembered settings and files across a restart). Opening the window itself, dragging files into it, and saving downloads from the Export menu have not yet been tried by a person.
- **The Windows build** has never been made or run.
- **Code signing.** The app is not signed. On the Mac that built it, it opens normally. On any other Mac, macOS Gatekeeper will block it ("cannot be opened because the developer cannot be verified") until it is signed and notarised with an Apple Developer ID (a paid Apple account). Until then, the other Mac's owner can right-click the app, choose Open, and confirm. On Windows, SmartScreen will warn about an unsigned app ("Windows protected your PC"); choose More info, then Run anyway. Signing for Windows needs a code-signing certificate.

## For developers

- Entry point: `backend/app_main.py`. Options: `--browser` (use the web browser instead of a window), `--no-window` (serve only and print the address), `--port N`, `--self-test` (check every part loads, show nothing; a Windows build has no console, so it writes its results to `donor-tool-self-test.log` in the data folder), `--import-from FOLDER` (see above).
- It listens on 127.0.0.1 only, port 8000, or the first free one from 8001 to 8010. Only one copy runs at a time. On a Mac, double-clicking the app while it is open just brings its window forward. On Windows, a second launch brings the open window forward if it can and then quits; it never opens a second window, because two windows would save over each other's work.
- It answers only its own page. A request that another website makes the browser send is refused (403), and the installed app does not accept the development screen on port 3000 either.
- When the window closes, the app waits up to 1.5 seconds for saves still on their way before it stops. If a change cannot be saved, the board shows a warning ("Your changes are not being saved") until a later change gets through.
- `DONOR_TOOL_DATA_DIR` points it at another data folder (handy for testing with a clean slate).
- Packaging: `packaging/donor-tool.spec` (PyInstaller), `packaging/requirements-app.txt` (build tools only).
