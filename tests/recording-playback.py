"""Play one downloaded recording from a real local HTTP server in Chromium or WebKit.

Usage: recording-playback.py <file.webm|file.mp4> <chromium|webkit> [timeout-ms]
Prints one JSON result line. Exits nonzero when playback does not reach the end.
"""
import json
import sys
import tempfile
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from playwright.sync_api import sync_playwright
from browser_helpers import launch

PLAYBACK_PAGE = """<!doctype html><meta charset="utf-8"><video id="clip" controls muted playsinline preload="auto"></video>
<input id="file" type="file" hidden>
<script>
const video = document.getElementById('clip');
const clip = window.__clip = { state: 'loading', samples: [], error: null, frames: 0, width: 0, height: 0, endTime: 0, lastTime: 0 };
video.muted = true;
video.addEventListener('loadedmetadata', () => {
  clip.state = 'ready'; clip.duration = Number.isFinite(video.duration) ? video.duration : null;
  clip.width = video.videoWidth; clip.height = video.videoHeight;
});
video.addEventListener('error', () => {
  clip.state = 'error'; clip.error = video.error && { code: video.error.code, message: video.error.message };
});
video.addEventListener('ended', () => {
  clip.state = 'ended'; clip.endTime = video.currentTime;
  clip.frames = video.getVideoPlaybackQuality ? video.getVideoPlaybackQuality().totalVideoFrames : (video.webkitDecodedFrameCount || 0);
});
video.addEventListener('timeupdate', () => { clip.lastTime = video.currentTime; });
// A busy renderer can delay the first interval until halfway through a
// short clip. Observe actual playback start and the first presented frame
// independently, then keep sampling to prove that playback advances.
function sample() {
  if (!video.paused && !video.ended) clip.samples.push(video.currentTime);
}
video.addEventListener('playing', () => {
  clip.playingAt = video.currentTime;
  sample();
}, { once: true });
video.requestVideoFrameCallback?.((_, frame) => { clip.firstFrameTime = frame.mediaTime; });
setInterval(sample, 200);
video.src = '/clip' + location.hash.slice(1);
</script>"""


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def play(path, engine, timeout_ms):
    path = Path(path)
    suffix = path.suffix.lower()
    assert suffix in (".webm", ".mp4"), f"Unsupported recording type: {suffix}"
    with tempfile.TemporaryDirectory(prefix="tw-recording-play-") as folder:
        (Path(folder) / ("clip" + suffix)).write_bytes(path.read_bytes())
        (Path(folder) / "index.html").write_text(PLAYBACK_PAGE)
        server = ThreadingHTTPServer(("127.0.0.1", 0), partial(QuietHandler, directory=folder))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            with sync_playwright() as playwright:
                browser = launch(playwright, engine)
                try:
                    page = browser.new_page()
                    page.goto(f"http://127.0.0.1:{server.server_address[1]}/index.html#{suffix}", wait_until="domcontentloaded")
                    page.wait_for_function("window.__clip && window.__clip.state !== 'loading'", timeout=25000)
                    state = page.evaluate("() => window.__clip.state")
                    assert state == "ready", f"{engine} did not load {path.name}: {page.evaluate('() => window.__clip')}"
                    result = page.evaluate("""timeout => new Promise(resolve => {
                      const video = document.getElementById('clip');
                      const started = performance.now();
                      let finished = false;
                      const finish = () => {
                        if (finished) return;
                        finished = true;
                        resolve({ ...window.__clip, elapsedMs: performance.now() - started });
                      };
                      video.addEventListener('ended', finish);
                      video.addEventListener('error', finish);
                      setTimeout(finish, timeout);
                      video.play().catch(error => {
                        window.__clip.state = 'rejected'; window.__clip.error = String(error); finish();
                      });
                    })""", timeout_ms)
                    if result["state"] == "ended" and suffix == ".webm":
                        # Test seeking before playback in a fresh player. File input
                        # supports random access even on a server without byte ranges.
                        page.set_input_files("#file", path.resolve())
                        result["seek"] = page.evaluate("""target => new Promise((resolve, reject) => {
                          const video = document.createElement('video');
                          video.muted = true;
                          video.playsInline = true;
                          video.preload = 'auto';
                          document.body.append(video);
                          const url = URL.createObjectURL(document.querySelector('#file').files[0]);
                          const timer = setTimeout(() => reject(new Error('File seek timed out')), 15000);
                          video.onerror = () => reject(new Error(video.error?.message || 'File seek failed'));
                          video.onloadeddata = () => { video.currentTime = target; };
                          video.onseeked = () => {
                            clearTimeout(timer);
                            URL.revokeObjectURL(url);
                            resolve({target, actual:video.currentTime, readyState:video.readyState});
                          };
                          video.src = url;
                        })""", result["endTime"] / 2)
                finally:
                    browser.close()
        finally:
            server.shutdown()
            server.server_close()
    assert result["state"] == "ended", f"{engine} did not play {path.name} to the end: {result}"
    assert not result["error"], f"{engine} playback error for {path.name}: {result['error']}"
    assert result["width"] > 0 and result["height"] > 0, f"{engine} has no picture for {path.name}: {result}"
    assert result["endTime"] > 0.2, f"{engine} ended too early for {path.name}: {result}"
    if suffix == ".webm":
        duration = result["duration"]
        assert duration and abs(duration - result["endTime"]) < 0.25, (
            f"{engine} incorrect initial duration for {path.name}: {duration} vs {result['endTime']}")
        seek = result["seek"]
        assert seek["readyState"] >= 2 and abs(seek["target"] - seek["actual"]) < 0.15, (
            f"{engine} did not seek to the middle of {path.name}: {seek}")
    samples = result["samples"]
    if result["endTime"] > 1.2:
        start_limit = min(1.5, result["endTime"] / 2)
        assert 0 <= result["playingAt"] < start_limit, f"{engine} late playback start: {result}"
        if "firstFrameTime" in result:
            assert 0 <= result["firstFrameTime"] < start_limit, f"{engine} late first picture: {result}"
        assert samples and samples[0] < start_limit and max(samples) > samples[0], (
            f"{engine} did not start {path.name} at the beginning: {samples[:8]}")
        # WebKit can lag currentTime on variable-frame-rate WebM. Wall-clock
        # duration proves the whole file played instead of being skipped.
        assert result["elapsedMs"] >= result["endTime"] * 1000 * 0.5, (
            f"{engine} skipped through {path.name}: {result['elapsedMs']}ms for {result['endTime']}s")
        assert result["elapsedMs"] <= result["endTime"] * 1000 * 2 + 8000, (
            f"{engine} stalled on {path.name}: {result['elapsedMs']}ms for {result['endTime']}s")
    if engine == "chromium":
        assert result["frames"] > 0, f"{engine} decoded no frames for {path.name}: {result}"
    return {"ok": True, "engine": engine, "file": path.name, **result}


if __name__ == "__main__":
    path, engine = sys.argv[1], sys.argv[2]
    timeout_ms = int(sys.argv[3]) if len(sys.argv) > 3 else 45000
    try:
        print(json.dumps(play(path, engine, timeout_ms), allow_nan=False), flush=True)
    except Exception as error:
        print(json.dumps({"ok": False, "engine": engine, "error": str(error)}), flush=True)
        raise
