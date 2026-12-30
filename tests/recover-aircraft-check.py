"""Replay an actual aircraft leaving a regional scan, with a manual callsign search.

The positions and source timestamps come from four real operator responses.
Only the test network failures, delayed response and visibility are controlled
by default. TW_DARK_TILES=1 repeats the checks over a dark test map.
"""
from datetime import datetime, timedelta
from io import BytesIO
import json
import os
from pathlib import Path
from PIL import Image

from playwright.sync_api import expect, sync_playwright
from browser_helpers import BASE, OUTPUT, by_button, launch, new_page, wait_for_globe

data = json.loads((Path(__file__).parent / "fixtures/recover-aircraft.json").read_text())
engine = os.getenv("TW_ENGINE", "chromium")
out = OUTPUT / ("recover-aircraft-" + engine)
out.mkdir(exist_ok=True, parents=True)
errors = []
script = """(data => {
  const original = window.fetch;
  window.scans = [];
  window.searches = [];
  window.searchMode = 'normal';
  window.fetch = async function(input, options) {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    if (!url.pathname.startsWith('/api/')) return original.apply(this, arguments);
    const kind = url.searchParams.get('kind');
    if (kind === 'flights') {
      const point = ['lat','lon'].map(k=>Number(url.searchParams.get(k)));
      const scan = scans.length === 0 ? data.first :
        point[0] === data.found.center.lat && point[1] === data.found.center.lon ? data.found :
        point[0] === data.missing.center.lat && point[1] === data.missing.center.lon ? data.missing : null;
      scans.push(point);
      if (scan) return Response.json(scan);
    }
    if (kind === 'flightLookup') {
      searches.push(url.searchParams.get("q"));
      if (searchMode === 'delayed') await new Promise(resolve=>{window.release=resolve});
      if (searchMode === 'limited') return Response.json({status:"unavailable",items:[]},
        {status:429,headers:{"Retry-After":"3"}});
      return Response.json(data.lookup);
    }
    return Response.json({status:'unavailable', source:'Disabled for replay', items:[],
      updatedAt:new Date().toISOString()}, {status:503});
  };
})(%s);"""


def at(name, seconds=0):
    page.clock.set_fixed_time(datetime.fromisoformat(data[name]["updatedAt"]) + timedelta(seconds=seconds))


def open_selection(mode, auto=False):
    global page
    mobile = mode == "3d"
    page = new_page(browser, 390 if mobile else 1280, 844 if mobile else 860, mode, errors)
    page.set_default_timeout(40000)
    if mobile and os.getenv("TW_DARK_TILES") == "1":
        # The focus ring must survive the darkest water or the plain ground
        # colour before imagery arrives. Only the imagery input is controlled.
        buf = BytesIO()
        Image.new("RGB", (256, 256), "#102330").save(buf, format="PNG")

        def dark_water(route):
            route.fulfill(body=buf.getvalue(), content_type="image/png",
                          headers={"Access-Control-Allow-Origin": "*"})

        page.route("**/NaturalEarthII/**", dark_water)
        page.route("**/World_Imagery/MapServer/tile/**", dark_water)
    at("first", 1)
    if not mobile and not auto:
        # Keep the original regional scan fixed. The separate moving-map
        # case below enables automatic scans during an active lookup.
        page.add_init_script("localStorage.setItem('turboworld.atlasOptions', JSON.stringify({autoScan:false}))")
    page.add_init_script(script % json.dumps(data))
    page.goto(BASE, wait_until="domcontentloaded")
    if mobile:
        by_button(page.get_by_role("navigation", name="3D workspace tools"), "Flights").tap()
        page.locator(".cinema-flight-row-select").filter(has_text="SWA1105").tap()
        expect(page.locator(".immersive-globe")).to_have_attribute("data-camera-mode","follow",timeout=45000)
    else:
        page.locator(".flight-row").filter(has_text="SWA1105").first.click()
        by_button(page, "Follow aircraft on the map").click()
        expect(by_button(page, "Stop following aircraft")).to_be_visible()
    expect(page.locator(".find-aircraft")).to_have_count(0)
    # A tab can resume too late to transfer from a fresh regional scan.
    # The aircraft is now out of the area, 61.8 s after its last report.
    at("lookup")
    page.evaluate("window.dispatchEvent(new Event('pageshow'))")
    # During request startup the previous report is still held. Wait for
    # the empty regional reply before interacting with the new state.
    page.wait_for_function("scans.length>=2")
    if mode=="atlas":
        expect(page.locator(".flight-report-health")).to_contain_text("Not in this scan.")
    else:
        expect(page.locator(".immersive-globe")).to_have_attribute("data-camera-mode","orbit",timeout=45000)
    expect(by_button(page, "Find aircraft")).to_be_visible(timeout=30000)
    assert page.evaluate("[scans.slice(0,2), searches]") == [[[40.7,-74]]*2, []]
    if not auto:
        assert page.evaluate("scans.length") == 2


