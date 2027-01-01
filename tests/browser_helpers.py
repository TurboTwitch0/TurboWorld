"""Shared Playwright entry points for the production preview and WebKit runs."""
import json
import os
import subprocess
import sys
from pathlib import Path
from shutil import which

from playwright.sync_api import expect

# With no system browser specified, allow Playwright's own Chromium build.
CHROMIUM = os.getenv("TURBOWORLD_CHROMIUM_EXECUTABLE") or which("chromium") or which("chromium-browser")
BASE = os.getenv("TURBOWORLD_TEST_URL", "http://127.0.0.1:4173").rstrip("/")
OUTPUT = Path(os.getenv("TURBOWORLD_TEST_OUTPUT", "playwright-results"))


def wpe_options(playwright, directory):
    """Use the installed Playwright WPE binary with extra distro libraries.

    The stock Linux bundle wrapper resets LD_LIBRARY_PATH. Keep the bundle's
    libraries first and scope any additional paths to this browser process.
    """
    libs = Path(directory).expanduser().resolve()
    bundle = Path(playwright.webkit.executable_path).parent / "minibrowser-wpe"
    executable = bundle / "bin" / "MiniBrowser"
    if not sys.platform.startswith("linux") or not executable.is_file():
        raise RuntimeError("TURBOWORLD_WEBKIT_LIB_DIR needs Playwright's Linux WPE bundle.")
    if not libs.is_dir():
        raise RuntimeError("TURBOWORLD_WEBKIT_LIB_DIR must point to the extracted library directory.")

    def paths(*parts):
        return os.pathsep.join(str(part) for part in parts if part)

    env = {
        **os.environ,
        "WEBKIT_EXEC_PATH": str(bundle / "bin"),
        "WEBKIT_INJECTED_BUNDLE_PATH": str(bundle / "lib"),
        "WEBKIT_INSPECTOR_RESOURCES_PATH": str(bundle / "share"),
        "LD_LIBRARY_PATH": paths(bundle / "lib", bundle / "sys/lib", libs, os.getenv("LD_LIBRARY_PATH")),
    }
    plugins = libs / "gstreamer-1.0"
    if plugins.is_dir():
        env["GST_PLUGIN_PATH"] = paths(plugins, os.getenv("GST_PLUGIN_PATH"))
    return {"executable_path": str(executable), "env": env}


def launch(playwright, engine="chromium"):
    options = {"headless": True}
    if os.environ.get("HTTPS_PROXY"):
        options["proxy"] = {"server": os.environ["HTTPS_PROXY"], "bypass": "localhost,127.0.0.1,terminal.local"}
    if engine == "chromium":
        options.update(executable_path=CHROMIUM,
                       args=["--no-sandbox", "--enable-unsafe-swiftshader",
                             "--host-resolver-rules=MAP terminal.local 127.0.0.1"])
        if os.getenv("TURBOWORLD_CHROMIUM_GL") == "mesa":
            options["env"] = {**os.environ, "LIBGL_ALWAYS_SOFTWARE": "1", "EGL_PLATFORM": "surfaceless"}
            options["args"].extend(["--ignore-gpu-blocklist", "--use-gl=angle", "--use-angle=gl-egl"])
    elif os.environ.get("TURBOWORLD_WEBKIT_EXECUTABLE"):
        options["executable_path"] = os.environ["TURBOWORLD_WEBKIT_EXECUTABLE"]
    elif os.environ.get("TURBOWORLD_WEBKIT_LIB_DIR"):
        options.update(wpe_options(playwright, os.environ["TURBOWORLD_WEBKIT_LIB_DIR"]))
    return getattr(playwright, engine).launch(**options)


def new_page(browser, width=1440, height=1000, mode="3d", errors=None, dpr=1, touch=None):
    if touch is None:
        touch = width <= 900
    page = browser.new_page(viewport={"width": width, "height": height}, accept_downloads=True,
                            device_scale_factor=dpr, is_mobile=touch, has_touch=touch)
    page.set_default_timeout(20000)
    if errors is not None:
        page.on("pageerror", lambda exc: errors.append(str(exc)))
    if mode == "atlas":
        page.add_init_script("""if (window === window.top && !localStorage.getItem("turboworld.viewMode")) {
          localStorage.setItem("turboworld.viewMode", JSON.stringify("atlas"));
        }""")
    return page


def mark_playback_runs(page):
    # Comparing two different loads can make a stalled camera appear to
    # advance if both use MSE. Identify loads by document and sequence number.
    page.add_init_script("""(() => {
      let generation = 0;
      const runs = new WeakMap();
      const mark = video => runs.set(video, performance.timeOrigin + '/' + ++generation);
      window.playbackRun = video => {
        if (!runs.has(video)) mark(video);
        return runs.get(video);
      };
      document.addEventListener('loadstart', e => {
        if (e.target instanceof HTMLVideoElement) mark(e.target);
      }, true);
    })()""")


