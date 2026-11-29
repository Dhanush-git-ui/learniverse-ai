"""Fetch exact total counts, pagination labels, and authenticated /campus vs /prep Campus text."""
import asyncio
import json
from pathlib import Path
from playwright.async_api import async_playwright

AUTH_STATE = Path(__file__).resolve().parent / "session" / "auth_state.json"
OUT = Path(__file__).resolve().parent / "session" / "exact_counts.json"

ROUTES = [
    "/dsa",
    "/interview-questions",
    "/aptitude-questions",
    "/core-subjects",
    "/oops-concepts",
    "/sql-questions",
    "/hld-questions",
    "/lld-questions",
    "/data-engineering",
    "/ui-ux-questions",
    "/scenario-based-questions",
    "/prep",
    "/non-tech-prep/notes",
    "/aptitude-questions/1",
    "/sql-questions/1",
    "/hld-questions/1",
    "/lld-questions/1",
    "/data-engineering/1",
]


async def main():
    out = {}
    async with async_playwright() as p:
        b = await p.chromium.launch(headless=True)
        ctx = await b.new_context(storage_state=str(AUTH_STATE))
        page = await ctx.new_page()

        for r in ROUTES:
            try:
                await page.goto(f"https://useastra.in{r}", wait_until="domcontentloaded", timeout=20000)
                await asyncio.sleep(2.0)
                data = await page.evaluate("""() => {
                    const txt = document.body ? document.body.innerText : '';
                    const lines = txt.split('\\n').map(s => s.trim()).filter(Boolean);
                    // Extract pagination, progress, totals, buttons with numbers
                    const numTokens = lines.filter(l => /\\d/.test(l) && l.length < 90).slice(0, 60);
                    return {
                        pathname: window.location.pathname,
                        title: document.title,
                        numTokens,
                        firstLines: lines.slice(0, 50)
                    };
                }""")
                out[r] = data
                print(f"[{r}] -> {data['pathname']} | tokens={data['numTokens'][:10]}", flush=True)
            except Exception as e:
                print(f"[{r}] ERR: {e}", flush=True)

        # Also click "Campus" from /prep sidebar to see where authenticated Campus goes!
        try:
            await page.goto("https://useastra.in/prep", wait_until="domcontentloaded", timeout=20000)
            await asyncio.sleep(2)
            btn = page.locator("aside button:has-text('Campus'), aside a:has-text('Campus')").first
            if await btn.count() > 0:
                await btn.click()
                await asyncio.sleep(2.5)
                out["/prep->Campus"] = await page.evaluate("""() => {
                    const txt = document.body ? document.body.innerText : '';
                    const lines = txt.split('\\n').map(s => s.trim()).filter(Boolean);
                    return {
                        pathname: window.location.pathname,
                        title: document.title,
                        lines: lines.slice(0, 80)
                    };
                }""")
                print(f"[/prep->Campus] -> {out['/prep->Campus']['pathname']}", flush=True)
        except Exception as e:
            print(f"[/prep->Campus] ERR: {e}", flush=True)

        OUT.write_text(json.dumps(out, indent=2), encoding="utf-8")
        await b.close()


if __name__ == "__main__":
    asyncio.run(main())
