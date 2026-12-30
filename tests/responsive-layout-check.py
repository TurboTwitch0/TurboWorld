"""Rendered controls, tap targets and map visibility in real Chromium/WebKit contexts."""
import argparse
import json
import re
import time
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright, expect
from browser_helpers import BASE, OUTPUT, launch, new_page, wait_for_globe, by_button

sizes = [(320,568), (360,800), (390,844), (430,932), (844,390), (768,1024), (1280,860), (1920,1080)]
parser = argparse.ArgumentParser()
parser.add_argument("--engine", choices=["chromium","webkit"], default="chromium")
parser.add_argument("--view", choices=["3d","atlas","both"], default="both")
parser.add_argument("--widths", type=int, nargs="*")
parser.add_argument("--select", action="store_true")
args = parser.parse_args()
out = OUTPUT / ("responsive-" + args.engine)
out.mkdir(parents=True, exist_ok=True)

# Record each visible control and the element at its center. Controls below the
# fold of a scrollable panel are tested by their functional workflows instead.
measure = """() => {
  const bounds = node => {
    const r = node.getBoundingClientRect();
    return [r.x,r.y,r.width,r.height].map(Math.round);
  };
  const info = node => (node.className?.baseVal||node.className||node.tagName).toString().slice(0,90);
  const controls = [];
  for (const el of document.querySelectorAll("button, [role=button], input:not([type=hidden]), select, summary, a[href]")) {
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    if (!r.width || !r.height || getComputedStyle(el).visibility==="hidden") continue;
    let clipped = false;
    for (let ancestor=el.parentElement;ancestor;ancestor=ancestor.parentElement) {
      const a=ancestor.getBoundingClientRect(), style=getComputedStyle(ancestor);
      if ((style.overflowY!=="visible" && (y<a.top+ancestor.clientTop || y>=a.top+ancestor.clientTop+ancestor.clientHeight)) ||
          (style.overflowX!=="visible" && (x<a.left+ancestor.clientLeft || x>=a.left+ancestor.clientLeft+ancestor.clientWidth))) {
        clipped = true; break;
      }
    }
    if (clipped) continue;
    const top = document.elementFromPoint(x,y);
    controls.push({name:(el.getAttribute('aria-label')||el.title||el.innerText||el.placeholder||info(el)).slice(0,65),
      attribution: !!el.closest('.cinema-credits,.maplibregl-ctrl-attrib'),
      box:bounds(el), class: info(el), blocked:el.contains(top) || el.disabled ? null : top?info(top):"offscreen",
      outside: r.left < -0.5 || r.top < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5,
      small: r.width<42 || r.height<42, overflow:el.scrollWidth-el.clientWidth});
  }
  const map=document.querySelector('.immersive-globe, .world-map');
  const regions={};
  for(const selector of ['.map-area','.cinema-panel','.cinema-nav','.cinema-flight-hud','.cinema-view-controls',
    '.cinema-map-key','.cinema-map-zoom','.cinema-footer','.cinema-credits','.cinema-header','.rich-card',
    '.maplibregl-ctrl-attrib','.map-search-wrap','.map-tools','.map-bottom-controls','.live-flight-panel',
    '.mobile-pulse-toggle','.mobile-layer-toggle','.pulse-sidebar','.primary-feature-nav','.system-bar']) {
    const el=Array.from(document.querySelectorAll(selector)).find(e=>e.getClientRects().length && getComputedStyle(e).visibility!=='hidden');
    if (el) regions[selector]=bounds(el);
  }
  return {width:innerWidth,height:innerHeight,overflow:document.documentElement.scrollWidth-innerWidth,
    controls,regions,diagnostics:{...map?.dataset}, map: map ? bounds(map):null,
    resources:performance.getEntriesByType("resource").filter(r=>r.name.endsWith(".js")).map(r=>[r.name.split('/').pop(),r.decodedBodySize])};
}"""

