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
        page.wait_for_function("""() => {
            const view = JSON.parse(document.querySelector(".immersive-globe").dataset.view || "null");
            return view && Math.abs(view.lon + 72.2885) < 0.002 && Math.abs(view.lat - 40.9975) < 0.002
                && view.pitch < -89 && Math.abs(view.height - 8000) < 12;
        }""",timeout=50000)
        wait_for_globe(page)
        page.screenshot(path=str(out/"camera-phone.png"),scale="css")
        before=card.locator("video").element_handle()
        for width,height in [(844,390),(568,320)]:
            previous=int(globe.get_attribute("data-render-count"))
            page.set_viewport_size({"width":width,"height":height})
            page.wait_for_function("size => innerWidth === size[0] && innerHeight === size[1]", arg=[width,height])
            expect(actions).to_be_in_viewport(ratio=0.99)
            assert before.evaluate("v => v === document.querySelector('.cinema-camera-player video')")
            visible=card.evaluate("""panel => {
                const player=panel.getBoundingClientRect();
                const credits=document.querySelector(".cinema-footer").getBoundingClientRect();
                const picture=panel.querySelector("video").getBoundingClientRect();
                const buttons=[...panel.querySelectorAll(".tw-camera-record-actions button")];
                return player.bottom <= credits.top && picture.top >= player.top &&
                    picture.bottom <= player.bottom && picture.height >= 90 &&
                    buttons.every(button => {
                        const b=button.getBoundingClientRect();
                        return b.width >= 44 && b.height >= 44 && b.bottom <= player.bottom + 1 &&
                            button.contains(document.elementFromPoint(b.x + b.width/2, b.y + b.height/2));
                    });
            }""")
            assert visible, (width, height)
            # WebGL clears the buffer during a resize. Capture a new rendered
            # frame at landscape aspect, not the transient blank canvas.
            page.wait_for_function("""previous => {
                const data=document.querySelector(".immersive-globe").dataset;
                return Number(data.renderCount)>previous && Number(data.bufferWidth)>Number(data.bufferHeight);
            }""",arg=previous)
            wait_for_globe(page)
            page.screenshot(path=str(out/f"camera-{width}.png"),scale="css")
        assert_video_advances(card.locator("video"),timeout=45000)
        report["checks"].append("WLNG location, full picture, actions and credits survive two landscape resizes")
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
