"""Opt-in. Require 16 distinct direct camera feeds moving over one common interval.

Set TW_CAMERA_SET=alternatives for a separate run where a person chooses a named
alternative after an outage. Set TW_CAMERA_SET=traffic for the lower-resolution
mix. The default run always checks the original 16.
"""
import json
import os
import re
import time
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from browser_helpers import BASE, OUTPUT, by_button, extension, launch, new_page, mark_playback_runs
from wall_helpers import advanced, assert_fitted, youtube_ids

engine = os.getenv("TW_ENGINE", "chromium")
camera_set = os.getenv("TW_CAMERA_SET", "caltrans")
assert camera_set in ("built-in", "caltrans", "alternatives", "traffic")
allow_switch = camera_set == "alternatives"
out = OUTPUT / ("direct-wall-" + engine)
out.mkdir(parents=True, exist_ok=True)
report = {"errors": [], "engine": engine, "cameraSet": camera_set, "best": 0, "counts": [], "failures": [],
          "allowSwitch": allow_switch, "choices": []}


def sample():
    return preview.locator(".tw-camera-player").evaluate_all("""players => players.map(el => {
      const v = el.querySelector("video"), q = v?.getVideoPlaybackQuality?.();
      return {id:el.dataset.cameraId, status:el.querySelector('[role="status"]').textContent,
        session:v && window.playbackRun(v),
        frames:q && q.totalVideoFrames-q.droppedVideoFrames, time:v?.currentTime,
        width:v?.videoWidth, playing:!!(q && v.videoWidth && !v.paused && !v.seeking && v.readyState >= 2)};
    })""")


def choose_alternative(rows):
    for i, row in enumerate(rows):
        if row["status"] not in ("Feed unavailable", "Snapshot", "Last image"):
            continue
        tile = preview.locator(".tw-camera-tile").nth(i)
        button = tile.locator(".tw-other-operator")
        if not button.count():
            continue
        tile.locator(".tw-tile-caption").click()
        expect(button).to_be_visible()
        target = button.locator("strong").inner_text()
        before = [p["id"] for p in rows]
        button.click()
        expect(tile.locator(".tw-camera-player")).not_to_have_attribute("data-camera-id", before[i])
        expect(tile).to_have_accessible_name(target)
        after = [p["id"] for p in sample()]
        assert len(set(after)) == 16 and after[i] not in before
        assert before[:i] + before[i+1:] == after[:i] + after[i+1:]
        report["choices"].append({"from": before[i], "to": after[i], "status": row["status"]})
        print("Explicit alternative", before[i], "to", after[i], flush=True)
        return True
    return False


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
    if camera_set in ("caltrans", "alternatives"):
        by_button(dialog, "Choose cameras").click()
        expect(dialog.locator(".tw-wall-picker option[value=california]")).to_have_count(1, timeout=45000)
    by_button(dialog, "Try direct cameras").click()
    expect(preview.locator(".tw-camera-player")).to_have_count(2)
    region = preview.get_by_role("checkbox", name="Include California traffic cameras", exact=True)
    if camera_set == "traffic":
        mix = preview.get_by_role("checkbox", name="Lower-resolution traffic", exact=True)
        expect(mix).to_be_visible(timeout=45000)
        expect(mix).not_to_be_checked()
        mix.check()
        expect(region).to_have_count(0)
        expect(preview.locator(".tw-camera-player").first).to_have_attribute("data-camera-id", "iowa-d6tv04")
    elif camera_set != "built-in":
        expect(region).not_to_be_checked()
        region.check()
    by_button(preview, "Open all 16 feeds").click()
    expect(preview.locator(".tw-camera-player")).to_have_count(16)
    expect(preview.locator("iframe")).to_have_count(0)
    report["original"] = [row["id"] for row in sample()]
    assert len(set(report["original"])) == 16
    if camera_set == "built-in":
        assert sum(key.startswith("iowa-") for key in report["original"]) == 6, report["original"]
    elif camera_set == "traffic":
        for network, expected in [("iowa-", 6), ("mdsha-", 7), ("vegvesen-", 3)]:
            assert sum(key.startswith(network) for key in report["original"]) == expected, report["original"]
    else:
        assert any(key.startswith("caltrans-") for key in report["original"]), report["original"]
    start = time.monotonic()
    while time.monotonic() - start < 60:
        rows = sample()
        if allow_switch and choose_alternative(rows):
            # Keep a common measurement interval for every displayed tile.
            continue
        first = {r["id"]: r for r in rows}
        assert len(first) == 16
        if not allow_switch:
            assert list(first) == report["original"]
        page.wait_for_timeout(2400)
        last = {r["id"]: r for r in sample()}
        moving = [k for k, r in first.items() if r["playing"] and last[k]["playing"] and
                  r["session"] == last[k]["session"] and r["status"] == last[k]["status"] == "Live HLS"
                  and advanced(r, last[k])]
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
    if camera_set == "traffic":
        expect(mix).to_be_checked()
        mix.uncheck()
        expect(preview.locator(".tw-camera-player").first).not_to_have_attribute("data-camera-id", "iowa-d6tv04")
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
    mark_playback_runs(page)
    preview = page.locator(".tw-direct-preview")
    try:
        check()
    finally:
        (out/"report.json").write_text(json.dumps(report, indent=2))
        browser.close()
