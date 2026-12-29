"""Controlled player protocol, viewport and focus check. No provider video."""
from datetime import timedelta
import json
import os

from playwright.sync_api import expect, sync_playwright

from browser_helpers import BASE, OUTPUT, by_button, extension, launch, new_page
from flight_replay import replay, when
from wall_helpers import assert_fitted, youtube_ids


engine = os.getenv("TW_ENGINE", "chromium")
out = OUTPUT / ("grid-" + engine)
out.mkdir(parents=True, exist_ok=True)
errors = []
ids = youtube_ids()
fixture = """<!DOCTYPE html><meta charset="utf-8"><body style="color:#d6eeef;background:#102629;text-align:center">
<p>Controlled player test · No video</p>
<script>
let ready = false;
window.plays = 0;
addEventListener('message', e => {
  if (e.source !== parent) return;
  let d = JSON.parse(e.data);
  if (d.event==='listening' && !ready) {
    ready=true;
    parent.postMessage({event:'onReady'}, e.origin);
  }
  if (d.func==='playVideo') {
    window.plays++;
    const progress = t => parent.postMessage({event:'infoDelivery',info:{
      playerState:1,currentTime:t,videoData:{isLive:true,isPlayable:true}}},e.origin);
    progress(1);
    progress(2);
  }
});
</script>"""


def assert_single_start(frames, expected=16):
    # A replaced frame may still be listed by Playwright after Reconnect.
    # Inspect every iframe currently mounted in the wall.
    handles = frames.element_handles()
    assert len(handles) == expected
    for element in handles:
        assert element.content_frame().evaluate("window.plays") == 1


def check_local_recovery(dialog, tiles):
    """Only the failed tile may change. No direct media is served by this test."""
    failed, healthy = tiles.nth(1), tiles.nth(2)
    sibling = healthy.locator("iframe").element_handle()
    original = failed.locator(".tw-camera-meta strong").text_content()
    failed.locator("iframe").element_handle().content_frame().evaluate(
        "parent.postMessage({event:'onError',info:150}, '*')")
    choices = failed.locator(".tw-youtube-other")
    expect(choices.locator("summary")).to_be_visible()
    choices.locator("summary").click()
    option = choices.locator("button").first
    expect(option).to_contain_text("km away")
    title = option.locator("span").text_content()
    expect(dialog.locator("video")).to_have_count(0)
    expect(dialog.locator("iframe")).to_have_count(2)
    page.screenshot(path=out / "alternative-choice.png")

    # Exercise an outage of the alternative too, without contacting an operator.
    def deny(route):
        if route.request.url.startswith(BASE):
            route.continue_()
        else:
            route.fulfill(status=503, headers={"Access-Control-Allow-Origin": "*"}, body="Offline")

    page.route("**/*", deny)
    try:
        option.click()
        restore = failed.locator(".tw-wall-restore")
        expect(restore).to_contain_text("Return to " + original)
        expect(restore).to_be_focused()
        expect(failed.locator(".tw-camera-meta strong")).to_have_text(title)
        expect(failed.locator("iframe")).to_have_count(0)
        expect(failed.locator("video")).to_have_count(1)
        expect(dialog.locator(".tw-wall-toolbar")).to_contain_text("1 temporary")
        expect(dialog.locator(".tw-wall-toolbar")).to_contain_text("1 playing · 1 live")
        expect(tiles).to_have_count(16)
        assert sibling.evaluate("node => node.isConnected")
        assert sibling.content_frame().evaluate("window.plays") == 1
        assert page.evaluate("JSON.parse(localStorage.getItem('turboworld.wallIds'))") == ids
        caption = failed.locator(".tw-tile-caption")
        caption.click()
        expect(caption).to_contain_text("Temporary")
        expect(restore).to_be_hidden()
        assert_fitted(tiles)
        page.screenshot(path=out / "temporary-grid.png")
        caption.click()
        restore.click()
        expect(by_button(failed, "Play stream")).to_be_focused()
        expect(failed.locator(".tw-camera-player")).to_have_attribute("data-camera-id", ids[1])
        expect(dialog.locator("video")).to_have_count(0)
        expect(dialog.locator("iframe")).to_have_count(1)
        expect(dialog.locator(".tw-wall-toolbar")).not_to_contain_text("temporary")
        assert sibling.evaluate("node => node.isConnected")
        assert page.evaluate("JSON.parse(localStorage.getItem('turboworld.wallIds'))") == ids
    finally:
        page.unroute("**/*", deny)
    by_button(failed, "Play stream").click()
    expect(dialog.locator(".tw-wall-toolbar")).to_contain_text("2 playing · 2 live")
    assert_single_start(dialog.locator("iframe"), expected=2)
    print("PASS opt-in change of one failed tile preserves peers, saved wall and manual restart", engine)


