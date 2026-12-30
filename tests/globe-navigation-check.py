"""Exercise keyboard and button navigation on a real Cesium canvas."""
import json
import math
import os
from playwright.sync_api import Error, expect, sync_playwright
from browser_helpers import BASE, OUTPUT, by_button, launch, new_page, wait_for_globe

engine = os.getenv("TW_ENGINE", "chromium")
folder = OUTPUT / ("globe-navigation-" + engine)
folder.mkdir(parents=True, exist_ok=True)
errors = []
results = {"engine": engine, "errors": errors, "views": {}}


def take_view(name, condition):
    page.wait_for_function("""() => {
      const data = document.querySelector('.immersive-globe')?.dataset;
      if (!data?.view || data.cameraMode !== 'orbit') return false;
      const v=JSON.parse(data.view);
      return """ + condition + ";}", timeout=25000)
    view = json.loads(globe.get_attribute("data-view"))
    assert all(math.isfinite(value) for value in view.values())
    results["views"][name] = view
    print(name, view, flush=True)
    return view


def run():
    page.goto(BASE + "/?view=3d&lon=-74&lat=40.7&height=2400000&pitch=-90&heading=0&scanLat=40.7&scanLon=-74",
              wait_until="domcontentloaded", timeout=60000)
    wait_for_globe(page)
    before = take_view("initial", "Math.abs(v.height - 2400000) < 1000 && Math.abs(v.lon + 74) < .01")
    canvas = globe.locator(".cesium-widget canvas")
    expect(canvas).to_have_attribute("tabindex", "0")
    canvas.focus()
    expect(canvas).to_be_focused()
    page.keyboard.press("ArrowRight")
    east = take_view("right", "v.lon > -71")
    assert abs(east["height"] - before["height"]) < 5
    page.keyboard.press("ArrowLeft")
    take_view("back", "Math.abs(v.lon + 74) < .01")
    page.keyboard.press("ArrowUp")
    north = take_view("up", "v.lat > 43.7")
    assert abs(north["height"] - before["height"]) < 5
    page.keyboard.press("ArrowDown")
    take_view("down", "Math.abs(v.lat - 40.7) < .01")
    for _ in range(3):
        page.keyboard.press("Equal")
    near = take_view("keyboardZoom", "v.height < 770000")
    assert abs(near["height"] / before["height"] - (1/1.5)**3) < .025
    page.keyboard.press("Minus")
    take_view("keyboardReturn", "v.height > 1000000")
    by_button(page, "Zoom out").click(click_count=2, delay=25)
    back = take_view("buttonReturn", "Math.abs(v.height - 2400000) < 30000")
    assert abs(back["height"] - before["height"]) < 30000
    assert abs(back["lon"] + 74) < .02 and abs(back["lat"] - 40.7) < .02
    page.emulate_media(reduced_motion="reduce")
    canvas.focus()
    page.keyboard.press("ArrowRight")
    take_view("reducedMotion", "v.lon > -71")
    # Pointer gestures still reach the native camera after keyboard use.
    page.mouse.move(635, 400)
    page.mouse.down()
    page.mouse.move(775, 410, steps=8)
    page.mouse.up()
    take_view("drag", "v.lon < -71")
    expect(page.locator(".cinema-flight-hud, .cinema-error, .cesium-widget-errorPanel")).to_have_count(0)
    assert not errors, errors


