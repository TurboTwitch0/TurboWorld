"""Check a 3D reference overlay using archived observations and real Cesium rendering."""
import json
import os

from PIL import Image
from playwright.sync_api import expect, sync_playwright

from browser_helpers import BASE, OUTPUT, by_button, launch, new_page, wait_for_globe
from flight_replay import capture, replay, when

engine = os.getenv("TW_ENGINE", "chromium")
folder = OUTPUT / ("globe-route-" + engine)
folder.mkdir(parents=True, exist_ok=True)
errors = []
results = {"engine": engine, "replay": capture["provenance"], "errors": errors}


def take(name):
    path = folder / (name + ".png")
    page.screenshot(path=path, scale="css")
    return Image.open(path).convert("RGB")


def measure_route(width, height):
    page.set_viewport_size({"width":width, "height":height})
    page.wait_for_function("""w => {
       const data = document.querySelector('.immersive-globe').dataset;
       const v = JSON.parse(data.view || '{}');
       const p = JSON.parse(data.motionSample || '{}');
       return data.cameraMode === 'orbit' && data.terrainGrid === 'ellipsoid' &&
         v.height > 13000000 && p.id === '789214' && p.screenX > w * .45 && p.screenX < w - 24;
    }""", arg=width, timeout=30000)
    page.wait_for_timeout(2000)
    marker = json.loads(globe.get_attribute("data-motion-sample"))
    assert marker["id"] == "789214"
    assert hud.evaluate("el => el.scrollHeight <= el.clientHeight + 1"), hud.bounding_box()
    box = hud.bounding_box()
    if width > height:
        top = page.locator(".cinema-nav").evaluate("el=>el.getBoundingClientRect().bottom")
        bottom = page.locator(".cinema-view-controls").bounding_box()["y"]
        right = box["x"]
    else:
        top = page.locator(".cinema-header").evaluate("el=>el.getBoundingClientRect().bottom")
        bottom = box["y"]
        right = width
    assert 24 < marker["screenX"] < right-24 and top+24 < marker["screenY"] < bottom-24, (marker,box)
    image = take(f"preview-{width}")
    assert image.size == (width,height)
    # Count the separated lavender dashes in the open canvas. Require both
    # endpoint label backgrounds and a visible bend at the middle of the arc.
    arc, labels = [], []
    pixels = image.load()
    for y in range(round(top),round(bottom)):
        for x in range(round(right)):
            r,g,b = pixels[x,y]
            if r>153 and g>120 and b>210 and b-g>38 and r>g+7:
                arc.append((x,y))
            if abs(r-36)<8 and abs(g-29)<8 and abs(b-66)<8:
                labels.append(x)
    assert len(arc)>160, len(arc)
    x0, x1 = min(x for x,y in arc), max(x for x,y in arc)
    assert x1-x0>right*.55, (x0,x1,right)
    middle = (x1+x0)/2
    left = sum(x<middle for x in labels)
    assert min(left,len(labels)-left)>240, (left,len(labels))
    edge = [y for x,y in arc if abs(x-middle)>.42*(x1-x0)]
    central = [y for x,y in arc if abs(x-middle)<.12*(x1-x0)]
    assert edge and central, "Missing central or terminal dashes"
    bend = sum(edge)/len(edge) - sum(central)/len(central)
    assert bend > 9, bend
    results[str(width)] = {"sample":marker, "dashPixels":len(arc), "bendPx":round(bend,1),
                            "labelPixels":[left,len(labels)-left]}
    print("PASS", width, "both labels, selected icon, unclipped card and projected arc", round(bend,1), flush=True)


def open_immediately(row, terrain):
    # Click the two real controls immediately on appearance to exercise
    # the full-grid path before prolonged motion can trigger adaptation.
    page.evaluate("""() => {
      let opened = false;
      const observe = new MutationObserver(() => {
        const hud = document.querySelector('.cinema-flight-hud');
        if (!hud) return;
        const action = hud.querySelector('.route-action');
        if (action) {
          observe.disconnect();
          const globe = document.querySelector('.immersive-globe');
          window.fastStart = {grid:globe.dataset.terrainGrid, flight:hud.querySelector('strong').textContent,
            action:action.textContent,
            follow:[...document.querySelectorAll('button[aria-pressed="true"]')].some(button => button.textContent.trim() === "Follow")};
          action.click();
        } else if (!opened && hud.querySelector('summary')) {
          opened = true;
          hud.querySelector('summary').click();
        }
      });
      observe.observe(document.body,{subtree:true,childList:true});
    }""")
    row.click()
    page.wait_for_function('!!window.fastStart',timeout=20000)
    snap = page.evaluate('window.fastStart')
    print("Immediate route", snap, flush=True)
    results["opening"] = snap
    assert snap['action'] == 'Route' and snap['follow'] and snap['flight'] == 'CPA840', snap
    assert page.evaluate("references") == ["CPA840"]
    assert snap['grid'] == terrain == 'full', snap
    return terrain


