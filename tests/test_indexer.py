import sys
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "indexer"))
import build  # noqa: E402
import sources  # noqa: E402


class Skills(unittest.TestCase):
    def test_finds_skills_with_symbols_and_aliases(self):
        found = build.skills("We use C#, ASP.NET Core, React.js, Postgres and k8s. Nice to have: Kafka.")
        for s in ["C#", ".NET", "React", "PostgreSQL", "Kubernetes", "Kafka"]:
            self.assertIn(s, found)

    def test_short_words_only_match_exactly(self):
        self.assertIn("Go", build.skills("Backend services in Go and Rust"))
        self.assertNotIn("Go", build.skills("We go to market fast"))
        self.assertNotIn("Machine Learning", build.skills("html and xml"))
        self.assertNotIn("Git", build.skills("Our GitHub org"))


class Years(unittest.TestCase):
    def test_years_asked(self):
        self.assertEqual(build.years("You have 5+ years of experience building APIs"), 5)
        self.assertEqual(build.years("3-6 yrs experience"), 3)
        self.assertIsNone(build.years("We were founded 12 years ago"))


class Compact(unittest.TestCase):
    def test_remote_flag_and_summary(self):
        j = sources.job("lever", "x", "Acme", "Backend Engineer", "Remote - India", "https://x", "Python and Django. " * 40, "2026-12-01")
        c = build.compact(j)
        self.assertEqual((c["r"], c["s"], c["t"]), (1, "lever", "Backend Engineer"))
        self.assertLessEqual(len(c["x"]), 325)
        self.assertIn("Django", c["k"])


class HackerNews(unittest.TestCase):
    def test_parses_company_role_location(self):
        story = {"hits": [{"title": "Ask HN: Who is hiring? (December 2026)", "objectID": "1"}]}
        thread = {"children": [
            {"id": 10, "created_at": "2026-12-02T10:00:00Z", "text": "Acme (YC W21) | Senior Backend Engineer | Remote (India OK) | https://acme.dev/jobs<p>We use Go."},
            {"id": 11, "created_at": "2026-12-02T10:00:00Z", "text": "Just a comment without the usual header"},
        ]}
        with mock.patch.object(sources, "get", side_effect=[story, thread]):
            jobs = sources.hackernews()
        self.assertEqual(len(jobs), 1)
        j = jobs[0]
        self.assertEqual((j["company"], j["title"], j["location"]), ("Acme", "Senior Backend Engineer", "Remote (India OK)"))
        self.assertEqual(j["url"], "https://news.ycombinator.com/item?id=10")


class Probe(unittest.TestCase):
    def test_guesses(self):
        import probe
        self.assertEqual(probe.guesses("Grafana Labs"), ["grafanalabs", "grafana-labs", "grafana"])


if __name__ == "__main__":
    unittest.main()
