"""Analyze captured Astra Phase 1 discovery data cleanly."""
import json
from pathlib import Path

DISCOVERY_PATH = Path(__file__).resolve().parent / "session" / "authenticated_discovery.json"
d = json.loads(DISCOVERY_PATH.read_text(encoding="utf-8"))

print("=== CAPTURED APIs ===")
seen = set()
for a in d.get("captured_apis", []):
    k = (a.get("method"), a.get("url"), a.get("query_params"))
    if k not in seen:
        seen.add(k)
        print(f"{a.get('method')} {a.get('url')} | qp={a.get('query_params')} | status={a.get('status')}")
        if "schema" in a:
            print("  schema:", json.dumps(a["schema"], ensure_ascii=False)[:400])

print("\n=== PAGES SUMMARY ===")
for route, p in d.get("pages", {}).items():
    if isinstance(p, dict) and "title" in p:
        print(f"\n--- {route} ---")
        print("  title:", p.get("title"))
        print("  url:", p.get("url"))
        print("  counts:", p.get("countMatches"))
        print("  pagination:", p.get("paginationHints"))
        print("  lock:", p.get("hasPremiumLock"), "export:", p.get("hasExportBtn"))
        print("  headings:", [h.get("text") for h in p.get("headings", [])[:15]])
        print("  buttons:", p.get("buttons", [])[:20])
        print("  inputs:", p.get("inputs", [])[:10])
        print("  links_sample:", [(l.get("text")[:40], l.get("href")) for l in p.get("links", [])[:25]])
        print("  textPreview:", " | ".join(p.get("textPreview", [])[:15]))
    else:
        print(f"\n--- {route} (Tabs) ---")
        for tab, tp in p.items():
            print(f"  Tab [{tab}]: url={tp.get('url')} counts={tp.get('countMatches')} headings={[h.get('text') for h in tp.get('headings', [])[:8]]}")
