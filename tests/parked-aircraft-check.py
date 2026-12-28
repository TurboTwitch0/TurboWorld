"""Check Free view over two genuine zero-speed ground reports from one scan."""
import json
import os

from PIL import Image
from playwright.sync_api import expect, sync_playwright
from browser_helpers import BASE, OUTPUT, by_button, launch, new_page, wait_for_globe
from flight_replay import capture, replay, when

engine = os.environ.get("TW_ENGINE", "chromium")
folder = OUTPUT / ("parked-" + engine)
folder.mkdir(parents=True, exist_ok=True)
errors = []
results = {"engine": engine, "replay": capture["provenance"], "errors": errors, "views": {}}


def choose(code):
    if flights.get_attribute("aria-pressed") != "true":
        flights.click()
    row = page.locator(".cinema-flight-row-select").filter(has_text=code)
    expect(page.locator(".cinema-flight-count")).to_be_visible()
    if code == "N978NN":
        by_button(page, "Show all aircraft").click()
    # Reloading the page must retain the choice to include ground reports.
    row.click()
    expect(hud.locator("strong").first).to_have_text(code)
    expect(by_button(page, "Free view")).to_have_attribute("aria-pressed", "true")
    expect(by_button(page, "Cockpit")).to_be_disabled()
    expect(by_button(page, "Follow")).to_be_disabled()
    expect(hud).not_to_contain_text("motion estimated")
    page.wait_for_function("""id => {
      const data = document.querySelector('.immersive-globe').dataset;
      const p = JSON.parse(data.motionSample || 'null');
      const v = JSON.parse(data.view || '{}');
      return p?.id === id && Math.abs(v.height-9000) < 50 && v.pitch < -89;
    }""", arg=next(s["id"] for s in capture["stationary"] if s["title"] == code), timeout=25000)


def inspect(name, expected_height):
    page.wait_for_function("""height => {
      const data = document.querySelector('.immersive-globe').dataset;
      return Math.abs(JSON.parse(data.view).height - height) < 50 && data.selectedVisual === "symbol";
    }""", arg=expected_height, timeout=20000)
    page.wait_for_timeout(1250)
    state = page.evaluate("""() => {
      const el = document.querySelector('.immersive-globe'), data = el.dataset;
      const canvas = el.querySelector('.cesium-widget canvas'), r = canvas.getBoundingClientRect();
      const p = JSON.parse(data.motionSample || 'null');
      const x = r.x + p?.screenX, y = r.y + p?.screenY;
      const exposed = (dx,dy) => isFinite(x+y) && document.elementFromPoint(x+dx,y+dy) === canvas;
      const clear = exposed(0,0) && Array.from({length:16},(_,i) => i*Math.PI/8)
        .every(angle => exposed(25*Math.cos(angle),25*Math.sin(angle)));
      const zoom = document.querySelector('.cinema-map-zoom');
      const controls = Array.from(zoom.querySelectorAll('button')).every(b=>{
        const box=b.getBoundingClientRect();
        return box.width >= 44 && box.height >= 44 &&
          b.contains(document.elementFromPoint(box.left + box.width/2, box.top + box.height/2));
      });
      const sheet = document.querySelector('.cinema-flight-hud').getBoundingClientRect();
      const landscapeCentre = innerHeight <= 500 && innerWidth >= 540 ? (r.left + sheet.left) / 2 : null;
      return {view:JSON.parse(data.view), p, clear, controls, x, y, landscapeCentre, regions:regions.slice()};
    }""")
    results["views"][name] = state
    file = folder / (name + ".png")
    page.screenshot(path=file, scale="css")
    assert state["clear"] and state["controls"], state
    assert all(c == [40.7, -74] for c in state["regions"]), state
    p = state["p"]
    assert p["lon"] == p["sourceLon"] and p["lat"] == p["sourceLat"], state
    # An at-sea-level coordinate can sit under local terrain even if its
    # projection is in the canvas. Require a painted symbol as well.
    x, y = round(state["x"]), round(state["y"])
    image = Image.open(file).convert("RGB")
    gold = sum(1 for u in range(x-26,x+27) for v in range(y-26,y+27)
               for r,g,b in (image.getpixel((u,v)),)
               if r>160 and g>140 and r-b>38 and g-b>25)
    state["goldPixels"] = gold
    assert gold > 75, state
    if state["landscapeCentre"] is not None:
        assert abs(state["x"] - state["landscapeCentre"]) < 3, state
    print("PASS", name, "marker", x, y, "gold pixels", gold, flush=True)
    return state


def zoom(anchor, direction, name, height):
    by_button(page, "Zoom " + direction).click(click_count=2, delay=35)
    after = inspect(name, height)
    assert max(abs(after[k]-anchor[k]) for k in ("x","y")) < 3, (anchor, after)


def run():
    page.clock.install(time=when)
    page.add_init_script("window.onlyGround=true;" + replay)
    page.goto(BASE, wait_until="domcontentloaded", timeout=60000)
    wait_for_globe(page)
    choose("N978NN")
    ground = inspect("ground", 9000)
    page.mouse.move(ground["x"], ground["y"])
    label = page.locator(".immersive-marker-label")
    expect(label).to_contain_text("N978NN")
    expect(label).to_contain_text("True heading 39°")
    page.wait_for_timeout(1200)
    expect(label).to_be_visible()
    page.screenshot(path=folder / "hover.png", scale="css")
    page.mouse.move(20,20)
    expect(label).to_be_hidden()
    zoom(ground, "in", "near", 4000)
    zoom(ground, "out", "far", 9000)
    page.set_viewport_size({"width":390, "height":844})
    expect(hud).to_be_visible()
    phone = inspect("phone", 9000)
    zoom(phone, "in", "phone-zoom", 4000)
    for width, height in [(390,844), (320,568), (844,390), (740,360)]:
        page.set_viewport_size({"width":width, "height":height})
        inspect(str(width), 4000)
        hud.locator("summary").click()
        inspect(f"expanded-{width}", 4000)
        hud.locator("summary").click()
    # The second report is over 200 km from the scan centre. An automatic
    # scan would deselect it before it could be inspected.
    page.set_viewport_size({"width":1280, "height":860})
    page.evaluate("localStorage.setItem('turboworld.globeAutoScan','true')")
    page.reload(wait_until="domcontentloaded")
    wait_for_globe(page)
    choose(".N507AY")
    page.wait_for_timeout(1800)
    expect(hud.locator(".flight-glyph circle")).to_have_count(2)
    expect(hud).to_contain_text("Unreported")
    airport = inspect("auto", 9000)
    assert airport["p"]["id"] == "a65408"
    assert not page.evaluate("references")
    assert not errors, errors


with sync_playwright() as playwright:
    browser = launch(playwright, engine)
    page = new_page(browser, 1280, 860, mode="3d", errors=errors)
    hud = page.get_by_role("complementary", name="Selected 3D flight")
    flights = by_button(page.get_by_role("navigation", name="3D workspace tools"), "Flights")
    try:
        run()
        results["passed"] = True
    finally:
        if not results.get("passed"):
            page.screenshot(path=folder / "failure.png", scale="css")
        (folder / "results.json").write_text(json.dumps(results, indent=2)+"\n")
        browser.close()
