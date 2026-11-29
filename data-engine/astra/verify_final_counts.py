"""Verify remaining exact counts: /campus/app links, /data-engineering pagination, /oops-concepts count, hiring total."""
import asyncio
import json
from pathlib import Path
from playwright.async_api import async_playwright

AUTH_STATE = Path(__file__).resolve().parent / "session" / "auth_state.json"

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(headless=True)
        ctx = await b.new_context(storage_state=str(AUTH_STATE))
        page = await ctx.new_page()

        # 1. /campus/app exact company links & unlocked state
        await page.goto("https://useastra.in/campus/app", wait_until="domcontentloaded", timeout=20000)
        await asyncio.sleep(2.5)
        campus_links = await page.evaluate("""() => {
            return Array.from(document.querySelectorAll('a[href*="/campus"]')).map(a => ({
                text: a.innerText.trim().replace(/\\s+/g, ' '),
                href: a.getAttribute('href')
            }));
        }""")
        print("CAMPUS/APP LINKS:", len(campus_links), campus_links[:10])
        if campus_links:
            target = next((l['href'] for l in campus_links if 'tcs' in l['href']), campus_links[0]['href'])
            await page.goto(f"https://useastra.in{target}", wait_until="domcontentloaded", timeout=20000)
            await asyncio.sleep(2.5)
            tcs_data = await page.evaluate("""() => {
                const txt = document.body.innerText;
                const links = Array.from(document.querySelectorAll('a[href*="/campus"]')).map(a => a.getAttribute('href'));
                return {
                    url: window.location.pathname,
                    preview: txt.replace(/\\n/g, ' | ').slice(0, 900),
                    sublinks: links.slice(0, 15)
                };
            }""")
            print(f"AUTHENTICATED {target}:", json.dumps(tcs_data, ensure_ascii=False))

        # 2. /data-engineering pagination / total count
        await page.goto("https://useastra.in/data-engineering", wait_until="domcontentloaded", timeout=20000)
        await asyncio.sleep(2.5)
        de_info = await page.evaluate("""() => {
            const txt = document.body.innerText;
            const lines = txt.split('\\n').map(s => s.trim()).filter(Boolean);
            const pag = lines.filter(l => /showing|of|page|next|\\d+\\s*\\/\\s*\\d+/i.test(l) && l.length < 60);
            const cards = document.querySelectorAll('a[href*="/data-engineering/"]').length;
            return { pag: pag.slice(-20), cards, lastLines: lines.slice(-20) };
        }""")
        print("DATA ENGINEERING:", json.dumps(de_info, ensure_ascii=False))

        # 3. /oops-concepts exact card count & subtopics
        await page.goto("https://useastra.in/oops-concepts", wait_until="domcontentloaded", timeout=20000)
        await asyncio.sleep(2.5)
        oops_info = await page.evaluate("""() => {
            const h2s = Array.from(document.querySelectorAll('h2')).map(h => h.innerText.trim());
            const h3s = Array.from(document.querySelectorAll('h3')).map(h => h.innerText.trim());
            const links = Array.from(document.querySelectorAll('a[href*="/oops"]')).map(a => a.getAttribute('href'));
            return { h2s, h3Count: h3s.length, h3Sample: h3s.slice(0, 10), linksCount: links.length, sampleLink: links.length ? links[0] : null };
        }""")
        print("OOPS CONCEPTS:", json.dumps(oops_info, ensure_ascii=False))

        # 4. Also inspect /api/board/hiring-chunk?offset=0&limit=1, /api/fresh-roles, /api/board/internships count, /api/board/companies count
        r_jobs = await ctx.request.get("https://useastra.in/api/board/hiring-chunk?offset=0&limit=1")
        j_jobs = await r_jobs.json()
        r_fresh = await ctx.request.get("https://useastra.in/api/fresh-roles")
        j_fresh = await r_fresh.json()
        r_intern = await ctx.request.get("https://useastra.in/api/board/internships")
        j_intern = await r_intern.json()
        r_comp = await ctx.request.get("https://useastra.in/api/board/companies")
        j_comp = await r_comp.json()
        print("API TOTALS:", {
            "hiring_chunk_total": j_jobs.get("total"),
            "fresh_roles": j_fresh,
            "internships_count": len(j_intern) if isinstance(j_intern, list) else None,
            "companies_count": len(j_comp) if isinstance(j_comp, list) else None,
        })

        # 5. Also check /interview-questions all role counts cleanly
        await page.goto("https://useastra.in/interview-questions", wait_until="domcontentloaded", timeout=20000)
        await asyncio.sleep(2)
        iq_roles = await page.evaluate("""() => {
            return Array.from(document.querySelectorAll('a[href^="/interview-questions/role/"]')).map(a => ({
                href: a.getAttribute('href'),
                text: a.innerText.trim().replace(/\\s+/g, ' ')
            }));
        }""")
        print("INTERVIEW QUESTION ROLES:", json.dumps(iq_roles, ensure_ascii=False))

        await b.close()

asyncio.run(main())
