"""Summarize supplemental_discovery.json into clean readable sections."""
import json
from pathlib import Path

P = Path(__file__).resolve().parent / "session" / "supplemental_discovery.json"
d = json.loads(P.read_text(encoding="utf-8"))

print("=== APIS CAPTURED ===")
seen = set()
for a in d.get("apis", []):
    k = (a.get("method"), a.get("url"), a.get("query"))
    if k not in seen:
        seen.add(k)
        print(f"{a.get('method')} {a.get('url')} | q={a.get('query')} | status={a.get('status')}")
        if "schema" in a:
            print("  schema:", json.dumps(a["schema"], ensure_ascii=False))

def dump_group(title, group):
    print(f"\n================ {title} ================")
    for name, info in group.items():
        print(f"\n--- {name} ({info.get('pathname')}) ---")
        print("  title:", info.get("title"))
        print("  counts:", info.get("counts"))
        print("  pagination:", info.get("pagination"))
        print("  hasLock:", info.get("hasLock"))
        print("  headings:", info.get("headings")[:20])
        print("  buttons:", info.get("buttons")[:35])
        print("  links:", [(l.get("text")[:45], l.get("href")) for l in info.get("links", [])[:35]])
        print("  textLines:", " | ".join(info.get("textLines", [])[:25]))

dump_group("SIDEBAR QUESTION BANKS", d.get("sidebar_question_banks", {}))
dump_group("AUTHENTICATED BOARDS", d.get("authenticated_boards", {}))
dump_group("TECH ROLES", d.get("tech_roles", {}))
dump_group("NON-TECH ROLES", d.get("non_tech_roles", {}))
dump_group("SAMPLE DETAIL SCHEMAS", d.get("sample_detail_schemas", {}))