def check_globe_tools(pg, report):
    # Checking the centre alone misses clipped end buttons, narrow targets
    # and labels spilling over the next tool on compact phones.
    nav = pg.get_by_role("navigation", name="3D workspace tools")
    metrics = nav.evaluate("""nav => {
      const dock = nav.getBoundingClientRect();
      const footer = document.querySelector('.cinema-footer').getBoundingClientRect();
      const buttons = Array.from(nav.querySelectorAll('button')).map(btn => {
        const b = btn.getBoundingClientRect();
        const label = btn.querySelector('span')?.getBoundingClientRect();
        return {name:btn.innerText, width:b.width, height:b.height,
          inside:b.left >= dock.left-0.5 && b.right <= dock.right+0.5 &&
            b.top >= dock.top-0.5 && b.bottom <= dock.bottom+0.5,
          labelInside:!label || (label.left >= b.left-0.5 && label.right <= b.right+0.5),
          hit:btn.contains(document.elementFromPoint(b.left+b.width/2,b.top+b.height/2))};
      });
      return {buttons, creditGap:footer.top-dock.bottom};
    }""")
    report["globeTools"] = metrics
    if len(metrics["buttons"]) != 7 or metrics["creditGap"] < -0.5:
        report["failures"].append(f"Incomplete or overlapping globe dock: {metrics}")
    for button in metrics["buttons"]:
        if (min(button["width"], button["height"]) < 44 or not button["hit"]
                or not button["inside"] or not button["labelInside"]):
            report["failures"].append(f"Small, clipped or blocked globe tool: {button}")


def snapshot(pg, filename, report):
    metrics = pg.evaluate(measure)
    pg.screenshot(path=out / (filename + ".png"), scale="css",timeout=60000)
    report["views"][filename] = metrics
    blocked = [control["name"]+" / "+str(control["blocked"]) for control in metrics["controls"] if control["blocked"]]
    if blocked:
        report["overlap"][filename] = blocked
    if metrics["overflow"] > 0:
        report["failures"].append("Horizontal document overflow at " + filename)
    outside = [f"{control['name']} {control['box']}" for control in metrics["controls"] if control["outside"]]
    if outside:
        report["failures"].append(f"Control extends past the viewport at {filename}: {outside[:4]}")
    if metrics["width"] <= 900:
        links = [el for el in metrics["controls"] if el["attribution"]]
        if not links:
            report["failures"].append("No visible attribution controls at " + filename)
        for link in links:
            if link["box"][3] < 44 or link["box"][2] < 42 or link["overflow"] > 1:
                report["failures"].append(f"Small or clipped attribution at {filename}: {link}")
    regions = metrics["regions"]
    if ".maplibregl-ctrl-attrib" in regions:
        top = regions[".maplibregl-ctrl-attrib"][1]
        for name in (".map-tools", ".map-bottom-controls", ".mobile-layer-toggle",".mobile-pulse-toggle", ".rich-card"):
            box = regions.get(name)
            if box and box[1]+box[3] > top + 1:
                report["failures"].append(f"{name} overlaps credit row {top} at {filename}")
    print(filename, "overflow",metrics["overflow"],"blocked",blocked[:4],flush=True)
    return metrics

def without_query(url):
    parsed = urlparse(url)
    return (parsed.hostname or "") + parsed.path[:128]


def check_flight_zoom(pg, filename, flight_id):
    # At normal flight-card offsets two centre zooms can push the aircraft
    # completely out of view. Wait for each *real* zoom and check the hit target.
    readout = pg.locator(".coordinate-readout")
    level = float(re.search(r"Z ([0-9.]+)", readout.text_content()).group(1))
    for index, delta in enumerate((1, 1, -1, -1)):
        button = by_button(pg, "Zoom in" if delta > 0 else "Zoom out")
        if pg.viewport_size["width"] <= 900:
            button.tap()
        else:
            button.click()
        level += delta
        expect(readout).to_contain_text(f"Z {level:.1f}", timeout=15000)
        if index == 1:
            pg.screenshot(path=out / (filename + "-zoom.png"), scale="css", timeout=60000)
        marker = pg.locator(".world-map").evaluate("""map => {
            const point = JSON.parse(map.dataset.selectedAircraft || 'null');
            if (!point) return null;
            const rect = map.getBoundingClientRect();
            const target = document.elementFromPoint(rect.left + point.x, rect.top + point.y);
            return {...point, visible: target === map.querySelector('canvas.maplibregl-canvas')};
        }""")
        assert marker and marker["id"] == flight_id and marker["visible"], (filename, level, marker)
    print("PASS", filename, "keeps the selected aircraft visible through two zooms in and out", flush=True)


