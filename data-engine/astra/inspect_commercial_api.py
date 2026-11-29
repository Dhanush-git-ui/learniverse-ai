"""Inspect https://datasets.useastra.in/ docs, scripts, workspace routes, and unauthenticated Commercial endpoint contract."""
import asyncio
import json
import re
from pathlib import Path
import httpx
from bs4 import BeautifulSoup
from playwright.async_api import async_playwright

SESSION_DIR = Path(__file__).resolve().parent / "session"
AUTH_STATE = SESSION_DIR / "auth_state.json"


async def main():
    print("=== 1. Inspecting datasets.useastra.in HTML & Docs URLs ===")
    async with httpx.AsyncClient(follow_redirects=True, timeout=20) as client:
        for url in [
            "https://datasets.useastra.in/",
            "https://datasets.useastra.in/docs",
            "https://datasets.useastra.in/commercial/docs",
            "https://datasets.useastra.in/commercial/workspace",
        ]:
            try:
                r = await client.get(url)
                print(f"GET {url} -> {r.status_code} final={r.url} len={len(r.text)}")
                if r.status_code == 200:
                    soup = BeautifulSoup(r.text, "html.parser")
                    links = [(a.get_text(" ", strip=True)[:50], a.get("href")) for a in soup.find_all("a")]
                    print("  Links:", links[:20])
                    # Look for Next.js script URLs and any API paths mentioned inside inline script payloads
                    scripts = [s.get("src") for s in soup.find_all("script") if s.get("src")]
                    inline_text = "\n".join(s.string or "" for s in soup.find_all("script") if not s.get("src"))
                    api_mentions = set(re.findall(r"/api/commercial/[a-zA-Z0-9_/\-]+", r.text))
                    print("  Inline/HTML /api/commercial mentions:", sorted(api_mentions))
                    print("  Script count:", len(scripts))
            except Exception as e:
                print(f"GET {url} -> ERR: {e}")

        print("\n=== 2. Inspecting Commercial Endpoint Unauthenticated Contract ===")
        for ep in [
            "/api/commercial/v1/jobs",
            "/api/commercial/v1/hiring",
            "/api/commercial/v1/study",
            "/api/commercial/v1/discovery",
            "/api/commercial/v1/jobs/discover",
        ]:
            try:
                r = await client.post(
                    f"https://useastra.in{ep}",
                    headers={"Content-Type": "application/json"},
                    json={}
                )
                print(f"POST {ep} -> {r.status_code} headers={dict(r.headers)} body={r.text[:250]}")
            except Exception as e:
                print(f"POST {ep} -> ERR: {e}")

    print("\n=== 3. Rendering datasets.useastra.in in Playwright to extract full interactive UI docs ===")
    async with async_playwright() as p:
        b = await p.chromium.launch(headless=True)
        ctx = await b.new_context(storage_state=str(AUTH_STATE) if AUTH_STATE.exists() else None)
        page = await ctx.new_page()

        await page.goto("https://datasets.useastra.in/", wait_until="domcontentloaded", timeout=30000)
        await asyncio.sleep(3)

        # Look for all script chunks loaded on datasets.useastra.in to find exact Commercial API docs/filters
        chunk_urls = await page.evaluate("""() => {
            return Array.from(document.querySelectorAll('script[src]')).map(s => s.src);
        }""")
        print(f"Loaded {len(chunk_urls)} JS chunks on datasets.useastra.in")

        # Click interactive doc tabs if present (e.g. /jobs, /hiring, /study tabs)
        docs_info = await page.evaluate("""() => {
            const buttons = Array.from(document.querySelectorAll('button, a')).map(el => ({
                tag: el.tagName,
                text: (el.innerText || '').trim().replace(/\\s+/g, ' '),
                href: el.getAttribute('href')
            })).filter(x => x.text);
            return { buttons: buttons.slice(0, 60), text: document.body.innerText };
        }""")
        (SESSION_DIR / "datasets_rendered_text.txt").write_text(docs_info["text"], encoding="utf-8")
        print("Saved datasets_rendered_text.txt, length=", len(docs_info["text"]))

        # Try clicking /hiring and /study code preview buttons and check Docs link
        for label in ["/hiring", "/study", "hiring", "study", "Docs"]:
            try:
                el = page.locator(f"button:has-text('{label}'), a:has-text('{label}')").first
                if await el.count() > 0:
                    href = await el.get_attribute("href")
                    print(f"Interactive element '{label}': href={href}")
            except Exception:
                pass

        # Inspect JS chunks for /api/commercial/v1 filter specs and docs endpoints (strictly reading public frontend bundles)
        findings = []
        async with httpx.AsyncClient(timeout=15) as hc:
            for curl in chunk_urls:
                try:
                    jr = await hc.get(curl)
                    if "/api/commercial" in jr.text or "Idempotency-Key" in jr.text or "nextCursor" in jr.text or "commercial/docs" in jr.text:
                        matches = re.findall(r'.{0,180}(?:/api/commercial|Idempotency-Key|nextCursor|billedThisAttemptPaise|limit|cursor|filter).{0,180}', jr.text)
                        findings.append({"chunk": curl, "snippet_count": len(matches), "samples": matches[:15]})
                except Exception:
                    pass
        (SESSION_DIR / "commercial_bundle_specs.json").write_text(json.dumps(findings, indent=2), encoding="utf-8")
        print(f"Found {len(findings)} JS chunks containing Commercial API specs.")
        await b.close()


if __name__ == "__main__":
    asyncio.run(main())
