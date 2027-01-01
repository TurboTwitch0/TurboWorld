"""Exercise automatic HLS quality under decoder pressure with no provider traffic.

Both renditions contain real, locally encoded H.264 video. Feed the browser
quality API a controlled dropped-frame ratio. Require the actual compositor,
media clock and decoded resolution to progress independently of that signal.
"""
import json
import os
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory
import time
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from browser_helpers import BASE, OUTPUT, by_button, extension, launch, new_page

engine = os.getenv("TW_ENGINE", "chromium")
out = OUTPUT / ("camera-quality-" + engine)
out.mkdir(exist_ok=True, parents=True)
report = {"engine": engine, "errors": [], "requests": []}
headers = {"Cache-Control": "no-store", "Access-Control-Allow-Origin": "*"}
master = """#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=400000,RESOLUTION=320x180,CODECS="avc1.42c01e"
320.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=640x360,CODECS="avc1.42c01e"
640.m3u8
"""


def serve(route):
    url = urlsplit(route.request.url)
    if url.scheme in ("blob", "data") or (url.netloc == urlsplit(BASE).netloc and not url.path.startswith("/api/")):
        return route.continue_()
    if url.hostname != "quality.invalid":
        return route.abort()
    name = Path(url.path).name
    report["requests"].append(name)
    if name == "master.m3u8":
        body = master
    elif name in ("320.m3u8", "640.m3u8"):
        start = int((time.monotonic() - opened) // 2)
        body = f"#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:2\n#EXT-X-MEDIA-SEQUENCE:{start}\n"
        body += "".join(f"#EXTINF:2.000,\n{name[:3]}-{i}.ts\n" for i in range(start, start + 6))
    else:
        assert re.fullmatch(r"(320|640)-\d+\.ts", name)
        return route.fulfill(path=str(folder / name), headers=headers, content_type="video/mp2t")
    return route.fulfill(body=body, headers=headers, content_type="application/vnd.apple.mpegurl")


setup = """(() => {
  const url = "https://quality.invalid/master.m3u8";
  const camera = {id:"camera-custom-quality",kind:"cameras",source:"Your camera",
    title:"Controlled HLS pattern",description:"Local test only",lat:0,lon:0,url,
    details:{mode:"video",mediaType:"hls",streamUrl:url}};
  localStorage.setItem("turboworld.cameras",JSON.stringify([camera]));
  localStorage.setItem("turboworld.wallIds",JSON.stringify([camera.id]));
  localStorage.setItem("turboworld.wallLayout",'"grid"');
  const quality = HTMLVideoElement.prototype.getVideoPlaybackQuality;
  window.meter = {high:0, low:0, times:[], pressure:null, loads:0};
  HTMLVideoElement.prototype.getVideoPlaybackQuality = function() {
    const real = quality.call(this);
    const total = real.totalVideoFrames;
    return {totalVideoFrames:total, droppedVideoFrames:meter.pressure === null
      ? 0 : Math.max(0, Math.floor((total-meter.pressure)/2))};
  };
  document.addEventListener("loadstart",event=>{
    const v=event.target;
    if (!(v instanceof HTMLVideoElement)) return;
    meter.loads++;
    let last=-1;
    function tick(now, frame) {
      if (!v.isConnected) return;
      if (frame.mediaTime>last) {
        last=frame.mediaTime;
        if (meter.pressure===null && frame.width===640 && v.videoWidth===640 &&
            ++meter.high===12) {
          meter.pressure=quality.call(v).totalVideoFrames;
          meter.times.push([last, v.currentTime]);
        } else if (meter.pressure!==null && frame.width===320 && v.videoWidth===320 &&
            ++meter.low===12) {
          meter.times.push([last, v.currentTime]);
        }
      }
      v.requestVideoFrameCallback(tick);
    }
    v.requestVideoFrameCallback(tick);
  },true);
})();"""


def check(page):
    page.add_init_script(setup)
    page.route("**/*", serve)
    page.goto(BASE, wait_until="domcontentloaded")
    wall = extension(page, "Camera wall")
    player = wall.locator(".tw-camera-player")
    status = player.get_by_role("status")
    expect(status).to_have_text("Live HLS", timeout=45000)
    page.wait_for_function("meter.high >= 12", timeout=30000)
    page.wait_for_function("meter.low >= 12", timeout=45000)
    expect(status).to_have_text("Live HLS", timeout=10000)
    meter = page.evaluate("meter")
    before, after = meter["times"]
    assert after[0] > before[0] and after[1] > before[1], meter
    assert meter["loads"] == report["requests"].count("master.m3u8") == 1, report
    assert not report["errors"], report
    print("PASS one player switched 640 to 320 on sustained drops with decoded frames", engine, meter)


with TemporaryDirectory() as tmp, sync_playwright() as pw:
    folder = Path(tmp)
    for w in (320, 640):
        subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", f"testsrc2=size={w}x{w*9//16}:rate=12",
                        "-t", "180", "-an", "-pix_fmt", "yuv420p", "-c:v", "libx264", "-threads", "1",
                        "-preset", "ultrafast", "-level", "3.0", "-g", "24", "-sc_threshold", "0",
                        "-f", "hls", "-hls_time", "2", "-hls_list_size", "0", "-hls_segment_filename",
                        f"{w}-%d.ts", f"{w}.m3u8"], cwd=folder, check=True)
    browser = launch(pw, engine)
    page = new_page(browser, 960, 680, "atlas", report["errors"])
    opened = time.monotonic()
    try:
        check(page)
    finally:
        report["meter"] = page.evaluate("window.meter")
        (out / "report.json").write_text(json.dumps(report, indent=2))
        browser.close()
