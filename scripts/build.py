#!/usr/bin/env python3
"""Build the CRE underwriter app as one self-contained HTML file.

Usage:
  python scripts/build.py                         # app with the sample deals only
  python scripts/build.py deal.json               # app that opens on this deal
  python scripts/build.py deal.json -o out.html   # choose the output path

The deal file follows reference/deal-schema.md. The output has no dependencies
beyond an optional Google Font, so it can be emailed, opened locally, or
published as an artifact.
"""
import argparse
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
ORDER = ["multifamily", "office", "retail", "industrial", "net-lease", "self-storage", "hotel", "mixed-use"]


def safe_json(obj):
    # Keep JSON from closing the <script> tag it sits in.
    return json.dumps(obj, separators=(",", ":")).replace("</", "<\\/")


def slug(s):
    return re.sub(r"[^a-z0-9]+", "-", str(s).lower()).strip("-") or "deal"


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("deal", nargs="?", help="deal JSON file to open on")
    ap.add_argument("-o", "--out", help="output HTML path")
    a = ap.parse_args()

    template = (ROOT / "app" / "template.html").read_text(encoding="utf-8")
    engine = (ROOT / "engine" / "engine.cjs").read_text(encoding="utf-8")
    files = {p.stem: p for p in (ROOT / "samples").glob("*.json")}
    names = [n for n in ORDER if n in files] + sorted(n for n in files if n not in ORDER)
    samples = [json.loads(files[n].read_text(encoding="utf-8")) for n in names]

    deal = None
    if a.deal:
        deal = json.loads(pathlib.Path(a.deal).read_text(encoding="utf-8"))
        if not isinstance(deal.get("streams"), list) or not deal["streams"]:
            sys.exit("The deal needs at least one revenue stream in 'streams'.")
        deal.setdefault("id", slug(deal.get("name", "deal")))

    html = template.replace("/*__ENGINE__*/", engine.replace("</script", "<\\/script"))
    html = html.replace("/*__SAMPLES__*/", safe_json(samples))
    html = html.replace("/*__DEAL__*/", safe_json(deal) if deal else "")
    if deal and deal.get("name"):
        html = html.replace("<title>CRE underwriter</title>", "<title>" + str(deal["name"]).replace("<", "") + " underwriting</title>", 1)

    out = pathlib.Path(a.out) if a.out else ROOT / "dist" / ((slug(deal["name"]) + "-underwriting.html") if deal else "cre-underwriter.html")
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(html, encoding="utf-8")
    print(out)


if __name__ == "__main__":
    main()
