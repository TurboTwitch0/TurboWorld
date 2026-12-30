"""Verify camera browsing and legal links with real drawers on narrow maps."""
import json
import os

from playwright.sync_api import expect, sync_playwright
from browser_helpers import BASE, OUTPUT, by_button, launch, new_page

engine = os.environ.get("TW_ENGINE", "chromium")
out = OUTPUT / ("camera-layout-" + engine)
out.mkdir(exist_ok=True, parents=True)
errors = []


def credit_check(page, drawer, label):
    page.wait_for_function("""name => {
        const credits = document.querySelector(".world-map .maplibregl-ctrl-attrib");
        const drawer = document.querySelector(name);
        if (!credits || !drawer) return false;
        const a = credits.getBoundingClientRect(), b = drawer.getBoundingClientRect();
        return a.width > 0 && a.height > 0 && b.height > 0 && b.width > 0 &&
            (b.bottom <= a.top + 1 || b.left >= a.right - 1 || b.right <= a.left + 1);
    }""", arg=drawer, timeout=12_000)
    credits = page.locator(".world-map .maplibregl-ctrl-attrib")
    links = credits.evaluate("""el => [...el.querySelectorAll('a,button')].flatMap(link => {
        const r = link.getBoundingClientRect();
        if (!r.width || !r.height) return [];
        const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        return [{text:link.innerText, width:r.width, height:r.height, reachable:link.contains(hit),
            inside:r.left >= -1 && r.right <= innerWidth+1 && r.top >= 0 && r.bottom <= innerHeight+1}];
    })""")
    assert links and all(c["inside"] and c["reachable"] and c["height"] >= 43.9 for c in links), (label, links)
    return links


def check(page, width, height):
    page.set_viewport_size({"width": width, "height": height})
    group = page.get_by_role("group", name="Camera feed types")
    if not group.is_visible():
        nav = page.get_by_role("navigation", name="TurboWorld sections")
        by_button(nav, "Cameras").click()
    expect(group).to_be_visible(timeout=30_000)
    by_button(group, "Nature").click()
    find = page.get_by_label("Search this feed")
    rows = page.locator(".activity-item")
    find.fill("Mount Washburn")
    expect(rows).to_have_count(2, timeout=45_000)
    by_button(group, "Roads").click()
    find.fill("H429F")
    expect(rows).to_have_count(1)
    expect(rows.first).to_contain_text("Aberdeen Praya")
    find.fill("")
    by_button(group, "Nature").click()
    page.wait_for_function("JSON.parse(localStorage.getItem('turboworld.atlasOptions')).cameraFilter==='nature'")
    info = group.evaluate("""el => {
        const buttons = [...el.querySelectorAll('button')].map(button => {
            const r = button.getBoundingClientRect();
            return {name:button.innerText, width:r.width, height:r.height, x:r.x, y:r.y,
                clipped:button.scrollWidth>button.clientWidth+1 || button.scrollHeight>button.clientHeight+1};
        });
        return {overflow:document.body.scrollWidth>innerWidth+1, buttons};
    }""")
    buttons = info["buttons"]
    assert not info["overflow"] and len(buttons) == 8, info
    assert len(set(button["y"] for button in buttons)) == 2, buttons
    for button in buttons:
        assert button["x"] >= 0 and button["x"] + button["width"] <= width + 1, button
        assert button["width"] >= 44 and button["height"] >= 44 and not button["clipped"], button
    if width <= 900:
        info["activityCredits"] = credit_check(page, ".pulse-sidebar.mobile-open", width)
    page.screenshot(path=out / f"cameras-{width}.png", scale="css", timeout=50_000)
    if width <= 900:
        by_button(page, "Close world pulse").click()
        by_button(page, "Layers").click()
        expect(page.locator(".layer-sidebar.mobile-open")).to_be_visible()
        info["layersCredits"] = credit_check(page, ".layer-sidebar.mobile-open", width)
        by_button(page, "Close layers").click()
        if width == 390:
            by_button(page, "More map tools").click()
            by_button(page, "Fullscreen map").click()
            expect(page.locator(".app-shell.atlas-fullscreen")).to_be_visible()
            by_button(page, "Layers").click()
            info["fullscreenCredits"] = credit_check(page, ".layer-sidebar.mobile-open", width)
            by_button(page, "Close layers").click()
            by_button(page, "More map tools").click()
            by_button(page, "Exit fullscreen map").click()
            expect(page.locator(".app-shell.atlas-fullscreen")).to_have_count(0)
    print("PASS", width, height, "camera subjects, two control rows and map credits", flush=True)
    return info


with sync_playwright() as pw:
    browser = launch(pw, engine)
    try:
        reports = {}
        for sizes in ([(320, 568), (360, 800), (390, 844), (430, 932), (844, 390), (768, 1024)],
                      [(1280, 860), (1920, 1080)]):
            page = new_page(browser, *sizes[0], "atlas", errors)
            page.set_default_timeout(30_000)
            # Only local camera metadata is needed. No remote playback is claimed.
            page.route("**/api/**", lambda route: route.fulfill(
                json={"source": "Controlled test", "items": [], "status": "unavailable"}))
            try:
                page.goto(BASE, wait_until="domcontentloaded", timeout=60_000)
                for width, height in sizes:
                    reports[width] = check(page, width, height)
            except Exception:
                page.screenshot(path=out / "failure.png", scale="css", timeout=35_000)
                raise
            finally:
                page.close()
        assert not errors, errors
        (out / "controls.json").write_text(json.dumps(reports, indent=2))
    finally:
        browser.close()
