"""Reproduce Atlas gestures and race conditions with three archived ADS-B reports.

Only the regional aircraft responses and airport references are replayed. Never
rewrite an observation or timestamp. The clock starts at the time of capture.
For current upstream checks see live-flight-ui-check.py and verify_live.py.
"""
import json
import os
from datetime import timedelta

from PIL import Image
from playwright.sync_api import expect, sync_playwright

from browser_helpers import AtlasTiles, BASE, OUTPUT, by_button, launch, new_page
from flight_replay import capture, replay, when

engine = os.environ.get("TW_ENGINE", "chromium")
folder = OUTPUT / ("flight-navigation-" + engine)
folder.mkdir(parents=True, exist_ok=True)
errors, checks = [], []
results = {"engine": engine, "replay": capture["provenance"], "errors": errors, "checks": checks}


def passed(message):
    checks.append(message)
    print("PASS", message, flush=True)


def snap(name):
    page.wait_for_timeout(250)
    path = folder / (name + ".png")
    page.screenshot(path=path, scale="css")
    return path


def select(name):
    if not page.locator(".pulse-sidebar").is_visible():
        by_button(page, "Activity").click()
    row = page.locator(".flight-row").filter(has=page.get_by_role("heading", name=name, exact=True))
    row.click()
    expect(card.locator("h2")).to_have_text(name)


def zoom_settled(level):
    page.wait_for_function("""z => document.querySelector('.coordinate-readout')
      ?.textContent.includes('Z '+z.toFixed(1))""", arg=level)


def selected_visible(*, full_ring=False):
    page.wait_for_function("""fullRing => {
      const host = document.querySelector('.world-map');
      const p = JSON.parse(host.dataset.selectedAircraft||'null');
      const r = host.getBoundingClientRect();
      if (!p) return false;
      const clear=(dx,dy)=>document.elementFromPoint(r.x+p.x+dx,r.y+p.y+dy)===host.querySelector('canvas.maplibregl-canvas');
      if (!clear(0,0)) return false;
      if (fullRing) for(let i=0;i<16;i++){
        const angle = i*Math.PI/8;
        if (!clear(Math.cos(angle)*28,Math.sin(angle)*28)) return false;
      }
      return true;
    }""", arg=full_ring)
    return page.locator(".world-map").evaluate("""host=>{
      const p=JSON.parse(host.dataset.selectedAircraft),r=host.getBoundingClientRect();
      return [p.x+r.x,p.y+r.y];
    }""")


def check_curve(name):
    # Evaluate the rendered raster independently. Mixed line/point data must
    # never create a second straight line between the airport coordinates.
    file = snap(name)
    ends = page.locator(".route-endpoint").evaluate_all("""elements => elements.map(el=>{
      const r=el.getBoundingClientRect(), label=el.firstChild.getBoundingClientRect();
      const box=document.querySelector('.flight-detail').getBoundingClientRect();
      return {x:r.x,y:r.y,text:el.innerText,clear:label.top>0&&label.left>0&&
        label.right<=innerWidth&&label.bottom<innerHeight&&
        (label.bottom<box.top||label.right<box.left||label.left>box.right)};
    })""")
    assert len(ends) == 2 and all(item["clear"] for item in ends), ends
    left, right = sorted(ends, key=lambda pt: pt["x"])
    width = right["x"] - left["x"]
    assert width > 100, ends
    pixels = Image.open(file).convert("RGB")
    curved = straight = 0
    for x in range(round(left["x"] + width*.25), round(left["x"] + width*.75)):
        t = (x-left["x"])/width
        y_chord = left["y"]*(1-t) + right["y"]*t
        for y in range(max(0, round(y_chord - width*.35)), min(round(y_chord + 4), pixels.height)):
            r, g, b = pixels.getpixel((x, y))
            if not (b > 213 and b-g > 50 and r-g >= 10 and g > 125):
                continue
            if y < y_chord - 7:
                curved += 1
            if abs(y-y_chord) < 4:
                straight += 1
    results[name] = {"curvePixels": curved, "chordPixels": straight, "endpoints": ends}
    assert curved > width*.18 and straight < 5, results[name]


