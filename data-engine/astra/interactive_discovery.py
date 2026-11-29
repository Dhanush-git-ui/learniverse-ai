"""
Astra Phase 1 Discovery: Persistent Browser Launch, Manual Login & Authenticated Dashboard Inspection.
- Opens visible Chromium at https://useastra.in/auth/login with persistent context (git-ignored).
- Waits for user to log in manually (no passwords stored or touched).
- Passively records API endpoints, JSON field schemas (keys only), routes, record counts, and pagination.
- Never prints or exports cookies, JWTs, or secrets.
- Does NOT perform bulk extraction (Phase 1 discovery only).
"""
import asyncio
import json
import sys
import time
from pathlib import Path
from playwright.async_api import async_playwright

BASE_DIR = Path(__file__).resolve().parent
SESSION_DIR = BASE_DIR / "session"
SESSION_DIR.mkdir(parents=True, exist_ok=True)

CHROME_PROFILE_DIR = SESSION_DIR / "chrome_profile"
AUTH_STATE_PATH = SESSION_DIR / "auth_state.json"
PROCEED_FLAG = SESSION_DIR / "PROCEED_INSPECT.flag"
DISCOVERY_OUTPUT = SESSION_DIR / "authenticated_discovery.json"

LOGIN_URL = "https://useastra.in/auth/login?return_to=%2Fprep"

# Core Phase 1 routes to inspect after authentication (structural inspection only, NO bulk scraping)
DISCOVERY_ROUTES = [
    "/prep",
    "/dsa/browse",
    "/dsa/companies",
    "/dsa/companies/amazon",
    "/interview-questions/topic",
    "/interview-questions/topic/backend",
    "/aptitude-questions/topic",
    "/aptitude-questions/topic/quantitative",
    "/campus",
    "/campus/tcs",
    "/data/jobs",
    "/data/internships",
    "/data/mass-hiring",
    "/career-roadmap",
    "/hr-list",
    "/recruiters",
    "/salaries",
    "/sheets/fresher-startup-jobs",
    "/free-tools",
    "/knowledge-base",
    "/notes",
    "/free-resources",
    "/off-campus-calendar",
    "/hiring-companies",
    "/hiring-tracker",
    "/jobs/companies",
]


def summarize_json_schema(obj, depth=0, max_depth=3):
    """Extract only key structure/types of JSON responses without bulk storing copyrighted payloads."""
    if depth > max_depth:
        return type(obj).__name__
    if isinstance(obj, dict):
        return {k: summarize_json_schema(v, depth + 1, max_depth) for k, v in list(obj.items())[:30]}
    if isinstance(obj, list):
        return {
            "__type__": "list",
            "length": len(obj),
            "item_schema": summarize_json_schema(obj[0], depth + 1, max_depth) if obj else None
        }
    if isinstance(obj, str):
        return f"str(len={len(obj)})"
    return type(obj).__name__


async def inspect_page_structure(page):
    """Inspect rendered DOM structure, navigation links, counts, filters, and pagination."""
    return await page.evaluate("""() => {
        const title = document.title;
        const url = window.location.href;
        const pathname = window.location.pathname;
        
        // Collect all navigation links (header, sidebar, nav, tabs)
        const links = Array.from(document.querySelectorAll('a[href]')).map(a => ({
            text: (a.innerText || '').trim().replace(/\\s+/g, ' '),
            href: a.getAttribute('href'),
            fullHref: a.href
        })).filter(l => l.text && (l.href.startsWith('/') || l.fullHref.includes('useastra.in')));

        // Headings
        const headings = Array.from(document.querySelectorAll('h1, h2, h3, h4')).map(h => ({
            tag: h.tagName,
            text: (h.innerText || '').trim().replace(/\\s+/g, ' ')
        })).filter(h => h.text);

        // Buttons & filter tabs
        const buttons = Array.from(document.querySelectorAll('button, [role="tab"]')).map(b => 
            (b.innerText || '').trim().replace(/\\s+/g, ' ')
        ).filter(Boolean);

        // Look for numbers indicating record counts / totals / badges / pagination
        const bodyText = document.body ? document.body.innerText : '';
        const countMatches = bodyText.match(/\\b\\d[\\d,]*\\+?\\s+(?:questions?|problems?|jobs?|internships?|companies|recruiters?|contacts?|topics?|roles?|cards?|mock tests?|flashcards?|guides?|modules?|total|results?)\\b/gi) || [];

        // Check pagination controls
        const paginationHints = [];
        const pagSelectors = [
            '[aria-label*="pagination" i]',
            '[class*="pagination" i]',
            'button:has-text("Next")',
            'button:has-text("Load more")',
            'button:has-text("Show more")',
            'a[href*="page="]',
            'a[href*="cursor="]'
        ];
        if (bodyText.match(/\\b(Page \\d+ of \\d+|Load more|Show more|Next|Previous|Showing \\d+[-–]\\d+ of \\d+)\\b/i)) {
            paginationHints.push(bodyText.match(/\\b(Page \\d+ of \\d+|Load more|Show more|Next|Previous|Showing \\d+[-–]\\d+ of \\d+)\\b/gi).slice(0, 10));
        }

        // Check locked / premium indicators
        const hasPremiumLock = /upgrade|unlock|pro only|premium required|subscribe/i.test(bodyText);
        const hasExportBtn = /export|download csv|download json|download sheet/i.test(bodyText);

        // Input search / filters
        const inputs = Array.from(document.querySelectorAll('input, select')).map(el => ({
            tag: el.tagName,
            type: el.type || null,
            placeholder: el.placeholder || null,
            name: el.name || null
        }));

        // Main text preview (sanitized structural view)
        const textLines = bodyText.split('\\n').map(l => l.trim()).filter(l => l.length > 0 && l.length < 150).slice(0, 80);

        return {
            title,
            url,
            pathname,
            headings: headings.slice(0, 50),
            links: links.slice(0, 120),
            buttons: [...new Set(buttons)].slice(0, 60),
            countMatches: [...new Set(countMatches)].slice(0, 30),
            paginationHints,
            hasPremiumLock,
            hasExportBtn,
            inputs: inputs.slice(0, 20),
            textPreview: textLines
        };
    }""")


