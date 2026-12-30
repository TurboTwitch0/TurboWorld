"""Interrupt an on-demand download, then restore it without reloading the app."""
import os
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from browser_helpers import BASE, OUTPUT, by_button, launch, new_page, tools, workspace_tab
from wall_helpers import youtube_ids

engine = os.getenv("TW_ENGINE", "chromium")
out = OUTPUT / ("retry-" + engine)
out.mkdir(parents=True, exist_ok=True)
errors = []


def test_page(browser, name, mode, chunks, exercise):
    page = new_page(browser, 390, 844, mode, errors, dpr=1, touch=True)
    page.set_default_timeout(45_000)
    held = set(chunks)
    seen = {chunk: [] for chunk in chunks}

    def intercept(route):
        target = urlsplit(route.request.url)
        for chunk in chunks:
            if target.path.startswith("/assets/" + chunk + "-") and target.path.endswith(".js"):
                assert target.netloc == urlsplit(BASE).netloc
                seen[chunk].append("blocked" if chunk in held else "restored")
                if chunk in held:
                    return route.fulfill(status=503, body="Interrupted module")
        if target.netloc == urlsplit(BASE).netloc and target.path.startswith("/api/"):
            return route.fulfill(json={"items": [], "status": "unavailable",
                                       "source": "Controlled optional download test"})
        if target.hostname in ("images.geonet.org.nz", "weathercam.digitraffic.fi"):
            return route.fulfill(content_type="image/svg+xml", headers={"Access-Control-Allow-Origin": "*"},
                                 body='<svg xmlns="http://www.w3.org/2000/svg" width="480" height="270">'
                                 '<rect width="480" height="270" fill="#18575e"/>'
                                 '<text x="240" y="139" fill="white" text-anchor="middle" font-size="22">'
                                 'Recovery test image</text></svg>')
        return route.continue_()

    def restore(chunk, label, *, followed_by_player=False):
        retry = by_button(page, label)
        expect(retry).to_be_visible(timeout=45_000)
        assert seen[chunk] and set(seen[chunk]) == {"blocked"}, seen
        if followed_by_player:
            # Both downloads must start even when WallPlayers never loaded.
            # Waiting for the wall retry introduces an extra round trip.
            page.wait_for_function("""() => [...document.querySelectorAll('link[rel="modulepreload"]')]
                .some(node => new URL(node.href).pathname.startsWith('/assets/CameraPlayer-'))""",
                timeout=30_000)
        held.remove(chunk)
        retry.tap()
        if not followed_by_player:
            expect(retry).to_have_count(0, timeout=30_000)

    try:
        page.route("**/*", intercept)
        exercise(page, restore)
        assert not held and all("restored" in requests for requests in seen.values()), seen
        assert not errors, errors
        expect(page.locator(".workspace-recovery,.cinema-error")).to_have_count(0)
        page.screenshot(path=out / f"{name}.png", scale="css", timeout=60_000)
        print("PASS", engine, name, seen, flush=True)
    except Exception:
        print("FAILED", engine, name, seen, flush=True)
        page.screenshot(path=out / f"{name}-failure.png", scale="css", timeout=60_000)
        raise
    finally:
        page.close()


def camera(page, restore, regional=False):
    camera_id = "fintraffic-C0150302" if regional else "geonet-taranaki"
    page.goto(BASE + "/?camera=" + camera_id, wait_until="domcontentloaded", timeout=60_000)
    canvas = page.locator(".cesium-widget canvas").first.element_handle()
    if regional:
        restore("publicCameraDirectory", "Retry listings")
    else:
        restore("featuredCameras", "Retry directory")
        restore("CameraPlayer", "Retry player")
    player = page.locator(f'.tw-camera-player[data-camera-id="{camera_id}"]')
    expect(player.locator(".tw-camera-playback-status")).to_have_text("Snapshot", timeout=45_000)
    expect(player.locator(".tw-camera-picture img")).to_have_js_property("naturalWidth", 480)
    assert canvas.evaluate("el => el.isConnected"), "The map was replaced"


def wall(page, restore):
    page.goto(BASE, wait_until="domcontentloaded", timeout=60_000)
    ids = youtube_ids()
    page.evaluate("ids => localStorage.setItem('turboworld.wallIds', JSON.stringify(ids))", ids)
    tools(page, "History, geofences & exports")
    restore("Extensions", "Retry tools")
    dialog = page.get_by_role("dialog", name="TurboWorld extensions")
    expect(dialog).to_be_visible(timeout=45_000)
    workspace_tab(dialog, "My workspace")
    note = dialog.get_by_label("Research notebook")
    draft = "Unsaved draft during player recovery"
    note.fill(draft)
    workspace_tab(dialog, "Camera wall")
    restore("WallPlayers", "Retry player", followed_by_player=True)
    expect(dialog.locator(".player-failure")).to_have_count(1, timeout=30_000)
    page.screenshot(path=out / "wall-player-retry.png", scale="css", timeout=60_000)
    restore("CameraPlayer", "Retry player")
    expect(dialog.locator(".tw-youtube-player")).to_have_count(16, timeout=45_000)
    expect(dialog.locator("iframe,video")).to_have_count(0)
    assert page.evaluate("JSON.parse(localStorage.getItem('turboworld.wallIds'))") == ids
    workspace_tab(dialog, "My workspace")
    expect(note).to_have_value(draft)


with sync_playwright() as pw:
    browser = launch(pw, engine)
    try:
        test_page(browser, "directory", "3d", ["featuredCameras", "CameraPlayer"], camera)
        test_page(browser, "regional", "3d", ["publicCameraDirectory"],
                  lambda page, restore: camera(page, restore, True))
        test_page(browser, "tools", "atlas", ["Extensions", "WallPlayers", "CameraPlayer"], wall)
    finally:
        browser.close()
