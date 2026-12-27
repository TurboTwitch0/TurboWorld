"""Controlled camera failures in the production UI. No live playback claim."""
from datetime import datetime, timezone
import json
import os
import re
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from browser_helpers import BASE, OUTPUT, by_button, extension, launch, new_page

engine = os.getenv("TW_ENGINE", "chromium")
out = OUTPUT / ("direct-recovery-" + engine)
out.mkdir(parents=True, exist_ok=True)
errors, playlists = [], []


def road(number, name, lat):
    return {
        "id": f"caltrans-3-{number}", "source": "Caltrans", "kind": "cameras",
        "lat": lat, "lon": -121, "title": name, "description": "Controlled fixture",
        "details": {
            "mediaType": "hls", "region": "california", "mode": "video",
            "status": "available", "location": "Test area",
            "streamUrl": f"https://wzmedia.dot.ca.gov/D3/test_{number}.stream/playlist.m3u8",
            "snapshotUrl": f"https://cwwp2.dot.ca.gov/data/d3/cctv/image/test/{number}.jpg",
        },
    }


def intercept(route):
    url = urlsplit(route.request.url)
    if url.path == "/api/feed" and "region=california" in url.query:
        return route.fulfill(json={
            "source": "Controlled camera catalogue", "status": "live",
            "updatedAt": datetime.now(timezone.utc).isoformat(),
            "items": [road(1, "Test junction", 38), road(209, "Other page", 38.001),
                      road(1001, "Next junction", 38.012)],
        })
    if url.hostname == "wzmedia.dot.ca.gov":
        playlists.append(url.path)
        return route.fulfill(status=404, headers={"Access-Control-Allow-Origin": "*"})
    if url.hostname == "cwwp2.dot.ca.gov":
        if url.path.endswith("/1001.jpg"):
            return route.fulfill(status=404)
        return route.fulfill(content_type="image/svg+xml", body=(
            '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="160">'
            '<rect width="320" height="160" fill="#10202a"/>'
            '<text x="72" y="82" fill="white">Controlled snapshot</text></svg>'))
    if url.hostname == urlsplit(BASE).hostname and not url.path.startswith("/api/"):
        return route.continue_()
    # Keep this test independent of other feeds, imagery and real camera operators.
    return route.abort()


def saved():
    return page.evaluate("""() => ['wallIds','wallLayout','cameras']
        .map(key => localStorage.getItem('turboworld.' + key))""")


with sync_playwright() as p:
    browser = launch(p, engine)
    page = new_page(browser, 320, 568, "atlas", errors)
    page.route("**/*", intercept)
    # Same ID as the operator, with a different URL. It must never be previewed.
    saved_camera = road(1, "Imported duplicate", 38)
    saved_camera["details"]["streamUrl"] = "https://wzmedia.dot.ca.gov/D3/custom.stream/playlist.m3u8"
    page.add_init_script(f"""if (window === window.top) {{
        localStorage.setItem('turboworld.wallIds', JSON.stringify(['live-sydney-harbour']));
        localStorage.setItem('turboworld.wallLayout', JSON.stringify('hero'));
        localStorage.setItem('turboworld.cameras', JSON.stringify([{json.dumps(saved_camera)}]));
    }}""")
    try:
        page.goto(BASE, wait_until="domcontentloaded")
        dialog = extension(page, "Camera wall")
        expect(dialog.locator(".tw-youtube-idle")).to_have_count(1)
        before = saved()
        by_button(dialog, "Choose cameras").click()
        expect(dialog.locator(".tw-wall-picker option[value=california]")).to_have_count(1)
        by_button(dialog, "Hide chooser").click()
        by_button(dialog, "Try direct cameras").click()
        preview = dialog.get_by_role("region", name="Direct camera preview")
        next_page = by_button(preview, "Next cameras")
        player = preview.locator(".tw-camera-player")
        expect(player).to_have_count(1)
        for _ in range(16):
            if player.get_attribute("data-camera-id") == "caltrans-3-1":
                break
            next_page.click()
        expect(player).to_have_attribute("data-camera-id", "caltrans-3-1")
        expect(player.get_by_role("status")).to_have_text("Snapshot", timeout=35000)
        expect(player.locator("img")).to_be_visible()
        expect(by_button(player, "Try video stream")).to_be_enabled()
        button = preview.get_by_role("button", name=re.compile("Try another camera.*Next junction"))
        expect(button).to_be_visible()
        button.scroll_into_view_if_needed()
        assert button.bounding_box()["height"] >= 44
        assert preview.evaluate("el => el.scrollWidth <= el.clientWidth + 1")
        assert playlists and all("/test_1.stream/" in path for path in playlists), playlists
        page.screenshot(path=out/"snapshot.png")
        button.focus()
        page.keyboard.press("Enter")
        expect(player).to_have_attribute("data-camera-id", "caltrans-3-1001")
        expect(preview.get_by_role("article", name="Next junction")).to_be_focused()
        expect(player.get_by_role("status")).to_have_text("Feed unavailable", timeout=35000)
        expect(preview.locator(".tw-road-alternative")).to_have_count(0)
        assert any("/test_1001.stream/" in path for path in playlists)
        assert all("custom" not in path for path in playlists)
        next_page.click()
        expect(player).to_have_attribute("data-camera-id", "caltrans-3-209")
        by_button(preview, "Previous cameras").click()
        expect(player).to_have_attribute("data-camera-id", "caltrans-3-1001")
        by_button(preview, "Back to my wall").click()
        expect(by_button(dialog, "Try direct cameras")).to_be_focused()
        expect(dialog.locator(".tw-youtube-idle")).to_have_count(1)
        assert before == saved()
        assert not errors, errors
        print("PASS explicit replacement, identity, focus, page history and unchanged saved wall", engine)
    finally:
        page.screenshot(path=out/"last.png")
        browser.close()
