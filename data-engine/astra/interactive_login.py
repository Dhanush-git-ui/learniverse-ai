"""
Astra Phase 1 Discovery: Interactive Authentication & Network Interceptor.
Launches a visible Chromium instance for manual premium login.
Captures API calls, categories, and navigation routes securely without saving passwords.
"""
import asyncio
import json
import os
import sys
import time
from pathlib import Path
from playwright.async_api import async_playwright

SESSION_DIR = Path(__file__).resolve().parent / "session"
SESSION_DIR.mkdir(parents=True, exist_ok=True)

AUTH_STATE_PATH = SESSION_DIR / "auth_state.json"
CAPTURED_ENDPOINTS_PATH = SESSION_DIR / "captured_endpoints.json"
DISCOVERED_ROUTES_PATH = SESSION_DIR / "discovered_routes.json"
BASE_URL = "https://useastra.in"


async def main():
    captured_apis = []
    discovered_routes = []

    async with async_playwright() as p:
        print(f"\n[Astra Ingestion Engine] Launching visible Chromium browser...")
        browser = await p.chromium.launch(
            headless=False,
            args=["--start-maximized", "--disable-blink-features=AutomationControlled"]
        )
        context = await browser.new_context(
            no_viewport=True,
            user_agent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
        )
        page = await context.new_page()

        # Monitor network requests to map internal APIs, schemas, and endpoints
        async def on_response(response):
            try:
                url = response.url
                # Capture APIs, graphql, REST calls, Next.js data chunks
                if any(x in url for x in ["/api/", "graphql", "supabase", "firebase", "backend", "query", "_next/data"]):
                    ct = response.headers.get("content-type", "")
                    status = response.status
                    method = response.request.method
                    parsed_entry = {
                        "url": url,
                        "method": method,
                        "status": status,
                        "content_type": ct,
                        "timestamp": time.time(),
                    }
                    if "json" in ct or "text" in ct:
                        try:
                            data = await response.json()
                            if isinstance(data, dict):
                                parsed_entry["keys"] = list(data.keys())[:20]
                            elif isinstance(data, list) and len(data) > 0 and isinstance(data[0], dict):
                                parsed_entry["sample_item_keys"] = list(data[0].keys())[:20]
                                parsed_entry["count"] = len(data)
                        except Exception:
                            pass
                    
                    captured_apis.append(parsed_entry)
                    print(f"  [API Intercepted] {method} {url[:90]} (status={status})")
            except Exception:
                pass

        page.on("response", on_response)

        print(f"[Astra Ingestion Engine] Navigating to {BASE_URL}...")
        try:
            await page.goto(BASE_URL, wait_until="domcontentloaded", timeout=60000)
        except Exception as e:
            print(f"[Warning] Initial navigation notice: {e}")

        print("\n" + "=" * 70)
        print(">>> BROWSER WINDOW IS OPEN ON YOUR SCREEN <<<")
        print("Please log in to your Astra Premium account in the browser window.")
        print("The engine will detect login automatically once completed.")
        print("=" * 70 + "\n")

        # Monitor page until login completes
        logged_in = False
        start_wait = time.time()
        
        while time.time() - start_wait < 900:  # 15 minutes timeout
            try:
                current_url = page.url
            except Exception:
                print("[Astra Ingestion Engine] Browser window closed by user.")
                break

            # Check if user navigated to authenticated area
            is_post_login = any(route in current_url.lower() for route in [
                "/dashboard", "/app", "/home", "/portal", "/learn", "/track", "/roles", "/practice", "/companies", "/jobs"
            ]) and "/login" not in current_url.lower() and "/signin" not in current_url.lower()

            try:
                has_dashboard_element = await page.evaluate("""() => {
                    const text = (document.body ? document.body.innerText : '').toLowerCase();
                    const hasLogout = text.includes('logout') || text.includes('sign out') || text.includes('my profile') || text.includes('my account');
                    const hasNav = !!document.querySelector('nav, [role="navigation"], header, aside, .sidebar');
                    return hasLogout || window.location.pathname.length > 1 && !window.location.pathname.includes('login');
                }""")
            except Exception:
                has_dashboard_element = False

            if (is_post_login or has_dashboard_element) and current_url != BASE_URL and "/login" not in current_url and "/signin" not in current_url:
                print(f"\n[Astra Ingestion Engine] Login confirmed! Current authenticated page: {current_url}")
                logged_in = True
                break

            await asyncio.sleep(2)

        if logged_in:
            # Save storage state for future sessions
            try:
                await context.storage_state(path=str(AUTH_STATE_PATH))
                print(f"[Astra Ingestion Engine] Saved session storage state (secured in session/ directory).")
            except Exception as e:
                print(f"[Astra Ingestion Engine] Notice saving state: {e}")

            # Allow time to extract DOM navigation links and sections
            await asyncio.sleep(3)
            
            # Continuous discovery loop for 15 minutes while user explores Astra
            print("\n[Astra Ingestion Engine] Now inspecting authenticated dashboard...")
            seen_urls = set()
            inspection_start = time.time()
            
            while time.time() - inspection_start < 900:
                try:
                    c_url = page.url
                    if c_url not in seen_urls:
                        seen_urls.add(c_url)
                        print(f"  [Active Page] {c_url}")
                        
                        # Extract links, navigation elements, headings, card titles
                        page_data = await page.evaluate("""() => {
                            const title = document.title;
                            const headings = Array.from(document.querySelectorAll('h1, h2, h3, h4')).map(h => h.innerText.trim()).filter(Boolean);
                            const links = Array.from(document.querySelectorAll('a[href]')).map(a => ({
                                text: a.innerText.trim(),
                                href: a.href
                            })).filter(l => l.text && l.href.startsWith(window.location.origin));
                            const buttons = Array.from(document.querySelectorAll('button')).map(b => b.innerText.trim()).filter(Boolean);
                            return { title, headings: headings.slice(0, 30), links: links.slice(0, 50), buttons: buttons.slice(0, 30) };
                        }""")
                        
                        discovered_routes.append({
                            "url": c_url,
                            "title": page_data.get("title"),
                            "headings": page_data.get("headings", []),
                            "links": page_data.get("links", []),
                            "buttons": page_data.get("buttons", []),
                            "timestamp": time.time()
                        })

                        # Persist discoveries continuously
                        with open(DISCOVERED_ROUTES_PATH, "w", encoding="utf-8") as f:
                            json.dump(discovered_routes, f, indent=2)
                        with open(CAPTURED_ENDPOINTS_PATH, "w", encoding="utf-8") as f:
                            json.dump(captured_apis, f, indent=2)

                except Exception as ex:
                    # Browser might be closed or navigated away
                    if "Target closed" in str(ex) or "browser has been closed" in str(ex):
                        print("[Astra Ingestion Engine] Browser window closed.")
                        break
                await asyncio.sleep(2)

        try:
            await browser.close()
        except Exception:
            pass

        print(f"\n[Astra Ingestion Engine] Discovery session finished. Captured {len(captured_apis)} endpoints and {len(discovered_routes)} routes.")


if __name__ == "__main__":
    asyncio.run(main())