def tools(page, name):
    nav = page.get_by_role("navigation", name="TurboWorld sections")
    nav.get_by_role("button", name="Tools", exact=True).click()
    page.get_by_role("navigation", name="All TurboWorld tools").get_by_role(
        "button", name=name, exact=True).click()


def extension(page, name):
    tools(page, "History, geofences & exports")
    dialog = page.get_by_role("dialog", name="TurboWorld extensions")
    expect(dialog).to_be_visible()
    if name != "Extensions":
        workspace_tab(dialog, name)
    return dialog


def workspace_tab(dialog, name):
    compact = dialog.get_by_role("combobox", name="Workspace tools")
    if compact.is_visible():
        compact.select_option(label=name)
    else:
        nav = dialog.get_by_role("navigation", name="Workspace tools")
        by_button(nav, name).click()


def by_button(root, name):
    return root.get_by_role("button", name=name, exact=True)


def assert_video_advances(video, min_frames=12, timeout=35000):
    expect(video).to_be_visible(timeout=timeout)
    video.evaluate("""(video, {min, timeout}) => new Promise((resolve, reject) => {
      const displayed = () => {
        const q = video.getVideoPlaybackQuality();
        return q.totalVideoFrames - (q.droppedVideoFrames || 0);
      };
      const frames = displayed();
      let current = video.currentTime;
      const start = performance.now();
      function sample() {
        const count = displayed();
        if (!video.paused && video.videoWidth && count > frames + min && video.currentTime > current + 0.4) {
          resolve([count,video.currentTime]);
        } else if (video.error || !video.isConnected || performance.now()-start > timeout) {
          reject(Error('Video did not advance. Frames ' + frames + ' → ' + count + ', t ' + current + ' → ' + video.currentTime));
        } else setTimeout(sample,150);
      }
      sample();
    })""", {"min":min_frames,"timeout":timeout})


def stop_and_check_export(page, stop, *, globe=False):
    """Hold the first WebM read to check locks, then return the original file bytes."""
    if not page.evaluate("MediaRecorder.isTypeSupported('video/webm;codecs=vp8')"):
        stop.click()  # Native MP4 needs no WebM preparation.
        return
    page.evaluate("""() => {
      const slice = Blob.prototype.slice;
      const gate = window.exportGate = { restore: () => { Blob.prototype.slice = slice } };
      Blob.prototype.slice = function(...args) {
        const part = slice.apply(this, args);
        if (this.type.startsWith('video/webm') && args[0] === 0) {
          gate.restore();
          part.arrayBuffer = async () => {
            await new Promise(resolve => { gate.release = resolve });
            return Blob.prototype.arrayBuffer.call(part);
          };
        }
        return part;
      };
    }""")
    try:
        stop.click()
        page.wait_for_function("!!window.exportGate.release", timeout=12000)
        expect(page.get_by_text("Preparing clip…", exact=True)).to_be_disabled()
        expect(page.locator(".tw-camera-rec-badge")).to_have_count(0)
        expect(page.get_by_text("Capture stopped.", exact=False)).to_be_visible()
        if globe:
            expect(by_button(page, "Atlas & tools")).to_be_disabled()
        print("PASS Recording controls stay locked during WebM preparation", flush=True)
    finally:
        page.evaluate("() => { exportGate.restore(); exportGate.release?.(); delete window.exportGate }")


def probe_recording(path):
    """Read stream metadata and packet timestamps from a downloaded recording."""
    if not which("ffprobe"):
        return None
    def probe(args):
        output = subprocess.check_output(["ffprobe", "-v", "error", *args, "-of", "json", str(path)], text=True)
        return json.loads(output)
    description = probe(["-show_streams", "-show_format"])
    streams = description["streams"]
    video = next((stream for stream in streams if stream["codec_type"] == "video"), None)
    audio = next((stream for stream in streams if stream["codec_type"] == "audio"), None)
    def packets(selector):
        rows = probe(["-select_streams", selector, "-show_entries", "packet=pts_time"]).get("packets", [])
        return [float(row["pts_time"]) for row in rows if row.get("pts_time") not in (None, "N/A")]
    video_pts = packets("v:0") if video else []
    audio_pts = packets("a:0") if audio else []
    return {
        "video": video,
        "audio": audio,
        "videoPts": video_pts,
        "audioPts": audio_pts,
        "alphaMode": (video or {}).get("tags", {}).get("alpha_mode"),
        "duration": float(description["format"].get("duration", 0)),
        "videoDuration": video_pts[-1] if video_pts else None,
        "audioDuration": audio_pts[-1] if audio_pts else None,
        "videoFrames": len(video_pts),
        "audioPackets": len(audio_pts),
    }


