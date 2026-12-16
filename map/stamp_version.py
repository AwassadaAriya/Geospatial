"""Stamp docs/index.html with a short hash of the front-end files, so a normal reload never mixes
a new index.html with a cached app.js, style.css or data file.

index.html holds the one version string (window.V); every local script, the stylesheet and the
weights.json fetch append ?v=<that string>. Run after any change under docs/ (last step of the
rebuild chain in docs/data/weights.json):

    python map/stamp_version.py
"""
import hashlib
import re
from pathlib import Path

DOCS = Path(__file__).resolve().parent.parent / "docs"


def stamp():
    files = sorted(p for p in DOCS.rglob("*") if p.is_file() and p.suffix in {".js", ".css", ".json"})
    h = hashlib.sha1()
    for p in files:
        h.update(p.relative_to(DOCS).as_posix().encode())
        h.update(p.read_bytes())
    v = h.hexdigest()[:8]
    index = DOCS / "index.html"
    html = index.read_text()
    new, n = re.subn(r'window\.V = "[^"]*"', f'window.V = "{v}"', html)
    if n != 1:
        raise SystemExit('index.html: expected exactly one window.V = "..." line')
    index.write_text(new)
    print(f"docs/index.html version {v} ({len(files)} files)")


if __name__ == "__main__":
    stamp()
