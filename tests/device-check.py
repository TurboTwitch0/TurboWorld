"""Run the in-app graphics and video checks using real maps and HLS."""
import json
import os
import re
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from browser_helpers import BASE, OUTPUT, by_button, launch, new_page

engine = os.getenv("TW_ENGINE", "chromium")
out = OUTPUT / ("device-" + engine)
out.mkdir(parents=True, exist_ok=True)
errors, failed, requested = [], set(), []


def overflow():
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")
    assert page.locator(".device-actions button").evaluate_all(
        "buttons => buttons.every(b => b.offsetHeight >= 44 && b.getBoundingClientRect().right <= innerWidth)")


def check():
    page.add_init_script("""if (window === window.top) {
      localStorage.setItem('turboworld.note','unchanged device test note');
      localStorage.setItem('turboworld.wallIds','["live-wlng-studio"]');
      // Intercept the OS handoff. No results or user data leave this page.
      window.shares = [];
      Object.defineProperty(navigator, "share", {value: async data => {
        if (window.shareFailure) throw new DOMException("Unavailable", window.shareFailure);
        shares.push(data);
      }});
    }""")
    if os.getenv("TW_FRAME_CALLBACK"):
        page.add_init_script("""Object.defineProperty(HTMLVideoElement.prototype,
           'getVideoPlaybackQuality', {value:undefined, configurable:true})""")
    page.on("request", lambda req: requested.append(urlsplit(req.url)))
    page.on("requestfailed", lambda req: failed.add((urlsplit(req.url).hostname, req.failure.split('?')[0])))
    page.on("pageerror", lambda exc: errors.append(re.sub(r"\?\S+", "?[redacted]", str(exc))))
    page.goto(BASE + "/?check=device", wait_until="domcontentloaded")
    root = page.locator(".device-check")
    expect(root).to_be_visible(timeout=30000)
    expect(root).to_have_attribute("data-check-state", "idle")
    expect(page.locator("iframe, video, canvas")).to_have_count(0)
    assert not any(req.path.startswith(("/api/","/cesium/")) or req.path.endswith(".m3u8") for req in requested)
    saved = page.evaluate("JSON.stringify(localStorage)")
    menu = root.locator(".device-network")
    menu.locator("summary").click()
    expect(menu.locator("option")).to_have_count(16)
    menu.locator("select").select_option(index=15)
    expect(menu.locator(".tw-youtube-idle")).to_be_visible()
    expect(page.locator("iframe")).to_have_count(0)
    menu.locator("summary").click()
    expect(menu.locator(".tw-youtube-idle")).to_have_count(0)
    assert not any(req.hostname == "www.youtube-nocookie.com" for req in requested)
    for width, height in [(320,568), (360,800), (390,844), (430,932), (844,390),
                          (768,1024), (1280,860), (1920,1080)]:
        page.set_viewport_size(dict(width=width,height=height))
        overflow()
    page.set_viewport_size(dict(width=390,height=844) if engine == "webkit" else dict(width=1280,height=860))
    page.screenshot(path=out/"intro.png")
    by_button(root, "Start checks").click()
    expect(root).to_have_attribute("data-check-state","running")
    expect(root.locator(".immersive-globe canvas").first).to_be_visible(timeout=40000)
    by_button(root, "Stop check").click()
    expect(root).to_have_attribute("data-check-state","idle")
    expect(page.locator("video,canvas")).to_have_count(0)
    if os.getenv("TW_DELAY_MAP_FRAME"):
        # Keep the normal duration, destination, rendered-frame callbacks
        # and clock. Simulate compositor backpressure over the final frame.
        page.evaluate("""() => {
          const fly = Cesium.Camera.prototype.flyTo;
          const raf = requestAnimationFrame.bind(window);
          let started;
          window.delayedMapFrames = 0;
          Cesium.Camera.prototype.flyTo = function(options) {
            if (options.duration === 5) started = performance.now();
            return fly.call(this, options);
          };
          window.requestAnimationFrame = fn => raf(function frame(t) {
            const elapsed = performance.now() - started;
            if (elapsed > 3150 && elapsed < 6800) {
              delayedMapFrames++;
              raf(frame);
            } else fn(t);
          });
        }""")
    by_button(root, "Run again").click()
    for stage, css in [("globe",".immersive-globe canvas"),("atlas",".world-map canvas"),("camera","video")]:
        expect(root.locator(css).first).to_be_visible(timeout=50000)
        if stage == "camera":
            page.wait_for_function("document.querySelector('video')?.videoWidth > 0",timeout=50000)
        else:
            page.wait_for_timeout(1800)
        overflow()
        page.screenshot(path=out/(stage + ".png"))
    expect(root).to_have_attribute("data-check-state","complete",timeout=65000)
    expect(page.locator("video,canvas")).to_have_count(0)
    report = json.loads(root.get_by_label("Device check results").input_value())
    print(json.dumps([row["detail"] for row in report["checks"]]),flush=True)
    (out/"measurements.json").write_text(json.dumps(report, indent=2))
    page.screenshot(path=out/"results.png", full_page=True)
    assert page.evaluate("JSON.stringify(localStorage)") == saved
    assert len(report["checks"]) == 3
    assert re.fullmatch(r"DeviceCheck-[\w-]+\.js|development", report["build"])
    for row in report["checks"][:2]:
        assert row["measured"] and row["data"]["samples"] >= 3
        assert row["data"]["fps"] > 0 and row["data"]["elapsedMs"] >= 1000
        assert row["data"]["rendererHint"] in ("software","unidentified","hardware")
        assert "WebGL" in row["data"]["webgl"]
    if os.getenv("TW_DELAY_MAP_FRAME"):
        assert page.evaluate("delayedMapFrames > 0")
        assert report["checks"][0]["data"]["maxGapMs"] >= 3000, report["checks"][0]
    playback = report["checks"][2]
    assert playback["measured"] and playback["data"]["frames"] >= 6 and playback["data"]["seconds"] >= 2
    assert playback["data"]["method"] in ("Native HLS","HLS via MediaSource")
    assert playback["data"]["counter"] in ("getVideoPlaybackQuality", "requestVideoFrameCallback")
    if os.getenv("TW_FRAME_CALLBACK"):
        assert playback["data"]["counter"] == "requestVideoFrameCallback"
    assert page.evaluate("shares.length") == 0
    share = by_button(root, "Share results")
    page.evaluate("window.shareFailure = 'AbortError'")
    share.click()
    expect(root.locator('p[role=status]')).to_contain_text("Checks complete")
    page.evaluate("window.shareFailure = 'NotAllowedError'")
    share.click()
    expect(root.get_by_label("Device check results")).to_be_visible()
    page.evaluate("window.shareFailure = null")
    share.click()
    shared = page.evaluate("shares")
    assert len(shared) == 1 and set(shared[0]) == {"title", "text"}
    assert json.loads(shared[0]["text"]) == report
    assert "unchanged device test note" not in shared[0]["text"]
    assert page.evaluate("JSON.stringify(localStorage)") == saved
    by_button(root, "Copy results").click()
    expect(root.locator('p[role=status]')).to_contain_text(re.compile("copied|Select and copy"))
    for width, height in [(320,568), (360,800), (390,844), (430,932), (844,390),
                          (768,1024), (1280,860), (1920,1080)]:
        page.set_viewport_size(dict(width=width,height=height))
        overflow()
    page.set_viewport_size(dict(width=320,height=568))
    assert not errors,errors


with sync_playwright() as p:
    browser = launch(p, engine)
    page = new_page(browser, 390 if engine == "webkit" else 1280, 860)
    try:
        check()
    finally:
        page.screenshot(path=out/"last.png", full_page=True)
        (out/"network.json").write_text(json.dumps(dict(errors=errors, failed=list(failed)), indent=2))
        browser.close()