def resize_atlas(width, height):
    """A canvas resize discards the whole drawing buffer, even for identical sizes."""
    canvas = page.locator(".world-map canvas.maplibregl-canvas")
    canvas.evaluate("""c => {
        window.sizes = { width:[], height:[] };
        window.canvasResize = new MutationObserver(events => {
            for (const e of events) sizes[e.attributeName].push(Number(e.oldValue));
        });
        canvasResize.observe(c,{attributes:true,attributeOldValue:true,attributeFilter:["width","height"]});
    }""")
    page.set_viewport_size({"width":width,"height":height})
    page.wait_for_function("""([w,h]) => {
        const host=document.querySelector(".world-map"), canvas=host.querySelector("canvas.maplibregl-canvas");
        return innerWidth===w && innerHeight===h && sizes.width.length>0 &&
            canvas.style.width===host.clientWidth+'px' && canvas.style.height===host.clientHeight+'px';
    }""",arg=[width,height])
    page.wait_for_timeout(300)
    sample = canvas.evaluate("""c => {
        canvasResize.disconnect();
        const host=c.closest(".world-map");
        return {...sizes, pixelRatio:Number(host.dataset.pixelRatio), final:[c.width,c.height],
            css:[host.clientWidth,host.clientHeight]};
    }""")
    results.setdefault("resizes", []).append(sample)
    assert len(sample["width"]) == len(sample["height"]) > 0, sample
    path = list(zip(sample["width"],sample["height"])) + [tuple(sample["final"])]
    assert all(a!=b for a,b in zip(path,path[1:])), sample
    for size,css in zip(sample["final"],sample["css"]):
        assert abs(size-css*sample["pixelRatio"]) <= 1, sample
    passed(f"Atlas resized its drawing buffer {len(path)-1} time(s) at {width} × {height} with no duplicate reset")


def check_callsign():
    """Keep the selected aircraft identifiable while reading a long report."""
    title = card.get_by_role("heading", level=2, name="SWA1677", exact=True)
    detail = by_button(card, "Details")
    for w, h in [(1280, 860), (768, 1024), (611, 814)]:
        if w != 1280:
            resize_atlas(w, h)
        expect(title).to_have_count(1)
        expect(card.locator(".flight-identity")).to_contain_text("B38M · N8721J")
        detail.click()
        expect(detail).to_have_attribute("aria-expanded", "true")
        page.wait_for_function("""() => document.querySelector('.flight-detail').scrollTop > 0""")
        page.wait_for_timeout(140)
        # elementFromPoint also catches actions hidden under the sticky header.
        info = card.evaluate("""el => {
            const header = el.querySelector("header"), title = header.querySelector("h2");
            const covered = node => {
                if (!node) return true;
                const r = node.getBoundingClientRect();
                return !node.contains(document.elementFromPoint(r.x + r.width/2, r.y + r.height/2));
            };
            return {
                titleHeight: title?.clientHeight, clip: el.scrollWidth - el.clientWidth, hidden: covered(title),
                actions: [...el.querySelectorAll(".flight-actions button")].map(b => {
                    const r = b.getBoundingClientRect();
                    return [r.width, r.height, covered(b)];
                })
            };
        }""")
        assert not info["hidden"] and info["clip"] <= 1 and info["titleHeight"] < 30, info
        assert len(info["actions"]) == 4 and all(min(x, y) >= 44 and not hidden
                                               for x, y, hidden in info["actions"]), info
        snap(f"details-{w}")
        card.evaluate("el => el.scrollTop = el.scrollHeight")
        expect(title).to_be_in_viewport(ratio=0.99)
        assert title.evaluate("""el => {
            const r=el.getBoundingClientRect();
            return el.contains(document.elementFromPoint(r.x+r.width/2, r.y+r.height/2));
        }""")
        detail.click()
        expect(detail).to_have_attribute("aria-expanded", "false")
        page.wait_for_function("""() => document.querySelector('.flight-detail').scrollTop === 0""")
    resize_atlas(1280, 860)
    passed("The callsign remains visible and all flight actions fit when reading details on a narrow tablet")


