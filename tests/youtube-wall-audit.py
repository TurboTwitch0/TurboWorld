"""Optional live-provider check. Record actual frame deltas, separate from mocked API tests."""
import json
import os
import re
import time
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright, expect, Error
from browser_helpers import BASE, OUTPUT, launch, new_page, extension
from wall_helpers import advanced, assert_fitted, youtube_ids

ids = youtube_ids()
out = OUTPUT / "youtube-wall"
out.mkdir(parents=True,exist_ok=True)
errors, failures, samples = [], set(), {}
report = {"verified":[],"simultaneous":[], "errors":errors,"count":len(ids)}


def safe_error(error):
    # WebKit includes signed media URLs and client IPs in player exceptions,
    # sometimes with a leading slash instead of a scheme. Keep the host,
    # resource, status and failure reason for both logs and saved reports.
    return re.sub(r"\?[^\s]+", "?[redacted]", str(error))


def check():
    # A retired broadcast and a blocked media host can look identical in the
    # wall. Record the official iframe's public metadata separately. Only the
    # frame and time checks below can establish actual playback.
    page.add_init_script("""if (window === window.top) {
      window.playerReports = {};
      window.addEventListener('message', event => {
        if (event.origin !== 'https://www.youtube-nocookie.com') return;
        const frames = Array.from(document.querySelectorAll('.tw-youtube-player iframe'));
        const index = frames.findIndex(frame => frame.contentWindow === event.source);
        if (index < 0) return;
        let data = event.data;
        if (typeof data === 'string') {
          try { data = JSON.parse(data); } catch { return; }
        }
        const video = data?.info?.videoData;
        if (!video && data?.event !== 'onError') return;
        const row = window.playerReports[index] ||= {};
        if (data.event === 'onError' && Number.isInteger(data.info)) row.playerError = data.info;
        if (!video) return;
        if (/^[\\w-]{11}$/.test(video.video_id)) row.videoId = video.video_id;
        if (typeof video.author === 'string') row.operator = video.author.slice(0, 120);
        if (typeof video.isLive === 'boolean') row.isLive = video.isLive;
        if (typeof video.isPlayable === 'boolean') row.isPlayable = video.isPlayable;
      });
    }""")
    page.add_init_script(f"""if(window===window.top) {{
      localStorage.setItem('turboworld.wallIds', JSON.stringify({json.dumps(ids)}));
      localStorage.setItem('turboworld.wallLayout', JSON.stringify('grid'));
    }}""")
    page.on("requestfailed",lambda req: failures.add(((urlparse(req.url).hostname or ""),safe_error(req.failure))))
    page.on("response",lambda res: failures.add(((urlparse(res.url).hostname or ""),str(res.status))) if res.status>=400 else None)
    page.goto(BASE, wait_until="domcontentloaded")
    expect(page.locator(".world-map")).to_be_visible(timeout=20000)
    dialog=extension(page,"Camera wall")
    tiles=dialog.locator(".tw-youtube-player")
    expect(tiles).to_have_count(16)
    expect(tiles.locator("iframe")).to_have_count(0)
    dialog.get_by_role("button", name="Fit grid", exact=True).click()
    assert_fitted(tiles)
    for index, key in enumerate(ids):
        tile = tiles.nth(index)
        expect(tile).to_have_attribute("data-camera-id", key)
        tile.get_by_role("button", name="Play stream", exact=True).click()
        iframe = tile.locator("iframe")
        expect(iframe).to_be_visible()
        iframe.scroll_into_view_if_needed()
        size = iframe.bounding_box()
        assert size["height"] >= 200 and size["width"] >= 200, (key, size)
        # Let the official API start while the requested player is in view.
        try:
            expect(tile).to_have_attribute("data-youtube-attempted","true", timeout=7500)
        except AssertionError:
            report.setdefault("slowHandshake", []).append(key)
    expect(tiles.locator("iframe")).to_have_count(16)
    report["layout"] = assert_fitted(tiles.locator("iframe"))
    report["attempted"] = dialog.locator('.tw-youtube-player[data-youtube-attempted=true]').count()
    page.locator(".tw-wall-toolbar").scroll_into_view_if_needed()
    expect(dialog.locator(".tw-wall-toolbar")).to_contain_text("16 / 16 sources")
    start = time.monotonic()
    previous = {}
    while time.monotonic()-start < 45:
        page.wait_for_timeout(1500)
        current = {}
        # Compare two complete passes separated by the same sampling gap.
        # A different video element after a reload needs a fresh baseline.
        for index, frame in enumerate(page.main_frame.child_frames):
            try:
                if urlparse(frame.url).hostname != "www.youtube-nocookie.com":
                    continue
                value = frame.evaluate("""() => {
                  const v = document.querySelector('video');
                  if(!v || !v.videoWidth || v.paused || v.seeking || v.ended || v.readyState < 2) return null;
                  const q=v.getVideoPlaybackQuality();
                  window.screenedVideos ??= new WeakMap();
                  if (!window.screenedVideos.has(v)) window.screenedVideos.set(v, performance.timeOrigin+performance.now());
                  return {time:v.currentTime,frames:q.totalVideoFrames-q.droppedVideoFrames,
                    width:v.videoWidth, element:window.screenedVideos.get(v)};
                }""")
                if not value: continue
                index = int(frame.frame_element().evaluate("el=>Array.from(document.querySelectorAll('.tw-youtube-player iframe')).indexOf(el)"))
                if not 0 <= index < len(ids): continue
                key = ids[index]
                current[key] = value
                if key not in previous or previous[key]["element"] != value["element"]:
                    samples[key] = {"first":value}
                first = samples[key]["first"]
                samples[key]["last"] = value
                if advanced(first, value) and key not in report["verified"]:
                    report["verified"].append(key)
            except Error:
                continue
        confirmed = tiles.evaluate_all("els => els.filter(e => e.dataset.liveConfirmed === 'true').map(e => e.dataset.cameraId)")
        moving = [key for key in current if key in previous and key in confirmed and
                  previous[key]["element"] == current[key]["element"] and advanced(previous[key], current[key])]
        if len(moving) > len(report["simultaneous"]):
            report.update(simultaneous=moving, commonWindow={"first":previous, "last":current})
        previous = current
        if len(moving) == 16 and len(report["verified"]) == 16: break
        if time.monotonic()-start > 23 and tiles.locator("[role=status]").filter(has_text="unavailable").count()==16:
            break
    report["elapsed"] = round(time.monotonic()-start,1)
    report["frames"] = samples
    metadata = page.evaluate("window.playerReports")
    report["playerMetadata"] = {key: metadata.get(str(index), {}) for index, key in enumerate(ids)}
    advertised = sum(row.get("isLive") is True and row.get("isPlayable") is True
                     for row in report["playerMetadata"].values())
    print(advertised, "players report a playable live broadcast in metadata", flush=True)
    report["labels"] = dict(zip(ids,tiles.locator("[role=status]").all_inner_texts(),strict=True))
    report["failures"] = sorted(failures)
    report["claimedLive"] = dialog.locator('.tw-youtube-player[data-live-confirmed=true]').count()
    report["summary"] = dialog.locator(".tw-wall-toolbar h3").inner_text()
    page.screenshot(path=out/"youtube-wall.png")
    print("16 external players,",len(report["verified"]),"with verified advancing video,",
          len(report["simultaneous"]),"live in a common window",report["summary"],flush=True)
    if not samples:
        expect(dialog.locator(".tw-wall-toolbar")).to_contain_text("0 playing · 0 live")
    if "16 unavailable" in report["summary"]:
        expect(dialog.get_by_role("button", name="Try direct cameras", exact=True)).to_be_in_viewport()
        expect(dialog.locator("video")).to_have_count(0)
        report["offeredDirectPreview"] = True
    page.keyboard.press("Escape")
    expect(dialog.get_by_role("button", name="Fit grid", exact=True)).to_be_focused()
    expect(tiles.locator("iframe")).to_have_count(16)
    page.keyboard.press("Escape")
    expect(tiles).to_have_count(0)
    assert not errors, sorted(set(errors))
    if len(report["verified"])!=16 or len(report["simultaneous"]) != 16 or report["claimedLive"] != 16:
        raise SystemExit("External YouTube playback incomplete, see youtube-wall.json for provider and transport results")


with sync_playwright() as p:
    engine = os.getenv("TW_ENGINE", "chromium")
    browser = launch(p, engine)
    report.update(engine=engine, version=browser.version)
    page=new_page(browser,1440,960,"atlas")
    page.on("pageerror",lambda exc: errors.append(safe_error(exc)))
    try:
        check()
    finally:
        (out/"youtube-wall.json").write_text(json.dumps(report,indent=2))
        browser.close()
