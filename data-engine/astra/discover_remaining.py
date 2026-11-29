"""
Astra Phase 1 Supplemental Discovery (Headless using saved auth_state.json).
Inspects authenticated Question Banks sidebar links, Career Role sub-tracks,
/hiring authenticated job board, 1 sample detail schema per content type,
and exact record counts / pagination mechanisms.
NO bulk extraction; NO secrets/cookies logged.
"""
import asyncio
import json
from pathlib import Path
from playwright.async_api import async_playwright

BASE_DIR = Path(__file__).resolve().parent
SESSION_DIR = BASE_DIR / "session"
AUTH_STATE_PATH = SESSION_DIR / "auth_state.json"
OUT_PATH = SESSION_DIR / "supplemental_discovery.json"


def summarize_json_schema(obj, depth=0, max_depth=3):
    if depth > max_depth:
        return type(obj).__name__
    if isinstance(obj, dict):
        return {k: summarize_json_schema(v, depth + 1, max_depth) for k, v in list(obj.items())[:35]}
    if isinstance(obj, list):
        return {
            "__type__": "list",
            "length": len(obj),
            "item_schema": summarize_json_schema(obj[0], depth + 1, max_depth) if obj else None
        }
    if isinstance(obj, str):
        return f"str(len={len(obj)})"
    return type(obj).__name__


async def snapshot_dom(page):
    return await page.evaluate("""() => {
        const title = document.title;
        const url = window.location.href;
        const pathname = window.location.pathname;
        const headings = Array.from(document.querySelectorAll('h1, h2, h3, h4')).map(h => (h.innerText || '').trim().replace(/\\s+/g, ' ')).filter(Boolean);
        const bodyText = document.body ? document.body.innerText : '';
        const countMatches = bodyText.match(/\\b\\d[\\d,]*\\+?\\s*(?:questions?|problems?|jobs?|internships?|companies|recruiters?|contacts?|topics?|roles?|cards?|mock tests?|flashcards?|guides?|modules?|chapters?|total|results?)\\b/gi) || [];
        const links = Array.from(document.querySelectorAll('a[href]')).map(a => ({
            text: (a.innerText || '').trim().replace(/\\s+/g, ' '),
            href: a.getAttribute('href')
        })).filter(l => l.text && l.href && l.href.startsWith('/'));
        const buttons = Array.from(document.querySelectorAll('button, [role="tab"]')).map(b => (b.innerText || '').trim().replace(/\\s+/g, ' ')).filter(Boolean);
        const pagMatch = bodyText.match(/\\b(Page \\d+ of \\d+|Load more|Show more|Next|Previous|Showing \\d+[-–]\\d+ of \\d+)\\b/gi) || [];
        const lines = bodyText.split('\\n').map(l => l.trim()).filter(l => l.length > 0 && l.length < 180).slice(0, 60);
        const isLoggedIn = /pro plan|dhanush|sign out|logout|streak|progress/i.test(bodyText) && !/start for free/i.test((document.querySelector('header')?.innerText || ''));
        return {
            title, url, pathname,
            headings: headings.slice(0, 40),
            counts: [...new Set(countMatches)].slice(0, 30),
            pagination: [...new Set(pagMatch)].slice(0, 15),
            buttons: [...new Set(buttons)].slice(0, 50),
            links: links.slice(0, 100),
            hasLock: /upgrade to pro|unlock with pro|pro only|sign in to see|sign in free/i.test(bodyText),
            textLines: lines
        };
    }""")