def check_pacific(name):
    """Require the short Pacific crossing and a single painted copy.

    A valid GeoJSON line alone is insufficient. A wrap can put the HKG
    label in Europe or repeat a whole flight on a wide, shallow display.
    """
    tiles.wait()
    assert not tiles.failures, tiles.failures[:4]
    point = selected_visible()
    file = snap(name)
    geometry = page.evaluate("""() => {
      const box = el => {
        const r = el.getBoundingClientRect();
        return [r.left,r.top,r.right,r.bottom].map(Math.round);
      };
      const ends = {};
      for (const el of document.querySelectorAll('.route-endpoint')) {
        const b = box(el), label = box(el.firstElementChild);
        const clear = document.elementFromPoint((label[0]+label[2])/2,(label[1]+label[3])/2)?.tagName;
        ends[el.innerText] = {x:b[0],y:b[1],label,clear};
      }
      return {ends, canvas:box(document.querySelector('.world-map')),
        card:box(document.querySelector('.flight-detail'))};
    }""")
    start, end = [geometry["ends"][code] for code in ("HKG", "JFK")]
    assert end["x"] - start["x"] > 100, geometry
    assert start["clear"] == end["clear"] == "CANVAS", geometry
    assert abs(point[0]-end["x"]) < 5 and abs(point[1]-end["y"]) < 5, (point, geometry)
    assert card.evaluate("el => el.scrollHeight <= el.clientHeight + 1")
    img = Image.open(file).convert("RGB")
    excluded = [geometry["card"], start["label"], end["label"]]
    left, top, right, bottom = geometry["canvas"]
    inside = outside = 0
    for y in range(top, bottom):
        for x in range(left, right):
            r, g, b = img.getpixel((x,y))
            if not (b > 213 and b-g > 50 and r-g >= 10 and g > 125):
                continue
            if any(x1-3 <= x <= x2+3 and y1-3 <= y <= y2+3 for x1,y1,x2,y2 in excluded):
                continue
            if start["x"]-9 <= x <= end["x"]+9:
                inside += 1
            else:
                outside += 1
    results[name] = {**geometry, "arcPixels": inside, "repeatedPixels": outside}
    assert inside > 65 and outside < 5, results[name]
    if name in ("date-line-320", "date-line-844"):
        # The endpoints and vector outlines can render over a missing
        # raster even after MapLibre reports all tiles loaded. Sample
        # unobstructed patches of the actual dark basemap on both wraps.
        coverage = {}
        for key, anchor, dx, dy in (("HKG", start, -45, -65), ("JFK", end, 28, -50)):
            x, y = round(anchor["x"] + dx), round(anchor["y"] + dy)
            patch = img.crop((x, y, x + 31, y + 38))
            # The background has red 8. Ocean and land both exceed 25.
            red = patch.histogram()[:256]
            coverage[key] = sum(red[25:]) / sum(red)
        results[name]["basemapCoverage"] = coverage
        assert min(coverage.values()) > .85, (name, coverage)


