"""Job sources with public APIs. Python standard library only.
Career portals: Greenhouse, Lever, Ashby, SmartRecruiters, Workable, Recruitee, Breezy, Personio.
Job boards (remote): Remotive, RemoteOK, Himalayas, Jobicy, plus Hacker News 'Who is hiring?'.
Every job keeps a link to its original posting; the dashboard credits the source."""
import html
import json
import re
import time
import urllib.request
import xml.etree.ElementTree as ET

UA = {"User-Agent": "job-radar/1.0 (+https://github.com/binayak1201/job-radar)", "Accept": "application/json"}


def get(url: str, timeout: int = 40, raw: bool = False):
    for attempt in range(3):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=timeout) as r:
                body = r.read()
            return body if raw else json.loads(body)
        except urllib.error.HTTPError as e:
            if e.code in (429, 502, 503) and attempt < 2:
                time.sleep(2 + attempt * 3)
                continue
            raise


def text(markup) -> str:
    s = html.unescape(markup or "")
    s = re.sub(r"(?i)<br\s*/?>|</(p|div|li|h\d|tr)>", "\n", s)
    s = html.unescape(re.sub(r"<[^>]+>", " ", s))
    return re.sub(r"[ \t ]+", " ", re.sub(r"\n\s*\n+", "\n", s)).strip()


def job(source, ext, company, title, location, url, desc, posted, remote=False):
    return {"id": f"{source}:{ext}", "source": source, "company": (company or "").strip(), "title": (title or "").strip(),
            "location": (location or "").strip(), "url": url, "desc": desc or "", "posted": posted, "remote": bool(remote)}


def iso(ts) -> str | None:
    """Unix seconds/ms or an ISO string -> YYYY-MM-DD."""
    if ts in (None, ""):
        return None
    if isinstance(ts, (int, float)) or str(ts).isdigit():
        ts = int(ts) / (1000 if int(ts) > 10**11 else 1)
        return time.strftime("%Y-%m-%d", time.gmtime(ts))
    return str(ts)[:10]


# ---------------- career portals ----------------

def greenhouse(board, name):
    d = get(f"https://boards-api.greenhouse.io/v1/boards/{board}/jobs?content=true")
    return [job("greenhouse", f"{board}:{j['id']}", name, j["title"], (j.get("location") or {}).get("name"), j["absolute_url"],
                text(j.get("content")), iso(j.get("first_published") or j.get("updated_at"))) for j in d.get("jobs", [])]


def lever(board, name):
    out = []
    for j in get(f"https://api.lever.co/v0/postings/{board}?mode=json"):
        cat = j.get("categories") or {}
        loc = "; ".join(cat.get("allLocations") or [cat.get("location") or ""]) + (f" [{j['country']}]" if j.get("country") else "")
        desc = "\n".join([j.get("descriptionPlain") or ""] + [f"{l.get('text', '')}\n{text(l.get('content'))}" for l in j.get("lists") or []])
        out.append(job("lever", f"{board}:{j['id']}", name, j.get("text"), loc, j.get("hostedUrl"), desc, iso(j.get("createdAt")),
                       j.get("workplaceType") == "remote"))
    return out


def ashby(board, name):
    d = get(f"https://api.ashbyhq.com/posting-api/job-board/{board}")
    out = []
    for j in d.get("jobs", []):
        if j.get("isListed") is False:
            continue
        loc = "; ".join(filter(None, [j.get("location")] + [s.get("location") for s in j.get("secondaryLocations") or []]))
        out.append(job("ashby", f"{board}:{j['id']}", name, j.get("title"), loc, j.get("jobUrl"), j.get("descriptionPlain") or text(j.get("descriptionHtml")),
                       iso(j.get("publishedAt")), j.get("isRemote")))
    return out


TECHISH = re.compile(r"engineer|developer|sde|software|data|analyst|scientist|devops|sre|architect|qa|test|product|design|security|cloud|ml|ai\b|backend|frontend|full.?stack|mobile|android|ios|platform|technical|programmer", re.I)