async def main():
    if not AUTH_STATE_PATH.exists():
        raise FileNotFoundError("auth_state.json missing!")

    captured_apis = []
    results = {
        "sidebar_question_banks": {},
        "authenticated_boards": {},
        "tech_roles": {},
        "non_tech_roles": {},
        "sample_detail_schemas": {},
        "apis": []
    }

    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        context = await browser.new_context(storage_state=str(AUTH_STATE_PATH))
        page = await context.new_page()

        async def on_response(resp):
            try:
                u = resp.url
                if any(s in u for s in ["/api/ping", "/api/logo/", "piqo.app", "datafa.st", "fasteranalytics", "/api/flash-sale"]):
                    return
                if any(k in u for k in ["/api/", "_next/data", "supabase", "graphql"]):
                    ct = resp.headers.get("content-type", "")
                    item = {
                        "url": u.split("?")[0],
                        "query": u.split("?")[1] if "?" in u else None,
                        "method": resp.request.method,
                        "status": resp.status,
                    }
                    if "json" in ct:
                        try:
                            data = await resp.json()
                            item["schema"] = summarize_json_schema(data)
                        except Exception:
                            pass
                    captured_apis.append(item)
            except Exception:
                pass

        page.on("response", on_response)

        # 1. Discover exact URLs of all QUESTION BANKS sidebar items by clicking from /dsa/browse
        print("1. Inspecting sidebar Question Banks...", flush=True)
        await page.goto("https://useastra.in/dsa/browse", wait_until="domcontentloaded", timeout=30000)
        await asyncio.sleep(3)

        qb_labels = [
            "DSA",
            "Interview Questions",
            "Aptitude Questions",
            "Core CS Subjects",
            "OOPs Concepts",
            "SQL Questions",
            "High Level Design",
            "Low Level Design",
            "Data Engineering",
            "UI/UX Questions",
            "Scenario-Based Questions",
        ]
        for label in qb_labels:
            try:
                await page.goto("https://useastra.in/dsa/browse", wait_until="domcontentloaded", timeout=25000)
                await asyncio.sleep(2)
                btn = page.locator(f"aside button:has-text('{label}'), nav button:has-text('{label}'), aside a:has-text('{label}')").first
                if await btn.count() > 0:
                    await btn.click()
                    await asyncio.sleep(3)
                    snap = await snapshot_dom(page)
                    results["sidebar_question_banks"][label] = snap
                    print(f"  [QB] {label} -> {snap['pathname']} | counts={snap['counts'][:4]} | lock={snap['hasLock']}", flush=True)
                else:
                    print(f"  [QB] {label} -> button not found", flush=True)
            except Exception as e:
                print(f"  [QB] {label} -> ERR: {e}", flush=True)

        # 2. Inspect authenticated job/internship/campus/outreach routes
        print("\n2. Inspecting authenticated Hiring & Campus routes...", flush=True)
        auth_routes = [
            "/hiring",
            "/internships",
            "/remote-jobs",
            "/mass-hiring",
            "/quick-apply",
            "/linkedin-to-jobs",
            "/prep/stories",
            "/non-tech-prep/stories",
            "/campus/infosys",
            "/campus/tcs/dsa",
            "/campus/tcs/aptitude",
            "/campus/tcs/core-cs",
            "/campus/tcs/interview",
            "/hiring-companies/amazon",
            "/tech-prep/practice?track=backend",
        ]
        for r in auth_routes:
            try:
                await page.goto(f"https://useastra.in{r}", wait_until="domcontentloaded", timeout=25000)
                await asyncio.sleep(3)
                snap = await snapshot_dom(page)
                results["authenticated_boards"][r] = snap
                print(f"  [Route] {r} -> final={snap['pathname']} | title={snap['title'][:35]} | counts={snap['counts'][:4]} | lock={snap['hasLock']}", flush=True)
            except Exception as e:
                print(f"  [Route] {r} -> ERR: {e}", flush=True)

        # 3. Inspect all Tech Prep Career Roles
        print("\n3. Inspecting Tech Prep Career Roles...", flush=True)
        tech_roles = [
            "/tech-prep/backend",
            "/tech-prep/frontend",
            "/tech-prep/ai-ml",
            "/tech-prep/data-analyst",
            "/tech-prep/data-engineer",
            "/tech-prep/devops",
            "/tech-prep/campus",
            "/tech-prep/qa",
        ]
        for r in tech_roles:
            try:
                await page.goto(f"https://useastra.in{r}", wait_until="domcontentloaded", timeout=25000)
                await asyncio.sleep(2.5)
                snap = await snapshot_dom(page)
                results["tech_roles"][r] = snap
                print(f"  [TechRole] {r} -> headings={snap['headings'][:8]} | buttons={snap['buttons'][:15]}", flush=True)
            except Exception as e:
                print(f"  [TechRole] {r} -> ERR: {e}", flush=True)

        # 4. Inspect all Non-Tech Prep Career Roles
        print("\n4. Inspecting Non-Tech Prep Career Roles...", flush=True)
        non_tech_roles = [
            "/non-tech-prep/hr",
            "/non-tech-prep/analyst",
            "/non-tech-prep/product",
            "/non-tech-prep/sales",
            "/non-tech-prep/marketing",
            "/non-tech-prep/finance",
            "/non-tech-prep/consulting",
            "/non-tech-prep/customer-success",
        ]
        for r in non_tech_roles:
            try:
                await page.goto(f"https://useastra.in{r}", wait_until="domcontentloaded", timeout=25000)
                await asyncio.sleep(2.5)
                snap = await snapshot_dom(page)
                results["non_tech_roles"][r] = snap
                print(f"  [NonTechRole] {r} -> headings={snap['headings'][:6]} | counts={snap['counts'][:4]}", flush=True)
            except Exception as e:
                print(f"  [NonTechRole] {r} -> ERR: {e}", flush=True)

        # 5. Inspect 1 detail item per type for exact DOM field schema
        print("\n5. Inspecting 1 detail record per content type for field schemas...", flush=True)
        detail_samples = {
            "dsa_question": "/dsa/questions/6",
            "core_cs_question": "/core-subjects/question-details/21",
            "interview_question": "/interview-questions/229",
            "non_tech_question": "/non-tech-prep/q/why-do-you-want-to-work-in-hr?track=hr",
            "aptitude_topic_sample": "/aptitude-questions/topic/quantitative",
            "job_detail": "/jobs/cisco-software-engineer-30178",
        }
        for name, r in detail_samples.items():
            try:
                await page.goto(f"https://useastra.in{r}", wait_until="domcontentloaded", timeout=25000)
                await asyncio.sleep(2.5)
                snap = await snapshot_dom(page)
                results["sample_detail_schemas"][name] = snap
                print(f"  [Sample] {name} -> {snap['pathname']} | headings={snap['headings'][:5]}", flush=True)
            except Exception as e:
                print(f"  [Sample] {name} -> ERR: {e}", flush=True)

        results["apis"] = captured_apis
        OUT_PATH.write_text(json.dumps(results, indent=2), encoding="utf-8")
        await browser.close()
        print(f"\nSupplemental discovery complete! Saved to {OUT_PATH}", flush=True)


if __name__ == "__main__":
    asyncio.run(main())
