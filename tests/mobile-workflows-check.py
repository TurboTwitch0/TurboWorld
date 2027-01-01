"""Native Chromium multipoint gestures and cross-engine taps and rotation.

Uses the real globe, MapLibre surface, ADS-B feed and public WLNG webcam.
Playwright WebKit only exposes a single-point tap API.
"""
import json
import math
import os
import re
from playwright.sync_api import expect, sync_playwright
from browser_helpers import BASE, OUTPUT, launch, new_page, by_button, wait_for_globe, assert_video_advances

engine = os.getenv("TW_ENGINE","chromium")
out = OUTPUT / ("mobile-workflows-" + engine)
out.mkdir(exist_ok=True, parents=True)
result = {"checks":[], "errors":[], "gestures": [], "warnings":[]}


def note(message):
    print("PASS", message, flush=True)
    result["checks"].append(message)


def snap(name):
    page.screenshot(path=out / (name+".png"), scale="css", timeout=45000)
    assert page.evaluate("document.documentElement.scrollWidth===innerWidth")
    assert page.evaluate("window.visualViewport.scale===1")
    expect(page.locator(".cinema-error, .cesium-widget-errorPanel")).to_have_count(0)


def resize(width, height):
    page.set_viewport_size({"width":width,"height":height})
    page.wait_for_function("([w,h])=>innerWidth===w&&innerHeight===h",arg=[width,height])
    page.wait_for_timeout(1300)


def view(mode):
    if mode=="3d":
        return json.loads(globe.get_attribute("data-view"))
    text=page.locator(".coordinate-readout").text_content()
    n,s,e,w,z = re.findall(r"([\d.]+)°\s*([NS])\s*/\s*([\d.]+)°\s*([EW])\s*· Z ([\d.]+)",text)[0]
    return {"lat":float(n)*(1 if s=="N" else -1), "lon":float(e)*(1 if w=="E" else -1), "zoom":float(z)}


def exposed(x,y):
    target=page.evaluate("([x,y])=>document.elementFromPoint(x,y)?.tagName", [x,y])
    assert target=="CANVAS", [x,y,target]


def gesture(mode,movement):
    canvas = page.locator(".cesium-widget canvas" if mode=="3d" else ".maplibregl-canvas").first
    area = canvas.bounding_box()
    x,y = area["x"]+area["width"]*.46, area["y"]+area["height"]*.42
    before=view(mode)
    for i in range(17):
        fraction=i/16
        if movement=="drag":
            points=[(x+72*fraction,y+30*fraction)]
        else:
            extent=38+72*(fraction if movement=="in" else 1-fraction)
            points=[(x-extent,y),(x+extent,y)]
        if not i:
            for a,b in points:
                exposed(a,b)
        cdp.send("Input.dispatchTouchEvent",{
            "type":"touchStart" if not i else "touchMove",
            "touchPoints":[{"x":round(a),"y":round(b),"id":index+1,"radiusX":4,"radiusY":4}
                           for index,(a,b) in enumerate(points)]
        })
        page.wait_for_timeout(32)
    cdp.send("Input.dispatchTouchEvent",{"type":"touchEnd","touchPoints":[]})
    page.wait_for_timeout(1800)
    after=view(mode)
    result["gestures"].append([mode,movement,before,after])
    print(mode,movement,before,after,flush=True)
    assert all(math.isfinite(v) for v in after.values())
    if movement=="drag":
        assert abs(after["lon"]-before["lon"])>.01
    elif mode=="3d":
        assert after["height"] < before["height"]*.96 if movement=="in" else after["height"]>before["height"]*1.04
    else:
        assert after["zoom"]>before["zoom"]+1 if movement=="in" else after["zoom"]<before["zoom"]-1
    assert page.evaluate("window.visualViewport.scale===1")
    expect(page.locator(".cinema-flight-hud, .observation-card")).to_have_count(0)


