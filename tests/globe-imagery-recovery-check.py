"""Verify the local globe during an isolated Esri outage and recovery from real imagery.

Start the compiled Vite preview before running this live-provider check.
"""
import json
import os
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright, expect

base = os.getenv("TW_FALLBACK_URL", "http://127.0.0.1:4173/")
out = Path(os.getenv("TW_FALLBACK_OUT", "/tmp/tw-midnight-fallback-check"))
out.mkdir(exist_ok=True)
report = {"url": base, "errors": [], "checks": [], "passed": False}
proxy = {"server": os.environ["HTTPS_PROXY"], "bypass": "localhost,127.0.0.1"} if os.environ.get("HTTPS_PROXY") else None
with sync_playwright() as p:
    browser = p.webkit.launch(headless=True, executable_path=os.getenv("TURBOWORLD_WEBKIT_EXECUTABLE"), proxy=proxy)
    context = browser.new_context(viewport={"width": 393, "height": 852}, device_scale_factor=3)
    context.add_init_script('localStorage.setItem("turboworld.renderQuality", JSON.stringify("speed"));')
    page = context.new_page()
    page.set_default_timeout(25000)
    block_imagery = True
    preview_responses = []
    detail_tiles = []
    page.on("pageerror", lambda error: report["errors"].append(str(error)))
    def responses(response):
        parsed = urlparse(response.url)
        if response.ok and "Textures/NaturalEarthII" in parsed.path and parsed.path.endswith(".jpg"):
            preview_responses.append(response.url)
        if response.ok and "/World_Imagery/MapServer/tile/" in parsed.path:
            detail_tiles.append(response.url)
    page.on("response", responses)
    def intercept(route):
        if block_imagery:
            route.fulfill(status=503, headers={"Access-Control-Allow-Origin":"*"}, body="Isolated Esri outage for test")
        else:
            route.continue_()
    page.route("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer**", intercept)
    try:
        page.goto(base, wait_until="domcontentloaded", timeout=60000)
        wait_globe = "Number(document.querySelector('.immersive-globe')?.dataset.aircraftIcons)>0"
        page.wait_for_function(wait_globe, timeout=60000)
        nav = page.get_by_role("navigation", name="3D workspace tools")
        nav.get_by_role("button", name="Imagery", exact=True).click()
        retry = page.get_by_role("button", name="Retry imagery")
        expect(retry).to_be_visible(timeout=30000)
        page.wait_for_timeout(2000)
        assert preview_responses, "No local Natural Earth tiles arrived"
        assert not detail_tiles, detail_tiles
        report["localTiles"] = len(preview_responses)
        page.screenshot(path=str(out/"natural-earth-fallback.png"), scale="css")
        report["checks"].append("Known local globe imagery remains available through an Esri outage with real live aircraft")

        with page.expect_response(lambda r: r.ok and "/World_Imagery/MapServer/tile/" in urlparse(r.url).path, timeout=45000):
            block_imagery = False
            retry.click()
        expect(retry).to_have_count(0)
        report["detailTileCount"] = len(detail_tiles)
        report["checks"].append("Retry restores real Esri imagery without leaving the globe")

        share = page.get_by_role("button", name="Share map view", exact=True)
        share.focus()
        share.press("Enter")
        close_share = page.get_by_role("button", name="Close share link")
        expect(close_share).to_be_focused()
        close_share.press("Escape")
        expect(share).to_be_focused()
        report["checks"].append("Keyboard focus returns to Share after Escape")

        nav.get_by_role("button", name="Cameras", exact=True).click()
        first = page.locator(".cinema-camera-row-select").first
        first.focus()
        first.press("Enter")
        camera_close = page.get_by_role("button", name="Close 3D camera")
        expect(camera_close).to_be_focused()
        camera_close.press("Escape")
        expect(nav.get_by_role("button", name="Cameras", exact=True)).to_be_focused()
        report["checks"].append("Mobile camera open and close keep keyboard focus")

        nav.get_by_role("button", name="Flights", exact=True).click()
        region = page.get_by_role("combobox", name="3D flight region")
        region.focus()
        region.select_option("london")
        expect(region).to_be_focused()
        report["checks"].append("Changing scan regions keeps the selected keyboard control focused")
        assert not report["errors"], report["errors"]
        report["passed"] = True
    finally:
        (out / "report.json").write_text(json.dumps(report, indent=2)+"\n")
        browser.close()
print(json.dumps(report, indent=2))