def check_follow():
    page.set_viewport_size({"width":1280, "height":860})
    page.wait_for_timeout(650)
    by_button(card, "Follow aircraft on the map").click()
    by_button(page, "Zoom in").click(click_count=4, delay=25)
    zoom_settled(13)
    anchor = selected_visible()
    samples = results["follow"] = []
    for seconds in [2, 5, 10, 15, 19]:
        page.clock.set_fixed_time(when + timedelta(seconds=seconds))
        page.wait_for_function("""age => {
          const map = document.querySelector('.world-map');
          const p=JSON.parse(map.dataset.motionSample||'null');
          return p?.id==='4ba947' && p.ageMs>=age;
        }""", arg=seconds*1000)
        page.wait_for_function("""anchor => {
          const host=document.querySelector('.world-map');
          const r=host.getBoundingClientRect();
          const p=JSON.parse(host.dataset.selectedAircraft||'null');
          return p?.id==='4ba947' && Math.hypot(r.x+p.x-anchor[0],r.y+p.y-anchor[1])<2;
        }""", arg=anchor, timeout=5000)
        pos = selected_visible()
        sample = json.loads(page.locator(".world-map").get_attribute("data-motion-sample"))
        samples.append(dict(elapsed=seconds, point=pos, sample=sample))
    assert len({s["sample"]["sourceTime"] for s in samples}) == 1
    assert samples[0]["sample"]["lat"] - samples[-1]["sample"]["lat"] > .02
    assert samples[-1]["sample"]["mode"] == "stale"
    assert samples[-1]["sample"]["lat"] == samples[-2]["sample"]["lat"]
    expect(card.locator(".flight-report-health")).to_contain_text("Position held")
    expect(by_button(card,"Stop following aircraft")).to_have_attribute("aria-pressed","true")
    image = Image.open(snap("held-follow")).convert("RGB")
    x,y = map(round, anchor)
    # Require the painted selection ring, independent of the projected point.
    pixels = image.load()
    gold = sum(1 for dx in range(x-30,x+31) for dy in range(y-30,y+31)
               for r,g,b in (pixels[dx,dy],)
               if r > 175 and g > 130 and b < 175 and r > b*1.35)
    results["selectedRingPixels"] = gold
    assert gold > 60, gold
    passed("At zoom 13 Follow stays centred on one report, holds at 15 seconds and preserves the painted marker")


def check_short_screen():
    for width, height in [(320, 568), (568, 320), (844, 390)]:
        page.set_viewport_size({"width":width, "height":height})
        expect(card).to_have_attribute("data-short-flight","true")
        page.wait_for_timeout(600)
        selected_visible(full_ring=True)
        assert card.evaluate("c => c.scrollHeight <= c.clientHeight + 1")
        for name in ["Follow aircraft on the map", "Recenter aircraft", "Route", "Details", "Nearby"]:
            button = by_button(card, name)
            expect(button).to_be_in_viewport(ratio=1)
            assert button.evaluate("""b => {
              const r = b.getBoundingClientRect();
              return r.width >= 44 && r.height >= 44 &&
                b.contains(document.elementFromPoint(r.x + r.width/2, r.y + r.height/2));
            }"""), (name, button.bounding_box())
        snap("short-" + str(width))
        by_button(card, "Details").click()
        expect(card.locator(".route-airports")).to_contain_text("IST")
        expect(card.locator(".rich-data-list")).to_contain_text("-832 ft/min")
        selected_visible(full_ring=True)
        by_button(card, "Details").click()
        if width == 320:
            by_button(card, "Follow aircraft on the map").click()
            expect(by_button(card, "Stop following aircraft")).to_be_visible()
        by_button(card, "Route").click()
        expect(card).to_contain_text("Unconfirmed")
        expect(page.locator(".route-endpoint")).to_have_count(2)
        by_button(card, "Aircraft").click()
        expect(card.locator("h2")).to_have_text("THY1")
        zoom_settled(9)
        if width == 320:
            expect(by_button(card,"Stop following aircraft")).to_have_attribute("aria-pressed","true")
            by_button(card, "Stop following aircraft").click()
        else:
            expect(by_button(card,"Follow aircraft on the map")).to_have_attribute("aria-pressed","false")
    passed("All five flight controls fit and respond on short screens. Full readings remain available in Details")


