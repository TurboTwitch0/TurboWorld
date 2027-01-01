"""Opt-in, unmocked direct-camera test. Each page has at most two streams."""
import json
import os
import re
import time
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from wall_helpers import log_stream_errors
from browser_helpers import BASE, OUTPUT, by_button, extension, launch, new_page, mark_playback_runs

engine = os.environ.get("TW_ENGINE", "chromium")
camera_set = os.getenv("TW_CAMERA_SET", "caltrans")
assert camera_set in ("built-in", "caltrans", "traffic")
out = OUTPUT / ("direct-preview-" + engine)
out.mkdir(parents=True, exist_ok=True)
catalog = (Path(__file__).resolve().parents[1]/"src/featuredCameras.ts").read_text()
ids = re.findall(r'id: "(live-[^"]+)"', catalog.split('const youtubeLiveSources')[1].split('function publicYouTubeCamera')[0])
assert len(ids) == len(set(ids)) == 16
report = {"engine": engine, "cameraSet": camera_set, "pages": [], "errors": [], "failures": []}
youtube_requests = []


def wall_settings():
    return page.evaluate("""() => ['wallIds','wallLayout','wallSeconds','cameras']
      .map(key => localStorage.getItem('turboworld.' + key))""")


def sample():
    return preview.locator(".tw-camera-player").evaluate_all("""players => players.map(row => {
      const v = row.querySelector('video');
      const quality = v?.getVideoPlaybackQuality();
      return {id: row.dataset.cameraId, status: row.querySelector('[role="status"]').textContent,
        session: v && window.playbackRun(v),
        width: v?.videoWidth, height: v?.videoHeight, seconds: v?.currentTime,
        frames: quality && quality.totalVideoFrames - quality.droppedVideoFrames,
        method: v?.currentSrc.startsWith('blob:') ? 'MediaSource' : v?.currentSrc ? 'direct' : null,
        ended: v?.ended, duration: Number.isFinite(v?.duration) ? v.duration : null,
        seekEnd: v?.seekable.length ? v.seekable.end(v.seekable.length - 1) : null,
        playing: !!v?.videoWidth && !v.paused && !v.seeking && v.readyState >= 2};
    })""")


def verify_rotation():
    """Keep the same real video on screen and require fresh frames in each orientation."""
    video = preview.locator("video")
    expect(video).to_have_count(1)
    original = video.element_handle()
    report["viewportPlayback"] = {}
    for w, h in [(320, 568), (844, 390)]:
        page.set_viewport_size({"width": w, "height": h})
        expect(preview.locator(".tw-direct-pages")).to_contain_text("2 of 16")
        expect(video).to_be_in_viewport(ratio=0.98)
        first = None
        deadline = time.monotonic() + 55
        while True:
            row, = sample()
            assert video.evaluate("(el, original) => el === original", original)
            if not row["playing"] or row["ended"]:
                first = None
            elif not first or row["session"] != first["session"] or row["method"] != first["method"] or (
                row["seconds"] < first["seconds"] or row["frames"] < first["frames"]
            ):
                first = row
            elif (row["status"] == "Live HLS" and row["seconds"] > first["seconds"] + 1
                  and row["frames"] > first["frames"] + 5):
                expect(video).to_be_in_viewport(ratio=0.98)
                if w == 844:
                    for label in ("Go live", "Reconnect"):
                        action = by_button(preview, label)
                        expect(action).to_be_in_viewport(ratio=0.99)
                        assert action.bounding_box()["height"] >= 44
                report["viewportPlayback"][str(w)] = {
                    "id": row["id"], "frames": row["frames"] - first["frames"],
                    "seconds": round(row["seconds"] - first["seconds"], 3),
                    "method": row["method"], "picture": video.bounding_box(),
                }
                page.screenshot(path=out/f"playing-{w}.png")
                break
            assert time.monotonic() < deadline, (w, first, row)
            page.wait_for_timeout(800)


