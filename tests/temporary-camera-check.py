"""A controlled YouTube refusal followed by real WLNG video on a phone wall."""
import json
import os

from playwright.sync_api import expect, sync_playwright

from browser_helpers import (BASE, OUTPUT, assert_recording_compatible, assert_video_advances,
                             by_button, extension, launch, new_page)


engine = os.getenv("TW_ENGINE", "chromium")
out = OUTPUT / ("temporary-camera-" + engine)
out.mkdir(parents=True, exist_ok=True)
errors = []
ids = ["live-toronto-skyline", "live-fort-myers-beach"]
origin = "https://www.youtube-nocookie.com"
studio = "Sag Harbor · WLNG studio webcam"


def refusal(tile):
    by_button(tile, "Play stream").tap()
    frame = tile.locator("iframe").element_handle().content_frame()
    frame.wait_for_url(origin + "/embed/**")
    frame.evaluate("parent.postMessage({event:'onError',info:150}, '*')")
    options = tile.locator(".tw-youtube-other")
    options.locator("summary").tap()
    expect(options.locator("button").first).to_contain_text("km away")
    return options


def run(page):
    page.route(origin + "/embed/**", lambda route: route.fulfill(
        content_type="text/html", body="Controlled refusal · No YouTube media"))
    page.add_init_script(f"""if (window === window.top) {{
      localStorage.setItem("turboworld.wallIds", JSON.stringify({json.dumps(ids)}));
      localStorage.setItem("turboworld.wallLayout", '"grid"');
    }}""")
    page.goto(BASE, wait_until="domcontentloaded")
    page.wait_for_function("Number(document.querySelector('.world-map')?.dataset.renderCount) > 0")
    dialog = extension(page, "Camera wall")
    tiles = dialog.locator(".tw-camera-tile")
    expect(tiles).to_have_count(2, timeout=30000)
    first = tiles.first
    choices = refusal(first)
    expect(dialog.locator("video")).to_have_count(0)
    option = choices.get_by_role("button").filter(has_text=studio)
    option.scroll_into_view_if_needed()
    page.screenshot(path=out / "choice.png", scale="css")
    option.tap()
    expect(first.locator(".tw-camera-meta strong")).to_have_text(studio)
    assert first.locator(".tw-camera-meta :is(strong, small)").evaluate_all(
        "nodes => nodes.length === 2 && nodes.every(el=>el.scrollWidth <= el.clientWidth+1)")
    back = first.locator(".tw-wall-restore")
    expect(back).to_contain_text("Return to Toronto")
    video = first.locator("video")
    video.scroll_into_view_if_needed()
    assert_video_advances(video, timeout=60000)
    expect(dialog.locator(".tw-wall-toolbar")).to_contain_text("1 playing · 1 live · 1 temporary")
    assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
    page.screenshot(path=out / "direct.png", scale="css")
    assert page.evaluate("JSON.parse(localStorage.getItem('turboworld.wallIds'))") == ids
    print("PASS controlled refusal, explicit change and advancing public WLNG video", engine)

    supported = page.evaluate("""typeof MediaRecorder === "function" &&
      !!(HTMLVideoElement.prototype.captureStream || HTMLVideoElement.prototype.mozCaptureStream ||
         HTMLCanvasElement.prototype.captureStream)""")
    if supported:
        start = by_button(first, "Start recording " + studio)
        expect(start).to_be_enabled()
        start.tap()
        stop = by_button(first, "Stop recording " + studio + " and download")
        expect(stop).to_be_visible(timeout=10000)
        expect(back).to_be_disabled()
        expect(by_button(dialog, "One at a time")).to_be_disabled()
        page.wait_for_timeout(3200)
        assert_video_advances(video, min_frames=40)
        with page.expect_download(timeout=35000) as download:
            stop.tap()
        clip = out / download.value.suggested_filename
        download.value.save_as(clip)
        assert clip.stat().st_size > 4000
        assert_recording_compatible(clip, "Temporary camera capture")
        expect(back).to_be_enabled()
        print("PASS recording locks the temporary source through download", engine)
    else:
        print("No browser capture support", engine)

    more = refusal(tiles.last)
    expect(more).not_to_contain_text(studio)
    back.scroll_into_view_if_needed()
    back.tap()
    expect(by_button(first, "Play stream")).to_be_focused()
    expect(first.locator(".tw-camera-player")).to_have_attribute("data-camera-id", ids[0])
    expect(first.locator("iframe,video")).to_have_count(0)
    expect(dialog.locator(".tw-wall-toolbar")).to_contain_text("0 playing · 0 live")
    expect(dialog.locator(".tw-wall-toolbar")).not_to_contain_text("temporary")
    assert page.evaluate("JSON.parse(localStorage.getItem('turboworld.wallIds'))") == ids
    assert not errors, errors
    print("PASS duplicate excluded and saved player restored without automatic playback", engine)


with sync_playwright() as pw:
    browser = launch(pw, engine)
    width, height = (390, 844) if engine == "webkit" else (320, 568)
    page = new_page(browser, width, height, "atlas", errors)
    try:
        run(page)
    except Exception:
        page.screenshot(path=out/"failure.png", scale="css")
        raise
    finally:
        browser.close()
