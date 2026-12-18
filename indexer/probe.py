"""Finds which public job board each candidate company uses and writes indexer/companies.json.

    python indexer/probe.py                 # probe indexer/candidates.txt, merge into companies.json
Each line of candidates.txt:  Company Name [| slug1 slug2 ...]   (slugs are guessed from the name when omitted)."""
import json
import re
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import sources  # noqa: E402

HERE = Path(__file__).parent


def guesses(name: str) -> list[str]:
    base = re.sub(r"[^a-z0-9 ]", "", name.lower()).split()
    out = ["".join(base), "-".join(base), base[0]] if base else []
    return list(dict.fromkeys(s for s in out if len(s) > 1))


def main():
    known = {c["name"]: c for c in json.loads((HERE / "companies.json").read_text(encoding="utf-8"))} if (HERE / "companies.json").exists() else {}
    excluded_file = HERE / "excluded.txt"  # hits that turned out to be a different company with the same board id
    excluded = {l.strip() for l in excluded_file.read_text(encoding="utf-8").splitlines() if l.strip() and not l.startswith("#")} if excluded_file.exists() else set()
    todo = []
    for line in (HERE / "candidates.txt").read_text(encoding="utf-8").splitlines():
        if not line.strip() or line.startswith("#"):
            continue
        name, _, slugs = line.partition("|")
        name = name.strip()
        if name not in known and name not in excluded:
            todo.append((name, slugs.split() + guesses(name)))
    with ThreadPoolExecutor(24) as pool:
        found = [r for r in pool.map(lambda t: sources.probe(*t), todo) if r]
    for r in found:
        known[r["name"]] = r
    out = sorted(known.values(), key=lambda c: c["name"].lower())
    (HERE / "companies.json").write_text(json.dumps(out, indent=0, ensure_ascii=False), encoding="utf-8")
    print(f"probed {len(todo)}, found {len(found)}, total {len(out)}")
    missing = sorted(set(n for n, _ in todo) - {r['name'] for r in found})
    print("no public board:", ", ".join(missing))


if __name__ == "__main__":
    main()
