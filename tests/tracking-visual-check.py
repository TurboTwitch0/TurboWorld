"""Follow target rendering, including a failed aircraft model download.

Run on a WebGL2 renderer with model support, such as Playwright WebKit or
Chromium Mesa. Requires Pillow for actual screenshot pixel checks.
"""
import json
import math
import os
import re
from PIL import Image
from playwright.sync_api import expect, sync_playwright
from browser_helpers import BASE, OUTPUT, launch, new_page, by_button, wait_for_globe

engine = os.getenv("TW_ENGINE", "webkit")
out = OUTPUT / ("tracking-visual-" + engine)
out.mkdir(exist_ok=True, parents=True)
report = {"errors": [], "checks": [], "modelStatuses": []}


def passed(text):
    print("PASS", text, flush=True)
    report["checks"].append(text)


def photo(label):
    page.screenshot(path=out / (label + ".png"), scale="css", timeout=50000)
    expect(page.locator(".cinema-error,.cesium-widget-errorPanel")).to_have_count(0)
    assert not report["errors"], report["errors"]
    return Image.open(out / (label + ".png")).convert("RGB")


def exposure():
    page.wait_for_function("""() => {
        const sample = JSON.parse(document.querySelector(".immersive-globe").dataset.motionSample||'{}');
        const hud = document.querySelector('.cinema-flight-hud').getBoundingClientRect();
        const bar = document.querySelector('.cinema-header').getBoundingClientRect();
        return sample.screenY+25 < hud.top && sample.screenY-25 > bar.bottom &&
            document.elementFromPoint(sample.screenX, sample.screenY)?.tagName==="CANVAS";
    }""", timeout=18000)
    sample = json.loads(globe.get_attribute("data-motion-sample"))
    assert sample["id"] == identity and sample["sourceTime"] > 0
    return round(sample["screenX"]), round(sample["screenY"])


def check_symbol(image, centre):
    # Sample the amber outline and the light plane inside it. The image is a
    # real screen capture, including the overlay stack and background imagery.
    x, y = centre
    colors = [(dx, dy, image.getpixel((x+dx, y+dy))) for dx in range(-24, 25) for dy in range(-24, 25)]
    amber = sum(r > 150 and g > 120 and r > b*1.4 and g > b*1.25 and
                17 < math.hypot(dx,dy) < 23 for dx,dy,(r,g,b) in colors)
    white = sum(min(rgb)>155 and max(rgb)-min(rgb)<40 and math.hypot(dx,dy)<15 for dx,dy,rgb in colors)
    assert amber > 40 and white > 30, (centre, amber, white)


def enter(block_model):
    global page, globe, hud, identity
    page = new_page(browser, 320, 568, "3d", report["errors"], dpr=2)
    globe = page.locator(".immersive-globe")
    hud = page.get_by_role("complementary", name="Selected 3D flight")
    page.on("response", lambda r: report["modelStatuses"].append(r.status)
            if r.url.endswith("/models/turboworld-aircraft.glb") else None)
    if block_model:
        page.route("**/models/turboworld-aircraft.glb",
                   lambda route: route.fulfill(status=503,body="Deliberate model outage"))
    page.goto(BASE, wait_until="domcontentloaded", timeout=90000)
    wait_for_globe(page)
    expect(globe).to_have_attribute("data-aircraft-model", "3d-model")
    nav = page.get_by_role("navigation",name="3D workspace tools")
    flights = by_button(nav,"Flights")
    if flights.get_attribute("aria-pressed") != "true":
        flights.tap()
    # The deliberate 503 targets the twinjet GLB. Do not choose a type
    # whose own model would bypass the outage.
    # The button's textContent joins the callsign directly to the type
    # (e.g. UAL2033A21N). Match the actual type and altitude field.
    type_and_altitude = page.locator("small",has_text=re.compile(
        r"^(?:B73[5789]|B3[89]M|A31[89]|A32[01]|A2[01]N|E75[LS]|BCS[13]) · [2-4]\d,\d\d\d ft$"
    ))
    row = page.locator(".cinema-flight-row-select").filter(has=type_and_altitude).first
    expect(row).to_be_visible(timeout=45000)
    with page.expect_response("**/models/turboworld-aircraft.glb", timeout=45000) as response:
        row.tap()
    assert response.value.status == (503 if block_model else 200)
    expect(globe).to_have_attribute("data-camera-mode", "follow", timeout=30000)
    expect(globe).to_have_attribute("data-selected-airframe", "plane", timeout=30000)
    expect(globe).to_have_attribute("data-selected-visual", "symbol" if block_model else "model", timeout=40000)
    identity = json.loads(globe.get_attribute("data-motion-sample"))["id"]
    exposure()


with sync_playwright() as playwright:
    browser = launch(playwright,engine)
    try:
        enter(True)
        page.wait_for_timeout(2500)
        collapsed_center = exposure()
        check_symbol(photo("model-outage"), collapsed_center)
        passed("A real selected aircraft keeps its bright symbol through a failed 3D asset request")
        hud.locator("summary").tap()
        expect(hud.locator("details")).to_have_attribute("open","")
        # The sheet can paint before the next 3D frame on a slow device.
        # It must leave room for the existing aircraft, even during that gap.
        assert collapsed_center[1] + 25 < hud.bounding_box()["y"], (
            "Opening reports covered the previous frame", collapsed_center, hud.bounding_box())
        page.wait_for_timeout(1200)
        expanded = photo("expanded")
        expanded_center = exposure()
        check_symbol(expanded, expanded_center)
        assert math.dist(collapsed_center, expanded_center) <= 2, (collapsed_center, expanded_center)
        passed("Opening Reports & aircraft info still leaves the plane visible above the 320px sheet")
        page.close()
        enter(False)
        wait_for_globe(page,timeout=120000)
        exposure()
        photo("follow")
        passed("The local 3D model and real satellite tiles load in Follow")
        by_button(page,"Cockpit").tap()
        expect(globe).to_have_attribute("data-camera-mode","cockpit")
        expect(globe).to_have_attribute("data-selected-visual","none")
        page.wait_for_timeout(2500)
        view=json.loads(globe.get_attribute("data-view"))
        assert -50 < view["pitch"] < -10,view
        image=photo("cockpit")
        # A high-altitude camera should expose real terrain above the sheet.
        bottom = round(hud.bounding_box()["y"]) - 5
        region = image.crop((30, bottom-32, 290, bottom))
        assert len(region.getcolors(32*260))>200,"No terrain visible above the cockpit panel"
        assert json.loads(globe.get_attribute("data-motion-sample"))["id"]==identity
        passed("Cockpit retains the aircraft, exposes the ground and leaves the centre free of the model")
    except Exception:
        page.screenshot(path=out/"failure.png",scale="css",timeout=45000)
        raise
    finally:
        (out/"report.json").write_text(json.dumps(report,indent=2))
        browser.close()
