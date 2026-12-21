"""Shared Playwright entry points for the production preview and WebKit runs."""
import os
from shutil import which
from pathlib import Path
from playwright.sync_api import expect

# With no system browser specified, allow Playwright's own Chromium build.
CHROMIUM = os.getenv("TURBOWORLD_CHROMIUM_EXECUTABLE") or which("chromium") or which("chromium-browser")
BASE = os.getenv("TURBOWORLD_TEST_URL", "http://127.0.0.1:4173").rstrip("/")
OUTPUT = Path(os.getenv("TURBOWORLD_TEST_OUTPUT", "playwright-results"))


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
