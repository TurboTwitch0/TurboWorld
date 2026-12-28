"""Opt-in. Require 16 distinct direct camera feeds moving over one common interval."""
import json
import os
import re
import time
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from browser_helpers import BASE, OUTPUT, by_button, extension, launch, new_page
from wall_helpers import advanced, assert_fitted, youtube_ids

engine = os.getenv("TW_ENGINE", "chromium")
out = OUTPUT / ("direct-wall-" + engine)
out.mkdir(parents=True, exist_ok=True)
report = {"errors": [], "engine": engine, "best": 0, "counts": [], "failures": []}


def sample():
    return preview.locator(".tw-camera-player").evaluate_all("""players => players.map(el => {
      const v = el.querySelector("video"), q = v?.getVideoPlaybackQuality?.();
      return {id:el.dataset.cameraId, status:el.querySelector('[role="status"]').textContent,
        frames:q && q.totalVideoFrames-q.droppedVideoFrames, time:v?.currentTime,
        width:v?.videoWidth, playing:!!(q && v.videoWidth && !v.paused && !v.seeking && v.readyState >= 2)};
    })""")


def check():
    saved = youtube_ids()
    page.add_init_script(f"""if (window === window.top) {{
      localStorage.setItem("turboworld.wallIds", JSON.stringify({json.dumps(saved)}));
      localStorage.setItem("turboworld.wallLayout", '"hero"');
    }}""")
    page.on("response", lambda r: report["failures"].append([urlsplit(r.url).hostname, r.status])
            if r.status >= 400 else None)
    page.goto(BASE, wait_until="domcontentloaded")
    dialog = extension(page, "Camera wall")
    by_button(dialog, "Choose cameras").click()
    expect(dialog.locator(".tw-wall-picker option[value=california]")).to_have_count(1, timeout=45000)
    by_button(dialog, "Try direct cameras").click()
    expect(preview.locator(".tw-camera-player")).to_have_count(2)
    by_button(preview, "Open all 16 feeds").click()
    expect(preview.locator(".tw-camera-player")).to_have_count(16)
    expect(preview.locator("iframe")).to_have_count(0)
    start = time.monotonic()
    while time.monotonic() - start < 60:
        first = {r["id"]: r for r in sample()}
        assert len(first) == 16
        page.wait_for_timeout(2400)
        last = {r["id"]: r for r in sample()}
        moving = [k for k, r in first.items() if r["playing"] and last[k]["playing"] and
                  last[k]["status"] == "Live HLS" and advanced(r, last[k])]
        count = len(moving)
        report["counts"].append(count)
        if count > report["best"]:
            report.update(best=count, moving=moving, first=first, last=last)
            print(count, "of 16 live with advancing frames and clocks in the same sample", flush=True)
        if count == 16:
            report["layout"] = assert_fitted(preview.locator("video"))
            expect(preview.locator(".tw-wall-toolbar")).to_contain_text("16 of 16 live")
            break
    report["lastStatuses"] = {r["id"]: r["status"] for r in sample()}
    page.screenshot(path=out/"grid.png")
    if "live-wlng-studio" in report.get("moving", []):
        tile = preview.locator(".tw-camera-tile").filter(has=page.locator('[data-camera-id="live-wlng-studio"]'))
        caption = tile.locator(".tw-tile-caption")
        caption.click()
        start_recording = tile.get_by_role("button", name=re.compile("^Start recording"))
        if start_recording.is_enabled():
            start_recording.click()
            stop = tile.get_by_role("button", name=re.compile("^Stop recording"))
            expect(stop).to_be_visible(timeout=15000)
            expect(by_button(preview, "View in pairs")).to_be_disabled()
            page.keyboard.press("Escape")
            warning = dialog.get_by_role("alert").filter(has_text="Stop recording")
            expect(warning).to_be_visible()
            by_button(warning, "Dismiss error").click()
            expect(stop).to_be_focused()
            page.keyboard.press("Escape")
            expect(warning).to_be_visible()
            expect(preview.locator("video")).to_have_count(16)
            page.wait_for_timeout(2400)
            with page.expect_download(timeout=35000) as download:
                stop.click()
            report["recordedBytes"] = download.value.path().stat().st_size
            assert report["recordedBytes"] > 4000
            expect(warning).to_have_count(0)
            expect(by_button(preview, "View in pairs")).to_be_enabled()
        caption.click()
    page.keyboard.press("Escape")
    expect(by_button(preview, "Open all 16 feeds")).to_be_focused()
    expect(preview.locator(".tw-camera-player")).to_have_count(2)
    by_button(preview, "Back to my wall").click()
    expect(dialog.locator(".tw-youtube-idle")).to_have_count(16)
    expect(dialog.locator("iframe, video")).to_have_count(0)
    assert page.evaluate("JSON.parse(localStorage.getItem('turboworld.wallIds'))") == saved
    assert page.evaluate("JSON.parse(localStorage.getItem('turboworld.wallLayout'))") == "hero"
    assert not report["errors"], report["errors"]
    assert report["best"] == 16, report["lastStatuses"]


with sync_playwright() as pw:
    browser = launch(pw, engine)
    page = new_page(browser, 1440, 960, "atlas", report["errors"])
    preview = page.locator(".tw-direct-preview")
    try:
        check()
    finally:
        (out/"report.json").write_text(json.dumps(report, indent=2))
        browser.close()
