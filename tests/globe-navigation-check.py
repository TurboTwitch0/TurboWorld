"""Exercise keyboard and button navigation on a real Cesium canvas."""
import json
import math
import os
from playwright.sync_api import expect, sync_playwright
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


with sync_playwright() as playwright:
    browser = launch(playwright, engine)
    page = new_page(browser, 1280, 860, mode="3d", errors=errors)
    globe = page.locator(".immersive-globe")
    try:
        run()
        results["passed"] = True
    finally:
        (folder / "results.json").write_text(json.dumps(results, indent=2) + "\n")
        page.screenshot(path=folder / "map.png", scale="css")
        browser.close()
