"""Builds site/data/jobs.json: every job from every source, tagged with skills, years asked and a short summary.
The dashboard downloads this one file and matches it against each user's resume in their own browser.

    python indexer/build.py            # all sources
    python indexer/build.py --quick    # 10 companies + one board, for testing
"""
import json
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import sources  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
SITE = ROOT / "site"
MAX_AGE_DAYS = 60


def skill_patterns() -> tuple[dict, re.Pattern, dict, re.Pattern]:
    """Two combined regexes from site/skills.json (one pass per text instead of one per alias).
    Aliases starting with '=' are case-sensitive (Go, REST, ML); the rest ignore case."""
    lower, exact = {}, {}
    for group in json.loads((SITE / "skills.json").read_text(encoding="utf-8")).values():
        for name, aliases in group.items():
            for a in aliases:
                (exact if a.startswith("=") else lower)[a.lstrip("=") if a.startswith("=") else a.lower()] = name
    alt = lambda keys: r"(?<![A-Za-z0-9])(" + "|".join(map(re.escape, sorted(keys, key=len, reverse=True))) + r")(?![A-Za-z0-9])"
    return lower, re.compile(alt(lower), re.I), exact, re.compile(alt(exact))


LOWER, LOWER_RX, EXACT, EXACT_RX = skill_patterns()


def skills(text: str) -> list[str]:
    found = dict.fromkeys(LOWER[m.lower()] for m in LOWER_RX.findall(text))
    found.update(dict.fromkeys(EXACT[m] for m in EXACT_RX.findall(text)))
    return list(found)


YEARS = re.compile(r"(\d{1,2})\s*\+?\s*(?:-|–|to)?\s*(?:\d{1,2})?\s*\+?\s*(?:years?|yrs?)", re.I)


def years(text: str) -> int | None:
    for m in YEARS.finditer(text or ""):
        if re.search(r"experience|exp\b|industry|professional", text[m.end():m.end() + 60], re.I) and int(m.group(1)) <= 20:
            return int(m.group(1))
    return None


def summary(text: str, n: int = 320) -> str:
    s = re.sub(r"\s+", " ", text or "").strip()
    return s[:n].rsplit(" ", 1)[0] + "…" if len(s) > n else s


VISA_YES = re.compile(r"visa sponsorship (?:is )?(?:available|provided|offered|possible)|(?:we|will|can|able to) (?:also )?sponsor (?:work )?(?:visas?|work permits?)"
                      r"|sponsor(?:ship)? (?:for |of )?(?:work )?visas?|relocation (?:assistance|support|package|bonus|allowance|is provided|provided|offered|available)"
                      r"|(?:help|support) (?:you )?(?:with )?relocat|relocate you|open to (?:candidates|applicants|people) (?:from )?(?:anywhere|worldwide|all over)"
                      r"|hire (?:from )?anywhere|work from anywhere|candidates worldwide|anywhere in the world|global(?:ly)? remote", re.I)
VISA_NO = re.compile(r"(?:no|not|unable to|cannot|can't|can not|do not|don't|won't|will not) (?:currently )?(?:able to )?(?:provide |offer |support )?(?:visa |immigration )?sponsor"
                     r"|without (?:the need for )?(?:current or future )?(?:visa |employer )?sponsorship|sponsorship (?:is )?not (?:available|provided|offered)"
                     r"|must (?:be|have) (?:legally )?(?:authori[sz]ed|eligible|permitted) to work in|must (?:currently )?(?:reside|live|be based|be located) in"
                     r"|(?:us|u\.s\.|united states) citizens?(?:hip)? (?:only|required)|security clearance|right to work in the (?:uk|us|united)"
                     r"|eligib(?:le|ility) to work in (?:the )?(?:us|u\.s\.|uk|eu|canada|australia|united states)|only (?:hiring|considering) (?:candidates )?(?:in|from|based in)", re.I)


def visa(desc: str) -> int:
    """1: says it sponsors visas, relocates people or hires worldwide; -1: says it needs local candidates; 0: does not say.
    A local-only statement wins when a posting says both ("relocation support, but we can't sponsor visas")."""
    if VISA_NO.search(desc or ""):
        return -1
    return 1 if VISA_YES.search(desc or "") else 0


def compact(j: dict) -> dict:
    """Short keys keep the file small: t title, c company, l location, u url, s source, d date, r remote, k skills, y years,
    v visa/relocation (1 yes, -1 local candidates only, 0 not stated), x summary."""
    return {"i": j["id"], "t": j["title"], "c": j["company"], "l": j["location"], "u": j["url"], "s": j["source"], "d": j["posted"],
            "r": 1 if j["remote"] or re.search(r"remote|anywhere|worldwide", j["location"] or "", re.I) else 0,
            "k": skills(f"{j['title']}\n{j['desc']}"), "y": years(j["desc"]), "v": visa(j["desc"]), "x": summary(j["desc"])}


def run(quick: bool = False) -> dict:
    companies = json.loads((ROOT / "indexer" / "companies.json").read_text(encoding="utf-8"))
    if quick:
        companies = companies[:10]
    tasks = [(c["name"], lambda c=c: sources.PORTALS[c["ats"]](c["board"], c["name"])) for c in companies]
    tasks += [(b, f) for b, f in sources.BOARDS.items() if not quick or b == "jobicy"]

    def one(task):
        name, fn = task
        t = time.time()
        try:
            return name, fn(), None, time.time() - t
        except Exception as e:
            return name, [], f"{type(e).__name__}: {e}"[:200], time.time() - t

    jobs, errors, counts, slow = {}, {}, {}, {}
    cutoff = time.strftime("%Y-%m-%d", time.gmtime(time.time() - MAX_AGE_DAYS * 86400))
    with ThreadPoolExecutor(16) as pool:
        for name, found, err, secs in pool.map(one, tasks):
            slow[name] = round(secs, 1)
            if err:
                errors[name] = err
            for j in found:
                if j["title"] and j["url"] and (not j["posted"] or j["posted"] >= cutoff):
                    jobs.setdefault(j["id"], j)
                    counts[j["source"]] = counts.get(j["source"], 0) + 1
    out = {"generated": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "companies": len(companies), "sources": counts,
           "errors": errors, "slowest": dict(sorted(slow.items(), key=lambda kv: -kv[1])[:8]), "jobs": [compact(j) for j in jobs.values()]}
    (SITE / "data").mkdir(exist_ok=True)
    (SITE / "data" / "jobs.json").write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    return out


if __name__ == "__main__":
    t = time.time()
    r = run("--quick" in sys.argv)
    size = (SITE / "data" / "jobs.json").stat().st_size
    print(f"{len(r['jobs'])} jobs from {r['companies']} companies + boards in {time.time() - t:.0f}s, {size / 1e6:.1f} MB")
    print("by source:", r["sources"])
    print("slowest:", r["slowest"])
    for k, v in r["errors"].items():
        print("  !", k, v)
