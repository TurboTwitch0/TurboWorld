"""Verify that real aircraft and live cameras retain selection between the two map views.

Start the compiled Vite preview before running this live-provider check.
"""
import json
import os
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
base=os.getenv("TW_HANDOFF_URL","http://127.0.0.1:4173/")
out=Path(os.getenv("TW_HANDOFF_OUT","/tmp/tw-midnight-handoff"));out.mkdir(exist_ok=True)
report={"url":base,"checks":[],"errors":[],"passed":False}
proxy={"server":os.environ["HTTPS_PROXY"],"bypass":"localhost,127.0.0.1"} if os.environ.get("HTTPS_PROXY") else None
with sync_playwright() as p:
    b=p.webkit.launch(executable_path=os.getenv("TURBOWORLD_WEBKIT_EXECUTABLE"),headless=True,proxy=proxy)
    c=b.new_context(viewport={"width":393,"height":852},device_scale_factor=3)
    c.add_init_script('localStorage.setItem("turboworld.renderQuality", JSON.stringify("speed"));')
    page=c.new_page()
    page.set_default_timeout(25000)
    page.on("pageerror",lambda e:report["errors"].append(str(e)))
    globe=page.locator(".immersive-globe")
    try:
        page.goto(base,wait_until="domcontentloaded",timeout=60000)
        aircraft=page.locator(".cinema-flight-row-select").first
        expect(aircraft).to_be_visible(timeout=60000)
        name=aircraft.locator("strong").inner_text()
        aircraft.click()
        expect(page.get_by_role("complementary",name="Selected 3D flight").locator("strong").first).to_have_text(name)
        page.get_by_role("button",name="Atlas & tools").click()
        atlas=page.locator(".observation-card")
        expect(atlas).to_be_visible(timeout=45000)
        expect(atlas.locator("h2")).to_have_text(name)
        atlas.get_by_role("button",name="Open in 3D globe").click()
        expect(globe).to_have_attribute("data-camera-mode","follow",timeout=60000)
        expect(page.get_by_role("complementary",name="Selected 3D flight").locator("strong").first).to_have_text(name)
        report["checks"].append("Real flight remains selected through 3D → Atlas → 3D round trip")
        nav=page.get_by_role("navigation", name="3D workspace tools")
        nav.get_by_role("button",name="Cameras",exact=True).click()
        page.get_by_role("searchbox",name="Find a camera").fill("WLNG")
        page.locator(".cinema-camera-row-select").first.click()
        card=page.get_by_role("complementary",name="Geolocated live camera")
        title=card.locator("header strong").inner_text()
        page.get_by_role("button",name="Atlas & tools").click()
        expect(atlas.locator("h2")).to_have_text(title)
        atlas.get_by_role("button",name="Open in 3D globe").click()
        expect(card.locator("header strong")).to_have_text(title,timeout=60000)
        page.wait_for_function("document.querySelector('.cinema-camera-player video')?.getVideoPlaybackQuality()?.totalVideoFrames>12",timeout=45000)
        report["checks"].append("Live camera remains selected and plays after the same round trip")
        page.screenshot(path=str(out/"camera-phone.png"),scale="css")
        assert not report["errors"],report["errors"]
        report["passed"]=True
    finally:
        (out/"report.json").write_text(json.dumps(report,indent=2)+"\n")
        b.close()
print(json.dumps(report,indent=2))