def check_landscape_desk():
    strip = page.evaluate("""() => {
        const desk=document.querySelector(".tw-desk.is-collapsed .tw-desk-header");
        const row=document.querySelector(".maplibregl-ctrl-attrib");
        const d=desk.getBoundingClientRect(), c=row.getBoundingClientRect();
        const buttons=[...desk.querySelectorAll("button"),...row.querySelectorAll("a,button")];
        return {gap:d.left-c.right, delta:d.top-c.top, overflow:desk.scrollWidth-desk.clientWidth,
          controls:buttons.filter(b=>b.offsetWidth).map(el=>{
            const r=el.getBoundingClientRect();
            return {name:el.getAttribute("aria-label")||el.innerText, height:r.height,
              inside:r.left>=0 && r.right<=innerWidth && r.bottom<=innerHeight &&
                el.scrollWidth<=el.clientWidth+1 && el.scrollHeight<=el.clientHeight+1,
              hit:el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))};
          })};
    }""")
    result["landscapeDesk"]=strip
    assert strip["gap"]>=-0.5 and abs(strip["delta"])<=1 and strip["overflow"]<=1,strip
    controls=strip["controls"]
    assert len(controls)>=4 and any(c["name"]=="Show analyst desk" for c in controls),strip
    assert all(c["height"]>=44 and c["inside"] and c["hit"] for c in controls),strip
    note("Landscape keeps analyst controls and map attribution accessible in one row")


def rotation(mode,flight_id):
    for width,height in [(320,568),(844,390),(768,1024),(390,844)]:
        resize(width,height)
        page.wait_for_function("""([mode,id])=>{
            const map=document.querySelector(mode==='3d'?'.immersive-globe':'.world-map');
            const point=JSON.parse((mode==='3d'?map.dataset.motionSample:map.dataset.selectedAircraft)||'null');
            if(point?.id!==id) return false;
            const {x,y}=map.getBoundingClientRect();
            return document.elementFromPoint(x+(point.screenX??point.x),y+(point.screenY??point.y))?.tagName==='CANVAS';
        }""",arg=[mode,flight_id],timeout=9500)
        expect(page.locator(".cinema-flight-hud" if mode=="3d" else ".flight-detail")).to_be_visible()
        if mode=="atlas":
            if width == 844:
                check_landscape_desk()
            expect(by_button(page,"Stop following aircraft")).to_have_attribute("aria-pressed","true")
        else:
            # A scrollable sheet can pass to_be_visible with half a label cut off.
            summary = page.locator(".cinema-flight-details > summary")
            bounds = summary.evaluate("""button => {
                const hud = button.closest('.cinema-flight-hud').getBoundingClientRect();
                const r = button.getBoundingClientRect();
                return {height:r.height, above:r.top-hud.top, below:hud.bottom-r.bottom};
            }""")
            assert bounds["height"] >= 44 and min(bounds["above"], bounds["below"]) >= 0, (width, bounds)
            result.setdefault("reportButtons", {})[width] = bounds
        snap(f"{mode}-follow-{width}")
        if mode=="3d" and width in (320,390,844):
            fold_globe(flight_id,width)
        if mode=="3d" and width==844:
            summary.tap()
            chart = page.get_by_role("region",name="Aircraft information and report charts")
            expect(chart).to_be_visible()
            chart.locator(".cinema-flight-attribution").scroll_into_view_if_needed()
            expect(chart.locator(".cinema-flight-attribution")).to_be_in_viewport()
            source = chart.locator(".cinema-flight-attribution a")
            expect(source).to_be_in_viewport(ratio=1)
            target = source.bounding_box()
            assert min(target["width"], target["height"]) >= 44, target
            result["reportSource"] = target
            summary.tap()
            expect(chart).to_have_count(0)
            expect(by_button(page,"Follow")).to_have_attribute("aria-pressed","true")
        if mode=="atlas" and width==320:
            fold_sheet(flight_id)
    note(f"{mode} follows the same aircraft above the controls after four resizes")


def fold_globe(flight_id,width):
    hud = page.get_by_role("complementary",name="Selected 3D flight")
    toggle = hud.get_by_role("button", name=re.compile("^(Collapse|Expand) flight card for "))
    name = hud.locator("strong").first.inner_text()
    before = hud.bounding_box()
    button = toggle.bounding_box()
    assert min(button["height"],button["width"]) >= 44,button
    def check(opened):
        expect(toggle).to_have_attribute("aria-expanded", "true" if opened else "false")
        expect(hud.locator("strong").first).to_have_text(name)
        expect(hud.locator(".cinema-report-age")).to_be_in_viewport()
        expect(by_button(page,"Follow")).to_have_attribute("aria-pressed","true")
        assert hud.evaluate("el=>el.scrollWidth<=el.clientWidth+1")
        page.wait_for_function("""id=>{
            const map=document.querySelector('.immersive-globe');
            const p=JSON.parse(map.dataset.motionSample||'null');
            const r=map.getBoundingClientRect();
            return p?.id===id && document.elementFromPoint(r.x+p.screenX,r.y+p.screenY)?.tagName==='CANVAS';
        }""",arg=flight_id,timeout=12000)
    toggle.tap()
    check(False)
    expect(hud.locator(".cinema-flight-details")).to_be_hidden()
    gain = before["height"]-hud.bounding_box()["height"]
    assert gain >= 80,(width,before,hud.bounding_box())
    snap(f"3d-follow-folded-{width}")
    toggle.tap()
    check(True)
    expect(hud.locator(".cinema-flight-details > summary")).to_be_in_viewport(ratio=1)
    note(f"Folding the 3D flight card frees {gain:.0f}px at {width}px and keeps the report age visible")