def assert_recording_compatible(path, label="recording"):
    """Assert a downloaded WebM has correct alpha metadata and aligned timestamps."""
    info = probe_recording(path)
    if info is None:
        print("SKIP recording metadata checks: ffprobe is not installed", flush=True)
        return None
    video = info["video"]
    assert video, f"{label}: no video stream"
    if video["codec_name"] in ("vp8", "vp9"):
        assert info["alphaMode"] in (None, "0"), f"{label}: false alpha metadata alpha_mode={info['alphaMode']}"
    times = info["videoPts"]
    assert times, f"{label}: no video packets"
    if Path(path).suffix.lower() == ".webm" and video["codec_name"] in ("vp8", "vp9"):
        assert 0 < info["duration"] - times[-1] < 0.25, (
            f"{label}: invalid container duration {info['duration']} for last frame {times[-1]}")
    # Repeated video timestamps make some players jump or stall. They must move forward.
    duplicates = [index for index in range(1, len(times)) if times[index] <= times[index - 1]]
    assert not duplicates, f"{label}: duplicate or out-of-order video timestamps at packets {duplicates[:5]}"
    if info["audioPts"]:
        assert info["audioPts"][-1] <= times[-1] + 0.05, (
            f"{label}: audio continues to {info['audioPts'][-1]}s after the last video frame at {times[-1]}s")
    return info


def play_downloaded_clip(path, engine="chromium", timeout_ms=45000):
    """Play a downloaded clip in a fresh process and browser from a real HTTP server.

    A subprocess is used because the test scripts already run inside Playwright's
    sync event loop, which cannot be nested in the same thread.
    """
    path = Path(path)
    script = str(Path(__file__).with_name("recording-playback.py"))
    completed = subprocess.run([sys.executable, script, str(path), engine, str(timeout_ms)],
                               capture_output=True, text=True, check=False)
    try:
        result = json.loads(completed.stdout.strip().splitlines()[-1])
    except (ValueError, IndexError):
        result = None
    assert completed.returncode == 0 and result and result.get("ok"), (
        f"{engine}: {path.name} playback check failed: {result or completed.stderr[-1200:]}")
    return result


def playback_summary(played):
    duration = played["duration"]
    return {"endTime": round(played["endTime"], 3),
            "duration": round(duration, 3) if duration is not None else None,
            "playingAt": played.get("playingAt"), "firstFrameTime": played.get("firstFrameTime"),
            "seek": played.get("seek"), "frames": played["frames"], "samples": len(played["samples"])}


def wait_for_globe(page, timeout=90000, stable_ms=800):
    """A camera jump can precede the next queue of requests by a frame."""
    page.evaluate("delete window.twGlobeReadyAt")
    page.wait_for_function("""duration => {
      const data = document.querySelector(".immersive-globe")?.dataset;
      if (!data || !(Number(data.renderCount)>2 && data.basemap==="ready" &&
             data.tilesLoaded==="true" && data.bufferWidth>0)) {
        delete window.twGlobeReadyAt;
        return false;
      }
      window.twGlobeReadyAt ??= performance.now();
      return performance.now()-window.twGlobeReadyAt>=duration;
    }""", arg=stable_ms, timeout=timeout)
    expect(page.locator(".cinema-error, .cesium-widget-errorPanel")).to_have_count(0)


class AtlasTiles:
    """Wait until current basemap requests settle, independent of live feed refreshes."""
    def __init__(self, page):
        self.page = page
        self.active = set()
        self.requested = 0
        self.failures = []
        self.completed = 0
        self.current_completed = 0
        page.on("framenavigated", self.navigated)
        page.on("request", self.start)
        page.on("requestfinished", self.end)
        page.on("requestfailed", self.end)
        page.on("response", self.response)

    def navigated(self, frame):
        # Chromium can discard pending fetches when a previous document goes
        # away without firing requestfailed. Keep earlier HTTP errors recorded.
        if frame == self.page.main_frame:
            self.active.clear()
            self.current_completed = 0

    @staticmethod
    def tile(url):
        return "arcgisonline.com/ArcGIS/rest/services/" in url and "/MapServer/tile/" in url

    def start(self, request):
        if self.tile(request.url):
            self.active.add(request)
            self.requested += 1

    def end(self, request):
        self.active.discard(request)

    def response(self, response):
        if self.tile(response.url):
            if response.status >= 400:
                self.failures.append((response.url, response.status))
            elif response.ok:
                self.completed += 1
                if response.request in self.active:
                    self.current_completed += 1

    def wait(self, timeout=45000):
        for _ in range(timeout // 250):
            count = self.requested
            self.page.wait_for_timeout(250)
            if self.current_completed and not self.active and count == self.requested:
                self.page.wait_for_timeout(350)
                if not self.active and count == self.requested:
                    return
        raise AssertionError(f"Map tiles did not settle: {len(self.active)} pending of {self.requested}, "
                             f"{self.completed} successful, {self.failures[:5]}")
