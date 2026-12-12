# The Python engine

The part of the tool that does the thinking, written in Python so it can use Python's data and
machine-learning libraries. It runs **on the staff laptop only**. There is no server.

The screen works without it: if the engine is not running, the browser uses its own copy of the
formula (`src/lib/logic`). When the engine is running, the screen gets the same lists **plus**
the prediction models below.

## Start it

Windows: double-click `start-engine.bat`. Mac or Linux: `sh start-engine.sh`.

The first run sets up its own Python environment (Python 3.12 or newer, and an internet connection
once to download the libraries). After that it starts in a few seconds and prints:

    MCFB donor engine: http://127.0.0.1:8765  (this computer only; press Ctrl+C to stop)

To run it once on a folder of exports, with no screen at all:

    .venv/Scripts/python -m mcfb_engine run ../public/sample out

## What it does

| Part | File | What it gives |
|---|---|---|
| Reads exports | `mcfb_engine/io.py` | CSV and Excel (`.xlsx`, `.xlsm`). Files are recognised by their columns. Only allow-listed columns are kept; ZIP codes are dropped. Macros are never run. |
| The formula | `mcfb_engine/formula.py` | The three lists, reasons, chance of giving by June, suggested ask, tracking counts: exactly as `docs/plan.md` says, and identical to the browser's copy (a test checks every scored donor). |
| Prediction models | `mcfb_engine/models.py` | See below. |
| Local service | `mcfb_engine/api.py` | `GET /health`, `POST /analyze` (send the files), `GET /sample`. |

### What Python adds

1. **Chance of a gift in the next 60 days**, per donor. A gradient-boosting model, calibrated so "30%" means about 30 in 100.
2. **A likely gift range** for those 60 days (low, likely, high), from quantile regression.
3. **"Still active"**: the chance a donor has not stopped giving for good, from a donor-lifetime model (BG/NBD).
4. **A back-test, every time.** The model is trained only on what was known before the same date last year, then checked against what donors actually did. The result comes back with the lists so the screen can show it.

The model is **learned from whatever export is loaded**, on the laptop, in about ten seconds. Nothing
trained on the invented sample ships with the tool, so on Monday it learns from the food bank's own history.
It never uses names, ZIP codes, age, income, or anything about a person other than their giving.

### How well it works, honestly (invented sample, tested on December 11, 2025)

| Check | Result |
|---|---|
| Of the model's top 20, how many gave within 60 days | 19 (25% of all donors gave) |
| The same for a simple rule, "most recent donors first" | 4 |
| How often the actual gift fell inside the predicted range | 58% (the range is built to catch about half) |
| **With monthly donors left out:** of the model's top 20, how many gave | **3 (20% of those donors gave)** |

Read the last row carefully. The model is very good at knowing monthly donors will give next month, which
staff already know. For one-off donors on this sample it is **no better than chance**. So the formula's
ranking stays the main list, and the model is an extra view, labelled as a model. The sample is invented;
real history may hold more signal, and the back-test will say so each time it runs.

## Putting it on a server later

Nothing in the code assumes a laptop. `api.py` is a standard FastAPI app:

- Run it with `uvicorn mcfb_engine.api:app --host 0.0.0.0` behind HTTPS.
- **Add a login first.** Today the only protection is that it listens on `127.0.0.1`, which nothing outside the computer can reach. The answers contain donor names.
- Change `allow_origins` in `api.py` to the real address of the screen.

## Tests

    .venv/Scripts/python -m pip install pytest httpx
    .venv/Scripts/python -m pytest -q

Ten tests, on the sample files: reading, the match with the browser's formula, do-not-solicit, the model's
sanity and repeatability, Excel, the answer keys never being opened, and the service's limits.