def _sr_detail(j) -> str:
    if not TECHISH.search(j.get("name", "")):  # the list has no description: fetch details for tech roles only
        return ""
    try:
        sections = (get(j["ref"]).get("jobAd") or {}).get("sections") or {}
        return "\n".join(text(s.get("text")) for s in sections.values() if isinstance(s, dict))
    except Exception:
        return ""


def smartrecruiters(board, name):
    from concurrent.futures import ThreadPoolExecutor
    items, offset = [], 0
    while True:
        d = get(f"https://api.smartrecruiters.com/v1/companies/{board}/postings?limit=100&offset={offset}")
        items += d.get("content", [])
        offset += 100
        if offset >= d.get("totalFound", 0) or not d.get("content"):
            break
    with ThreadPoolExecutor(6) as pool:
        details = list(pool.map(_sr_detail, items))
    out = []
    for j, desc in zip(items, details):
        loc = j.get("location") or {}
        where = ", ".join(filter(None, [loc.get("city"), loc.get("region"), (loc.get("country") or "").upper()]))
        out.append(job("smartrecruiters", f"{board}:{j['id']}", name, j.get("name"), where,
                       f"https://jobs.smartrecruiters.com/{board}/{j['id']}", desc, iso(j.get("releasedDate")), loc.get("remote")))
    return out


def workable(board, name):
    d = get(f"https://apply.workable.com/api/v1/widget/accounts/{board}?details=true")
    out = []
    for j in d.get("jobs", []):
        locs = j.get("locations") or [{"city": j.get("city"), "country": j.get("country")}]
        loc = "; ".join(", ".join(filter(None, [l.get("city"), l.get("country")])) for l in locs)
        out.append(job("workable", f"{board}:{j['shortcode']}", name, j.get("title"), loc, j.get("url"), text(j.get("description")),
                       iso(j.get("published_on")), j.get("telecommuting")))
    return out


def recruitee(board, name):
    d = get(f"https://{board}.recruitee.com/api/offers/")
    return [job("recruitee", f"{board}:{j['id']}", name, j.get("title"), j.get("location") or ", ".join(filter(None, [j.get("city"), j.get("country")])),
                j.get("careers_url"), text((j.get("description") or "") + (j.get("requirements") or "")), iso(j.get("created_at")), j.get("remote"))
            for j in d.get("offers", [])]


def breezy(board, name):
    return [job("breezy", f"{board}:{j['id']}", name, j.get("name"), (j.get("location") or {}).get("name"), j.get("url"), "",
                iso(j.get("published_date")), (j.get("location") or {}).get("is_remote")) for j in get(f"https://{board}.breezy.hr/json")]


def personio(board, name):
    root = ET.fromstring(get(f"https://{board}.jobs.personio.de/xml", raw=True))
    out = []
    for p in root.findall("position"):
        desc = "\n".join(text(v.findtext("value")) for v in p.iter("jobDescription"))
        out.append(job("personio", f"{board}:{p.findtext('id')}", name, p.findtext("name"), p.findtext("office"),
                       f"https://{board}.jobs.personio.de/job/{p.findtext('id')}", desc, iso(p.findtext("createdAt"))))
    return out


PORTALS = {"greenhouse": greenhouse, "lever": lever, "ashby": ashby, "smartrecruiters": smartrecruiters,
           "workable": workable, "recruitee": recruitee, "breezy": breezy, "personio": personio}

PROBE_URLS = {
    "greenhouse": "https://boards-api.greenhouse.io/v1/boards/{s}/jobs",
    "lever": "https://api.lever.co/v0/postings/{s}?mode=json&limit=1",
    "ashby": "https://api.ashbyhq.com/posting-api/job-board/{s}",
    "smartrecruiters": "https://api.smartrecruiters.com/v1/companies/{s}/postings?limit=1",
    "workable": "https://apply.workable.com/api/v1/widget/accounts/{s}",
    "recruitee": "https://{s}.recruitee.com/api/offers/",
    "breezy": "https://{s}.breezy.hr/json",
}


