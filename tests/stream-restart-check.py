"""Exercise a public station identity using only generated, local H.264 video.

A live playlist can close with EXT-X-ENDLIST as an encoder restarts. A VOD
playlist with the very same tag at startup must instead play to its end.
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
out = OUTPUT / ("stream-restart-" + engine)
out.mkdir(parents=True, exist_ok=True)
headers = {"Cache-Control": "no-store", "Access-Control-Allow-Origin": "*"}
report = {"engine": engine, "errors": []}
setup = """(() => {
  localStorage.setItem("turboworld.wallIds", JSON.stringify(["ismar-west"]));
  localStorage.setItem("turboworld.wallLayout", '"grid"');
  window.loads = [];
  document.addEventListener("loadstart", e => {
    const v = e.target;
    if (!(v instanceof HTMLVideoElement)) return;
    const state = {start:performance.now(), frames:0};
    loads.push(state);
    v.requestVideoFrameCallback(function frame(now, meta) {
      if (!v.isConnected || loads.at(-1) !== state) return;
      state.last = now;
      state.time = meta.mediaTime;
      state.frames++;
      v.requestVideoFrameCallback(frame);
    });
  },true);
})();"""


def check(mode):
    page = new_page(browser, 800, 640, "atlas", report["errors"], touch=False)
    masters, lists, segments = [], [], []
    log = report[mode] = {"masters": masters, "lists": lists, "segments": segments}
    close = False

    def intercept(route):
        u = urlsplit(route.request.url)
        if u.scheme == "blob" or (u.hostname == urlsplit(BASE).hostname and not u.path.startswith("/api/")):
            return route.continue_()
        if u.hostname != "garr.tv":
            return route.abort()
        name = u.path.rsplit("/", 1)[-1]
        now = time.monotonic()
        t = now - masters[0] if masters else 0
        if name == "master.m3u8":
            masters.append(now)
            body = "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=320x180\n0.m3u8\n"
        elif name == "0.m3u8":
            end = mode == "clip" or (close and len(masters) == 1)
            # Separate every post-restart segment from the earlier recording.
            first = (30 if len(masters) > 1 else 0) + int(t//2)
            lists.append([round(t, 3), first, end])
            body = f"#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:2\n#EXT-X-MEDIA-SEQUENCE:{first}\n"
            body += "".join(f"#EXTINF:2.000,\ns{i}.ts\n" for i in range(first, first+5))
            if end:
                body += "#EXT-X-ENDLIST\n"
        else:
            assert name.startswith("s") and name.endswith(".ts") and name[1:-3].isdigit()
            segments.append(int(name[1:-3]))
            return route.fulfill(path=str(pattern/name), content_type="video/mp2t", headers=headers)
        route.fulfill(body=body, content_type="application/vnd.apple.mpegurl", headers=headers)

    try:
        page.add_init_script(setup)
        page.route("**/*", intercept)
        page.goto(BASE, wait_until="domcontentloaded")
        wall = extension(page, "Camera wall")
        tile = wall.locator(".tw-camera-player")
        label = tile.get_by_role("status")
        video = tile.locator("video")
        expect(label).to_have_text("Recent clip" if mode == "clip" else "Live HLS", timeout=35000)
        page.wait_for_function("loads.length === 1 && loads[0].frames > 15")
        if mode == "clip":
            page.wait_for_function("document.querySelector('video').ended", timeout=20000)
            expect(tile).to_contain_text("Video ended.")
            expect(label).to_have_text("Paused")
            page.wait_for_timeout(4500)
            assert len(masters) == len(lists) == 1 and lists[0][2], log
        else:
            if mode == "pause":
                video.evaluate("v => v.pause()")
                expect(label).to_have_text("Paused")
            close = True
            until = time.monotonic() + 7
            while not lists[-1][2] and time.monotonic() < until:
                page.wait_for_timeout(100)
            assert lists[-1][2], log
            if mode == "pause":
                page.wait_for_timeout(12500)
                expect(label).to_have_text("Paused")
                assert len(masters) == 1 and video.evaluate("v => v.paused"), log
                video.evaluate("v => v.play()")
            page.wait_for_function("loads.length === 2 && loads[1].frames > 15", timeout=18500)
            expect(label).to_have_text("Live HLS", timeout=8000)
            a, b = page.evaluate("loads")
            assert len(masters) == 2 and min(segments) < 30 <= max(segments), log
            assert b["time"] > 0 and b["last"] > b["start"] and b["frames"] > 15
            if mode == "restart":
                # Trigger before the ordinary stalled-playback watchdog fires.
                assert b["start"] - a["last"] < 6500, (a, b)
            print("PASS", mode, "reopened once with new video", a, b)
        by_button(wall, "Close extensions").click()
        expect(video).to_have_count(0)
        counts = len(masters), len(lists), len(segments)
        page.wait_for_timeout(3000)
        assert counts == (len(masters), len(lists), len(segments)), log
        assert not report["errors"], report["errors"]
    finally:
        log["frames"] = page.evaluate("window.loads")
        page.close()


with TemporaryDirectory() as temp, sync_playwright() as pw:
    pattern = Path(temp)
    subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=12",
                    "-t", "150", "-an", "-pix_fmt", "yuv420p", "-c:v", "libx264", "-threads", "1",
                    "-preset", "ultrafast", "-g", "24", "-sc_threshold", "0", "-f", "hls", "-hls_time", "2",
                    "-hls_list_size", "0", "-hls_segment_filename", "s%d.ts", "live.m3u8"], cwd=temp, check=True)
    browser = launch(pw, engine)
    try:
        for case in ("restart", "pause", "clip"):
            check(case)
        print("PASS a closed live window recovers, a pause is respected and a finite clip stays ended")
    finally:
        (out/"report.json").write_text(json.dumps(report, indent=2))
        browser.close()