def visible_held_marker(path):
    # Leaving Cockpit or Follow on expiry should show a real held symbol
    # outside the HUD, even after the phone rotates.
    page.wait_for_function("""() => {
      const host = document.querySelector('.immersive-globe');
      const p = JSON.parse(host.dataset.motionSample || 'null');
      const v = JSON.parse(host.dataset.view || '{}');
      return p?.mode === 'stale' && host.dataset.selectedVisual === 'symbol' &&
        p.lat===p.sourceLat && p.lon===p.sourceLon && v.pitch < -89;
    }""",timeout=30000)
    page.wait_for_timeout(850)
    state = page.evaluate("""() => {
      const el = document.querySelector('.immersive-globe');
      const canvas = el.querySelector('.cesium-widget canvas'), r = canvas.getBoundingClientRect();
      const p = JSON.parse(el.dataset.motionSample);
      const x = r.x + p.screenX, y = r.y + p.screenY;
      const clear = (dx,dy)=>Number.isFinite(x+y)&&document.elementFromPoint(x+dx,y+dy)===canvas;
      return { x, y, clear:clear(0,0)&&Array.from({length:16},(_,i)=>i*Math.PI/8)
        .every(a=>clear(25*Math.cos(a),25*Math.sin(a))) };
    }""")
    page.screenshot(path=path,scale="css")
    assert state["clear"], (path, state)
    x, y = round(state["x"]), round(state["y"])
    image = Image.open(path).convert("RGB")
    gold = sum(1 for u in range(x-26,x+27) for v in range(y-26,y+27)
               for r,g,b in (image.getpixel((u,v)),)
               if r>160 and g>140 and r-b>38 and g-b>25)
    assert gold > 75, (path,state,gold)
    if page.viewport_size["width"] == 320:
        # A nested flex item does not inherit the surrounding footer's gap.
        status = page.locator(".cinema-footer-flight-status")
        expect(status).to_be_visible()
        assert status.evaluate("""el => {
          const dot = el.querySelector("i").getBoundingClientRect();
          const text = [...el.childNodes].find(n => n.nodeType === Node.TEXT_NODE && n.textContent.trim());
          const range = document.createRange();
          range.selectNodeContents(text);
          const rect = range.getBoundingClientRect();
          return rect.left - dot.right >= 3.5 &&
            Math.abs(rect.top + rect.height / 2 - dot.top - dot.height / 2) <= 2 &&
            rect.right <= document.querySelector(".cinema-credits").getBoundingClientRect().left;
        }"""), path
    print("PASS held marker", path.name, x, y, gold, "gold pixels", flush=True)


