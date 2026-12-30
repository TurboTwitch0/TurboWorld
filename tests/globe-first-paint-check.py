"""The renderer can start drawing planes before either map is visible."""
import os
import time
from io import BytesIO

from PIL import Image
from playwright.sync_api import expect, sync_playwright

from browser_helpers import BASE, OUTPUT, launch, new_page, wait_for_globe
from flight_replay import replay, when

engine = os.getenv("TW_ENGINE", "chromium")
out = OUTPUT / ("first-paint-" + engine)
out.mkdir(parents=True, exist_ok=True)
errors = []


def run(page):
    page.clock.set_fixed_time(when)
    page.add_init_script(replay)
    paused = {"local": [], "satellite": []}

    def intercept(layer):
        def handler(route):
            if layer in paused:
                paused[layer].append(route)
            else:
                route.continue_()
        return handler

    def release(layer):
        # Removing the last route handler resumes pending requests in some
        # Playwright versions. Keep it until every request has completed.
        for route in paused.pop(layer):
            route.continue_()

    local = "**/NaturalEarthII/**"
    satellite = "https://server.arcgisonline.com/**"
    page.route(local, intercept("local"))
    page.route(satellite, intercept("satellite"))
    page.goto(BASE, wait_until="domcontentloaded", timeout=60_000)
    globe = page.locator(".immersive-globe")
    status = globe.locator(".immersive-globe-loading")
    page.wait_for_function("""() => {
        const data = document.querySelector('.immersive-globe')?.dataset;
        return Number(data?.renderCount) > 2 && Number(data.aircraftIcons) > 0;
    }""", timeout=60_000)
    until = time.monotonic() + 26
    while not all(paused.values()) and time.monotonic() < until:
        page.wait_for_timeout(100)
    assert all(paused.values()), {k: len(v) for k, v in paused.items()}
    expect(status).to_be_visible()
    assert status.evaluate("el => getComputedStyle(el).pointerEvents") == "none"
    page.screenshot(path=out / "waiting.png", scale="css")
    release("local")
    # A local map is usable while detailed imagery is still pending.
    expect(status).to_have_count(0, timeout=45_000)
    expect(globe).to_have_attribute("data-basemap", "loading")
    raw = page.screenshot(path=out / "overview.png", scale="css")
    # A terrain mesh with no texture is a single dark colour and can be
    # picked before the map is actually readable. Ignore the toolbar area.
    terrain = Image.open(BytesIO(raw)).crop((10, 190, 380, 680)).convert("RGB")
    colours = terrain.getcolors(maxcolors=terrain.width * terrain.height)
    flat = max(count for count, _ in colours)
    assert flat < terrain.width * terrain.height * .55, f"Blank overview, {flat} pixels"
    release("satellite")
    wait_for_globe(page, timeout=150_000)
    expect(status).to_have_count(0)
    page.screenshot(path=out / "satellite.png", scale="css")
    assert not errors, errors
    print("PASS", engine, "aircraft wait for a map, then overview and real satellite imagery")


with sync_playwright() as pw:
    browser = launch(pw, engine)
    page = new_page(browser, 390, 844, "3d", errors, dpr=1, touch=True)
    try:
        run(page)
    except Exception:
        page.screenshot(path=out / "failure.png", scale="css")
        raise
    finally:
        browser.close()
