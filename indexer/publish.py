"""Builds the jobs index and publishes site/ to the gh-pages branch, for when GitHub Actions can't run.

    python indexer/publish.py            # build, then publish
    python indexer/publish.py --no-build # publish the existing site/data/jobs.json

gh-pages holds only generated output, so it is replaced with one fresh commit each time (force push)."""
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def git(*args, cwd):
    subprocess.run(["git", *args], cwd=cwd, check=True)


def main():
    if "--no-build" not in sys.argv:
        subprocess.run([sys.executable, str(ROOT / "indexer" / "build.py")], check=True)
    if not (ROOT / "site" / "data" / "jobs.json").exists():
        sys.exit("site/data/jobs.json is missing: run without --no-build")
    remote = subprocess.run(["git", "remote", "get-url", "origin"], cwd=ROOT, capture_output=True, text=True, check=True).stdout.strip()
    name = subprocess.run(["git", "config", "user.name"], cwd=ROOT, capture_output=True, text=True).stdout.strip()
    email = subprocess.run(["git", "config", "user.email"], cwd=ROOT, capture_output=True, text=True).stdout.strip()
    tmp = Path(tempfile.mkdtemp(prefix="jobradar-pages-"))
    try:
        shutil.copytree(ROOT / "site", tmp, dirs_exist_ok=True)
        (tmp / ".nojekyll").write_text("")
        git("init", "-q", "-b", "gh-pages", cwd=tmp)
        if name and email:
            git("config", "user.name", name, cwd=tmp)
            git("config", "user.email", email, cwd=tmp)
        git("add", "-A", cwd=tmp)
        git("commit", "-q", "-m", "Publish site", cwd=tmp)
        git("push", "-q", "--force", remote, "gh-pages", cwd=tmp)
        print("Published to gh-pages")
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    main()