def check_blocked_grid(dialog, tiles):
    """All embeds fail. Switching operators must still need a deliberate action."""
    shortcut = by_button(dialog, "Try direct cameras")
    expect(shortcut).to_be_hidden()
    for tile in tiles.all():
        if tile.locator(".tw-youtube-idle").count():
            by_button(tile, "Play stream").click()
    expect(dialog.locator(".tw-wall-toolbar")).to_contain_text("16 playing · 16 live")
    for handle in tiles.locator("iframe").element_handles():
        handle.content_frame().evaluate("parent.postMessage({event:'onError',info:150}, '*')")
    expect(dialog.locator(".tw-wall-toolbar")).to_contain_text("16 unavailable")
    expect(dialog.locator("video")).to_have_count(0)
    expect(shortcut).to_be_visible()
    for w, h in [(1440, 960), (844, 390), (320, 568)]:
        page.set_viewport_size({"width":w, "height":h})
        expect(shortcut).to_be_in_viewport(ratio=0.99)
        assert shortcut.bounding_box()["height"] >= 44
        assert dialog.locator(".tw-ext-main").evaluate("el => el.scrollWidth <= el.clientWidth + 1")
        expect(dialog.locator("iframe")).to_have_count(16)
        page.screenshot(path=out/f"blocked-{w}.png")

    def unavailable(route):
        if route.request.url.startswith(BASE):
            route.continue_()
        else:
            route.fulfill(status=503, headers={"Access-Control-Allow-Origin": "*"}, body="Offline")

    page.route("**/*", unavailable)
    try:
        shortcut.focus()
        page.keyboard.press("Enter")
        preview = dialog.get_by_role("region", name="Direct camera preview")
        back = by_button(preview, "Back to my wall")
        expect(back).to_be_focused()
        expect(dialog.locator("iframe")).to_have_count(0)
        expect(preview.locator(".tw-camera-player")).to_have_count(1)
        back.click()
        expect(by_button(dialog, "Edit wall")).to_be_focused()
        expect(tiles.locator(".tw-youtube-idle")).to_have_count(16)
        expect(dialog.locator("video, iframe")).to_have_count(0)
        expect(shortcut).to_be_hidden()
        assert page.evaluate("JSON.parse(localStorage.getItem('turboworld.wallIds'))") == ids
        assert page.evaluate("JSON.parse(localStorage.getItem('turboworld.wallLayout'))") == "grid"
    finally:
        page.unroute("**/*", unavailable)
        page.set_viewport_size({"width":1440, "height":960})
    print("PASS blocked grid offers a separate preview, restores all idle tiles and focus", engine)


