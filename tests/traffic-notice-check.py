"""A moving outage notice must not count as a live traffic view.

Only local geometric test patterns reach the player. No operator frames are
recorded or used in these fixtures.
"""
import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import time
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from browser_helpers import BASE, OUTPUT, by_button, extension, launch, new_page

engine = os.getenv("TW_ENGINE", "chromium")
out = OUTPUT / ("traffic-notice-" + engine)
out.mkdir(parents=True, exist_ok=True)
station = "mdsha-0f019fd7443a0032004606363d235daa"
headers = {"Cache-Control": "no-store", "Access-Control-Allow-Origin": "*"}
errors = []
# Moving geometric patches approximate the colour distribution without
# including the provider's logo, text or footage.
notice = ("color=c=white:size=352x240:rate=12,"
          "drawbox=x=10:y=63:w=142:h=56:color=blue:t=fill,"
          "drawbox=x=165:y=73:w=117:h=48:color=0xeb7408:t=fill,"
          "drawbox=x=21:y=160:w=257:h=10:color=black:t=fill,scroll=h=0.01")


def generate(folder, pattern, key):
    subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", pattern,
                    "-t", "90", "-an", "-pix_fmt", "yuv420p", "-c:v", "libx264", "-threads", "1",
                    "-preset", "ultrafast", "-g", "24", "-sc_threshold", "0", "-f", "hls", "-hls_time", "2",
                    "-hls_list_size", "0", "-hls_segment_filename", key+"%d.ts", key+".m3u8"],
                   cwd=folder, check=True)


def check(browser, folder):
    phase = "notice"
    lost_at = None
    start = time.monotonic()
    requests = []
    page = new_page(browser, 390, 844, "atlas", errors)

    def intercept(route):
        url = urlsplit(route.request.url)
        if url.scheme == "blob" or (url.hostname == urlsplit(BASE).hostname and not url.path.startswith("/api/")):
            return route.continue_()
        if not (url.hostname or "").endswith(".sha.maryland.gov"):
            return route.abort()
        assert url.path.startswith("/rtplive/" + station[6:] + "/")
        name = url.path.rsplit("/", 1)[-1]
        requests.append(name)
        if name == "playlist.m3u8":
            first = int((time.monotonic() - start) / 2)
            body = f"#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:2\n#EXT-X-MEDIA-SEQUENCE:{first}\n"
            for index in range(first, first + 6):
                key = "notice" if lost_at is not None and index >= lost_at else phase
                body += f"#EXTINF:2.000,\n{key}{index}.ts\n"
            return route.fulfill(body=body, content_type="application/vnd.apple.mpegurl", headers=headers)
        assert name.endswith(".ts") and name[:-3].removeprefix("notice").removeprefix("clear").isdigit()
        return route.fulfill(path=str(folder / name), content_type="video/mp2t", headers=headers)

    try:
        page.add_init_script(f"localStorage.setItem('turboworld.wallIds', JSON.stringify(['{station}']))")
        page.route("**/*", intercept)
        page.goto(BASE, wait_until="domcontentloaded")
        page.evaluate("""() => {
          window.labels = [];
          new MutationObserver(() => {
            const label = document.querySelector('.tw-camera-player [role="status"]')?.textContent;
            if (label && labels.at(-1) !== label) labels.push(label);
          }).observe(document.body, {subtree:true, childList:true, characterData:true});
        }""")
        start = time.monotonic()
        wall = extension(page, "Camera wall")
        tile = wall.locator(".tw-camera-player")
        status = tile.get_by_role("status")
        expect(status).to_have_text("Feed unavailable", timeout=30000)
        expect(tile).to_contain_text("Maryland CHART reports no video")
        expect(tile.locator("video")).to_have_count(0)
        assert "Live HLS" not in page.evaluate("labels")
        page.screenshot(path=out/"notice.png")
        expect(tile.locator(".tw-camera-record-start")).to_have_count(0)
        before = len(requests)
        assert any(k.endswith(".ts") for k in requests)
        page.wait_for_timeout(2500)
        assert len(requests) == before, requests
        phase = "clear"
        start = time.monotonic()
        by_button(tile, "Retry feed").click()
        expect(status).to_have_text("Live HLS", timeout=30000)
        video = tile.locator("video")
        frames = "el => [el.currentTime, el.getVideoPlaybackQuality().totalVideoFrames]"
        first = video.evaluate(frames)
        page.wait_for_timeout(2600)
        last = video.evaluate(frames)
        assert last[0] > first[0] + 1 and last[1] > first[1] + 5, (first, last)
        expect(status).to_have_text("Live HLS")
        expect(tile.locator(".tw-camera-record-start")).to_have_count(0)
        # A working camera can go down without the encoder stopping.
        # Preserve sequence numbers, timestamps and all published segments.
        lost_at = int((time.monotonic() - start) / 2) + 6
        expect(status).to_have_text("Feed unavailable", timeout=35000)
        expect(tile).to_contain_text("Maryland CHART reports no video")
        expect(tile.locator("video")).to_have_count(0)
        assert not errors, errors
        print("PASS moving notice rejected at startup and mid-stream, requests stopped and retry worked", engine)
    finally:
        (out/"report.json").write_text(json.dumps({"errors": errors, "requests": requests,
                                                     "labels": page.evaluate("window.labels"), "lostAt": lost_at}))
        page.close()


with TemporaryDirectory() as tmp, sync_playwright() as pw:
    generate(tmp, notice, "notice")
    generate(tmp, "testsrc2=size=352x240:rate=12", "clear")
    browser = launch(pw, engine)
    try:
        check(browser, Path(tmp))
    finally:
        browser.close()
