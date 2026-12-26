"""Hold real reference tiles while selecting a flight. Count labels in the visible map."""
import json
import os
import re
from time import monotonic

from PIL import Image
from playwright.sync_api import sync_playwright, expect
from browser_helpers import AtlasTiles, BASE, OUTPUT, launch, new_page
from flight_replay import capture, replay, when

engine = os.getenv("TW_ENGINE", "webkit")
out = OUTPUT / ("atlas-label-zoom-" + engine)
out.mkdir(exist_ok=True, parents=True)
report = {"engine": engine, "replay": capture["provenance"], "errors": []}
pending = []


def sample(name):
    path = out / (name + ".png")
    page.screenshot(path=path, scale="css")
    with Image.open(path) as image:
        # The dark basemap has pale neutral lettering and gold aircraft.
        # Keep the card, menu, search and full sidebar outside this sample.
        area = image.crop((187, 212, 1114, 823)).convert("RGB")
        colours = area.getcolors(maxcolors=area.width * area.height)
        light = sum(n for n, rgb in colours if min(rgb) > 131 and max(rgb) - min(rgb) < 26)
        gold = sum(n for n, (r, g, b) in colours if r > 212 and g > 173 and r - b > 56)
        report[name] = {"lettering": light, "aircraft": gold}
    print(name, report[name], flush=True)
    return light


def check():
    page.clock.set_fixed_time(when)
    page.add_init_script(replay)
    tiles = AtlasTiles(page)
    page.goto(BASE, wait_until="domcontentloaded")
    expect(page.locator(".flight-row")).to_have_count(3, timeout=60000)
    tiles.wait()
    regional = sample("regional")
    # Delay only the new Esri lettering, leaving every tile response intact.
    hold = True

    def delay(route):
        if hold:
            if not pending:
                report["firstReferenceMs"] = round((monotonic() - selected) * 1000)
            pending.append(route)
        else:
            route.continue_()

    selected = monotonic()
    page.route(re.compile(r"_Reference/MapServer/tile/"), delay)
    page.locator(".flight-row").filter(has=page.get_by_role("heading", name="SWA1677", exact=True)).click()
    expect(page.locator(".flight-detail h2")).to_have_text("SWA1677")
    expect(page.locator(".coordinate-readout")).to_contain_text("Z 9.0", timeout=30000)
    page.wait_for_timeout(700)
    # Base tiles can occupy every request slot at this point. Keep the
    # original pixel check, then measure again while a real label is held.
    report["pendingAtZoom"] = len(pending)
    zoomed = sample("zoomed")
    deadline = monotonic() + 30
    while not pending and monotonic() < deadline:
        page.wait_for_timeout(50)
    report["pending"] = len(pending)
    assert pending, f"No new reference tiles requested, {len(tiles.active)} active, {tiles.completed} completed"
    early = sample("loading")
    hold = False
    for route in pending:
        route.continue_()
    tiles.wait()
    page.wait_for_timeout(500)
    final = sample("settled")
    report["completed"] = tiles.completed
    assert not tiles.failures, tiles.failures[:3]
    assert not report["errors"], report["errors"]
    assert regional > 350, "Regional labels were missing before zoom"
    assert final > 350, "Labels never became readable after loading"
    assert max(zoomed, early) < final * 0.5, "Prior zoom labels covered the aircraft"
    assert min(report[k]["aircraft"] for k in ("zoomed", "loading", "settled")) > 75
    print("PASS Selected aircraft stays visible, large regional labels give way to local labels")


with sync_playwright() as p:
    browser = launch(p, engine)
    page = new_page(browser, 1920, 1080, mode="atlas", errors=report["errors"])
    try:
        check()
        report["passed"] = True
    finally:
        (out / "results.json").write_text(json.dumps(report, indent=2) + "\n")
        browser.close()