def fold_sheet(flight_id):
    card=page.locator(".flight-detail")
    toggle=by_button(card,"Collapse observation")
    show=by_button(card,"Expand observation")
    def check(folded):
        expect(show if folded else toggle).to_be_visible()
        if folded:
            expect(card).to_have_attribute("data-folded","true")
        else:
            expect(card).not_to_have_attribute("data-folded","true")
        page.wait_for_function("""id=>{
          const map=document.querySelector('.world-map'), {x,y}=map.getBoundingClientRect();
          const plane=JSON.parse(map.dataset.selectedAircraft||'null');
          return plane?.id===id && document.elementFromPoint(x+plane.x,y+plane.y)?.tagName==="CANVAS";
        }""",arg=flight_id,timeout=12000)
        if not folded:
            expect(by_button(card,"Stop following aircraft")).to_have_attribute("aria-pressed","true")
    initial=card.bounding_box()
    toggle.tap()
    check(True)
    after=card.bounding_box()
    assert initial["height"] - after["height"] >= 95, (initial,after)
    snap("atlas-follow-folded")
    show.tap()
    check(False)
    if cdp:
        for down in (True,False):
            # The expanded short-screen header includes both identity and
            # callsign. Drag its title, never an adjacent toolbar button.
            title = card.locator(".rich-card-header > :is(span,hgroup)" if down else ".rich-card-header > h2")
            expect(title).to_be_visible()
            bounds = title.bounding_box()
            for step in range(8):
                cdp.send("Input.dispatchTouchEvent",{
                    "type":"touchStart" if step==0 else "touchMove",
                    "touchPoints":[{"id":1,"x":bounds["x"]+12,
                        "y":bounds["y"]+bounds["height"]/2 + step*(7 if down else -7)}]})
                page.wait_for_timeout(28)
            cdp.send("Input.dispatchTouchEvent",{"type":"touchEnd","touchPoints":[]})
            check(down)
    note(f"Folding the selected aircraft adds {initial['height']-after['height']:.0f}px of map height without ending Follow")


def globe_touch():
    wait_for_globe(page)
    active = nav.locator("button[aria-pressed=true]")
    if active.count():
        active.tap()
    if cdp:
        for move in ("in","out","drag"):
            gesture("3d",move)
        snap("3d-gestures")
        note("Native pinch in and out and one-finger rotation change the globe without tapping a marker")
    by_button(nav,"Flights").tap()
    aircraft = page.locator(".cinema-flight-row-select").first
    expect(aircraft).to_be_visible(timeout=60000)
    aircraft.tap()
    expect(globe).to_have_attribute("data-camera-mode","follow")
    page.wait_for_function("document.querySelector('.immersive-globe')?.dataset.motionSample")
    flight_id=json.loads(globe.get_attribute("data-motion-sample"))["id"]
    rotation("3d",flight_id)
    by_button(page,"Cockpit").tap()
    expect(globe).to_have_attribute("data-camera-mode","cockpit")
    snap("3d-cockpit")
    by_button(page,"Free view").tap()
    expect(globe).to_have_attribute("data-camera-mode","orbit")
    by_button(page,"Clear selected 3D aircraft").tap()
    expect(page.locator(".cinema-flight-hud")).to_have_count(0)
    note("Touch selection, Follow, Cockpit, Free view and back")
    page.wait_for_timeout(1300)