def interrupt_check():
    """Dragging must cancel an animated keyboard or button zoom step.

    Software rendering can need seconds per frame, longer than the 260 ms
    step, so the fake clock is paused for the gesture and advanced afterwards.
    The step and the pointerdown cancellation run synchronously on the events.
    """
    page = new_page(browser, 1280, 860, mode="3d", errors=errors)
    page.clock.install()
    page.goto(BASE + "/?view=3d&lon=-74&lat=40.7&height=2400000&pitch=-90&heading=0&scanLat=40.7&scanLon=-74",
              wait_until="domcontentloaded", timeout=60000)
    wait_for_globe(page)
    globe = page.locator(".immersive-globe")
    canvas = globe.locator(".cesium-widget canvas")
    page.wait_for_function("""() => { const d=document.querySelector('.immersive-globe').dataset;
      const v=JSON.parse(d.view||'{}'); return d.cameraMode==='orbit' && Math.abs(v.height-2400000)<1000; }""", timeout=30000)
    canvas.focus()
    # Page time can lag behind the driver clock while a slow software frame
    # blocks the main thread, so retry with a larger forward jump if needed.
    for extra in (3000, 10000, 30000, 90000):
        try:
            page.clock.pause_at(page.evaluate(f"new Date(Date.now() + {extra}).toISOString()"))
            break
        except Error:
            continue
    else:
        raise AssertionError("The page clock could not be paused")
    # Optional stalled-driver regression. The regular run keeps the actual
    # GPU fence. This variant still needs real Cesium gestures and draws.
    stalled = os.getenv("TW_SLOW_GL_FENCE") == "1"
    if stalled:
        expect(globe).to_have_attribute("data-rendering-mode", "adaptive-software")
        canvas.evaluate("""canvas => {
          const gl = canvas.getContext("webgl2");
          window.forcedWaits = 0;
          gl.clientWaitSync = () => { window.forcedWaits++; return gl.TIMEOUT_EXPIRED; };
        }""")
    # Moving the pointer while time is paused keeps the hover pick from running
    # before the drag; pointerdown clears the pending hover timer.
    page.mouse.move(560, 380)

    def key_zoom():
        canvas.evaluate("c => c.dispatchEvent(new KeyboardEvent('keydown', {key: '=', bubbles: true, cancelable: true}))")

    def interrupt(name, action):
        start = json.loads(globe.get_attribute("data-view"))
        action()
        page.mouse.down()
        page.mouse.move(720, 400)
        page.mouse.up()
        page.clock.run_for(700)
        after = json.loads(globe.get_attribute("data-view"))
        page.clock.run_for(450)
        later = json.loads(globe.get_attribute("data-view"))
        target = start["height"] / 1.5
        assert abs(after["height"] - start["height"]) < start["height"] * .01, (name, start, after)
        assert abs(after["height"] - target) > 30000, (name, target, after)
        assert abs(after["lon"] - start["lon"]) > .1 or abs(after["lat"] - start["lat"]) > .1, (name, start, after)
        assert abs(later["height"] - after["height"]) < 4000, (name, after, later)
        results["interrupts"][name] = {"start": start, "after": after, "later": later}
        print("interrupt", name, round(start["height"]), "→", round(after["height"]),
              "lon", round(start["lon"], 3), "→", round(after["lon"], 3), flush=True)

    results["interrupts"] = {}
    interrupt("keyboardZoomDrag", key_zoom)

    def button_zoom():
        box = by_button(page, "Zoom in").bounding_box()
        page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
        page.mouse.down()
        page.mouse.up()
        page.mouse.move(560, 380)

    interrupt("buttonZoomDrag", button_zoom)
    if stalled:
        for index in range(2, 5):
            interrupt("buttonZoomDrag" + str(index), button_zoom)
    # The same key without a drag reaches the zoom target once time advances.
    control_start = json.loads(globe.get_attribute("data-view"))
    key_zoom()
    page.clock.run_for(800)
    control = json.loads(globe.get_attribute("data-view"))
    assert abs(control["height"] - control_start["height"] / 1.5) < 10000, (control_start, control)
    if stalled:
        results["forcedWaits"] = page.evaluate("window.forcedWaits")
        assert results["forcedWaits"] > 0
    results["interrupts"]["control"] = {"start": control_start, "after": control}
    print("interrupt control", round(control_start["height"]), "→", round(control["height"]), flush=True)
    page.clock.resume()
    page.close()
    assert not errors, errors


with sync_playwright() as playwright:
    browser = launch(playwright, engine)
    page = new_page(browser, 1280, 860, mode="3d", errors=errors)
    globe = page.locator(".immersive-globe")
    try:
        run()
        interrupt_check()
        results["passed"] = True
    finally:
        (folder / "results.json").write_text(json.dumps(results, indent=2) + "\n")
        page.screenshot(path=folder / "map.png", scale="css")
        browser.close()
