"""Measure real camera pins, including paint, cleanup and picking after regrouping.

Exercise the bundled catalogue at fixed coordinates. No external camera is
opened. The selected station returns a small, controlled test image.
"""
import json
import os
import re
import time

from PIL import Image
from playwright.sync_api import sync_playwright, expect

from browser_helpers import BASE, OUTPUT, by_button, launch, new_page, wait_for_globe

engine = os.getenv("TW_ENGINE", "chromium")
out = OUTPUT / ("globe-pins-" + engine)
out.mkdir(parents=True, exist_ok=True)
report = {"engine": engine, "errors": [], "rows": []}

inspect = """(() => {
  let engine;
  Object.defineProperty(window, "Cesium", {configurable:true, get(){return engine}, set(module) {
    class Viewer extends module.Viewer {
      constructor(...args) {
        super(...args);
        let rendered = 0, painted = 0, missing = 0;
        this.scene.postRender.addEventListener(() => {
          rendered = Number(document.querySelector(".immersive-globe")?.dataset.cameraMarkers ?? 0);
          if(!rendered) {painted=0; return;}
          const m=window.readMarkers();
          painted=m.ready.length;
          // Even before Cesium finishes uploading its glyphs, the
          // underlying dots must cover the group locations.
          const symbols=new Set([...m.ready,...m.dots]);
          missing+=m.halos.filter(id=>!symbols.has(id)).length;
        });
        window.readMarkers = () => {
          const layers = this.scene.primitives;
          const dots=[], halos=[], ready=[], buffers=[], drawn=[];
          for(let i=0; i<layers.length; i++){
            const layer=layers.get(i);
            const dot=layer instanceof module.PointPrimitiveCollection;
            if(!dot && !(layer instanceof module.BillboardCollection)) continue;
            let count=0;
            for(let j=0; j<layer.length; j++){
              const item=layer.get(j);
              if(typeof item.id !== "string")continue;
              count++;
              if(!item.show)continue;
              if(dot){dots.push(item.id);continue;}
              halos.push(item.id);
              if(item.ready) {
                ready.push(item.id);
                const p=item.computeScreenSpacePosition(this.scene);
                drawn.push([item.id,Math.round(p.x*10)/10,Math.round(p.y*10)/10,item.image]);
              }
            }
            if(count)buffers.push([dot?'points':'billboards',count]);
          }
          const host=document.querySelector(".immersive-globe").dataset;
          return {
            rendered, painted, missing, markers:Number(host.cameraMarkers), groups:Number(host.cameraClusters),
            dots,halos,ready,drawn,buffers,view:JSON.parse(host.view),ms:Math.round(performance.now())
          };
        };
      }
    }
    engine={...module,Viewer};
  }});
})();"""

def clusters_on_screen(path, row):
    """Count clusters whose characteristic teal ring is on the displayed frame."""
    with Image.open(path) as im:
        photo = im.convert("RGB")
    free, drawn = [], []
    for station, x, y, sprite in row["drawn"]:
        if not sprite.startswith("camera-cluster-"):
            continue
        # Exclude the opaque directory and all controls, including key.
        if not (401 <= x < 940 and 124 <= y < 655 and (x < 742 or y < 218 or y > 306)):
            continue
        free.append(station)
        cx, cy = round(x),round(y)
        section = photo.crop((cx-20, cy-20, cx+21, cy+21))
        count = 0
        for row_y in range(41):
            for col in range(41):
                if 10**2 <= (col-20)**2+(row_y-20)**2 <= 19**2:
                    r, g, b = section.getpixel((col, row_y))
                    if g >= 142 and b >= 135 and g >= r+33 and b >= r+28 and abs(g-b) <= 45:
                        count += 1
        if count >= 24:
            drawn.append(station)
    return len(drawn), len(free)