def check_radar_clearance(pg, filename, report):
    # The centre can remain clear while the badge hides both wings. Check
    # the marker itself after toggling radar on a previously selected flight.
    by_button(pg, "Layers").tap()
    drawer = pg.get_by_role("complementary", name="Map layers")
    drawer.locator(".layer-row").filter(has_text="Weather radar").first.tap()
    if by_button(drawer, "Close layers").is_visible():
        by_button(drawer, "Close layers").tap()
    expect(pg.locator(".radar-timestamp time")).to_be_visible(timeout=40000)
    for state in ("radar", "radar-follow"):
        if state == "radar-follow":
            by_button(pg.locator(".flight-detail"), "Follow aircraft on the map").tap()
            expect(by_button(pg, "Stop following aircraft")).to_be_visible()
        pg.wait_for_function("""() => {
            const map = document.querySelector(".world-map");
            const point = JSON.parse(map?.dataset.selectedAircraft || "null");
            if (!point) return false;
            const r = map.getBoundingClientRect();
            for (let i = 0; i < 16; i++) {
              const x = r.x + point.x + 24 * Math.cos(i * Math.PI / 8);
              const y = r.y + point.y + 24 * Math.sin(i * Math.PI / 8);
              if (document.elementFromPoint(x, y)?.tagName !== "CANVAS") return false;
            }
            return true;
        }""", timeout=15000)
        snapshot(pg, filename + "-" + state, report)


