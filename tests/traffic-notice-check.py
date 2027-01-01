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


def generate(folder, pattern, key, seconds=2):
    subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", pattern,
                    "-t", "90", "-an", "-pix_fmt", "yuv420p", "-c:v", "libx264", "-threads", "1",
                    "-preset", "ultrafast", "-g", str(12*seconds), "-sc_threshold", "0", "-f", "hls",
                    "-hls_time", str(seconds),
                    "-hls_list_size", "0", "-hls_segment_filename", key+"%d.ts", key+".m3u8"],
                   cwd=folder, check=True)


def check(browser, folder, padded=False, missing=False):
    phase = "window" if padded else "notice"
    windows = []
    lost_at = None
    start = time.monotonic()
    requests = []
    page = new_page(browser, 390, 844, "atlas", errors)
    page.add_init_script("""(() => {
      const audit = window.trafficCheck = {
        supported: ["Worker", "OffscreenCanvas", "VideoFrame"].every(k => typeof window[k] === "function"),
        opened: 0, closed: 0, notices: 0, clear: 0, other: 0
      };
      if (!audit.supported) return;
      window.Worker = new Proxy(Worker, { construct(ctor, args) {
        const thread = Reflect.construct(ctor, args);
        if (String(args[0]).includes("chartSampler.worker")) {
          audit.opened++;
          thread.addEventListener("message", ({data: {result}}) => {
            if (result === true) audit.notices++;
            else if (result === false) audit.clear++;
            else audit.other++;
          });
          const finish = thread.terminate.bind(thread);
          thread.terminate = () => { audit.closed++; finish(); };
        }
        return thread;
      }});
    })()""")

    if missing:
        # Exercise the fallback where drawImage succeeds but copies no
        # pixels. An advancing encoder is still sending the outage card.
        page.add_init_script("""(() => {
          Object.defineProperty(window, "VideoFrame", {value: undefined, configurable: true});
          const draw = CanvasRenderingContext2D.prototype.drawImage;
          window.trafficCopies = {missed:0, drawn:0};
          CanvasRenderingContext2D.prototype.drawImage = function (source, ...rest) {
            if (source instanceof HTMLVideoElement && this.canvas.width===64 && this.canvas.height===40) {
              if (trafficCopies.missed<2) { trafficCopies.missed++; return; }
              trafficCopies.drawn++;
            }
            return draw.call(this, source, ...rest);
          };
        })()""")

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
            # CHART also publishes three five-second segments with a
            # seven-second target. The oldest one expires during startup.
            seconds, count, target = (5, 3, 7) if padded else (2, 6, 2)
            first = int((time.monotonic() - start) / seconds)
            windows.append(first)
            body = f"#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:{target}\n#EXT-X-MEDIA-SEQUENCE:{first}\n"
            for index in range(first, first + count):
                key = "notice" if lost_at is not None and index >= lost_at else phase
                body += f"#EXTINF:{seconds}.000,\n{key}{index}.ts\n"
            return route.fulfill(body=body, content_type="application/vnd.apple.mpegurl", headers=headers)
        assert name.endswith(".ts") and name[:-3].removeprefix("notice").removeprefix("clear").removeprefix("window").isdigit()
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
        if padded:
            expect(status).to_have_text("Live HLS", timeout=30000)
            video = tile.locator("video")
            motion = "v=>[v.currentTime, v.getVideoPlaybackQuality().totalVideoFrames]"
            before = video.evaluate(motion)
            page.wait_for_timeout(11400)
            after = video.evaluate(motion)
            assert after[0] > before[0] + 9 and after[1] > before[1] + 90, (before, after)
            assert windows[-1] >= windows[0] + 2, windows
            initial = next(name for name in requests if name.endswith(".ts"))
            assert initial == f"window{windows[0]+1}.ts", (initial, windows, page.evaluate("labels"))
            labels = page.evaluate("labels")
            assert labels[labels.index("Live HLS"):] == ["Live HLS"], labels
            assert not errors, errors
            print("PASS padded target, uninterrupted live frames across two moving windows", engine)
            return
        expect(status).to_have_text("Feed unavailable", timeout=30000)
        expect(tile).to_contain_text("Maryland CHART reports no video")
        expect(tile.locator("video")).to_have_count(0)
        assert "Live HLS" not in page.evaluate("labels"), page.evaluate("labels")
        if missing:
            copies = page.evaluate("trafficCopies")
            assert copies["missed"] == 2 and copies["drawn"] >= 2, copies
            assert not errors, errors
            print("PASS two empty reads never promoted a moving outage notice to Live", engine, copies)
            return
        page.screenshot(path=out/"notice.png")
        # Outage frames from a working encoder are not a loaded traffic view.
        copy = tile.inner_text()
        assert copy.count("Feed unavailable") == 1, copy
        assert "Loaded here" not in copy and "Playback can lag" not in copy, copy
        expect(tile.locator(".tw-camera-record-start")).to_have_count(0)
        before = len(requests)
        assert any(k.endswith(".ts") for k in requests)
        page.wait_for_timeout(2500)
        assert len(requests) == before, requests
        sample = page.evaluate("window.trafficCheck")
        if sample["supported"]:
            assert sample["opened"] > 0 and sample["opened"] == sample["closed"], sample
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
        expect(tile).to_contain_text("Loaded here")
        expect(tile).to_contain_text("Playback can lag")
        expect(tile.locator(".tw-camera-record-start")).to_have_count(0)
        # A working camera can go down without the encoder stopping.
        # Preserve sequence numbers, timestamps and all published segments.
        lost_at = int((time.monotonic() - start) / 2) + 6
        expect(status).to_have_text("Feed unavailable", timeout=35000)
        expect(tile).to_contain_text("Maryland CHART reports no video")
        expect(tile.locator("video")).to_have_count(0)
        assert not errors, errors
        sample = page.evaluate("window.trafficCheck")
        print("Traffic inspections", engine, sample)
        if sample["supported"]:
            assert sample["opened"] >= 2 and sample["opened"] == sample["closed"], sample
            if engine == "chromium":
                assert sample["clear"] >= 2 and sample["notices"] >= 4 and sample["other"] == 0, sample
        print("PASS moving notice rejected at startup and mid-stream, requests stopped and retry worked", engine)
    finally:
        path = out / ("missing.json" if missing else "padded.json" if padded else "report.json")
        path.write_text(json.dumps({"errors": errors, "requests": requests, "windows": windows,
                                    "traffic": page.evaluate("window.trafficCheck"),
                                    "labels": page.evaluate("window.labels"), "lostAt": lost_at}))
        page.close()


with TemporaryDirectory() as tmp, sync_playwright() as pw:
    generate(tmp, notice, "notice")
    generate(tmp, "testsrc2=size=352x240:rate=12", "clear")
    browser = launch(pw, engine)
    try:
        check(browser, Path(tmp))
        check(browser, Path(tmp), missing=True)
        generate(tmp, "testsrc2=size=352x240:rate=12", "window", 5)
        check(browser, Path(tmp), padded=True)
    finally:
        browser.close()
