"""Optional provider diagnostic. Try the wall's original YouTube embeds one at a time."""
import json
import os
import re
import time
from collections import Counter
from urllib.parse import urlsplit

from playwright.sync_api import Error, expect, sync_playwright

from browser_helpers import BASE, OUTPUT, by_button, extension, launch, new_page
from wall_helpers import youtube_ids

ids = youtube_ids()
out = OUTPUT / "individual-youtube"
out.mkdir(parents=True, exist_ok=True)
engine = os.getenv("TW_ENGINE", "chromium")
rows = {}
errors = []
media = Counter()


def observe(request, status=None):
    # Do not retain signed URLs, paths, client addresses or CDN hostnames.
    host = urlsplit(request.url).hostname or ""
    if host == "googlevideo.com" or host.endswith(".googlevideo.com"):
        code = re.search(r"net::(ERR_[A-Z0-9_]+)", request.failure or "") if status is None else None
        media[str(status) if status is not None else code.group(1) if code else "failed"] += 1


# Keep only provider error numbers. Do not store signed media URLs.
init = """ids => {
  if (window !== window.top) return;
  localStorage.setItem("turboworld.wallIds", JSON.stringify(ids));
  localStorage.setItem("turboworld.wallLayout", JSON.stringify("grid"));
  window.reportCode = null;
  addEventListener("message", e => {
    if (e.origin !== "https://www.youtube-nocookie.com" ||
        e.source !== document.querySelector(".tw-youtube-player iframe")?.contentWindow) return;
    try {
      const data = typeof e.data === "string" ? JSON.parse(e.data) : e.data;
      if (data?.event === "onError" && Number.isInteger(data.info)) window.reportCode = data.info;
    } catch {}
  });
}"""
sample = """() => {
  const v = document.querySelector("video");
  if (!v || !v.videoWidth || v.paused || v.ended || v.seeking || v.readyState < 2) return null;
  const q = v.getVideoPlaybackQuality();
  window.checkedElements ??= new WeakMap();
  if (!window.checkedElements.has(v)) window.checkedElements.set(v,performance.timeOrigin+performance.now());
  return {time: v.currentTime, frames: q.totalVideoFrames - q.droppedVideoFrames, width: v.videoWidth,
          element:window.checkedElements.get(v)};
}"""


def measure(page, dialog, key, result):
    tile = dialog.locator(f'.tw-youtube-player[data-camera-id="{key}"]')
    expect(dialog.locator("iframe")).to_have_count(0)
    page.evaluate("window.reportCode = null")
    by_button(tile, "Play stream").click()
    frame = tile.locator("iframe")
    expect(frame).to_be_visible()
    expect(dialog.locator("iframe")).to_have_count(1)
    frame.scroll_into_view_if_needed()
    size = frame.bounding_box()
    assert min(size["height"], size["width"]) >= 200
    first = None
    start = time.monotonic()
    while time.monotonic() - start < 28:
        page.wait_for_timeout(600)
        status = tile.evaluate("""el => ({
          attempted: el.dataset.youtubeAttempted === "true",
          label: el.querySelector('[role="status"]').textContent,
          live: el.dataset.liveConfirmed === "true",
          playerError: window.reportCode
        })""")
        result.update(status)
        if status["playerError"]:
            break
        try:
            video = frame.element_handle().content_frame()
            value = video.evaluate(sample) if video and video.url.startswith("https://www.youtube-nocookie.com/") else None
        except Error:
            # Initial navigation or a replaced player. Require new comparable samples.
            first = None
            continue
        if not value:
            first = None
            continue
        if (first is None or value["element"] != first["element"] or
                value["time"] < first["time"] or value["frames"] < first["frames"]):
            first = value
        result.update(first=first, last=value)
        if value["time"] > first["time"] + 1 and value["frames"] > first["frames"] + 5:
            result["advanced"] = True
            if status["live"]:
                break
    result["elapsed"] = round(time.monotonic() - start, 1)


with sync_playwright() as p:
    browser = launch(p, engine)
    try:
        page = new_page(browser, 1440, 960, "atlas", errors)
        page.on("response",lambda response:observe(response.request,response.status))
        page.on("requestfailed",observe)
        page.add_init_script(f"({init})({json.dumps(ids)})")
        page.goto(BASE, wait_until="domcontentloaded")
        for key in ids:
            dialog = extension(page, "Camera wall")
            expect(dialog.locator(".tw-youtube-player")).to_have_count(16)
            row = rows[key] = {"advanced": False}
            measure(page, dialog, key, row)
            print(key, row.get("playerError"), row.get("label"), row["advanced"], row["elapsed"], flush=True)
            page.screenshot(path=out / f"{key}.png")
            by_button(dialog, "Close extensions").click()
            expect(dialog).to_have_count(0)
            expect(page.locator(".tw-youtube-player iframe")).to_have_count(0)
        assert page.evaluate("JSON.parse(localStorage.getItem('turboworld.wallIds'))") == ids
    finally:
        report = {"engine":engine, "version":browser.version, "sources":rows, "pageErrors":len(errors),
                  "mediaNetworkEvents":dict(media)}
        (out / "results.json").write_text(json.dumps(report, indent=2))
        browser.close()
verified = sum(row["advanced"] for row in rows.values())
print("Media network responses and failures", dict(media))
print(verified, "of 16 advanced individually")
assert not errors, len(errors)
assert verified == 16, [key for key, row in rows.items() if not row["advanced"]]
