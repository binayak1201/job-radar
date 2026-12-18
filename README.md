# JobRadar

**Drop your resume, see every job that fits.** → https://binayak1201.github.io/job-radar/

JobRadar reads a resume in the browser and works out your skills, roles, experience and location. It then ranks jobs from about 160 company career pages and five remote job boards by how well they match you.

| Feature | What it does |
|---|---|
| **Matches** | A score out of 100 from skills, role, location, seniority and freshness. Live search, filters, and a detail panel showing why each job scored as it did. |
| **Insights** | The skills that would unlock the most extra jobs, your strongest skills in demand, where your matches are, and which companies hire people like you. |
| **Tracker** | A drag-and-drop board (Saved → Applied → Interview → Offer → Rejected) with notes and follow-up reminders. |
| **Optional AI** | With your own Claude API key: a fit verdict, resume tips and a cover note for any job. |

It also has keyboard shortcuts (press `?`), light and dark themes, and works on a phone.

## Privacy

- Your resume is read in your browser and saved only in that browser (`localStorage`). There is no server and no account.
- If you add a Claude API key, the key, your resume and the job you analyse go to Anthropic's API and nowhere else.
- Export and import move your data between devices.

## Where the jobs come from

A GitHub Action rebuilds `site/data/jobs.json` twice a day from public job APIs:

- **Career portals:** Greenhouse, Lever, Ashby, SmartRecruiters, Workable, Recruitee, Breezy, Personio and Rippling.
- **Job boards:**
  - [We Work Remotely](https://weworkremotely.com) (public RSS), [Remotive](https://remotive.com), [Remote OK](https://remoteok.com), [Himalayas](https://himalayas.app), [Jobicy](https://jobicy.com) and [Working Nomads](https://www.workingnomads.com).
  - [Real Work From Anywhere](https://www.realworkfromanywhere.com): roles open worldwide.
  - [Landing.jobs](https://landing.jobs): Europe, often with relocation.
  - [4dayweek.io](https://4dayweek.io): tech roles only.
  - Hacker News: job posts and the monthly "Who is hiring?" thread.

Each job links back to its original posting and names its source. Jobs older than 60 days are dropped.

**Jobs abroad:** each posting is checked for "we sponsor visas / relocation support / hire from anywhere", or the opposite ("must be authorized to work in the US", "no visa sponsorship", "US only"). A job abroad is hidden only when the posting says it needs local candidates, or when it is a remote job limited to other countries. Users can show all jobs abroad, only those with visa or relocation support, or none.

**Not collected automatically:**

| Site | Why |
|---|---|
| Naukri | robots.txt blocks AI crawlers |
| Instahyre | Terms forbid scraping without written consent |
| iimjobs / Hirist | Terms forbid crawling |
| Cutshort | robots.txt blocks job pages |
| LinkedIn, Indeed, Wellfound, Foundit | No public API that allows this kind of use |

For these sites the dashboard has a **search other job sites** panel. It opens each site's own search, filled in with your role and city.

## Add a company

Add a line to `indexer/candidates.txt` (`Company Name | optional-board-id`), then run:

```
python indexer/probe.py
```

The probe finds which job board the company uses and adds it to `indexer/companies.json`. Check new matches: a short board ID can belong to a different company. Put any wrong match in `indexer/excluded.txt`.

## Deploy on Cloudflare Pages (no GitHub Actions needed)

1. In Cloudflare, go to Workers & Pages → Create → Pages → Connect to Git, and pick this repo.
2. Set the build:

   | Setting | Value |
   |---|---|
   | Build command | `python indexer/build.py` |
   | Build output directory | `site` |
   | Environment variable | `PYTHON_VERSION=3.12` |

3. Refresh twice a day:
   1. Pages project → Settings → Builds → Deploy hooks → add one for `main`.
   2. From `cloudflare/`, run:

      ```
      npx wrangler login
      npx wrangler secret put DEPLOY_HOOK      # paste the hook URL when asked
      npx wrangler deploy
      ```

   The `job-radar-refresh` Worker then triggers a rebuild at 06:00 and 18:00 IST.

## Publish without GitHub Actions

When Actions can't run, build and publish from your own machine:

```
python indexer/publish.py
```

This pushes `site/`, with a fresh `jobs.json`, to the `gh-pages` branch, which GitHub Pages serves. To go back to the automatic refresh twice a day:

1. Enable the "Refresh jobs and deploy" workflow.
2. Set Pages → Source to "GitHub Actions".

## Run it locally

```
python indexer/build.py                          # about 1-2 minutes, standard library only
python -m http.server 8000 --directory site      # then open http://localhost:8000
python -m unittest discover -s tests
```