def run():
    page.clock.set_fixed_time(when)
    page.add_init_script("window.delayReference = true;" + replay)
    # Keep aircraft tiles pending during the route fit, without delaying
    # the original selection. The arc and selected feature must paint both
    # before the worker catches up and after the queued work is released.
    page.add_init_script("""(() => {
      const post = Worker.prototype.postMessage;
      const held = [];
      let defer = false;
      window.deferRouteTiles = () => { defer = true; };
      Worker.prototype.postMessage = function(message, ...args) {
        if (defer && ["aircraft", "flight-reference"].includes(message?.data?.source)) {
          held.push(() => post.call(this, message, ...args));
          return;
        }
        return post.call(this, message, ...args);
      };
      window.heldRouteMessages = () => held.length;
      window.flushRouteMessages = () => {
        defer = false;
        for (const send of held.splice(0)) send();
      };
    })()""")
    page.goto(BASE, wait_until="domcontentloaded")
    expect(page.locator(".flight-row")).to_have_count(3, timeout=60000)
    page.wait_for_function("document.querySelector('.world-map')?.dataset.trackedAircraft === '3'")
    assert page.evaluate("references") == []
    select("THY1")
    page.wait_for_function("window.releaseReference !== undefined")
    select("SWA1677")
    expect(card.locator(".route-airports")).to_contain_text("DEN")
    assert page.evaluate("window.cancelled")
    page.evaluate("releaseReference()")
    page.wait_for_timeout(380)
    expect(card.locator(".route-airports")).to_contain_text("LGA")
    expect(card.locator(".route-airports")).not_to_contain_text("IST")
    expect(card.locator(".flight-metrics")).to_contain_text("4,000")
    passed("Only the selected callsign is looked up. A late cancelled result cannot overwrite a later selection")
    check_callsign()
    select("THY1")
    expect(card.locator(".route-airports")).to_contain_text("IST")
    zoom_settled(9)
    point = selected_visible()
    page.mouse.move(*point)
    expect(page.locator(".flight-tooltip")).to_contain_text("27,700 ft")
    expect(page.locator(".flight-tooltip")).to_contain_text("Ground track 178°")
    snap("hover")
    # The ring is wider than the 44 px icon. Its outer edge is also a hit
    # target. Leave the marker first so a stuck tooltip cannot satisfy this.
    page.mouse.move(point[0] - 60, point[1])
    expect(page.locator(".flight-tooltip")).to_have_count(0)
    page.mouse.move(point[0] + 26, point[1])
    expect(page.locator(".flight-tooltip")).to_contain_text("THY1")
    by_button(page, "Zoom in").click(click_count=3, delay=20)
    zoom_settled(12)
    after = selected_visible()
    assert max(abs(a-b) for a,b in zip(after,point)) < 5, (point,after)
    by_button(page, "Zoom out").click(click_count=2, delay=15)
    zoom_settled(10)
    canvas = page.locator("canvas.maplibregl-canvas")
    canvas.focus()
    page.keyboard.press("Equal")
    zoom_settled(11)
    keyboard = selected_visible()
    assert max(abs(a-b) for a,b in zip(keyboard,point)) < 5, (point,keyboard)
    page.keyboard.press("Minus")
    zoom_settled(10)
    results["zoomAnchors"] = {"initial":point, "buttons":after, "keyboard":keyboard}
    passed("Rapid presses and keyboard zoom preserve the aircraft anchor. Hover shows reported readings")
    before = page.locator(".world-map").bounding_box()["width"]
    by_button(page, "Hide flight list").click()
    restore = by_button(page, "Show flight list")
    expect(restore).to_be_focused()
    expect(page.locator(".pulse-sidebar")).to_be_hidden()
    enlarged = page.locator(".world-map").bounding_box()["width"]
    assert enlarged - before >= 280
    selected_visible()
    snap("hidden")
    restore.press("Enter")
    expect(by_button(page, "Hide flight list")).to_be_focused()
    expect(page.locator(".flight-row[aria-pressed=true] h3")).to_have_text("THY1")
    passed("Hiding and restoring the list preserves selection and transfers keyboard focus")
    page.evaluate("deferRouteTiles()")
    by_button(card, "Route").click()
    expect(page.locator(".route-endpoint")).to_have_count(2)
    page.wait_for_timeout(1200)
    selected_visible()
    assert page.evaluate("heldRouteMessages()") > 0
    preview = page.locator(".route-preview-line")
    expect(preview).to_have_count(1)
    check_curve("pending-route")
    # Inspect the paint as well as the reported hit coordinate. The worker
    # delay can leave both the arc and the selected symbol unpainted.
    x, y = map(round, selected_visible(full_ring=True))
    pending = Image.open(folder / "pending-route.png").convert("RGB")
    plane = ring = 0
    for dx in range(-30, 31):
        for dy in range(-30, 31):
            r, g, b = pending.getpixel((x+dx, y+dy))
            if r > 175 and g > 130 and b < 180 and r > b*1.3:
                if dx*dx + dy*dy <= 20**2:
                    plane += 1
                else:
                    ring += 1
    results["pendingSelectionPixels"] = {"plane": plane, "ring": ring}
    assert plane > 50 and ring > 100, (plane, ring)
    page.evaluate("flushRouteMessages()")
    expect(preview).to_have_count(1)
    check_curve("route")
    passed("Only one curved route appears before and after delayed flight tiles arrive")
    page.keyboard.press("Escape")
    expect(preview).to_have_count(0)
    zoom_settled(10)
    expect(page.locator(".route-endpoint")).to_have_count(0)
    selected_visible()
    passed("One dashed great circle, two visible endpoint labels and Escape back to the previous flight zoom")
    by_button(card, "Follow aircraft on the map").click()
    expect(by_button(card, "Stop following aircraft")).to_have_attribute("aria-pressed","true")
    x, y = selected_visible()
    page.mouse.move(x+48,y+45)
    page.mouse.down()
    page.mouse.move(x+190,y+80,steps=9)
    page.mouse.up()
    expect(by_button(card,"Follow aircraft on the map")).to_have_attribute("aria-pressed","false")
    by_button(card,"Recenter aircraft").click()
    page.wait_for_timeout(1700)
    selected_visible()
    by_button(card, "Follow aircraft on the map").click()
    canvas.focus()
    page.keyboard.press("ArrowRight")
    expect(by_button(card,"Follow aircraft on the map")).to_have_attribute("aria-pressed","false")
    by_button(card,"Recenter aircraft").click()
    page.wait_for_timeout(1700)
    selected_visible()
    regions = page.evaluate("regions")
    assert regions and all(center == [40.7,-74] for center in regions), regions
    passed("Drag and arrow keys release Follow. Recenter returns without scanning the abandoned viewport")
    cursor = selected_visible()
    zoom = page.locator(".coordinate-readout").text_content().split("Z ")[1]
    page.mouse.move(*cursor)
    page.mouse.wheel(0, -220)
    page.wait_for_function("""z => Number(document.querySelector('.coordinate-readout')
      .textContent.split('Z ')[1]) > z""", arg=float(zoom))
    page.wait_for_timeout(1800)  # Cover the map-settled scan debounce.
    regions = page.evaluate("regions")
    assert all(center == [40.7,-74] for center in regions), regions
    expect(by_button(card,"Follow aircraft on the map")).to_be_enabled()
    position = selected_visible()
    assert max(abs(a-b) for a,b in zip(cursor,position)) < 5, (cursor,position)
    zoomed = float(page.locator(".coordinate-readout").text_content().split("Z ")[1])
    for delta in [35, 50, 50, 45, 40]:
        page.mouse.wheel(0, delta)
    page.wait_for_function("""z => Number(document.querySelector('.coordinate-readout')
      .textContent.split('Z ')[1]) < z""", arg=zoomed)
    page.wait_for_timeout(1800)
    regions = page.evaluate("regions")
    assert all(center == [40.7,-74] for center in regions), regions
    expect(by_button(card,"Follow aircraft on the map")).to_be_enabled()
    after_burst = selected_visible(full_ring=True)
    assert max(abs(a-b) for a,b in zip(cursor,after_burst)) < 5, (cursor,after_burst)
    results["wheelZoom"] = {"before": cursor, "after": position, "afterBurst": after_burst, "regions":regions}
    passed("Single and repeated wheel zooms preserve the distant aircraft's scan, marker and Follow control")
    page.locator(".view-switch button").last.click()
    expect(page.locator(".view-switch button").last).to_have_attribute("aria-pressed","true")
    page.evaluate("window.failReference=true")
    select("CPA840")
    card.locator(".flight-actions").get_by_role("button",name="Details").click()
    expect(card).to_contain_text("Route service unavailable")
    expect(card.locator(".route-airports")).to_have_count(0)
    page.evaluate("window.failReference=false")
    by_button(card, "Retry").click()
    expect(card.locator(".route-airports")).to_contain_text("HKG")
    expect(card.locator(".route-direction")).to_have_text("Track 159° · Bearing to JFK 76°")
    card.locator(".flight-actions").get_by_role("button",name="Details").click()
    by_button(card, "Route").click()
    page.wait_for_timeout(1500)
    expect(page.locator(".route-endpoint")).to_have_count(2)
    check_pacific("date-line")
    for width,height in [(320,568),(844,390)]:
        resize_atlas(width, height)
        page.wait_for_timeout(800)
        check_pacific("date-line-"+str(width))
        search = page.get_by_role("textbox", name="Search the world")
        search.click()
        expect(page.locator(".search-results")).to_be_visible()
        assert search.bounding_box()["width"] > 150
        page.keyboard.press("Escape")
        expect(page.locator(".search-results")).to_be_hidden()
    page.set_viewport_size({"width":1280,"height":860})
    page.wait_for_timeout(900)
    by_button(card, "Aircraft").click()
    page.wait_for_timeout(1300)
    expect(page.locator(".route-endpoint")).to_have_count(0)
    expect(page.locator(".view-switch button").last).to_have_attribute("aria-pressed","true")
    selected_visible()
    page.locator(".view-switch button").first.click()
    passed("Failed lookup retries. Pacific arc, aircraft, labels and search survive rotation and restore the globe projection")
    select("THY1")
    expect(card.locator(".route-airports")).to_contain_text("IST")
    assert page.evaluate("references") == ["THY1","SWA1677","THY1","CPA840","CPA840"]
    page.set_viewport_size({"width":390,"height":844})
    # A resize may interrupt the selection flight. It must still finish at
    # the requested scale instead of preserving an intermediate zoom level.
    zoom_settled(9)
    selected_visible()
    assert card.evaluate("el=>el.scrollHeight-el.clientHeight") <= 1
    snap("mobile")
    by_button(card,"Route").click()
    page.wait_for_timeout(1250)
    selected_visible()
    check_curve("phone-route")
    by_button(card,"Aircraft").click()
    page.wait_for_timeout(1200)
    by_button(card,"Collapse observation").click()
    selected_visible()
    by_button(card,"Expand observation").click()
    selected_visible()
    passed("Phone route view, both endpoint labels, return, fold and expand keep the selected aircraft exposed")
    check_short_screen()
    check_follow()
    assert not errors, errors


with sync_playwright() as playwright:
    browser = launch(playwright, engine)
    page = new_page(browser, 1280, 860, mode="atlas", errors=errors)
    tiles = AtlasTiles(page)
    card = page.locator(".flight-detail")
    try:
        run()
        results["passed"] = True
    finally:
        if not results.get("passed"):
            snap("failure")
        (folder / "results.json").write_text(json.dumps(results, indent=2) + "\n")
        browser.close()
