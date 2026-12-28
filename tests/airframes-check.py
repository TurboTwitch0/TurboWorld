"""Check five unmodified ADS-B reports against real painted aircraft in both maps."""
from datetime import datetime
import json
import math
import os
from pathlib import Path

from PIL import Image
from playwright.sync_api import expect, sync_playwright

from aircraft_pixels import blobs, capture_templates, painted_model, silhouette_matchers
from browser_helpers import BASE, OUTPUT, AtlasTiles, by_button, launch, new_page, wait_for_globe
from flight_replay import flight_script

engine = os.getenv("TW_ENGINE", "chromium")
out = OUTPUT / ("airframes-" + engine)
out.mkdir(exist_ok=True, parents=True)
data = json.loads((Path(__file__).parent / "fixtures/airframe-replay.json").read_text())
reports = data["flights"]["items"]
expected = {"CRJ9":"rearjet", "B744":"quadjet", "DH8D":"twinprop", "C172":"highwing", "PC12":"singleprop"}
assert {item["details"]["aircraftType"] for item in reports} == set(expected)
results = {"engine":engine,"replay":data["provenance"],"errors":[],"atlas":[],"globe":[]}


def visit(mode):
    page = new_page(browser, 1120, 800, mode, results["errors"])
    page.clock.set_fixed_time(datetime.fromisoformat(data["flights"]["updatedAt"]))
    page.add_init_script(flight_script(data))
    capture_templates(page)
    return page


def atlas():
    page = visit("atlas")
    tiles = AtlasTiles(page)
    page.goto(BASE, wait_until="domcontentloaded")
    rows = page.locator(".flight-row")
    expect(rows).to_have_count(len(reports), timeout=40000)
    page.wait_for_function("Object.keys(window.__planeTextures).length===7")
    templates = silhouette_matchers(page)
    symbols = set()
    for item in reports:
        code = item["details"]["aircraftType"]
        family = expected[code]
        heading = item["details"]["heading"]
        row = rows.filter(has_text=item["title"])
        icon = row.locator(".flight-glyph path")
        expect(icon).to_have_attribute("transform", f"rotate({heading:g} 32 32)")
        symbols.add(icon.get_attribute("d"))
        row.click()
        expect(page.locator(".flight-detail h2")).to_have_text(item["title"])
        expect(page.locator(".coordinate-readout")).to_contain_text("Z 9.0", timeout=20000)
        page.wait_for_function("""id => JSON.parse(document.querySelector('.world-map')
            .dataset.selectedAircraft || '{}').id === id""", arg=item["id"])
        tiles.wait()
        x, y = page.locator(".world-map").evaluate("""e=>{
            const point = JSON.parse(e.dataset.selectedAircraft), box = e.getBoundingClientRect();
            return [box.left+point.x,box.top+point.y];
        }""")
        path = out / ("atlas-" + family + ".png")
        page.screenshot(path=path, scale="css")
        with Image.open(path) as image:
            matches = [crop for a,b,crop in blobs(image, max_size=48) if math.hypot(x-a,y-b)<6]
        assert len(matches) == 1, (path, x, y, len(matches))
        scores = {name:match(matches[0]) for name,match in templates.items()}
        residual, angle = scores[family]
        error = abs((angle-heading+180)%360-180)
        results["atlas"].append({"type":code, "family":family, "heading":heading, "error":error, "scores":scores})
        print("Atlas", code, "best", min(scores, key=scores.get), "error", round(error,2), flush=True)
        assert min(scores,key=scores.get) == family and residual < .20 and error < 8, scores
    assert len(symbols) == len(expected)
    page.close()


def globe():
    page = visit("3d")
    assets = []
    page.on("response",lambda r:assets.append(r.url.split("/")[-1]) if r.url.endswith(".glb") else None)
    page.goto(BASE, wait_until="domcontentloaded")
    wait_for_globe(page)
    host = page.locator(".immersive-globe")
    models = host.get_attribute("data-aircraft-model") == "3d-model"
    assert models or engine == "chromium"
    assert not assets, assets
    flights = by_button(page.locator(".cinema-nav"), "Flights")
    for item in reports:
        code = item["details"]["aircraftType"]
        family = expected[code]
        if flights.get_attribute("aria-pressed") != "true":
            flights.click()
        row = page.locator(".cinema-flight-row-select").filter(has_text=item["title"])
        if models:
            target = "turboworld-" + family + ".glb"
            assert target not in assets, assets
            with page.expect_response("**/models/" + target, timeout=40000) as response:
                row.click()
            assert response.value.status == 200, response.value.status
        else:
            row.click()
        expect(host).to_have_attribute("data-camera-mode", "follow", timeout=30000)
        expect(host).to_have_attribute("data-selected-airframe", family, timeout=30000)
        expect(host).to_have_attribute("data-selected-visual", "model" if models else "symbol", timeout=40000)
        expect(page.locator(".cinema-error, .cesium-widget-errorPanel")).to_have_count(0)
        page.evaluate("() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))")
        point = json.loads(host.get_attribute("data-motion-sample"))
        assert point["id"] == item["id"]
        path = out / ("follow-" + family + ".png")
        page.screenshot(path=path, scale="css")
        pixels = painted_model(path,point) if models else None
        results["globe"].append({"type":code,"family":family,"pixels":pixels})
        print("Globe",code,family,pixels,flush=True)
    results["assets"] = assets
    if models:
        assert sorted(assets) == sorted("turboworld-" + family + ".glb" for family in expected.values())
    page.close()


with sync_playwright() as pw:
    browser = launch(pw,engine)
    try:
        atlas()
        globe()
        assert not results["errors"], results["errors"]
    except Exception:
        if browser.contexts:
            browser.contexts[-1].pages[-1].screenshot(path=out / "failure.png", scale="css")
        raise
    finally:
        (out / "report.json").write_text(json.dumps(results,indent=2))
        browser.close()
