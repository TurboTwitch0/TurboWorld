"""Compare painted silhouettes and switch 3D models using two archived ADS-B reports."""
from datetime import datetime, timedelta
import json
import math
import os
from pathlib import Path

from PIL import Image
from playwright.sync_api import expect, sync_playwright

from aircraft_pixels import blobs, capture_templates, silhouette_matchers, painted_model
from browser_helpers import AtlasTiles, BASE, OUTPUT, by_button, launch, new_page, wait_for_globe
from flight_replay import flight_script

source = json.loads((Path(__file__).parent / "fixtures" / "rotorcraft-replay.json").read_text())
rotor, plane = source["flights"]["items"]
when = datetime.fromisoformat(source["flights"]["updatedAt"].replace("Z", "+00:00"))
engine = os.getenv("TW_ENGINE", "chromium")
out = OUTPUT / ("rotorcraft-" + engine)
out.mkdir(parents=True, exist_ok=True)
result = {"engine": engine, "replay": source["provenance"], "errors": [], "selections": []}


def check_atlas():
    page = new_page(browser, 1120, 800, "atlas", result["errors"])
    tiles = AtlasTiles(page)
    capture_templates(page)
    page.clock.set_fixed_time(when)
    page.add_init_script(flight_script(source))
    page.goto(BASE, wait_until="domcontentloaded")
    rows = page.locator(".flight-row")
    expect(rows).to_have_count(2, timeout=40000)
    symbol = rows.filter(has_text=rotor["title"]).locator(".flight-glyph path")
    expect(symbol).to_have_attribute("transform", "rotate(203.29 32 32)")
    assert symbol.get_attribute("d") != rows.filter(has_text=plane["title"]).locator(".flight-glyph path").get_attribute("d")
    rows.filter(has_text=rotor["title"]).click()
    card = page.locator(".flight-detail")
    expect(card.locator(".flight-metrics dd")).to_have_text(["2,800 ft", "86 kt", "203°"])
    host = page.locator(".world-map")
    expect(page.locator(".coordinate-readout")).to_contain_text("Z 9.0")
    tiles.wait()
    x, y = host.evaluate("""e=>{
        const point = JSON.parse(e.dataset.selectedAircraft), box = e.getBoundingClientRect();
        return [box.left+point.x,box.top+point.y];
    }""")
    path = out / "atlas.png"
    page.screenshot(path=path, scale="css")
    templates = silhouette_matchers(page)
    with Image.open(path) as screenshot:
        markers = [crop for u,v,crop in blobs(screenshot, max_size=48) if math.hypot(x-u,y-v)<6]
    assert len(markers) == 1, (x, y, len(markers))
    scores = {name: match(markers[0]) for name,match in templates.items()}
    result["atlas"] = {"track": rotor["details"]["track"], "matches": scores}
    residual, angle = scores["rotorcraft"]
    assert residual < .2 and residual < scores["plane"][0], scores
    assert abs(angle - rotor["details"]["track"]) < 8, scores
    by_button(card, "Details").click()
    expect(card.locator(".rich-data-list")).to_contain_text("Rotorcraft (A7)")
    assert page.evaluate("window.references") == [], "Never look up a registration as an airline callsign"
    page.close()


def check_globe():
    page = new_page(browser, 1120, 800, "3d", result["errors"])
    # The archived scan contains two immutable reports. Let the GPU take
    # as long as needed to present each mesh, then explicitly age the scan
    # across the Follow limit. Frame scheduling still runs in real time.
    page.clock.set_fixed_time(when)
    page.add_init_script(flight_script(source))
    page.goto(BASE, wait_until="domcontentloaded")
    wait_for_globe(page)
    globe = page.locator(".immersive-globe")
    models = globe.get_attribute("data-aircraft-model") == "3d-model"
    # SwiftShader uses icon-only mode. WebKit or Chromium with Mesa must
    # independently exercise both physical model downloads and rendering.
    assert models or engine == "chromium"
    flights = by_button(page.get_by_role("navigation", name="3D workspace tools"), "Flights")
    for n, item in enumerate([rotor, plane, rotor]):
        page.clock.set_fixed_time(when + timedelta(seconds=4*n))
        if flights.get_attribute("aria-pressed") != "true":
            flights.click()
        row = page.locator(".cinema-flight-row-select").filter(has_text=item["title"])
        name = "rotorcraft" if item == rotor else "aircraft"
        status = None
        if models and n < 2:
            with page.expect_response("**/models/turboworld-" + name + ".glb", timeout=40000) as request:
                row.click()
            status = request.value.status
            assert status == 200, (name,status)
        else:
            row.click()
        expect(globe).to_have_attribute("data-camera-mode", "follow", timeout=30000)
        page.wait_for_function("""id=>JSON.parse(document.querySelector('.immersive-globe')
          .dataset.motionSample || '{}').id === id""", arg=item["id"])
        visual = "model" if models else "symbol"
        expect(globe).to_have_attribute("data-selected-visual", visual, timeout=40000)
        expect(page.locator(".cinema-error, .cesium-widget-errorPanel")).to_have_count(0)
        # Cesium selects a mesh before the browser composites the frame.
        page.evaluate("() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))")
        image = out / f"{n}-{name}.png"
        page.screenshot(path=image, scale="css")
        sample = json.loads(globe.get_attribute("data-motion-sample"))
        assert sample["id"] == item["id"]
        assert globe.get_attribute("data-camera-mode") == "follow", sample
        assert 45 <= sample["screenX"] < 1120-45 and 30 <= sample["screenY"] < 800-30, sample
        pixels = painted_model(image, sample) if models else None
        result["selections"].append({"callsign": item["title"], "modelStatus": status,
                                     "rendered": visual, "pixels": pixels})
    page.clock.set_fixed_time(when + timedelta(seconds=65))
    expect(globe).to_have_attribute("data-camera-mode", "orbit", timeout=25000)
    expect(by_button(page, "Follow")).to_be_disabled()
    page.wait_for_function("""id => {
      const p = JSON.parse(document.querySelector('.immersive-globe').dataset.motionSample || '{}');
      return p.id === id && p.mode === 'stale' && p.lat === p.sourceLat && p.lon === p.sourceLon &&
        p.screenX > 0 && p.screenX < innerWidth && p.screenY > 0 && p.screenY < innerHeight;
    }""", arg=rotor["id"], timeout=40000)
    result["expired"] = json.loads(globe.get_attribute("data-motion-sample"))
    page.screenshot(path=out/"held.png", scale="css")
    assert rotor["title"] not in page.evaluate("window.references")
    page.close()


with sync_playwright() as playwright:
    browser = launch(playwright, engine)
    try:
        check_atlas()
        check_globe()
        assert not result["errors"], result
        print(json.dumps(result))
    finally:
        (out / "results.json").write_text(json.dumps(result, indent=2) + "\n")
        browser.close()
