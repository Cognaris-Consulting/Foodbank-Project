"""Command line.

  python -m mcfb_engine serve                 start the local service on http://127.0.0.1:8765
  python -m mcfb_engine run <folder> [out]    read the exports in a folder, write the results as JSON
"""

from __future__ import annotations

import json
import sys
from pathlib import Path


def main(argv: list[str]) -> int:
    if len(argv) >= 1 and argv[0] == "serve":
        import uvicorn

        host = "127.0.0.1"  # this computer only
        port = int(argv[1]) if len(argv) > 1 else 8765
        print(f"MCFB donor engine: http://{host}:{port}  (this computer only; press Ctrl+C to stop)")
        uvicorn.run("mcfb_engine.api:app", host=host, port=port, log_level="warning", access_log=False)
        return 0
    if len(argv) >= 2 and argv[0] == "run":
        from .engine import analyze
        from .io import read_folder

        result = analyze(read_folder(argv[1]))
        out = Path(argv[2] if len(argv) > 2 else "out")
        out.mkdir(parents=True, exist_ok=True)
        (out / "results.json").write_text(json.dumps(result, indent=1), encoding="utf-8")
        report = result["modelReport"]
        print(f"This week: {len(result['lists']['thisWeek'])} donors. For the Director: {len(result['lists']['forDirector'])}. "
              f"Thank first: {len(result['lists']['thankFirst'])}.")
        if report.get("backTest"):
            b = report["backTest"]
            print(f"Back-test on {b['asOf']}: {b['top20WhoGave']} of the model's top 20 gave within 60 days "
                  f"({b['shareWhoGavePct']}% of all donors did).")
        print(f"Wrote {out / 'results.json'} (contains names: keep it on this computer).")
        return 0
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