def measure(page, name, expect_empty=False):
    page.wait_for_function("""empty=>{
        const m = window.readMarkers();
        return (empty ? m.markers===0 : m.markers>0) && m.rendered===m.markers &&
          m.painted===m.markers && m.ready.length===m.markers;
    }""", arg=expect_empty, timeout=60000)
    row = page.evaluate("readMarkers()")
    row["label"] = name
    report["rows"].append(row)
    print(engine, name, row["markers"], "markers", row["buffers"], row["ms"])
    assert row["missing"] == 0, (name, "blank symbols before first paint", row["missing"])
    assert row["markers"] == len(set(row["halos"])) == len(row["ready"])
    assert row["markers"]-row["groups"] == len(set(row["dots"]))
    assert set(row["dots"]) <= set(row["halos"])
    # The atlas may be uploaded after ready changes. Verify the actual
    # compositor output, without injecting an extra requestRender call.
    file = out / (name + ".png")
    deadline = time.monotonic() + 12
    while True:
        page.screenshot(path=file, scale="css")
        shown, visible = clusters_on_screen(file, row)
        if expect_empty or (visible >= 4 and shown == visible):
            break
        assert time.monotonic() < deadline, (name, shown, visible, row["ms"])
        page.wait_for_timeout(300)
    row["visibleClusters"] = visible
    row["paintedClusters"] = shown
    # A cluster may use one point and one halo. Hidden directory
    # entries must not each retain an invisible pair of primitives.
    allocated = sum(count for _, count in row["buffers"])
    assert allocated <= 2 * row["markers"], (name, allocated, row["markers"])
    return row


with sync_playwright() as pw:
    browser = launch(pw, engine)
    page = new_page(browser, 1024, 720, "3d", report["errors"])
    page.set_default_timeout(45000)
    try:
        page.add_init_script(inspect)
        page.route("https://weathercam.digitraffic.fi/**", lambda route: route.fulfill(
            headers={"Access-Control-Allow-Origin": "*"}, content_type="image/svg+xml",
            body='<svg xmlns="http://www.w3.org/2000/svg" width="480" height="270">'
                 '<text x="30" y="135">Controlled camera selection check</text></svg>'))
        page.route(BASE + "/api/**", lambda route: route.fulfill(json={
            "items": [], "source": "Camera layout check", "status": "available", "updatedAt": "2026-12-30T00:00:00Z"}))
        page.goto(BASE + "/?view=3d&lon=25.6&lat=63.8&height=780000&heading=0&pitch=-90&scanLat=63.8&scanLon=25.6",
                  wait_until="domcontentloaded")
        wait_for_globe(page)
        by_button(page, "Cameras").click()
        panel = page.get_by_role("region", name="Cameras controls")
        by_button(panel, "Browse all").click()
        area = panel.get_by_label("3D camera area")
        expect(area.locator("option", has_text="Finland")).to_have_count(1, timeout=55000)
        text = panel.locator(".cinema-camera-results .cinema-camera-count")
        expect(text).to_contain_text(re.compile(r"\bof [\d,]+ cameras\b"))
        report["count"] = text.inner_text()
        print(report["count"])
        total = re.search(r"\bof ([\d,]+) cameras\b", report["count"])[1]
        assert int(total.replace(",", "")) > 7000
        first = measure(page, "all")
        assert first["groups"] > 0
        area.select_option("Japan")
        second = measure(page, "away", True)
        assert not second["markers"]
        area.select_option("Finland")
        local = measure(page, "finland")
        assert all(key.startswith("fintraffic-") for key in local["halos"]), local["halos"][:4]
        area.select_option("")
        third = measure(page, "restored")
        assert sorted(first["drawn"]) == sorted(third["drawn"])
        # Pick through Cesium after a zoom has reassigned graphics. A
        # stale ID here opens the camera that occupied the old slot.
        # The centre of the map is rural and has almost no clusters
        # after zooming. Pick the densest unobstructed group instead.
        choices = [item for item in third["drawn"] if item[0].startswith("fintraffic-") and
                   item[3].startswith("camera-cluster-") and 422 < item[1] < 715 and 150 < item[2] < 605]
        _, x, y, sprite = max(choices, key=lambda item: int(item[3].split("-")[-1]))
        report["zoomTarget"] = [sprite, x, y]
        page.mouse.click(x, y)
        page.wait_for_function("readMarkers().view.height < 155000", timeout=40000)
        wait_for_globe(page, stable_ms=1600)
        close = measure(page, "regional")
        before = set(first["halos"])
        station, x, y, _ = next(item for item in close["drawn"] if
                                item[0].startswith("fintraffic-") and item[0] not in before and
                                item[3] == "camera-glow-ring" and 410 < item[1] < 730 and 116 < item[2] < 634)
        page.mouse.click(x, y)
        player = page.locator(".tw-camera-player")
        expect(player).to_have_attribute("data-camera-id", station, timeout=30000)
        expect(player.locator("img")).to_have_js_property("naturalWidth", 480)
        report["selected"] = station
        assert not report["errors"], report["errors"]
    except Exception:
        page.screenshot(path=out / "failure.png")
        raise
    finally:
        (out / "report.json").write_text(json.dumps(report, indent=2))
        page.close()
        browser.close()
