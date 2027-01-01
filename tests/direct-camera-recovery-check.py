"""Controlled camera failures in the production UI. No live playback claim."""
from datetime import datetime, timezone
import json
import os
import re
import time
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from wall_helpers import log_stream_errors
from browser_helpers import BASE, OUTPUT, by_button, extension, launch, new_page

engine = os.getenv("TW_ENGINE", "chromium")
out = OUTPUT / ("direct-recovery-" + engine)
out.mkdir(parents=True, exist_ok=True)
errors, playlists, iowa, maryland = [], [], [], []
limited = []
no_catalogue = False


def check_preview_size(page, dialog, picture):
    # A phone may suspend a video if repeated headings push it offscreen.
    # Measure at the top of the sheet, before any scrolling to player controls.
    main = dialog.locator(".tw-ext-main")
    sizes = [(320, 568), (360, 800), (390, 844), (430, 932), (768, 1024), (844, 390), (568, 320)]
    measurements = []
    for w, h in sizes:
        page.set_viewport_size({"width": w, "height": h})
        main.evaluate("el => el.scrollTop = 0")
        page.evaluate("() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))")
        box = picture.bounding_box()
        area = main.bounding_box()
        player = picture.locator("..").bounding_box()
        assert box and area and player
        assert abs(box["width"] - player["width"]) <= 2, (w, box, player)
        assert main.evaluate("el => el.scrollWidth <= el.clientWidth + 1")
        top = box["y"] - area["y"]
        room = area["height"] - top - box["height"]
        if w > h:
            retry = by_button(dialog, "Try video stream")
            expect(retry).to_be_in_viewport(ratio=0.99)
            assert retry.bounding_box()["height"] >= 44
        measurements.append((w, round(top), round(box["height"]), round(room)))
        page.screenshot(path=out/f"picture-{w}.png")
    print("Picture positions (width, top, height, room below)", measurements)
    assert all(top >= 0 and height >= 140 and room >= -1 for _, top, height, room in measurements)
    page.set_viewport_size({"width": 320, "height": 568})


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
    if url.scheme == "blob" and url.path.startswith(BASE + "/"):
        return route.continue_()
    if url.path == "/api/feed" and "region=california" in url.query:
        if no_catalogue:
            return route.fulfill(status=503, json={
                "source": "Controlled camera catalogue", "status":"unavailable",
                "updatedAt": datetime.now(timezone.utc).isoformat(), "items": [],
            })
        return route.fulfill(json={
            "source": "Controlled camera catalogue", "status": "live",
            "updatedAt": datetime.now(timezone.utc).isoformat(),
            "items": [road(1, "Test junction", 38), road(209, "Other page", 38.001),
                      road(1001, "Next junction", 38.012)],
        })
    if url.hostname and url.hostname.endswith(".sha.maryland.gov"):
        maryland.append(url.path)
        return route.fulfill(status=404, headers={"Access-Control-Allow-Origin": "*"})
    if url.hostname == "wzmedia.dot.ca.gov":
        playlists.append(url.path)
        if limited:
            limited.append(time.monotonic())
            if len(limited) == 2:
                return route.fulfill(status=503, headers={"Access-Control-Allow-Origin":"*",
                    "Access-Control-Expose-Headers":"Retry-After","Retry-After":"6"})
        return route.fulfill(status=404, headers={"Access-Control-Allow-Origin": "*"})
    if url.hostname == "video.iowadot.gov":
        iowa.append(url.path)
        return route.fulfill(status=404, headers={"Access-Control-Allow-Origin": "*"})
    if url.hostname == "atmsqf.iowadot.gov":
        return route.fulfill(content_type="image/svg+xml",
            headers={"Access-Control-Allow-Origin":"*"}, body=(
                '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="160">'
                '<text x="72" y="82">Second operator test</text></svg>'))
    if url.hostname == "cwwp2.dot.ca.gov":
        if url.path.endswith("/1001.jpg"):
            return route.fulfill(status=404, headers={"Access-Control-Allow-Origin": "*"})
        return route.fulfill(content_type="image/svg+xml",
                             headers={"Access-Control-Allow-Origin":"*"}, body=(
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
    diagnostics = {"failures": []}
    log_stream_errors(page, BASE, diagnostics)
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
        region = preview.get_by_role("checkbox", name="Include California traffic cameras", exact=True)
        expect(region).not_to_be_checked()
        expect(region).to_be_enabled()
        assert region.locator("..").bounding_box()["height"] >= 44
        assert region.locator("..").evaluate("el => getComputedStyle(el).flexDirection") == "row"
        region.check()
        jump = by_button(preview, "Go to camera 14")
        expect(jump).to_be_visible()
        assert jump.bounding_box()["height"] >= 44
        assert preview.evaluate("el => el.scrollWidth <= el.clientWidth + 1")
        page.screenshot(path=out/"choose-california.png")
        for _ in range(16):
            if player.get_attribute("data-camera-id") == "caltrans-3-1":
                break
            next_page.click()
        expect(player).to_have_attribute("data-camera-id", "caltrans-3-1")
        expect(preview.locator(".tw-direct-pages")).to_contain_text("of 16")
        expect(player.get_by_role("status")).to_have_text("Snapshot", timeout=35000)
        expect(player.locator("img")).to_be_visible()
        assert ["caltrans-3-1", "playlist", 404] in diagnostics["streamErrors"], diagnostics
        check_preview_size(page, dialog, player.locator(".tw-camera-picture"))
        expect(player.locator(".tw-camera-source-switch")).to_contain_text("Snapshot fallback")
        expect(player.locator(".tw-camera-playback-message")).to_contain_text("not serving this stream")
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
        # Both Caltrans options failed. The unused camera is in another
        # state, so show its name and distance and wait for explicit input.
        backup = preview.get_by_role("button", name=re.compile("Try Iowa DOT.*km away.*I-80 · Missouri River"))
        expect(backup).to_be_visible(timeout=35000)
        backup.scroll_into_view_if_needed()
        assert backup.bounding_box()["height"] >= 44
        assert preview.evaluate("el => el.scrollWidth <= el.clientWidth + 1")
        assert not any("/cbtv01lb/" in path for path in iowa), iowa
        assert saved() == before
        page.screenshot(path=out/"other-operator.png")
        backup.focus()
        page.keyboard.press("Enter")
        expect(player).to_have_attribute("data-camera-id", "iowa-cbtv01")
        expect(preview.get_by_role("article", name="I-80 · Missouri River")).to_be_focused()
        expect(player.get_by_role("status")).to_have_text("Snapshot", timeout=35000)
        assert any("/cbtv01lb/" in path for path in iowa)
        # A different-operator built-in is no longer available. The public
        # directory has other verified streams. Never silently replace this
        # location or contact the alternate operator before selection.
        alternate = preview.get_by_role("button", name=re.compile(r"Try State of Maryland .*km away"))
        expect(alternate).to_be_visible(timeout=10000)
        assert not maryland, maryland
        assert saved() == before
        alternate.focus()
        page.keyboard.press("Enter")
        expect(player).to_have_attribute("data-camera-id", re.compile(r"^mdsha-[a-f0-9]{32}$"))
        expect(preview.locator(".tw-camera-tile")).to_be_focused()
        expect(player.get_by_role("status")).to_have_text("Feed unavailable", timeout=35000)
        station = player.get_attribute("data-camera-id").removeprefix("mdsha-")
        assert maryland and set(maryland) == {f"/rtplive/{station}/playlist.m3u8"}, maryland
        assert ["mdsha-" + station, "playlist", 404] in diagnostics["streamErrors"], diagnostics
        assert saved() == before and preview.evaluate("el => el.scrollWidth <= el.clientWidth + 1")
        page.screenshot(path=out/"regional-operator.png")
        next_page.click()
        expect(player).to_have_attribute("data-camera-id", "caltrans-3-209")
        next_page.click()
        expect(player).to_have_attribute("data-camera-id", "iowa-d2tv02")
        expect(next_page).to_be_disabled()
        assert not any("/ictv17lb/" in path for path in iowa), iowa
        region.uncheck()
        expect(player).to_have_attribute("data-camera-id", "iowa-ictv17")
        expect(next_page).to_be_disabled()
        expect(jump).to_have_count(0)
        region.check()
        jump.focus()
        page.keyboard.press("Enter")
        expect(preview.get_by_role("article", name="Test junction")).to_be_focused()
        expect(preview.locator(".tw-direct-pages")).to_contain_text("14 of 16")
        expect(player).to_have_attribute("data-camera-id", "caltrans-3-1")
        expect(jump).to_have_count(0)
        print("PASS explicit different operator, unused until chosen, independent of other pages", engine)
        by_button(preview, "Back to my wall").click()
        expect(by_button(dialog, "Try direct cameras")).to_be_focused()
        expect(dialog.locator(".tw-youtube-idle")).to_have_count(1)
        assert before == saved()
        assert not errors, errors
        print("PASS explicit replacement, identity, focus, page history and unchanged saved wall", engine)
        # A second list changes the actual cameras, not the quality of the
        # current stream. Starting on a later page must reset to the first.
        by_button(dialog, "Try direct cameras").click()
        region.check()
        jump.click()
        expect(player).to_have_attribute("data-camera-id", "caltrans-3-1")
        mix = preview.get_by_role("checkbox", name="Lower-resolution traffic", exact=True)
        expect(mix).not_to_be_checked()
        assert mix.locator("..").bounding_box()["height"] >= 44
        mix.focus()
        page.keyboard.press("Space")
        expect(mix).to_be_checked()
        expect(mix).to_be_focused()
        expect(region).to_have_count(0)
        expect(player).to_have_count(1)
        expect(player).to_have_attribute("data-camera-id", "iowa-d6tv04")
        expect(by_button(preview, "Previous cameras")).to_be_disabled()
        expect(by_button(preview, "Open all 16 feeds")).to_have_count(0)
        expect(preview).to_contain_text("Iowa, Maryland and Norway")
        assert preview.evaluate("el => el.scrollWidth <= el.clientWidth + 1")
        expect(player.locator(".tw-camera-picture")).to_be_in_viewport(ratio=0.98)
        page.screenshot(path=out/"traffic-preview.png")
        next_page.click()
        expect(player).to_have_attribute("data-camera-id", re.compile(r"^mdsha-"))
        expect(preview.locator(".tw-camera-meta small")).to_have_text("State of Maryland · MDOT SHA / CHART")
        expect(player).to_have_count(1)
        mix.uncheck()
        expect(region).not_to_be_checked()
        expect(by_button(preview, "Previous cameras")).to_be_disabled()
        by_button(preview, "Back to my wall").click()
        expect(dialog.locator(".tw-youtube-idle")).to_have_count(1)
        assert before == saved() and not errors, errors
        print("PASS traffic preview resets its page and keeps one player on a phone", engine)
        # On desktop the first road camera is the right tile in a pair.
        # Taking the shortcut must not briefly load the intervening pages.
        page.set_viewport_size({"width": 1280, "height": 860})
        playlists.clear()
        iowa.clear()
        by_button(dialog, "Try direct cameras").click()
        expect(player).to_have_count(2)
        expect(region).not_to_be_checked()
        region.check()
        assert not playlists and not iowa
        jump.click()
        expect(preview.locator(".tw-direct-pages")).to_contain_text("13–14 of 16")
        expect(player.nth(1)).to_have_attribute("data-camera-id", "caltrans-3-1")
        expect(preview.get_by_role("article", name="Test junction")).to_be_focused()
        expect(player.nth(1).get_by_role("status")).to_have_text("Snapshot", timeout=35000)
        assert playlists and all("/test_1.stream/" in path for path in playlists), playlists
        page.screenshot(path=out/"paired-jump.png")
        by_button(preview, "Back to my wall").click()
        assert before == saved() and not errors, errors
        print("PASS desktop shortcut loads the requested pair and focuses its road camera", engine)
        page.close()
        page = new_page(browser, 390, 844, "atlas", errors)
        page.route("**/*", intercept)
        page.add_init_script("""localStorage.setItem('turboworld.wallIds', JSON.stringify(['caltrans-3-209']))""")
        playlists.clear()
        page.goto(BASE, wait_until="domcontentloaded")
        dialog = extension(page,"Camera wall")
        player = dialog.locator(".tw-camera-player")
        expect(player).to_have_attribute("data-camera-id","caltrans-3-209")
        expect(player.get_by_role("status")).to_have_text("Snapshot")
        expect(player.locator(".tw-camera-source-switch")).to_contain_text("Opens as a snapshot")
        # The fixture has no Last-Modified. A missing provider timestamp is
        # useful information and must not turn into a playback error.
        expect(player).to_contain_text("Provider frame time unavailable.")
        expect(player.locator(".tw-camera-playback-message")).to_have_count(0)
        expect(player).not_to_contain_text("Video unavailable")
        expect(player).not_to_contain_text("fallback")
        assert not playlists, playlists
        by_button(player,"Try video stream").click()
        expect(player.locator(".tw-camera-source-switch")).to_contain_text("Snapshot fallback",timeout=35000)
        expect(player.get_by_role("status")).to_have_text("Snapshot")
        assert playlists and all("/test_209.stream/" in path for path in playlists), playlists
        assert not errors, errors
        print("PASS a default still is distinct from an operator playlist failure", engine)
        for cancel in [False,True]:
            limited[:] = [time.monotonic()]
            by_button(player,"Try video stream").click()
            stop = by_button(player,"Cancel retry")
            expect(stop).to_be_visible(timeout=20000)
            expect(player.get_by_role("status")).to_have_text("Snapshot")
            expect(player.locator("img")).to_be_visible()
            expect(player.locator(".tw-camera-playback-message")).to_contain_text("Retrying after")
            assert len(limited)==2
            page.screenshot(path=out/("cancel.png" if cancel else "waiting.png"),scale="css")
            if cancel:
                stop.click()
                expect(player).to_contain_text("Snapshot selected")
                expect(by_button(player,"Try video stream")).to_be_disabled()
                expect(by_button(player,"Try video stream")).to_be_enabled(timeout=12000)
                assert len(limited)==2
            else:
                expect(player.locator(".tw-camera-playback-message")).to_contain_text("not serving this stream",timeout=23000)
                assert len(limited)==3 and limited[2]-limited[1]>=5.95, limited
            expect(player.get_by_role("status")).to_have_text("Snapshot")
            assert not errors, errors
        print("PASS the same road snapshot remains visible during a 503, cancellation blocks restart", engine)
        # A district data outage must not strand the preview at 13 feeds,
        # include imported URLs, or start any hidden page.
        no_catalogue = True
        page.close()
        page = new_page(browser, 390, 844, "atlas", errors)
        page.route("**/*", intercept)
        page.add_init_script(f"""if (window === window.top) {{
            localStorage.setItem('turboworld.wallIds', JSON.stringify(['live-sydney-harbour']));
            localStorage.setItem('turboworld.cameras', JSON.stringify([{json.dumps(saved_camera)}]));
        }}""")
        page.goto(BASE, wait_until="domcontentloaded")
        dialog = extension(page, "Camera wall")
        before = saved()
        iowa.clear()
        playlists.clear()
        by_button(dialog, "Try direct cameras").click()
        preview = dialog.get_by_role("region", name="Direct camera preview")
        next_page = by_button(preview, "Next cameras")
        player = preview.locator(".tw-camera-player")
        expect(preview.locator(".tw-direct-pages")).to_contain_text("1 of 16")
        expect(preview.get_by_role("checkbox", name="Include California traffic cameras")).to_have_count(0)
        assert not iowa and not playlists
        choices = []
        for n in range(16):
            if n:
                next_page.click()
            expect(player).to_have_count(1)
            choices.append(player.get_attribute("data-camera-id"))
        expect(next_page).to_be_disabled()
        assert all(key and not key.startswith("caltrans-") for key in choices)
        assert len(set(choices)) == 16 and sum(key.startswith("iowa-") for key in choices) == 6
        assert {key for key in choices if key.startswith("live-jeju-")} == {
            "live-jeju-witseoreum", "live-jeju-wanggwalleung",
            "live-jeju-eoseungsaengak", "live-jeju-road1100",
        }, choices
        assert "iowa-cbtv01" in choices and "iowa-d4tv03" not in choices
        assert not playlists, playlists
        by_button(preview, "Back to my wall").click()
        assert before == saved() and not errors, errors
        print("PASS 16 distinct built-ins during a regional catalogue outage", engine)
    finally:
        page.screenshot(path=out/"last.png")
        browser.close()
