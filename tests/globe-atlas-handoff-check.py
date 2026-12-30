"""Verify that real aircraft and live cameras retain selection between the two map views.

Start the compiled Vite preview before running this live-provider check.
"""
import json
import os
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from browser_helpers import AtlasTiles, assert_video_advances, launch, by_button, wait_for_globe
base=os.getenv("TW_HANDOFF_URL","http://127.0.0.1:4173/")
out=Path(os.getenv("TW_HANDOFF_OUT","/tmp/tw-midnight-handoff"));out.mkdir(exist_ok=True,parents=True)
report={"url":base,"checks":[],"errors":[],"passed":False}
with sync_playwright() as p:
    report["engine"] = os.getenv("TW_HANDOFF_ENGINE","webkit")
    b=launch(p, report["engine"])
    c=b.new_context(viewport={"width":393,"height":852},device_scale_factor=3, is_mobile=True, has_touch=True)
    c.add_init_script('localStorage.setItem("turboworld.renderQuality", JSON.stringify("speed"));')
    page=c.new_page()
    page.set_default_timeout(25000)
    page.on("pageerror",lambda e:report["errors"].append(str(e)))
    globe=page.locator(".immersive-globe")
    try:
        page.goto(base,wait_until="domcontentloaded",timeout=60000)
        nav=page.get_by_role("navigation", name="3D workspace tools")
        flights = by_button(nav, "Flights")
        expect(flights).to_have_attribute("aria-pressed","false",timeout=30000)
        flights.tap()
        expect(flights).to_have_attribute("aria-pressed","true")
        aircraft=page.locator(".cinema-flight-row-select").first
        expect(aircraft).to_be_visible(timeout=60000)
        name=aircraft.locator("strong").inner_text()
        aircraft.tap()
        expect(globe).to_have_attribute("data-camera-mode","follow",timeout=30000)
        wait_for_globe(page)
        flight_id = json.loads(globe.get_attribute("data-motion-sample"))["id"]
        page.screenshot(path=str(out/"selected-phone.png"),scale="css")
        expect(page.get_by_role("complementary",name="Selected 3D flight").locator("strong").first).to_have_text(name)
        tiles = AtlasTiles(page)
        page.get_by_role("button",name="Atlas & tools").click()
        atlas=page.locator(".observation-card")
        expect(atlas).to_be_visible(timeout=45000)
        expect(atlas.locator("h2")).to_have_text(name)
        page.wait_for_function("""id => {
            const map = document.querySelector('.world-map');
            const point = JSON.parse(map?.dataset.selectedAircraft || "null");
            if (!point || point.id !== id || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return false;
            const rect = map.getBoundingClientRect();
            return document.elementFromPoint(rect.x+point.x, rect.y+point.y)?.tagName === "CANVAS";
        }""", arg=flight_id, timeout=45000)
        tiles.wait()
        assert not tiles.failures, tiles.failures[:3]
        report["atlasTiles"] = tiles.completed
        page.screenshot(path=str(out/"atlas-phone.png"),scale="css")
        atlas.get_by_role("button",name="Open in 3D globe").click()
        expect(globe).to_have_attribute("data-camera-mode","follow",timeout=60000)
        expect(page.get_by_role("complementary",name="Selected 3D flight").locator("strong").first).to_have_text(name)
        assert json.loads(globe.get_attribute("data-motion-sample"))["id"] == flight_id
        report["checks"].append("Real flight remains selected through 3D → Atlas → 3D round trip")
        nav=page.get_by_role("navigation", name="3D workspace tools")
        nav.get_by_role("button",name="Cameras",exact=True).click()
        page.get_by_role("searchbox",name="Find a camera").fill("WLNG")
        page.locator(".cinema-camera-row-select").first.click()
        card=page.get_by_role("complementary",name="Geolocated live camera")
        title=card.locator("header strong").inner_text()
        page.get_by_role("button",name="Atlas & tools").click()
        expect(atlas.locator("h2")).to_have_text(title)
        assert_video_advances(atlas.locator("video"),timeout=45000)
        atlas.get_by_role("button",name="Open in 3D globe").click()
        expect(card.locator("header strong")).to_have_text(title,timeout=60000)
        assert_video_advances(card.locator("video"),timeout=45000)
        actions=card.locator(".tw-camera-record-actions")
        expect(actions.get_by_role("button")).to_have_count(3,timeout=15_000)
        boxes=actions.get_by_role("button").evaluate_all("""buttons => buttons.map(button => {
            const {top, width, height} = button.getBoundingClientRect()
            return {top, width, height, clipped:button.scrollWidth > button.clientWidth}
        })""")
        assert all(abs(b["top"]-boxes[0]["top"]) < 1 and min(b["width"],b["height"]) >= 44
                   and not b["clipped"] for b in boxes), boxes
        report["checks"].append("Recording and live controls fit one row at phone width with 44 px targets")
        report["checks"].append("Live camera remains selected and plays after the same round trip")
        page.screenshot(path=str(out/"camera-phone.png"),scale="css")
        assert not report["errors"],report["errors"]
        report["passed"]=True
    except Exception:
        page.screenshot(path=str(out/"failure.png"),scale="css")
        (out/"failure.txt").write_text(page.locator("body").aria_snapshot())
        raise
    finally:
        (out/"report.json").write_text(json.dumps(report,indent=2)+"\n")
        b.close()
print(json.dumps(report,indent=2))