def check_rotation():
    page.evaluate("""() => {
      let online=true, hidden=false;
      Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>online});
      Object.defineProperty(document,'hidden',{configurable:true,get:()=>hidden});
      window.network = value=>{online=value;window.dispatchEvent(new Event(value?'online':'offline'))};
      window.hideWall = value=>{hidden=value;document.dispatchEvent(new Event('visibilitychange'))};
    }""")
    dialog = extension(page,"Camera wall")
    by_button(dialog,"One at a time").click()
    dialog.get_by_label("Camera rotation interval").select_option("10")
    by_button(dialog,"Start rotation").click()
    counter = dialog.locator(".tw-wall-rotation > span")
    expect(counter).to_have_text("1 / 16")
    page.evaluate("network(false)")
    expect(dialog.locator(".tw-wall-toolbar")).to_contain_text("Offline")
    page.wait_for_timeout(10500)
    expect(counter).to_have_text("1 / 16")
    page.evaluate("hideWall(true); network(true)")
    page.wait_for_timeout(10500)
    expect(counter).to_have_text("1 / 16")
    page.evaluate("hideWall(false)")
    page.wait_for_timeout(5500)
    by_button(dialog,"Next wall camera").click()
    page.wait_for_timeout(5500)
    expect(counter).to_have_text("2 / 16")
    expect(counter).to_have_text("3 / 16", timeout=7500)
    by_button(dialog,"Pause rotation").click()
    page.keyboard.press("Escape")
    assert page.evaluate("JSON.parse(localStorage.getItem('turboworld.wallIds'))") == ids
    assert not errors, errors
    print("PASS rotation holds offline and hidden, resumes and gives manual choices a full interval", engine)


