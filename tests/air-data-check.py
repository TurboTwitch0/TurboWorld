"""Verify the direction of the actual rendered bank and compare readings to raw Mode S fields."""
from datetime import datetime, timezone
import json
import os
from pathlib import Path
from statistics import median
import subprocess

from PIL import Image
from playwright.sync_api import expect, sync_playwright
from browser_helpers import BASE, OUTPUT, launch, new_page, by_button, wait_for_globe
from flight_replay import flight_script

root = Path(__file__).resolve().parents[1]
engine = os.environ.get("TW_ENGINE","chromium")
out = OUTPUT / ("bank-" + engine)
out.mkdir(exist_ok=True, parents=True)
data = json.loads((root / "tests/fixtures/air-data.json").read_text())
source = subprocess.check_output(["node","--input-type=module","-e","""
  import { normalizeAircraft, AIRCRAFT_PROVIDERS } from './lib/aircraft.js';
  import { readFileSync } from 'node:fs';
  const {observedAt, aircraft}=JSON.parse(readFileSync('tests/fixtures/air-data.json'));
  const provider=AIRCRAFT_PROVIDERS.find(p=>p.id==='adsb-lol');
  console.log(JSON.stringify(normalizeAircraft({observedAt,aircraft,provider},observedAt)));
"""],cwd=root)
when = datetime.fromtimestamp(data["observedAt"]/1000, timezone.utc)
rows = json.loads(source)
sample = {"flights":{"items":[dict(item,kind="flights") for item in rows], "status":"live",
                     "source":rows[0]["source"], "center":{"lat":1.36,"lon":103.99},
                     "updatedAt":when.isoformat()}, "routes":{}}
result = {"engine":engine, "source":data["provenance"], "errors":[], "checks":[]}


def wing_height(image_path, point):
    # Compare the outboard wings, far outside the small selection symbol.
    # The view is an aft quarter, so the right tip is lower in a right bank.
    x, y = round(point["screenX"]), round(point["screenY"])
    with Image.open(image_path) as image:
        pixels = image.convert('RGB').load()
        edges = []
        for sign in (-1, 1):
            ys = []
            for offset in range(36,60):
                for dy in range(-43,44):
                    r,g,b = pixels[x+sign*offset, y+dy]
                    if b > g+2 and b > 75 and g > r+6 and b-r < 61:
                        ys.append(dy)
            assert len(ys) >= 8, (image_path, sign, len(ys))
            edges.append(median(ys))
    return edges[1] - edges[0]


def check():
    page.clock.set_fixed_time(when)
    page.add_init_script("window.failReference=true;" + flight_script(sample))
    page.goto(BASE + "/?view=3d&lat=1.36&lon=103.99&heading=0&pitch=-90&height=630000&scanLat=1.36&scanLon=103.99",
              wait_until="domcontentloaded")
    wait_for_globe(page)
    globe = page.locator(".immersive-globe")
    models = globe.get_attribute("data-aircraft-model") == "3d-model"
    assert models or engine=="chromium"
    hud = page.locator(".cinema-flight-hud")
    for index, raw in enumerate(data["aircraft"]):
        name = raw["flight"].strip()
        flights = by_button(page.locator(".cinema-nav"),"Flights")
        if flights.get_attribute("aria-pressed") != "true":
            flights.click()
        page.locator(".cinema-flight-row-select").filter(has_text=name).click()
        expect(globe).to_have_attribute("data-selected-visual", "model" if models else "symbol",timeout=40000)
        page.wait_for_function("""id=>JSON.parse(document.querySelector('.immersive-globe')
          .dataset.motionSample || '{}').id === id""",arg=raw["hex"])
        page.evaluate("() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))")
        path = out / (name+".png")
        page.screenshot(path=path,scale="css")
        point = json.loads(globe.get_attribute("data-motion-sample"))
        delta = wing_height(path,point) if models else None
        print(name,raw.get("roll"),"right minus left wing height (px)",delta,flush=True)
        result["checks"].append({"title":name,"bank":raw.get("roll"),"wingDeltaPx":delta})
        if not hud.locator("details").evaluate("e=>e.open"):
            hud.locator("summary").click()
        info = hud.locator(".cinema-flight-identity")
        bank = ["22.15° right","24.79° left",None,"0° · Level"][index]
        for key, label, value in (("roll","Bank angle",bank),("tas","True airspeed",str(raw.get("tas"))+" kt"),
                                  ("ias","Indicated airspeed",str(raw["ias"])+" kt"),("mach","Mach",str(raw["mach"]))):
            field = info.locator("div").filter(has=page.get_by_text(label,exact=True))
            if key in raw:
                expect(field.locator("dd")).to_have_text(value)
            else:
                expect(field).to_have_count(0)
        if index == 0:
            page.screenshot(path=out/"readings.png",scale="css")
        hud.locator("summary").click()
    if models:
        right,left,missing,level = [r["wingDeltaPx"] for r in result["checks"]]
        assert right > 15 and left < -15 and abs(missing-level) <= 5, result["checks"]
    assert not result["errors"],result["errors"]


with sync_playwright() as pw:
    browser=launch(pw,engine)
    try:
        page=new_page(browser,1120,800,"3d",result["errors"])
        check()
    except Exception:
        page.screenshot(path=out/"failure.png",scale="css")
        raise
    finally:
        (out/"report.json").write_text(json.dumps(result,indent=2))
        browser.close()