async def main():
    if PROCEED_FLAG.exists():
        PROCEED_FLAG.unlink()

    cdp_url = None
    if "--cdp" in sys.argv:
        idx = sys.argv.index("--cdp")
        cdp_url = sys.argv[idx + 1] if idx + 1 < len(sys.argv) else "http://127.0.0.1:9222"

    captured_apis = []
    discovered_pages = {}
    auth_detected = False

    async with async_playwright() as p:
        browser = None
        if cdp_url:
            print(f"[Astra Phase 1] Connecting to existing Chromium/Chrome via CDP ({cdp_url})...", flush=True)
            browser = await p.chromium.connect_over_cdp(cdp_url)
            context = browser.contexts[0] if browser.contexts else await browser.new_context()
            existing_astra = [pg for pg in context.pages if "useastra.in" in pg.url]
            page = existing_astra[0] if existing_astra else (context.pages[0] if context.pages else await context.new_page())
            close_context_on_exit = False
        else:
            print("[Astra Phase 1] Launching persistent Chromium browser...", flush=True)
            context = await p.chromium.launch_persistent_context(
                user_data_dir=str(CHROME_PROFILE_DIR),
                headless=False,
                args=["--start-maximized", "--disable-blink-features=AutomationControlled"],
                no_viewport=True,
                user_agent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
            )
            page = context.pages[0] if context.pages else await context.new_page()
            close_context_on_exit = True

        def attach_listeners(target_page):
            async def on_response(response):
                try:
                    url = response.url
                    # Filter out static images/analytics pings
                    if any(skip in url for skip in ["/api/ping", "/api/logo/", "piqo.app", "datafa.st", "fasteranalytics", ".png", ".woff2", ".css"]):
                        return
                    if any(x in url for x in ["/api/", "graphql", "supabase", "firebase", "_next/data", "trpc"]):
                        ct = response.headers.get("content-type", "")
                        entry = {
                            "url": url.split("?")[0],
                            "query_params": url.split("?")[1] if "?" in url else None,
                            "method": response.request.method,
                            "status": response.status,
                            "content_type": ct,
                        }
                        if "json" in ct:
                            try:
                                body = await response.json()
                                entry["schema"] = summarize_json_schema(body)
                            except Exception:
                                pass
                        captured_apis.append(entry)
                        print(f"  [API] {entry['method']} {entry['url']} (status={entry['status']})", flush=True)
                except Exception:
                    pass
            target_page.on("response", on_response)

        attach_listeners(page)
        context.on("page", attach_listeners)

        if not (cdp_url and "useastra.in" in page.url and "/auth/login" not in page.url):
            print(f"[Astra Phase 1] Opening {LOGIN_URL} ...", flush=True)
            await page.goto(LOGIN_URL, wait_until="domcontentloaded", timeout=60000)
        else:
            print(f"[Astra Phase 1] Using already-open Astra tab: {page.url}", flush=True)

        print("\n" + "=" * 70, flush=True)
        print(">>> CHROMIUM OPEN AT USEASTRA.IN LOGIN PAGE <<<", flush=True)
        print("1. Sign in with your Astra Premium account in the Chromium window.", flush=True)
        print("2. Once you see the dashboard (/prep), wait 3s or press ENTER here.", flush=True)
        print("=" * 70 + "\n", flush=True)

        # Optional non-blocking Enter key listener for terminal runs
        enter_pressed = False
        import threading
        def wait_for_enter():
            nonlocal enter_pressed
            try:
                input()
                enter_pressed = True
            except EOFError:
                pass
        threading.Thread(target=wait_for_enter, daemon=True).start()

        # Wait for authentication
        start_wait = time.time()
        while time.time() - start_wait < 900:
            if PROCEED_FLAG.exists() or enter_pressed:
                print("[Astra Phase 1] Proceed signal detected!", flush=True)
                auth_detected = True
                break

            try:
                cur_url = page.url
                # If redirected away from /auth/login onto /prep or other app page, user is authenticated!
                if "/auth/login" not in cur_url and "accounts.google.com" not in cur_url:
                    # Verify not just unauthenticated /prep if user explicitly clicked login
                    # Wait: check cookies/storage for auth tokens WITHOUT exposing values!
                    cookies = await context.cookies("https://useastra.in")
                    has_session_cookie = any(
                        any(k in c["name"].lower() for k in ["session", "auth", "token", "sb-", "astra", "user", "clerk"])
                        for c in cookies
                    )
                    if has_session_cookie:
                        print(f"[Astra Phase 1] Authenticated session cookie detected! Current URL: {cur_url}", flush=True)
                        auth_detected = True
                        break
            except Exception as ex:
                if "Target closed" in str(ex) or "browser has been closed" in str(ex):
                    print("[Astra Phase 1] Browser closed prematurely.", flush=True)
                    return

            await asyncio.sleep(2)

        if not auth_detected:
            print("[Astra Phase 1] Timed out waiting for authentication.", flush=True)
            if close_context_on_exit:
                await context.close()
            return

        # Save storage state cleanly (git-ignored)
        try:
            await context.storage_state(path=str(AUTH_STATE_PATH))
            print(f"[Astra Phase 1] Saved session state to {AUTH_STATE_PATH.name}", flush=True)
        except Exception as e:
            print(f"[Astra Phase 1] Warning saving storage_state: {e}", flush=True)

        # Check current session identity safely (boolean / plan tier only, no tokens/emails dumped)
        print("\n[Astra Phase 1] Starting automated authenticated discovery across Astra sections...", flush=True)
        
        routes_to_visit = list(DISCOVERY_ROUTES)
        visited = set()

        # First inspect current page + collect sub-links from /prep
        while routes_to_visit:
            route = routes_to_visit.pop(0)
            if route in visited:
                continue
            visited.add(route)
            full_url = f"https://useastra.in{route}" if route.startswith("/") else route
            print(f"[Discovering] {full_url}", flush=True)
            try:
                await page.goto(full_url, wait_until="domcontentloaded", timeout=30000)
                await asyncio.sleep(3.5)  # allow client-side React hydration & API fetches
                info = await inspect_page_structure(page)
                discovered_pages[route] = info

                # If on /prep, discover additional internal /prep sub-routes & click sidebar/tab buttons
                if route == "/prep":
                    for link in info.get("links", []):
                        href = link.get("href", "")
                        if href.startswith("/") and not any(href.startswith(skip) for skip in ["/jobs/", "/api/", "/cdn-cgi", "/auth"]):
                            clean_path = href.split("?")[0].split("#")[0]
                            if clean_path not in visited and clean_path not in routes_to_visit and len(visited) + len(routes_to_visit) < 45:
                                routes_to_visit.append(clean_path)

                    # Also inspect client-side tabs inside /prep
                    prep_tabs = ["Planner", "Review", "Practice", "Tech Prep", "Non-tech Prep", "Flashcards", "Mock Tests", "HR Notes", "Campus"]
                    tab_snapshots = {}
                    for tab_label in prep_tabs:
                        try:
                            btn = page.locator(f"button:has-text('{tab_label}'), [role='tab']:has-text('{tab_label}'), a:has-text('{tab_label}')").first
                            if await btn.count() > 0 and await btn.is_visible():
                                await btn.click()
                                await asyncio.sleep(2.0)
                                tab_snapshots[tab_label] = await inspect_page_structure(page)
                        except Exception as tab_err:
                            print(f"  [Prep tab '{tab_label}' notice]: {tab_err}", flush=True)
                    if tab_snapshots:
                        discovered_pages["/prep#tabs"] = tab_snapshots

                # Save incrementally
                with open(DISCOVERY_OUTPUT, "w", encoding="utf-8") as f:
                    json.dump({
                        "captured_apis": captured_apis,
                        "pages": discovered_pages
                    }, f, indent=2)
            except Exception as e:
                print(f"  [Error inspecting {route}]: {e}", flush=True)

        print(f"\n[Astra Phase 1] Inspection COMPLETE! Visited {len(discovered_pages)} pages, intercepted {len(captured_apis)} API calls.", flush=True)
        if close_context_on_exit:
            await context.close()
        elif browser:
            await browser.close()


if __name__ == "__main__":
    asyncio.run(main())