def visible_held_atlas(path):
    # There are no flights in this scan. A held selection has a dimmed
    # directional icon and a ring, but contributes nothing to traffic.
    page.wait_for_function("""() => {
      const map = document.querySelector('.world-map');
      const p = JSON.parse(map.dataset.selectedAircraft || 'null');
      return p?.id === 'a5540c' && map.dataset.trackedAircraft === '0' && map.dataset.visibleAircraft === '0';
    }""",timeout=10000)
    page.wait_for_timeout(750)
    state = page.locator(".world-map").evaluate("""el => {
      const canvas=el.querySelector("canvas"), r=canvas.getBoundingClientRect();
      const p=JSON.parse(el.dataset.selectedAircraft);
      const x=r.x+p.x, y=r.y+p.y;
      return {x,y, clear:Array.from({length:16},(_,i)=>i*Math.PI/8)
        .every(a=>document.elementFromPoint(x+26*Math.cos(a), y+26*Math.sin(a))===canvas)};
    }""")
    page.screenshot(path=path,scale="css")
    assert state["clear"], (path, state)
    x,y=round(state["x"]),round(state["y"])
    image=Image.open(path).convert("RGB")
    # Exclude the outer 24 px ring. An empty location circle must fail.
    gold=sum(1 for u in range(x-14,x+15) for v in range(y-14,y+15)
             if (u-x)**2 + (v-y)**2 < 14**2
             for r,g,b in (image.getpixel((u,v)),)
             if r>125 and g>110 and r-b>32 and g-b>17)
    assert gold > 60, (path, state, gold)
    print("PASS held Atlas symbol", path.name, x, y, gold, "interior pixels", flush=True)


def recover(mode):
    open_selection(mode)
    at("lookup")
    by_button(page, "Find aircraft").click()
    expect(by_button(page,"View aircraft")).to_be_visible()
    expect(page.locator(".find-aircraft")).to_contain_text("02:39:12 UTC")
    assert page.evaluate("[scans, searches]") == [[[40.7,-74]]*2, ["SWA1105"]]
    sizes = [(320,568), (844,390), (390,844)]
    if mode == "atlas":
        sizes.append((1280,860))
    for width, height in sizes:
        page.set_viewport_size(dict(width=width, height=height))
        page.wait_for_timeout(450)
        button = by_button(page,"View aircraft")
        if mode == "atlas" and width <= 430:
            card = page.locator(".flight-detail")
            expect(card).to_have_attribute("data-compact-flight","true")
            assert card.evaluate("el=>el.scrollHeight<=el.clientHeight+1"), (width, height, card.bounding_box())
        button.scroll_into_view_if_needed()
        path = out/(mode+f"-{width}-found.png")
        if mode=="3d":
            visible_held_marker(path)
        else:
            visible_held_atlas(path)
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
        assert button.evaluate("""el => {
          const r=el.getBoundingClientRect();
          return r.height>=43.5 && el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
        }"""), (width, height, button.bounding_box())
    at("found")
    by_button(page, "View aircraft").click()
    page.wait_for_function("scans.length>=3")
    if mode=="3d":
        expect(page.locator(".immersive-globe")).to_have_attribute("data-camera-mode","follow",timeout=45000)
        expect(page.locator(".cinema-flight-hud")).to_contain_text("Recent source report",timeout=30000)
    else:
        expect(page.get_by_label("Live flight region")).to_have_value("custom")
        expect(by_button(page, "Follow aircraft on the map")).to_be_enabled()
    expect(page.locator(".find-aircraft")).to_have_count(0)
    page.wait_for_timeout(750)
    assert page.evaluate("scans") == [[40.7,-74]]*2 + [[37.029,-76.797]]
    stored = page.evaluate("""() => {
      dispatchEvent(new Event("tw-history-flush"));
      return JSON.parse(localStorage.getItem("turboworld.history")||'[]').filter(o=>o.id==='a5540c');
    }""")
    assert [r["time"] for r in stored] == [data[key]["items"][0]["time"] for key in ("first","found")]
    page.screenshot(path=out/(mode+"-resumed.png"),scale="css")
    print("PASS",mode,"lost SWA1105, confirmed a newer report, moved only on request, saved only regional reports")
    page.close()


def expiration():
    open_selection("atlas")
    area = page.locator(".find-aircraft")
    page.evaluate("window.searchMode='limited'")
    by_button(page,"Find aircraft").click()
    expect(area).to_contain_text("Try again at")
    expect(by_button(page,"Check again")).to_be_disabled()
    at("lookup", 2)
    page.wait_for_timeout(1100)
    expect(by_button(page,"Check again")).to_be_disabled()
    at("lookup", 3)
    expect(by_button(page,"Check again")).to_be_enabled()
    page.evaluate("window.searchMode='normal'")
    by_button(page,"Check again").click()
    expect(by_button(page,"View aircraft")).to_be_visible()
    at("lookup", 62)
    expect(area).to_contain_text("Report expired.")
    expect(by_button(page,"View aircraft")).to_have_count(0)
    assert page.evaluate("scans.every(([a,b])=>a===40.7&&b===-74)")
    page.close()
    print("PASS lookup honours Retry-After and expires without moving the map")