def open_from_report(row, terrain):
    row.click()
    expect(globe).to_have_attribute("data-camera-mode","follow",timeout=30000)
    assert page.evaluate("references") == []
    hud.locator("summary").click()
    expect(hud.locator(".route-airports")).to_contain_text("HKG",timeout=15000)
    expect(hud.locator(".route-airports")).to_contain_text("JFK")
    expect(hud).to_contain_text("Unconfirmed")
    expect(hud.locator(".route-direction")).to_have_text("Track 159° · Bearing to JFK 76°")
    assert page.evaluate("references") == ["CPA840"]
    # Follow can trigger Adaptive before the route opens. Record the grid
    # that the user is leaving, and reject any other pre-route change.
    prior = globe.get_attribute("data-terrain-grid")
    if prior != terrain:
        assert (results["terrain"]["quality"], terrain, prior) == ("auto", "full", "reduced"), results["terrain"]
    if results["terrain"]["quality"] in ("native", "4k"):
        assert terrain == prior == "full", results["terrain"]
    by_button(hud,"Route").click()
    return prior


def run():
    page.clock.install(time=when)
    page.add_init_script(replay)
    page.goto(BASE, wait_until="domcontentloaded", timeout=90000)
    wait_for_globe(page)
    terrain = globe.get_attribute("data-terrain-grid")
    assert terrain in ("full","reduced"), terrain
    quality = page.get_by_role("combobox", name="Map rendering quality")
    results["terrain"] = {"initial": terrain, "quality": quality.input_value()}
    by_button(page.locator(".cinema-nav"),"Flights").click()
    row = page.locator(".cinema-flight-row-select").filter(has_text="CPA840").first
    expect(row).to_be_visible(timeout=30000)
    if os.getenv("TW_QUICK_ROUTE") == "1":
        prior = open_immediately(row, terrain)
    else:
        prior = open_from_report(row, terrain)
    results["terrain"]["beforeRoute"] = prior
    expect(by_button(hud,"Aircraft")).to_have_attribute("aria-pressed","true")
    for width,height in [(390,844),(320,568),(844,390)]:
        measure_route(width,height)
    results["terrain"]["overview"] = globe.get_attribute("data-terrain-grid")
    assert results["terrain"]["overview"] == "ellipsoid"
    page.keyboard.press("Escape")
    expect(globe).to_have_attribute("data-camera-mode","follow",timeout=20000)
    results["terrain"]["returned"] = globe.get_attribute("data-terrain-grid")
    expect(quality).to_have_value(results["terrain"]["quality"])
    assert results["terrain"]["returned"] == prior, results["terrain"]
    expect(globe).to_have_attribute("data-terrain-grid",prior)
    expect(hud.locator("strong").first).to_have_text("CPA840")
    expect(hud.locator(".flight-route")).to_have_count(0)
    # The restored follow view reloads terrain tiles. Let them settle before
    # the evidence screenshot, which otherwise can catch a blank first frame.
    page.wait_for_function("""() => { const d=document.querySelector('.immersive-globe').dataset;
      return d.basemap === 'ready' && d.tilesLoaded === 'true'; }""", timeout=20000)
    page.wait_for_timeout(250)
    take("returned")
    print("PASS Escape restores the same flight, Follow camera and previous terrain", flush=True)
    # An actual outage must invalidate the estimate even when the aircraft
    # was in Follow before opening the reference route.
    page.set_viewport_size({"width":1280,"height":860})
    if not by_button(page, "Refresh 3D flights").is_visible():
        by_button(page.locator(".cinema-nav"), "Flights").click()
    page.evaluate("window.flightOutage=true")
    by_button(page, "Refresh 3D flights").click()
    expect(hud).to_contain_text("Last known report", timeout=20000)
    expect(hud).not_to_contain_text("motion estimated")
    page.wait_for_function("""() => {
      const p = JSON.parse(document.querySelector('.immersive-globe').dataset.motionSample || 'null');
      return p?.id === '789214' && p.mode === 'stale' && p.lat === p.sourceLat && p.lon === p.sourceLon;
    }""")
    results["outage"] = json.loads(globe.get_attribute("data-motion-sample"))
    take("outage")
    print("PASS A failed update returns the selected aircraft to the exact source point", flush=True)
    quality.select_option("native")
    expect(globe).to_have_attribute("data-quality", "native")
    expect(globe).to_have_attribute("data-terrain-grid", "full")
    results["terrain"]["detail"] = globe.get_attribute("data-terrain-grid")
    print("PASS Detail uses the full grid after returning from the route", flush=True)
    assert not errors, errors


with sync_playwright() as playwright:
    browser = launch(playwright,engine)
    page = new_page(browser,390,844,mode="3d",errors=errors)
    globe = page.locator(".immersive-globe")
    hud = page.get_by_role("complementary",name="Selected 3D flight")
    try:
        run()
        results["passed"] = True
    finally:
        if not results.get("passed"):
            take("failure")
        (folder/"results.json").write_text(json.dumps(results,indent=2)+"\n")
        browser.close()
