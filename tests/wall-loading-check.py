"""Production assets. A player module outage must stay inside the wall."""
import json
import os
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from browser_helpers import (BASE, OUTPUT, by_button, extension, launch, new_page,
                             wait_for_globe, workspace_tab)
from wall_helpers import youtube_ids

engine = os.getenv("TW_ENGINE", "chromium")
out = OUTPUT / ("wall-loading-" + engine)
out.mkdir(exist_ok=True, parents=True)
errors, requests, unexpected = [], [], []
draft = "Unsaved notes during an interrupted camera download"
ids = youtube_ids()


def inspect(request):
    path = urlsplit(request.url).path
    if "retry-trap" in request.url:
        unexpected.append(request.url)
    if path.startswith("/assets/") and path.endswith(".js"):
        requests.append(path.split("/")[-1])


def run():
    page.on("request", inspect)
    blocked = "**/assets/WallPlayers-*.js"
    page.route(blocked, lambda route: route.fulfill(status=503, body="Controlled player outage"))
    page.goto(BASE, wait_until="domcontentloaded")
    page.evaluate("ids => localStorage.setItem('turboworld.wallIds', JSON.stringify(ids))", ids)
    dialog = extension(page, "Observed history")
    expect(dialog.get_by_label("Search history")).to_be_visible()
    workspace_tab(dialog, "My workspace")
    note = dialog.get_by_label("Research notebook")
    note.fill(draft)
    assert not any(path.startswith(("WallPlayers-", "CameraPlayer-", "webmRecording-",
                                    "YouTubePlayer-", "hls-")) for path in requests), requests
    workspace_tab(dialog, "Camera wall")
    expect(dialog.get_by_text("Camera tools could not load.", exact=False)).to_be_visible(timeout=20000)
    expect(dialog.locator("iframe,video")).to_have_count(0)
    expect(page.locator(".workspace-recovery")).to_have_count(0)
    assert any(path.startswith("WallPlayers-") for path in requests), requests
    page.screenshot(path=out/"wall-outage.png", scale="css")

    workspace_tab(dialog, "Import & export")
    with page.expect_download() as download:
        by_button(dialog, "Download backup").click()
    saved = json.loads(download.value.path().read_text())["data"]
    assert saved["note"] == draft and saved["wallIds"] == ids
    workspace_tab(dialog, "My workspace")
    expect(note).to_have_value(draft)
    by_button(dialog, "Save notebook").click()
    assert page.evaluate("localStorage.getItem('turboworld.note')") == draft
    by_button(dialog, "Close extensions").click()
    print("PASS player outage leaves the notebook, history and backup available", flush=True)

    page.unroute(blocked)
    page.reload(wait_until="domcontentloaded")
    # Even damaged session state may never turn a retry into an arbitrary fetch.
    page.evaluate("""() => {
        const key = 'turboworld.interruptedModules';
        const files = JSON.parse(sessionStorage.getItem(key) || '[]');
        files.push('/api/retry-trap', '/assets/WallPlayers-../retry-trap.js',
                   'https://retry-trap.invalid/assets/CameraPlayer-12345678.js', null);
        sessionStorage.setItem(key, JSON.stringify(files));
    }""")
    dialog = extension(page, "Camera wall")
    expect(dialog.locator(".tw-youtube-player")).to_have_count(16, timeout=20000)
    expect(dialog.locator("iframe")).to_have_count(0)
    assert not any(path.startswith("hls-") for path in requests), requests
    assert page.evaluate("JSON.parse(localStorage.getItem('turboworld.wallIds'))") == ids
    assert not unexpected, unexpected
    assert not page.evaluate("""() => JSON.parse(sessionStorage.getItem('turboworld.interruptedModules') ||
        '[]').some(value => typeof value === 'string' && /^\\/assets\\/WallPlayers-[\\w-]{8,32}\\.js$/.test(value))""")
    assert not errors, errors
    print("PASS all saved tiles return without starting any YouTube embeds or HLS engine")