def check_page(pg, view, width, height, filename, report):
    start = time.monotonic()
    pg.set_default_timeout(35000)
    pg.on("console", lambda m:report["console"].append([m.type, m.text[:220].split("?")[0]]) if m.type in ("error","warning") else None)
    pg.on("requestfailed", lambda r:report["network"].append([without_query(r.url), r.failure]))
    pg.on("response", lambda r:report["network"].append([without_query(r.url),r.status]) if r.status>=400 else None)
    pg.goto(BASE, wait_until="domcontentloaded",timeout=65000)
    if view == "3d":
        wait_for_globe(pg)
        expect(pg.locator(".cinema-credits .cesium-credit-expand-link")).to_be_visible()
        pg.wait_for_function("document.querySelector('.immersive-globe').dataset.aircraftIcons>0")
    else:
        pg.wait_for_function("document.querySelector('.world-map')?.dataset.trackedAircraft>0",timeout=65000)
        expect(pg.locator(".maplibregl-ctrl-attrib")).to_be_visible()
        pg.wait_for_timeout(1800)
    report["ready"] = round(time.monotonic() - start, 2)
    metrics = snapshot(pg, filename, report)
    if view == "3d":
        check_globe_tools(pg, report)
    if [metrics["width"],metrics["height"]] != [width,height]:
        report["failures"].append("Unexpected visual viewport size")
    if not args.select:
        return
    if view == "3d":
        # A newer live report can arrive without track or speed and disable
        # Follow/Cockpit. Try the next listed flight in that case.
        nav = pg.get_by_role("navigation", name="3D workspace tools")
        panel = pg.locator(".cinema-panel[aria-label='Flights controls']")
        rows = pg.locator(".cinema-flight-row-select")
        hud = pg.locator(".cinema-flight-hud")
        cockpit = by_button(pg, "Cockpit")
        attempts = []
        for index in range(6):
            if not panel.is_visible():
                by_button(nav, "Flights").click()
                expect(panel).to_be_visible()
            expect(rows.first).to_be_visible(timeout=60000)
            if rows.count() <= index:
                break
            label = rows.nth(index).locator("strong").first.inner_text().strip()
            rows.nth(index).click()
            expect(hud).to_be_visible(timeout=20000)
            try:
                expect(pg.locator(".immersive-globe")).to_have_attribute("data-camera-mode","follow",timeout=15000)
                pg.wait_for_function('''() => {
                    const data=document.querySelector(".immersive-globe")?.dataset;
                    return data?.cameraMode==="follow" && Number.isFinite(JSON.parse(data.motionSample || "{}").screenY)
                }''', timeout=15000)
            except Exception as exc:
                attempts.append([label, "no follow pose: " + str(exc)[:80]])
            for _ in range(8):
                if cockpit.is_enabled():
                    break
                pg.wait_for_timeout(250)
            if cockpit.is_enabled():
                attempts.append([label, "Cockpit enabled"])
                break
            attempts.append([label, "Cockpit disabled by a newer live report"])
            pg.keyboard.press("Escape")
            expect(hud).to_have_count(0, timeout=10000)
            pg.wait_for_timeout(300)
        report["selection"] = attempts
        if not attempts or attempts[-1][1] != "Cockpit enabled":
            raise AssertionError("No listed flight could open Cockpit: " + repr(attempts))
        pg.wait_for_timeout(1800)
        follow = snapshot(pg, filename+"-selected", report)
        pose = json.loads(follow["diagnostics"]["motionSample"])
        x,y = pose["screenX"], pose["screenY"]
        obscured = pg.evaluate('''([x,y]) => {
            const canvas = document.querySelector(".cesium-widget canvas");
            const r = canvas.getBoundingClientRect();
            const points = [[0,0]];
            for (const radius of [10, 16]) for (let i=0;i<8;i++) points.push([radius*Math.cos(i*Math.PI/4), radius*Math.sin(i*Math.PI/4)]);
            return points.map(([dx,dy]) => {
                const el = document.elementFromPoint(r.x + x + dx, r.y + y + dy);
                return el === canvas ? null : [Math.round(dx), Math.round(dy), el ? el.tagName + "." + String(el.className?.baseVal ?? el.className).split(" ")[0] : null];
            }).filter(Boolean);
        }''', [x,y])
        if obscured:
            report["failures"].append("Tracked aircraft marker or ring obscured at " + repr([round(x,1),round(y,1),obscured[:5]]))
        hud_box = follow["regions"].get(".cinema-flight-hud")
        if not hud_box:
            report["failures"].append("Missing selected flight HUD at " + filename)
        else:
            if hud_box[0] < 0 or hud_box[1] < 0 or hud_box[0]+hud_box[2] > width+0.5 or hud_box[1]+hud_box[3] > height+0.5:
                report["failures"].append("Flight HUD outside the viewport at " + filename + ": " + repr(hud_box))
            for name in (".cinema-nav", ".cinema-footer", ".cinema-view-controls", ".cinema-header"):
                box = follow["regions"].get(name)
                if box and box[0] < hud_box[0]+hud_box[2] and box[0]+box[2] > hud_box[0] and box[1] < hud_box[1]+hud_box[3] and box[1]+box[3] > hud_box[1]:
                    report["failures"].append(f"Flight HUD overlaps {name} at {filename}: {hud_box} / {box}")
            summary = hud.locator(".cinema-flight-details > summary")
            if summary.count():
                bounds = summary.evaluate('''button => {
                    const hud = button.closest('.cinema-flight-hud').getBoundingClientRect();
                    const r = button.getBoundingClientRect();
                    return {height:r.height, above:r.top-hud.top, below:hud.bottom-r.bottom};
                }''')
                if bounds["height"] < 44 or min(bounds["above"], bounds["below"]) < 0:
                    report["failures"].append("Compact flight details summary clipped or too small at " + filename + ": " + repr(bounds))
        cockpit.click()
        expect(pg.locator(".immersive-globe")).to_have_attribute("data-camera-mode","cockpit",timeout=30000)
        by_button(pg,"Free view").click()
        expect(pg.locator(".immersive-globe")).to_have_attribute("data-camera-mode","orbit",timeout=30000)
    else:
        if width <= 900:
            by_button(pg,"Activity").click()
        pg.locator(".activity-item").first.click()
        expect(pg.locator(".observation-card")).to_be_visible()
        expect(pg.locator(".flight-detail")).to_be_visible()
        pg.wait_for_timeout(1800)
        pg.wait_for_function("""() => {
            const map = document.querySelector(".world-map");
            const point = JSON.parse(map.dataset.selectedAircraft || "null");
            return point && Number.isFinite(point.x) && Number.isFinite(point.y);
        }""")
        follow = snapshot(pg, filename+"-selected", report)
        marker = json.loads(follow["diagnostics"]["selectedAircraft"])
        mx,my,_,_ = follow["map"]
        x,y = mx+marker["x"], my+marker["y"]
        exposed = pg.evaluate("([x,y])=>document.elementFromPoint(x,y)?.tagName", [x,y])
        if exposed!="CANVAS":
            report["failures"].append("Atlas aircraft obscured at " + repr([x,y,exposed]))
        if width in (320, 844, 1280):
            check_flight_zoom(pg, filename, marker["id"])
        if width == 320:
            check_radar_clearance(pg, filename, report)

failures = {}
with sync_playwright() as p:
    browser = launch(p,args.engine)
    for view in (["atlas","3d"] if args.view=="both" else [args.view]):
        for width,height in sizes:
            if args.widths and width not in args.widths: continue
            key = view+"-"+str(width)
            report = {"engine":args.engine, "errors":[], "network":[], "console":[], "failures":[], "views":{}, "overlap":{}}
            pg = new_page(browser,width,height,view,errors=report["errors"])
            try:
                check_page(pg,view,width,height,key,report)
            except Exception as exc:
                report["failures"].append(str(exc)[:700])
                print("ERROR", key,str(exc)[:170],flush=True)
                try: pg.screenshot(path=out / (key+"-error.png"),scale="css")
                except Exception: pass
            finally:
                if report["failures"] or report["errors"] or report["overlap"]:
                    failures[key] = report["failures"] + report["errors"] + list(report["overlap"])
                (out / (key+".json")).write_text(json.dumps(report,indent=2))
                pg.close()
    browser.close()
if failures:
    raise AssertionError(failures)
