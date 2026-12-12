"""Command line.

  python run.py serve                 start the back end on http://127.0.0.1:8000
  python run.py run <folder> [out]    read the exports in a folder, write the results as JSON
  python run.py next-week [out]       write an invented "next week's export" (sample + new gifts for the donors
                                      staff moved on the board) to out/next-week, for loading in the tool
"""

from __future__ import annotations

import json
import sys
from pathlib import Path


def main(argv: list[str]) -> int:
    if len(argv) >= 1 and argv[0] == "serve":
        import uvicorn

        host = "127.0.0.1"  # this computer only
        port = int(argv[1]) if len(argv) > 1 else 8000
        print(f"Donor tool back end: http://{host}:{port}  (this computer only; press Ctrl+C to stop)")
        uvicorn.run("api.app:app", host=host, port=port, log_level="warning", access_log=False)
        return 0
    if len(argv) >= 2 and argv[0] == "run":
        from data.files import read_folder
        from logic.engine import analyze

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
    if len(argv) >= 1 and argv[0] == "next-week":
        from data import activity_log
        from data.next_week import make_next_week

        sample = Path(__file__).resolve().parents[1] / "public" / "sample"
        files = [(p.name, p.read_bytes()) for p in sorted(sample.iterdir())
                 if p.suffix.lower() == ".csv" and "ANSWER_KEY" not in p.name.upper()]
        built, plan = make_next_week(files, activity_log.load())
        out = Path(argv[1] if len(argv) > 1 else "out") / "next-week"
        out.mkdir(parents=True, exist_ok=True)
        for name, content in built:
            (out / name).write_bytes(content)
        on_board = plan["moversOnBoard"]
        print(f"Wrote {len(built)} files to {out} (invented data). Gifts up to {plan['latestGiftDate']}. " +
              (f"Donors who will move to Donated: {', '.join(on_board)}." if on_board else
               "No cards are in Contacted or Responded yet, so nobody will move: load the sample, move some cards, run this again."))
        return 0
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