def camera_directory():
    view = new_page(browser, 390, 844, "3d", errors)
    assets = []
    def inspect_directory(request):
        path = urlsplit(request.url).path
        if path.startswith("/assets/featuredCameras-") and path.endswith(".js"):
            assets.append(path)
    view.on("request", inspect_directory)
    block = "**/assets/featuredCameras-*.js"
    view.route(block, lambda route: route.fulfill(status=503, body="Directory unavailable"))
    try:
        view.goto(BASE, wait_until="domcontentloaded")
        wait_for_globe(view, timeout=90000)
        assert not assets, assets
        canvas = view.locator(".cesium-widget canvas").first.element_handle()
        by_button(view, "Cameras").tap()
        retry = by_button(view, "Retry directory")
        expect(retry).to_be_visible(timeout=25000)
        assert assets
        expect(view.locator(".workspace-recovery")).to_have_count(0)
        retry.tap()
        expect(view.get_by_text("Camera directory unavailable. Save your work", exact=False)).to_be_visible()
        assert canvas.evaluate("canvas => canvas.isConnected")
        view.screenshot(path=out/"directory-outage.png", scale="css")
        # Don't tell visitors a valid shared camera is missing just because
        # the directory could not be fetched.
        link = BASE + "/?camera=live-wlng-studio"
        view.goto(link, wait_until="domcontentloaded")
        expect(retry).to_be_visible(timeout=90000)
        expect(view.get_by_text("in the available listings", exact=False)).to_have_count(0)
        expect(view.locator(".workspace-recovery")).to_have_count(0)
        view.unroute(block)
        view.reload(wait_until="domcontentloaded")
        panel = view.get_by_role("complementary", name="Geolocated live camera")
        expect(panel).to_contain_text("WLNG", timeout=90000)
        expect(panel.locator("video")).to_have_count(1, timeout=30000)
        expect(retry).to_have_count(0)
        assert not errors, errors
        print("PASS camera directory loads on demand, keeps the globe during outages and restores shared links")
    except Exception:
        view.screenshot(path=out/"directory-failure.png", scale="css")
        raise
    finally:
        view.close()


def one_player(mode):
    view = new_page(browser, 390, 844, mode, errors)
    block = "**/assets/CameraPlayer-*.js"
    view.route(block, lambda route: route.fulfill(status=503, body="Controlled player outage"))
    globe = mode == "3d"
    canvas = view.locator(".cesium-widget canvas" if globe else ".maplibregl-canvas").first
    panel = (view.get_by_role("complementary", name="Geolocated live camera")
             if globe else view.locator(".observation-card"))

    def open_camera():
        if globe:
            wait_for_globe(view, timeout=90000)
        else:
            expect(canvas).to_be_visible(timeout=30000)
            field = view.get_by_role("textbox", name="Search the world")
            field.fill("WLNG studio")
            expect(view.locator(".search-results > button").first).to_contain_text("WLNG")
            field.press("Enter")
        expect(panel).to_contain_text("WLNG", timeout=45000)

    try:
        view.goto(BASE + ("/?camera=live-wlng-studio" if globe else ""), wait_until="domcontentloaded")
        open_camera()
        retry = by_button(panel, "Retry player")
        expect(retry).to_be_visible(timeout=20000)
        expect(view.locator(".workspace-recovery")).to_have_count(0)
        expect(canvas).to_be_visible()
        retry.tap()
        expect(panel).to_contain_text("Save your work and reload")
        view.screenshot(path=out/(mode+"-outage.png"), scale="css")
        by_button(panel, "Close 3D camera" if globe else "Close observation").tap()
        expect(panel).to_have_count(0)
        expect(canvas).to_be_visible()
        view.unroute(block)
        # Both views can be used before a reload. Prove the next page can
        # fetch the module again and mount the actual camera player.
        view.goto(BASE + ("/?camera=live-wlng-studio" if globe else ""), wait_until="domcontentloaded")
        open_camera()
        expect(panel.locator("video")).to_have_count(1, timeout=30000)
        expect(view.locator(".workspace-recovery, .player-failure")).to_have_count(0)
        assert not errors, errors
        print("PASS", mode, "player outage stays inside its panel and recovers after navigation", flush=True)
    except Exception:
        view.screenshot(path=out/(mode+"-failure.png"), scale="css")
        raise
    finally:
        view.close()


with sync_playwright() as pw:
    browser = launch(pw, engine)
    page = new_page(browser, 390, 844, "atlas", errors)
    try:
        run()
        camera_directory()
        for mode in ("atlas", "3d"):
            one_player(mode)
    except Exception:
        page.screenshot(path=out/"failure.png", scale="css")
        raise
    finally:
        (out/"result.json").write_text(json.dumps({"requests":requests, "errors":errors},indent=2))
        browser.close()
