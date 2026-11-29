"""Check GET vs POST behavior on /api/commercial/v1/* and inspect workspace JS chunks for discovery URL specs."""
import re
import httpx

client = httpx.Client(follow_redirects=True, timeout=15)

print("=== Testing GET on Commercial endpoints (Discovery method?) ===")
for path in ["/api/commercial/v1/jobs", "/api/commercial/v1/hiring", "/api/commercial/v1/study"]:
    r = client.get(f"https://useastra.in{path}")
    print(f"GET {path} -> {r.status_code} body={r.text[:250]}")

print("\n=== Checking datasets.useastra.in & workspace chunks for discovery filters ===")
for page_url in ["https://datasets.useastra.in/", "https://useastra.in/commercial/workspace"]:
    html = client.get(page_url).text
    chunks = sorted(set(re.findall(r'/_next/static/[^"\']+\.js', html)))
    for c in chunks:
        full_c = ("https://datasets.useastra.in" + c) if "datasets" in page_url else ("https://useastra.in" + c)
        try:
            js = client.get(full_c).text
            if "commercial" in js and ("discovery" in js.lower() or "too_many_matches" in js or "cursor" in js):
                print(f"Chunk {full_c} len={len(js)}")
                for m in re.findall(r'.{0,120}(?:/api/commercial|discovery|filters?|cursor)[^;\n]{0,120}', js):
                    if "commercial" in m or "discover" in m.lower() or "cursor" in m:
                        print("  >", m[:220])
        except Exception:
            pass