def atlas_touch():
    page.wait_for_function("document.querySelector('.world-map')?.dataset.trackedAircraft>20",timeout=60000)
    page.wait_for_timeout(2000)
    if cdp:
        for move in ("in","out","drag"):
            gesture("atlas",move)
        snap("atlas-gestures")
        note("Native multi-touch zoom and pan update Atlas without triggering an accidental observation")
    # Use a position queried from the actual MapLibre layer. A source point
    # alone is insufficient because it may be outside the visible density set.
    page.wait_for_function("""() => {
      const map=document.querySelector('.world-map'), {x,y}=map.getBoundingClientRect();
      const sample=JSON.parse(map.dataset.renderedMotionSample||'null');
      return sample?.source==="rendered" &&
        document.elementFromPoint(x+sample.screenX,y+sample.screenY)?.tagName==="CANVAS";
    }""",timeout=35000)
    marker=page.locator(".world-map")
    item=json.loads(marker.get_attribute("data-rendered-motion-sample"))
    area=marker.bounding_box()
    page.touchscreen.tap(round(area["x"]+item["screenX"]),round(area["y"]+item["screenY"]))
    expect(page.locator(".flight-detail")).to_be_visible()
    page.wait_for_function("id=>JSON.parse(document.querySelector('.world-map').dataset.selectedAircraft||'null')?.id===id",
                           arg=item["id"])
    by_button(page,"Follow aircraft on the map").tap()
    # The phone sheet contains the follow control. Its duplicate chip is
    # deliberately hidden while this selected-aircraft sheet is open.
    stop=by_button(page,"Stop following aircraft")
    expect(stop).to_be_visible()
    expect(stop).to_have_attribute("aria-pressed","true")
    note("Tapping a rendered aircraft on the canvas selects its exact transponder ID")
    rotation("atlas",item["id"])
    by_button(page,"Stop following aircraft").tap()
    by_button(page,"Close observation").tap()


def cameras():
    wait_for_globe(page)
    by_button(nav,"Cameras").tap()
    page.get_by_role("searchbox",name="Find a camera").fill("WLNG")
    page.locator(".cinema-camera-row-select").first.tap()
    live=page.get_by_role("complementary",name="Geolocated live camera")
    assert_video_advances(live.locator("video"),timeout=60000)
    expect(globe).to_have_attribute("data-camera-markers","1",timeout=25000)
    by_button(page,"Close 3D camera").tap()
    expect(live).not_to_be_visible()
    active = nav.locator("button[aria-pressed=true]")
    if active.count():
        active.tap()
    page.wait_for_timeout(750)
    area=globe.bounding_box()
    x,y=area["x"]+area["width"]/2,area["y"]+area["height"]/2
    exposed(x,y)
    snap("3d-camera-marker")
    page.touchscreen.tap(x,y)
    expect(live.locator("header strong")).to_contain_text("WLNG")
    by_button(page,"Atlas & tools").tap()
    atlas=page.locator(".camera-detail")
    expect(atlas).to_be_visible(timeout=45000)
    assert_video_advances(atlas.locator("video"),timeout=60000)
    by_button(page,"Close observation").tap()
    page.wait_for_timeout(800)
    area=page.locator(".world-map").bounding_box()
    x,y=area["x"]+area["width"]/2,area["y"]+area["height"]/2
    exposed(x,y)
    snap("atlas-camera-marker")
    page.touchscreen.tap(x,y)
    expect(atlas.locator("h2")).to_contain_text("WLNG")
    assert_video_advances(atlas.locator("video"),timeout=60000)
    snap("atlas-live")
    note("Tapping the real WLNG marker in both views reopens the same camera with verified playback")


with sync_playwright() as p:
    browser=launch(p,engine)
    try:
        tasks={"3d":globe_touch,"atlas":atlas_touch,"cameras":cameras}
        for name in os.getenv("TW_MOBILE_STEPS","3d atlas cameras").split():
            page=new_page(browser,390,844,"atlas" if name=="atlas" else "3d",result["errors"],dpr=2)
            cdp=page.context.new_cdp_session(page) if engine=="chromium" else None
            page.on("console",lambda m:result["warnings"].append(m.text[:160]) if m.type=="error" else None)
            page.goto(BASE,wait_until="domcontentloaded")
            nav=page.get_by_role("navigation",name="3D workspace tools")
            globe=page.locator(".immersive-globe")
            tasks[name]()
            page.close()
        assert not result["errors"], result["errors"]
    except Exception:
        if not page.is_closed():
            page.screenshot(path=out/(name+"-failure.png"),scale="css")
            (out/(name+"-failure.txt")).write_text(page.locator("body").aria_snapshot())
        raise
    finally:
        (out/"report.json").write_text(json.dumps(result,indent=2))
        browser.close()