def cancel():
    open_selection("3d")
    page.evaluate("window.searchMode='delayed'")
    by_button(page,"Find aircraft").tap()
    page.wait_for_function("typeof release==='function'")
    by_button(page,"Clear selected 3D aircraft").tap()
    page.evaluate("release()")
    page.wait_for_timeout(500)
    expect(page.locator(".find-aircraft, .cinema-flight-hud")).to_have_count(0)
    assert page.evaluate("[scans, searches]") == [[[40.7,-74]]*2, ["SWA1105"]]
    page.close()
    print("PASS clearing the selection discards a delayed lookup")


def moving_scan():
    # With the default auto-scan on, the map tries a local scan around
    # the last known position. Its failure must not erase the lookup.
    open_selection("atlas", auto=True)
    at("lookup")
    by_button(page,"Find aircraft").click()
    page.wait_for_function("scans.length>2")
    expect(page.locator(".flight-detail")).to_contain_text("Refresh failed.")
    expect(by_button(page,"View aircraft")).to_be_visible()
    at("found")
    by_button(page,"View aircraft").click()
    expect(page.locator(".find-aircraft")).to_have_count(0)
    expect(by_button(page, "Follow aircraft on the map")).to_be_enabled()
    assert page.evaluate("scans.at(-1)") == [37.029,-76.797]
    assert page.evaluate("searches") == ["SWA1105"]
    page.close()
    print("PASS a failed automatic regional scan does not erase the manual lookup")


def list_search():
    global page
    page = new_page(browser, 360, 800, "3d", errors)
    # Start with the real empty result for this callsign in the region.
    page.add_init_script(script % json.dumps({**data, "first": data["missing"]}))
    at("lookup")
    page.goto(BASE,wait_until="domcontentloaded")
    by_button(page.get_by_role("navigation", name="3D workspace tools"), "Flights").tap()
    entry = page.get_by_role("textbox", name="Find aircraft", exact=True)
    entry.fill("swa1105")
    expect(by_button(page, "Look up callsign SWA1105")).to_be_enabled()
    assert page.evaluate("searches") == []
    entry.press("Enter")
    match = by_button(page,"Scan near SWA1105")
    expect(match).to_be_visible()
    entry.fill("SWA11")
    expect(match).to_have_count(0)
    entry.fill("SWA1105")
    by_button(page,"Look up callsign SWA1105").tap()
    expect(match).to_be_visible()
    assert page.evaluate("[scans, searches]") == [[[40.7,-74]], ["SWA1105","SWA1105"]]
    page.set_viewport_size({"width":1280,"height":860})
    panel = page.get_by_role("region", name="Flights controls")
    wait_for_globe(page, 120000)
    expect(match).to_be_in_viewport()
    box = panel.bounding_box()
    assert box and box["y"] + box["height"] < 680, box
    assert page.evaluate("document.elementFromPoint(240,700)?.tagName === 'CANVAS'")
    page.screenshot(path=out/"desktop-short-search.png", scale="css")
    page.set_viewport_size({"width":360,"height":800})
    at("found")
    match.tap()
    expect(page.locator(".immersive-globe")).to_have_attribute("data-camera-mode","follow",timeout=45000)
    expect(page.locator(".cinema-flight-hud")).to_contain_text("Recent source report", timeout=30000)
    assert page.evaluate("scans") == [[40.7,-74], [37.029,-76.797]]
    page.close()
    print("PASS 3D callsign search by keyboard and tap, stale results removed on edit")


with sync_playwright() as pw:
    browser = launch(pw,engine)
    try:
        recover("atlas")
        recover("3d")
        expiration()
        moving_scan()
        cancel()
        list_search()
        assert not errors, errors
    except Exception:
        if not page.is_closed():
            print("Regional centres and callsigns",page.evaluate("[scans,searches]"))
            page.screenshot(path=out/"failure.png",scale="css")
        raise
    finally:
        browser.close()
