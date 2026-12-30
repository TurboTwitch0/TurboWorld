"""Native WebKit interruption recovery with and without a same-site still.

Generate a moving H.264 test pattern locally. The intercepted camera and image
URLs are fixtures. No operator request or claim about public availability.
"""
from datetime import datetime, timezone
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import time
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from browser_helpers import BASE, OUTPUT, by_button, extension, launch, new_page

out = OUTPUT / "native-camera-recovery"
out.mkdir(parents=True, exist_ok=True)
camera = {
    "id": "caltrans-3-209", "source": "Caltrans", "kind": "cameras",
    "lat": 38, "lon": -121, "title": "Test junction", "description": "Test pattern",
    "details": {
        "mediaType": "hls", "region": "california", "mode": "video",
        "status": "available", "location": "Test area",
        "streamUrl": "https://wzmedia.dot.ca.gov/D3/test_209.stream/playlist.m3u8",
        "snapshotUrl": "https://cwwp2.dot.ca.gov/data/d3/cctv/image/test/209.jpg",
    },
}
headers = {"Access-Control-Allow-Origin": "*", "Cache-Control": "no-store"}
errors, requests, engines = [], [], []
trace = {"errors": errors, "requests": requests, "engines": engines}


def intercept(route):
    url = urlsplit(route.request.url)
    if url.path == "/api/feed" and "region=california" in url.query:
        return route.fulfill(json={
            "source": "Test pattern", "status": "live", "items": [camera],
            "updatedAt": datetime.now(timezone.utc).isoformat(),
        })
    if url.hostname == "cwwp2.dot.ca.gov":
        return route.fulfill(content_type="image/svg+xml", headers=headers, body=(
            '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="160">'
            '<rect width="320" height="160" fill="#10202a"/>'
            '<text x="72" y="82" fill="white">Controlled snapshot</text></svg>'))
    if url.hostname in {"wzmedia.dot.ca.gov", "garr.tv"}:
        name = url.path.rsplit("/", 1)[-1]
        elapsed = time.monotonic() - origin
        requests.append([round(elapsed, 2), name])
        if name == "master.m3u8":
            body = "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=640x360\n0.m3u8\n"
        elif name == "playlist.m3u8":
            body = "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=900000\nchunklist_a.m3u8\n"
        elif name in {"chunklist_a.m3u8", "0.m3u8"}:
            first = int(elapsed // 2)
            body = f"#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:2\n#EXT-X-MEDIA-SEQUENCE:{first}\n"
            body += "".join(f"#EXTINF:2.000,\ns{i}.ts\n" for i in range(first, first+6))
        else:
            assert name.startswith("s") and name.endswith(".ts") and name[1:-3].isdigit()
            return route.fulfill(path=str(pattern/name), content_type="video/mp2t", headers=headers)
        return route.fulfill(body=body, content_type="application/vnd.apple.mpegurl", headers=headers)
    if url.scheme == "blob" or (url.hostname == urlsplit(BASE).hostname and not url.path.startswith("/api/")):
        if "/assets/hls-" in url.path:
            engines.append(url.path)
        return route.continue_()
    return route.abort()


def check(page, ocean=False):
    camera_id = "ismar-west" if ocean else camera["id"]
    prefix = "ocean-" if ocean else ""
    host = "garr.tv" if ocean else "wzmedia.dot.ca.gov"
    page.add_init_script("""delete window.MediaSource; delete window.ManagedMediaSource;
      localStorage.setItem("turboworld.wallIds",'["CAMERA_ID"]');
      localStorage.setItem("turboworld.wallLayout",'"grid"');
      window.playbacks = [];
      document.addEventListener("loadstart", event => {
        const v = event.target;
        if (!(v instanceof HTMLVideoElement)) return;
        const count = {frames:0, start:performance.now()};
        playbacks.push(count);
        function frame(now, meta) {
          if (!v.isConnected || playbacks.at(-1)!==count) return;
          count.frames++;
          count.time = meta.mediaTime;
          v.requestVideoFrameCallback(frame);
        }
        v.requestVideoFrameCallback(frame);
      },true);
    """.replace("CAMERA_ID", camera_id))
    page.route("**/*", intercept)
    page.goto(BASE, wait_until="domcontentloaded")
    dialog = extension(page, "Camera wall")
    tile = dialog.locator(".tw-camera-player")
    video = tile.locator("video")
    label = tile.get_by_role("status")
    cancel = by_button(tile, "Cancel retry")
    if not ocean:
        by_button(tile, "Try video stream").click()

    def advancing():
        expect(label).to_have_text("Live HLS", timeout=35000)
        expect(tile).to_have_attribute("data-camera-id", camera_id)
        assert video.evaluate("(v, host) => v.currentSrc.startsWith('https://' + host + '/')", host)
        before = page.evaluate("playbacks.at(-1)")
        page.wait_for_function("""b => {
          const a = playbacks.at(-1);
          return a.start === b.start && a.frames > b.frames + 10 && a.time > (b.time || 0);
        }""", arg=before, timeout=15000)

    def interrupt():
        # Exhaust the immediate reconnect and alternate transport. Dispatch
        # only error events. Evidence of playback must come from WebKit.
        for _ in range(3):
            if not video.count():
                break
            loads = page.evaluate("playbacks.length")
            video.evaluate("v => v.dispatchEvent(new Event('error'))")
            page.wait_for_function("n => !document.querySelector('video') || playbacks.length > n",
                                   arg=loads, timeout=10000)
        if ocean:
            expect(label).to_have_text("Feed unavailable", timeout=12000)
            expect(tile.locator("img")).to_have_count(0)
            expect(tile).to_contain_text("Retry scheduled")
        else:
            expect(label).to_have_text("Snapshot", timeout=12000)
            expect(tile.locator("img")).to_be_visible()
        expect(cancel).to_be_visible()
        expect(tile).to_contain_text("Retrying after")
        expect(video).to_have_count(0)

    advancing()
    interrupt()
    page.screenshot(path=out/(prefix+"waiting.png"), scale="css")
    page.context.set_offline(True)
    page.wait_for_function("!navigator.onLine")
    page.wait_for_timeout(16000)
    expect(video).to_have_count(0)
    held = page.evaluate("playbacks.length")
    page.context.set_offline(False)
    page.wait_for_function("navigator.onLine")
    advancing()
    trace[prefix+"afterRecovery"] = page.evaluate("playbacks")
    assert len(trace[prefix+"afterRecovery"]) == held + 1
    page.screenshot(path=out/(prefix+"restored.png"), scale="css")
    interrupt()
    cancel.click()
    if ocean:
        expect(by_button(tile, "Retry feed")).to_be_visible()
        expect(tile).not_to_contain_text("Retry scheduled")
    else:
        expect(tile).to_contain_text("Snapshot selected")
    page.wait_for_timeout(1500)
    total = len(requests)
    page.wait_for_timeout(61000)
    expect(video).to_have_count(0)
    expect(label).to_have_text("Feed unavailable" if ocean else "Snapshot")
    assert len(requests) == total, "A cancelled retry still contacted the stream"
    assert not engines and not errors, trace
    print("PASS native WebKit decoded moving frames, waited offline, recovered and honoured cancellation", camera_id)


with TemporaryDirectory() as tmp, sync_playwright() as pw:
    pattern = Path(tmp)
    subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=12",
                    "-t", "180", "-an", "-pix_fmt", "yuv420p", "-c:v", "libx264", "-threads", "1",
                    "-preset", "ultrafast", "-g", "24", "-sc_threshold", "0", "-f", "hls", "-hls_time", "2",
                    "-hls_list_size", "0", "-hls_segment_filename", "s%d.ts", "live.m3u8"],
                   cwd=pattern, check=True)
    browser = launch(pw, "webkit")
    page = new_page(browser, 480, 850, "atlas", errors)
    origin = time.monotonic()
    try:
        check(page)
        page.close()
        page = new_page(browser, 480, 850, "atlas", errors)
        origin = time.monotonic()
        check(page, ocean=True)
    except Exception:
        page.screenshot(path=out/"failure.png", scale="css")
        raise
    finally:
        (out/"report.json").write_text(json.dumps(trace, indent=2))
        browser.close()