def check():
    page.add_init_script(f"""if (window === window.top) {{
      localStorage.setItem('turboworld.wallIds', JSON.stringify({json.dumps(ids)}));
      localStorage.setItem('turboworld.wallLayout', JSON.stringify('hero'));
    }}""")
    page.on("request", lambda req: youtube_requests.append("embed")
            if urlsplit(req.url).hostname == "www.youtube-nocookie.com" else None)
    log_stream_errors(page, BASE, report)

    def response(res):
        if res.status < 400:
            return
        # A test must not manually request another attempt after a
        # permission failure or an explicit wait from the operator.
        if res.status in (401, 403, 429) or "retry-after" in res.headers:
            report["manualRetriesBlocked"] = True
    page.on("response", response)
    page.goto(BASE, wait_until="domcontentloaded")
    dialog = extension(page, "Camera wall")
    expect(dialog.locator(".tw-youtube-idle")).to_have_count(16)
    expect(dialog.locator("iframe")).to_have_count(0)
    before = wall_settings()
    assert json.loads(before[0]) == ids and json.loads(before[1]) == "hero"
    if camera_set == "caltrans":
        by_button(dialog, "Choose cameras").click()
        expect(dialog.locator(".tw-wall-picker option[value=california]")).to_have_count(1, timeout=45000)
        by_button(dialog, "Hide chooser").click()
    page.screenshot(path=out/"saved-wall.png")
    by_button(dialog, "Try direct cameras").click()
    expect(preview).to_be_visible()
    expect(by_button(preview, "Back to my wall")).to_be_focused()
    region = preview.get_by_role("checkbox", name="Include California traffic cameras", exact=True)
    mix = preview.get_by_role("checkbox", name="Lower-resolution traffic", exact=True)
    if camera_set == "traffic":
        expect(mix).to_be_visible(timeout=45000)
        expect(mix).not_to_be_checked()
        mix.check()
        expect(region).to_have_count(0)
        expect(preview.locator(".tw-camera-player").first).to_have_attribute("data-camera-id", "iowa-d6tv04")
    if camera_set == "caltrans":
        expect(region).not_to_be_checked()
        region.check()
    seen = set()
    verified = set()
    for i in range(8):
        expect(preview.locator(".tw-direct-pages")).to_contain_text(f"{i*2+1}–{(i+1)*2} of 16")
        expect(dialog.locator(".tw-camera-player")).to_have_count(2)
        expect(dialog.locator("iframe")).to_have_count(0)
        assert wall_settings() == before
        first, evidence, retries = {}, {}, {}
        start = time.monotonic()
        while True:
            rows = sample()
            for row in rows:
                key = row["id"]
                if key in verified:
                    continue
                if row["status"] in ("Feed unavailable", "Snapshot") and key not in retries:
                    tile = preview.locator(f'[data-camera-id="{key}"]')
                    label = "Retry feed" if row["status"] == "Feed unavailable" else "Try video stream"
                    if not report.get("manualRetriesBlocked") and by_button(tile, label).is_visible():
                        retries[key] = {"status": row["status"], "elapsed": time.monotonic() - start}
                        page.screenshot(path=out/(key + "-before-retry.png"))
                        by_button(tile, label).click()
                        first.pop(key, None)
                        continue
                if not row["playing"] or (camera_set == "traffic" and row["status"] != "Live HLS"):
                    first.pop(key, None)
                    continue
                initial = first.setdefault(key, row)
                # WPE can report playing before the first seekable range
                # exists. A missing edge can never establish growth. Start
                # at a measurable sample and require a later one to pass.
                if initial["session"] != row["session"] or initial["method"] != row["method"] or (
                    row["method"] == "direct" and row["ended"] and
                    any(initial[k] is None or initial[k] <= 0 for k in ("duration", "seekEnd"))
                ):
                    first[key] = row
                    continue
                # WPE may expose ended=true at a growing native HLS edge.
                # Require independent growth of duration AND seekable end.
                if row["ended"] and not (
                    row["method"] == "direct" and all(
                        initial[k] is not None and row[k] is not None and
                        row[k] > initial[k] + 1 and abs(row[k] - row["seconds"]) < 0.75
                        for k in ("duration", "seekEnd")
                    )
                ):
                    continue
                if row["seconds"] < initial["seconds"] or row["frames"] < initial["frames"]:
                    first[key] = row
                elif (row["seconds"] > initial["seconds"] + 1 and row["frames"] > initial["frames"] + 5
                      and row["status"] in ("Live HLS", "Video playback")):
                    evidence[key] = row
                    verified.add(key)
            if all(row["id"] in verified or (
                row["status"] in ("Feed unavailable","Snapshot") and row["id"] in retries
                and time.monotonic() - start - retries[row["id"]]["elapsed"] > 2
            ) for row in rows):
                break
            if time.monotonic() - start >= 55 + (30 if retries else 0):
                break
            if time.monotonic() - start > 10:
                pending = next((r["id"] for r in rows if r["id"] not in verified), None)
                if pending:
                    preview.locator(f'[data-camera-id="{pending}"]').scroll_into_view_if_needed()
            page.wait_for_timeout(800)
        for row in rows:
            assert row["id"] not in seen
            seen.add(row["id"])
        if camera_set == "traffic":
            expect(preview.locator(".tw-camera-record-start")).to_have_count(0)
        report["pages"].append({"first":first, "advanced":evidence, "last":rows, "retries":retries})
        report["advancing"] = sorted(verified)
        print(i+1, "verified", len(verified), [r["id"] for r in rows if r["id"] not in verified], flush=True)
        page.screenshot(path=out/f"direct-{i+1}.png")
        if "live-wlng-studio" in evidence:
            studio = preview.locator('[data-camera-id="live-wlng-studio"]')
            start_recording = studio.get_by_role("button", name=re.compile("^Start recording"))
            if start_recording.is_enabled():
                start_recording.click()
                stop = studio.get_by_role("button", name=re.compile("^Stop recording"))
                expect(stop).to_be_visible(timeout=10000)
                for button in ("Back to my wall", "Previous cameras", "Next cameras"):
                    expect(by_button(preview, button)).to_be_disabled()
                mix = preview.get_by_role("checkbox", name="Lower-resolution traffic", exact=True)
                if mix.count():
                    expect(mix).to_be_disabled()
                if region.count():
                    expect(region).to_be_disabled()
                    if camera_set == "caltrans":
                        expect(by_button(preview, "Go to camera 14")).to_be_disabled()
                page.keyboard.press("Escape")
                expect(dialog.get_by_role("alert")).to_contain_text("Stop and download")
                page.wait_for_timeout(2400)
                with page.expect_download(timeout=35000) as download:
                    stop.click()
                assert download.value.path().stat().st_size > 4000
                expect(dialog.get_by_role("alert").filter(has_text="Stop and download")).to_have_count(0)
                report["recordingProtected"] = True
        if i < 7:
            by_button(preview, "Next cameras").click()
    expect(by_button(preview, "Next cameras")).to_be_disabled()
    by_button(preview, "Previous cameras").click()
    expect(preview.locator(".tw-direct-pages")).to_contain_text("13–14 of 16")
    by_button(preview, "Back to my wall").click()
    expect(by_button(dialog, "Try direct cameras")).to_be_focused()
    expect(dialog.locator(".tw-youtube-idle")).to_have_count(16)
    expect(dialog.locator(".tw-wall-toolbar")).to_contain_text("0 playing · 0 live")
    expect(dialog.locator(".wall-hero")).to_be_visible()
    expect(dialog.locator("video, iframe")).to_have_count(0)
    assert wall_settings() == before
    assert not youtube_requests
    report["savedWallUnchanged"] = True
    page.set_viewport_size({"width":320, "height":568})
    by_button(dialog, "Try direct cameras").click()
    if camera_set == "traffic":
        expect(mix).not_to_be_checked()
        mix.check()
        expect(preview.locator(".tw-camera-player")).to_have_attribute("data-camera-id", "iowa-d6tv04")
    expect(preview.locator(".tw-direct-pages")).to_contain_text("1 of 16")
    expect(preview.locator(".tw-camera-player")).to_have_count(1)
    by_button(preview, "Next cameras").click()
    expect(preview.locator(".tw-direct-pages")).to_contain_text("2 of 16")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert preview.evaluate("node => node.scrollWidth <= node.clientWidth + 1")
    page.screenshot(path=out/"phone.png")
    if camera_set in ("built-in", "traffic"):
        verify_rotation()
    by_button(preview, "Back to my wall").click()
    expect(dialog.locator(".tw-youtube-idle")).to_have_count(16)
    assert not youtube_requests and wall_settings() == before
    assert not report["errors"], report["errors"]
    assert len(seen) == len(verified) == 16, sorted(seen - verified)
    if camera_set == "caltrans":
        assert any(key.startswith("caltrans-") for key in seen), seen
    else:
        assert sum(key.startswith("iowa-") for key in seen) == 6, seen
    if camera_set == "traffic":
        assert sum(key.startswith("mdsha-") for key in seen) == 7, seen
        assert sum(key.startswith("vegvesen-") for key in seen) == 3, seen


with sync_playwright() as p:
    browser = launch(p, engine)
    page = new_page(browser, 1440, 1200, "atlas")
    mark_playback_runs(page)
    page.on("pageerror", lambda exc: report["errors"].append(re.sub(r"\?\S+", "?[redacted]", str(exc))))
    preview = page.get_by_role("region", name="Direct camera preview")
    try:
        check()
    finally:
        (out/"report.json").write_text(json.dumps(report, indent=2))
        page.screenshot(path=out/"last.png")
        browser.close()