def test_grid():
    page.route("https://www.youtube-nocookie.com/embed/**",
               lambda route: route.fulfill(status=200, content_type="text/html", body=fixture))
    page.clock.set_fixed_time(when + timedelta(seconds=2))
    page.add_init_script(replay)
    page.add_init_script(f"""if (window === window.top) {{
      localStorage.setItem("turboworld.wallIds", JSON.stringify({json.dumps(ids)}));
      localStorage.setItem("turboworld.wallLayout", '"grid"');
    }}""")
    page.goto(BASE, wait_until="domcontentloaded")
    atlas = page.locator(".world-map")
    expect(atlas).to_have_attribute("data-tracked-aircraft", "3", timeout=25000)
    dialog = extension(page, "Camera wall")
    fit = by_button(dialog, "Fit grid")
    fit.click()
    edit = by_button(dialog, "Edit wall")
    expect(edit).to_be_focused()
    tiles = dialog.locator(".tw-camera-tile")
    frames = tiles.locator("iframe")
    expect(tiles).to_have_count(16)
    expect(frames).to_have_count(0)
    assert_fitted(tiles)
    page.screenshot(path=out / "ready.png")
    before = int(atlas.get_attribute("data-motion-updates"))
    page.clock.set_fixed_time(when + timedelta(seconds=5))
    for i, key in enumerate(ids):
        tile = tiles.nth(i)
        expect(tile.locator(".tw-camera-player")).to_have_attribute("data-camera-id", key)
        by_button(tile, "Play stream").click()
        expect(tile.locator("iframe")).to_be_visible()
    expect(dialog.locator(".tw-wall-toolbar")).to_contain_text("16 playing · 16 live")
    assert_fitted(frames)
    assert before == int(atlas.get_attribute("data-motion-updates"))
    page.screenshot(path=out / "protocol.png")
    assert_single_start(frames)
    first = frames.first.element_handle().content_frame()
    first.evaluate("parent.postMessage({event:'onError',info:5}, '*')")
    expect(dialog.locator(".tw-wall-toolbar")).to_contain_text("15 playing · 15 live")
    expect(by_button(dialog, "Try direct cameras")).to_be_hidden()
    top = tiles.first
    caption = top.locator(".tw-tile-caption")
    expect(caption).to_contain_text("Unavailable")
    caption.click()
    expect(top.locator(".tw-camera-freshness")).to_contain_text("stopping other streams")
    by_button(top, "Reconnect").click()
    expect(dialog.locator(".tw-wall-toolbar")).to_contain_text("16 playing · 16 live")
    caption.click()
    frames.evaluate_all("nodes => { window.wallFrames = nodes.map(el => el.contentWindow); }")
    for w, h in [(1920,1080), (1280,860), (768,1024), (844,390), (430,932),
                 (390,844), (360,800), (320,568), (1440,960)]:
        page.set_viewport_size({"width":w, "height":h})
        page.wait_for_timeout(120)
        assert page.evaluate("""() => {
          const main = document.querySelector('.tw-ext-main');
          return main.scrollWidth <= main.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth;
        }"""), (w,h)
        expect(frames).to_have_count(16)
        assert frames.evaluate_all("els => els.every(el => el.clientWidth >= 200 && el.clientHeight >= 200)")
        if w in (1440,1920):
            assert_fitted(frames)
        if w <= 900:
            assert caption.bounding_box()["height"] >= 44
        if w == 320:
            tiles.last.scroll_into_view_if_needed()
            expect(edit).to_be_in_viewport()
            page.screenshot(path=out / "phone.png")
            edit.click()
            expect(fit).to_be_focused()
            fit.click()
    page.keyboard.press("Escape")
    expect(fit).to_be_focused()
    assert frames.evaluate_all("nodes => nodes.every((el,i) => el.contentWindow === wallFrames[i])")
    assert_single_start(frames)
    fit.click()
    caption.click()
    by_button(top, "Stop").click()
    expect(frames).to_have_count(15)
    expect(dialog.locator(".tw-wall-toolbar")).to_contain_text("15 playing · 15 live")
    # A single explicit recovery should release the other YouTube frames
    # without deleting the wall or sending any automatic retries to them.
    caption.click()
    retry_tile = tiles.nth(1)
    original = retry_tile.locator("iframe").get_attribute("src")
    frames.first.element_handle().content_frame().evaluate("parent.postMessage({event:'onError',info:5}, '*')")
    expect(retry_tile.locator(".tw-tile-caption")).to_contain_text("Unavailable")
    retry_tile.locator(".tw-tile-caption").click()
    by_button(retry_tile, "Stop other YouTube players and retry").click()
    expect(frames).to_have_count(1)
    expect(retry_tile.locator("iframe")).to_have_attribute("src", original)
    expect(dialog.locator(".tw-wall-toolbar")).to_contain_text("1 playing · 1 live")
    expect(tiles).to_have_count(16)
    expect(tiles.locator(".tw-youtube-idle")).to_have_count(15)
    assert_single_start(frames, expected=1)
    assert page.evaluate("JSON.parse(localStorage.getItem('turboworld.wallIds'))") == ids
    by_button(tiles.nth(2),"Play stream").click()
    expect(dialog.locator(".tw-wall-toolbar")).to_contain_text("2 playing · 2 live")
    assert_single_start(frames, expected=2)
    print("PASS explicit single-player recovery, saved sources retained and next start is manual",engine)
    check_local_recovery(dialog, tiles)
    check_blocked_grid(dialog, tiles)
    page.keyboard.press("Escape")
    page.keyboard.press("Escape")
    expect(dialog).to_have_count(0)
    expect(page.locator("iframe")).to_have_count(0)
    page.clock.set_fixed_time(when + timedelta(seconds=7))
    page.wait_for_function("n => Number(document.querySelector('.world-map').dataset.motionUpdates) > n", arg=before)
    assert page.evaluate("JSON.parse(localStorage.getItem('turboworld.wallIds'))") == ids
    assert not errors, errors
    print("PASS 16 requested fixture players, resize, recovery, saved grid, focus and Atlas resume", engine)
    check_rotation()


with sync_playwright() as pw:
    browser = launch(pw, engine)
    page = new_page(browser, 1440, 960, "atlas", errors)
    try:
        test_grid()
    except Exception:
        page.screenshot(path=out / "failure.png")
        raise
    finally:
        browser.close()
