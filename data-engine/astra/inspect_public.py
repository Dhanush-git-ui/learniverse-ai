"""Inspect Astra public pages: datasets API docs, terms, privacy, and sitemap summary."""
import re
from collections import Counter
from pathlib import Path
import httpx
from bs4 import BeautifulSoup

OUT_DIR = Path(__file__).resolve().parent / "session"
OUT_DIR.mkdir(parents=True, exist_ok=True)

URLS = {
    "datasets_home": "https://datasets.useastra.in/",
    "datasets_docs": "https://datasets.useastra.in/commercial/docs",
    "terms": "https://useastra.in/terms",
    "privacy": "https://useastra.in/privacy",
    "pricing": "https://useastra.in/pricing",
    "guide": "https://useastra.in/guide",
}

for name, url in URLS.items():
    try:
        r = httpx.get(url, follow_redirects=True, timeout=20)
        soup = BeautifulSoup(r.text, "html.parser")
        for tag in soup(["script", "style", "noscript"]):
            tag.decompose()
        text = soup.get_text("\n", strip=True)
        out_file = OUT_DIR / f"public_{name}.txt"
        out_file.write_text(text, encoding="utf-8")
        print(f"[{name}] status={r.status_code} final_url={r.url} chars={len(text)}")
    except Exception as e:
        print(f"[{name}] ERROR: {e}")

# Analyze sitemap.xml
try:
    sm = httpx.get("https://useastra.in/sitemap.xml", follow_redirects=True, timeout=30)
    locs = re.findall(r"<loc>(.*?)</loc>", sm.text)
    print(f"\n[sitemap] total_urls={len(locs)}")
    prefixes = Counter()
    examples = {}
    for loc in locs:
        path = loc.replace("https://useastra.in", "") or "/"
        parts = [p for p in path.split("/") if p]
        prefix = "/" + parts[0] if parts else "/"
        if len(parts) >= 2 and parts[0] in ("data", "sheets", "dsa", "prep", "jobs", "features", "compare", "company"):
            prefix = "/" + "/".join(parts[:2])
        prefixes[prefix] += 1
        if prefix not in examples:
            examples[prefix] = []
        if len(examples[prefix]) < 3:
            examples[prefix].append(path)
    
    # Group first-segment prefixes too
    top_prefixes = Counter()
    for loc in locs:
        path = loc.replace("https://useastra.in", "") or "/"
        parts = [p for p in path.split("/") if p]
        top = "/" + parts[0] if parts else "/"
        top_prefixes[top] += 1

    print("\nTop-level URL segments in sitemap:")
    for k, v in top_prefixes.most_common():
        print(f"  {k}: {v}")

    (OUT_DIR / "sitemap_summary.txt").write_text(
        "\n".join(f"{k}: {v} | examples: {examples.get(k)}" for k, v in prefixes.most_common(100)),
        encoding="utf-8"
    )
except Exception as e:
    print(f"[sitemap] ERROR: {e}")