def probe(name: str, slugs: list[str]) -> dict | None:
    """Which portal (and id) a company uses; None if no public board with open jobs is found."""
    for s in slugs:
        for ats, url in PROBE_URLS.items():
            try:
                d = get(url.format(s=s), timeout=15)
            except Exception:
                continue
            n = len(d) if isinstance(d, list) else len(d.get("jobs") or d.get("offers") or []) or d.get("totalFound", 0)
            if n:
                return {"name": name, "ats": ats, "board": s}
    return None


# ---------------- job boards ----------------

def remotive():
    d = get("https://remotive.com/api/remote-jobs?category=software-dev")
    d2 = get("https://remotive.com/api/remote-jobs?category=data")
    return [job("remotive", j["id"], j["company_name"], j["title"], j.get("candidate_required_location") or "Remote", j["url"],
                text(j.get("description")), iso(j.get("publication_date")), True) for j in d["jobs"] + d2["jobs"]]


def remoteok():
    return [job("remoteok", j["id"], j.get("company"), j.get("position"), j.get("location") or "Remote", j.get("url"),
                text(j.get("description")) + "\n" + " ".join(j.get("tags") or []), iso(j.get("date")), True)
            for j in get("https://remoteok.com/api")[1:] if j.get("position")]


def himalayas(pages: int = 10):
    out, cursor = [], ""
    for _ in range(pages):
        d = get("https://himalayas.app/jobs/api?limit=100" + (f"&cursor={cursor}" if cursor else ""))
        for j in d.get("jobs", []):
            out.append(job("himalayas", j["guid"].rstrip("/").split("/")[-1], j.get("companyName"), j.get("title"),
                           ", ".join(j.get("locationRestrictions") or []) or "Remote (worldwide)", j.get("applicationLink") or j.get("guid"),
                           text(j.get("description")), iso(j.get("pubDate")), True))
        cursor = d.get("nextCursor")
        if not cursor:
            break
    return out


def jobicy():
    d = get("https://jobicy.com/api/v2/remote-jobs?count=100")
    return [job("jobicy", j["id"], j.get("companyName"), html.unescape(j.get("jobTitle") or ""), j.get("jobGeo") or "Remote", j.get("url"),
                text(j.get("jobDescription")), iso(j.get("pubDate")), True) for j in d.get("jobs", [])]


def hackernews():
    """Top-level comments of the latest 'Ask HN: Who is hiring?' thread. First line is usually 'Company | Role | Location | ...'."""
    hits = get("https://hn.algolia.com/api/v1/search_by_date?tags=story,author_whoishiring&hitsPerPage=5")["hits"]
    story = next(h for h in hits if "who is hiring" in h["title"].lower())
    out = []
    for c in get(f"https://hn.algolia.com/api/v1/items/{story['objectID']}").get("children", []):
        body = text(c.get("text"))
        if not body or "|" not in body.split("\n")[0]:
            continue
        parts = [re.sub(r"https?://\S+", "", p).strip() for p in body.split("\n")[0].split("|")]
        parts = [p for p in parts if p and len(p) <= 90]
        if len(parts) < 2:
            continue
        role = next((p for p in parts[1:] if TECHISH.search(p)), parts[1] if len(parts) > 1 else "")
        loc = next((p for p in parts[1:] if re.search(r"remote|onsite|on-site|hybrid|,", p, re.I) and p != role), "")
        out.append(job("hackernews", c["id"], re.sub(r"\(.*?\)", "", parts[0]).strip()[:60], role[:120], loc[:120],
                       f"https://news.ycombinator.com/item?id={c['id']}", body, iso(c.get("created_at")), "remote" in body[:300].lower()))
    return out


BOARDS = {"remotive": remotive, "remoteok": remoteok, "himalayas": himalayas, "jobicy": jobicy, "hackernews": hackernews}
