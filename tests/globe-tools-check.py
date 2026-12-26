"""Live interaction checks on the compiled globe. No network stubs or synthetic positions."""
import json
import math
import os
import re
from urllib.parse import urlsplit, parse_qs
from playwright.sync_api import sync_playwright, expect
from browser_helpers import BASE, OUTPUT, by_button, launch, new_page, wait_for_globe, assert_video_advances

engine = os.getenv("TW_ENGINE", "chromium")
width = int(os.getenv("TW_WIDTH", "1280"))
height = int(os.getenv("TW_HEIGHT", "860"))
mobile = width <= 900
out = OUTPUT / f"globe-tools-{engine}-{width}"
out.mkdir(parents=True, exist_ok=True)
report = {"checks": [], "errors": [], "responses": [], "console": [], "network": []}


def note(message):
    print("PASS", message, flush=True)
    report["checks"].append(message)


def snap(label):
    page.screenshot(path=out/(label+".png"), scale="css", timeout=60000)
    assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
    expect(page.locator(".cinema-error, .cesium-widget-errorPanel")).to_have_count(0)


def activate(control):
    if mobile:
        control.tap()
    else:
        control.click()


def tab(label):
    control = by_button(nav, label)
    if control.get_attribute("aria-pressed") != "true":
        activate(control)
    expect(control).to_have_attribute("aria-pressed","true")
    return page.get_by_role("region", name=label+" controls", exact=True)


def view():
    result = json.loads(globe.get_attribute("data-view"))
    assert all(math.isfinite(x) for x in result.values()) and abs(result["lat"])<=90 and abs(result["lon"])<=180
    return result


def near(before, after):
    assert abs(before["lat"]-after["lat"]) < .004, [before,after]
    assert abs(before["lon"]-after["lon"]) < .004, [before,after]
    assert abs(before["height"]-after["height"]) < 40, [before,after]


def wait_for_view(predicate):
    page.wait_for_function("""() => {const v=JSON.parse(document.querySelector('.immersive-globe')?.dataset.view||'{}');
        return """+predicate+";}",timeout=45000)


def pause_panel():
    pressed = nav.locator("button[aria-pressed=true]")
    if pressed.count():
        activate(pressed)
    expect(pressed).to_have_count(0)


def move():
    pause_panel()
    original = view()
    activate(by_button(page, "Zoom in"))
    wait_for_view(f"v.height < {original['height']*.85}")
    page.wait_for_timeout(900)
    close = view()
    activate(by_button(page,"Zoom out"))
    wait_for_view(f"v.height > {close['height']*1.20}")
    page.wait_for_timeout(900)
    before = view()
    # A real drag over an unobstructed part of the canvas should rotate, never select.
    page.mouse.move(width*.49, height*.41)
    page.mouse.down()
    page.mouse.move(width*.58, height*.48,steps=14)
    page.mouse.up()
    wait_for_view(f"Math.abs(v.lon-({before['lon']})) > .1")
    expect(page.locator(".cinema-flight-hud")).to_have_count(0)
    page.wait_for_timeout(2800)
    snap("pan-zoom")
    note("Zoom controls change camera height, dragging rotates and the renderer remains healthy")

    share = by_button(page,"Share map view")
    activate(share)
    link = page.get_by_label("Map view link",exact=True)
    url = link.input_value()
    params = parse_qs(urlsplit(url).query)
    assert url.startswith(BASE+"/?") and params["view"]==["3d"] and set(params)=={
        "view","lon","lat","height","heading","pitch","scanLat","scanLon"}
    previous = {key:float(params[key][0]) for key in ("lon","lat","height")}
    expect(by_button(page,"Close share link")).to_be_focused()
    page.keyboard.press("Escape")
    expect(link).to_have_count(0)
    expect(share).to_be_focused()
    page.goto(url,wait_until="domcontentloaded")
    wait_for_globe(page)
    near(previous, view())
    activate(by_button(tab("Flights"),"Show 250 nautical mile scan boundary"))
    expect(globe).to_have_attribute("data-coverage-center", "40.7,-74")
    page.wait_for_timeout(1400)
    snap("scan-boundary")
    activate(by_button(tab("Flights"),"Show 250 nautical mile scan boundary"))
    expect(globe).not_to_have_attribute("data-coverage-center","40.7,-74")
    note("Share link restarts at the same coordinates and altitude and restores the flight scan area")


def flights():
    pause_panel()
    page.wait_for_function("Number(document.querySelector('.immersive-globe').dataset.shownAircraft)>0")
    previous=view()
    activate(by_button(page,"Planes in view"))
    popup=page.get_by_role("region",name="Planes in view",exact=True)
    expect(by_button(popup,"Close planes in view")).to_be_focused()
    page.keyboard.press("Escape")
    expect(by_button(page,"Planes in view")).to_be_focused()
    activate(by_button(page,"Planes in view"))
    expect(popup.locator("li button")).to_have_count(8,timeout=25000)
    expect(popup.locator("li button .flight-glyph")).to_have_count(8)
    for row in popup.locator("li button").all():
        glyph = row.locator(".flight-glyph")
        if glyph.locator("path").count():
            expect(glyph.locator("path")).to_have_attribute("transform",re.compile(r"rotate\([0-9.]+ 32 32\)"))
        else:
            expect(glyph.locator("circle")).to_have_count(2)
    expect(popup.get_by_role("status",name="Report range")).to_have_text("1–8")
    activate(by_button(popup,"Next planes"))
    expect(popup.get_by_role("status",name="Report range")).to_have_text("9–16")
    expect(by_button(popup,"Previous planes")).to_be_enabled()
    snap("planes-page-2")
    field=popup.get_by_role("textbox",name="Filter planes in view")
    target=popup.locator("li button").filter(has_text=re.compile(r"[1-9][\d,]* ft")).first
    expect(target).to_be_visible()
    name=target.locator("strong").inner_text()
    field.fill("ZZ-NO-MATCH-99999")
    expect(popup).to_contain_text("No matching planes")
    field.fill(name)
    expect(popup.locator("li strong").first).to_have_text(name)
    field.press("ArrowDown")
    expect(popup.locator("li button").first).to_be_focused()
    snap("planes-filter")
    field.fill("")
    expect(popup.get_by_role("status",name="Report range")).to_have_text("1–8")
    snap("planes-in-view")
    field.fill(name)
    field.press("Enter")
    expect(globe).to_have_attribute("data-camera-mode","follow",timeout=45000)
    hud=page.get_by_role("complementary",name="Selected 3D flight")
    expect(hud.locator("strong").first).to_have_text(name)
    activate(by_button(hud,"Save selected flight to watchlist"))
    expect(by_button(hud,"Remove selected flight from watchlist")).to_have_attribute("aria-pressed","true")
    page.wait_for_function("""() => {
      const pose = JSON.parse(document.querySelector('.immersive-globe').dataset.motionSample || '{}');
      return pose.id && Number.isFinite(pose.screenY) && pose.screenY>0 && pose.screenY<innerHeight &&
        document.elementFromPoint(pose.screenX,pose.screenY)?.tagName==='CANVAS';
    }""")
    page.wait_for_timeout(3500)
    snap("follow")
    activate(hud.locator("summary"))
    detail = page.get_by_role("region",name="Aircraft information and report charts")
    expect(detail).to_contain_text("Registration")
    expect(detail).to_contain_text("Aircraft type")
    snap("flight-reports")
    activate(hud.locator("summary"))
    activate(by_button(page,"Cockpit"))
    expect(globe).to_have_attribute("data-camera-mode","cockpit",timeout=30000)
    page.wait_for_timeout(2900)
    snap("cockpit")
    activate(by_button(page,"Free view"))
    expect(globe).to_have_attribute("data-camera-mode","orbit")
    activate(by_button(hud,"Clear selected 3D aircraft"))
    page.wait_for_timeout(2000)
    near(previous,view())
    controls=tab("Flights")
    activate(by_button(controls,"Saved only"))
    expect(controls.locator(".cinema-flight-row-select")).to_have_count(1)
    expect(controls.locator(".cinema-flight-row-select strong").first).to_have_text(name)
    search=controls.get_by_label("Find aircraft")
    search.fill(name)
    search.press("Enter")
    expect(hud.locator("strong").first).to_have_text(name)
    activate(by_button(hud,"Remove selected flight from watchlist"))
    activate(by_button(hud,"Clear selected 3D aircraft"))
    controls=tab("Flights")
    activate(by_button(controls,"Clear 3D search"))
    activate(by_button(controls,"Saved only"))
    expect(controls.locator(".cinema-flight-row-select").first).to_be_visible()
    note(f"Planes in view, saved aircraft {name}, callsign Enter, Follow, reports, Cockpit, free view and return")


def cameras():
    pause_panel()
    page.wait_for_timeout(1700)
    initial=view()
    controls=tab("Cameras")
    camtype = controls.get_by_label("3D camera type")
    expect(camtype).to_have_value("live")
    activate(by_button(controls,"Browse all"))
    expect(camtype).to_have_value("all")
    expect(controls.get_by_text("Loading traffic camera directories…",exact=True)).to_be_hidden(timeout=45000)
    expect(controls.locator('.cinema-camera-count[tabindex="-1"]')).to_contain_text(re.compile(r"\d[,]?\d{3} cameras"),timeout=45000)
    near(initial,view())
    activate(by_button(controls,"Nearby"))
    expect(by_button(controls,"Nearby")).to_have_attribute("aria-pressed","true")
    activate(by_button(controls,"Use current map center"))
    rows=controls.locator(".cinema-camera-row-select")
    distance=[]
    for item in rows.locator(".cinema-camera-row-meta small:last-child").all_text_contents()[:10]:
        match=re.match(r"([\d,]+) (km|m)",item)
        assert match,item
        distance.append(int(match[1].replace(",",""))*(1000 if match[2]=="km" else 1))
    assert len(distance)>3 and distance==sorted(distance),distance
    snap("directory-nearby")
    activate(by_button(controls,"Nearby"))
    for kind in ["streams","youtube","snapshots","clips","live"]:
        camtype.select_option(kind)
        expect(rows.first).to_be_visible()
        expect(camtype).to_have_value(kind)
    near(initial,view())
    note("Browse all preserves the globe. Five media filters work and Nearby sorts real listings by distance")
    search=controls.get_by_role("searchbox",name="Find a camera")
    search.fill("WLNG")
    expect(rows).to_have_count(1)
    title=rows.locator("strong").inner_text()
    bookmark = by_button(controls,"Save camera "+title)
    activate(bookmark)
    expect(bookmark).to_have_attribute("aria-pressed","true")
    activate(by_button(controls,"Clear camera search"))
    activate(by_button(controls,"Saved only"))
    expect(rows).to_have_count(1)
    expect(rows.locator("strong")).to_have_text(title)
    activate(by_button(controls,"Saved only"))
    search.fill("WLNG")
    search.press("ArrowDown")
    expect(rows).to_be_focused()
    page.keyboard.press("Enter")
    player=page.get_by_role("complementary",name="Geolocated live camera")
    expect(player.locator("header strong")).to_have_text(title)
    assert_video_advances(player.locator("video"),timeout=60000)
    snap("playing")
    activate(by_button(player,"Share camera"))
    url=page.get_by_label("Camera link",exact=True).input_value()
    assert url.startswith(BASE+"/?") and parse_qs(urlsplit(url).query)=={"camera":["live-wlng-studio"]}
    page.keyboard.press("Escape")
    expect(player).to_be_visible()
    page.goto(url,wait_until="domcontentloaded")
    expect(player.locator("header strong")).to_have_text(title,timeout=65000)
    assert_video_advances(player.locator("video"),timeout=60000)
    activate(by_button(player,"Close 3D camera"))
    controls=tab("Cameras")
    activate(by_button(controls,"Saved only"))
    expect(rows).to_have_count(1)
    activate(by_button(controls,"Save camera "+title))
    expect(rows).to_have_count(0)
    activate(by_button(controls,"Saved only"))
    controls.get_by_label("3D camera type").select_option("snapshots")
    search.fill("GeoNet")
    expect(rows.nth(1)).to_be_visible()
    first=rows.first.locator("strong").inner_text()
    second=rows.nth(1).locator("strong").inner_text()
    activate(rows.first)
    player=page.get_by_role("complementary",name="Geolocated camera",exact=True)
    expect(player.locator("header strong")).to_have_text(first)
    activate(by_button(player,"Next camera"))
    expect(player.locator("header strong")).to_have_text(second)
    activate(by_button(player,"Previous camera"))
    expect(player.locator("header strong")).to_have_text(first)
    page.wait_for_function("document.querySelector('.tw-camera-picture img')?.naturalWidth>0")
    snap("snapshot")
    activate(by_button(player,"Close 3D camera"))
    note("Camera search, save, persisted favorite, delete, playing WLNG, reopened camera link and snapshot navigation")


def weather():
    controls = tab("Weather")
    expect(controls.locator(".cinema-weather-now")).to_be_visible(timeout=35000)
    activate(by_button(controls,"°F"))
    expect(controls.locator(".cinema-weather-now")).to_contain_text("°F")
    activate(by_button(controls,"°C"))
    activate(controls.locator(".cinema-weather-hours summary"))
    expect(controls.get_by_role("group",name="Upcoming local hours").locator("> div")).to_have_count(6)
    expect(controls.locator(".env-indices strong")).to_have_count(2,timeout=35000)
    controls.locator(".env-air").scroll_into_view_if_needed()
    snap("globe-weather")
    activate(by_button(controls,"Check weather at map center"))
    expect(controls.locator(".cinema-weather-summary")).to_contain_text("Map center")
    radar=controls.get_by_role("checkbox",name="Show rain radar")
    radar.check()
    scan=controls.get_by_role("combobox",name="Radar scan")
    expect(scan).to_be_enabled(timeout=30000)
    assert scan.locator("option").count()>1
    # Use network events because browsers evict entries from Resource Timing
    # after a long sequence of global imagery requests.
    with page.expect_response(lambda response: urlsplit(response.url).hostname=="tilecache.rainviewer.com"
                              and response.status==200,timeout=45000) as observed_tile:
        scan.select_option(index=1)
    assert "image/png" in observed_tile.value.headers.get("content-type","")
    earlier=scan.input_value()
    assert earlier.isdigit()
    controls.get_by_role("slider",name="Radar opacity").fill("0.46")
    expect(controls.get_by_role("slider",name="Radar opacity")).to_have_attribute("aria-valuetext","46%")
    scan.scroll_into_view_if_needed()
    snap("rain-radar")
    assert any("tilecache.rainviewer.com" in url and status==200 for url,status in report["responses"])
    radar.uncheck()
    activate(by_button(controls,"Earthquakes"))
    expect(controls.locator(".cinema-quake-list li").first).to_be_visible(timeout=45000)
    controls.get_by_role("combobox",name="Magnitude").select_option("all")
    controls.get_by_role("combobox",name="Sort earthquakes").select_option("magnitude")
    mags=[float(s.split()[1]) for s in controls.locator(".cinema-quake-magnitude").all_text_contents()[:10]]
    assert len(mags)>=2 and mags==sorted(mags,reverse=True)
    activate(controls.locator(".cinema-quake-list button").first)
    event=page.get_by_role("complementary",name="Selected earthquake")
    expect(event).to_contain_text("km deep")
    assert event.get_by_role("link",name="USGS event").get_attribute("href").startswith("https://earthquake.usgs.gov/")
    page.wait_for_timeout(2300)
    snap("earthquake")
    activate(by_button(event,"Close earthquake"))
    note("Local units, hourly forecast, map-center weather, rain scan and opacity, USGS sorting and source links")


def space():
    controls = tab("Space")
    locate=by_button(controls,"Locate ISS")
    expect(locate).to_be_enabled(timeout=35000)
    track=controls.get_by_role("checkbox",name=re.compile("^Predicted track"))
    track.check()
    expect(controls.locator(".cinema-satellite-orbit")).to_contain_text("orbit epoch",timeout=35000)
    expect(controls).to_contain_text("Upcoming peak",timeout=35000)
    activate(locate)
    wait_for_view("Math.abs(v.height-5500000)<100")
    page.wait_for_timeout(1400)
    snap("iss-track")
    controls=tab("Space")
    controls.get_by_role("checkbox",name="Show ISS on globe").uncheck()
    expect(locate).to_be_disabled()
    expect(track).to_be_disabled()
    controls.get_by_role("checkbox",name="Show ISS on globe").check()
    expect(locate).to_be_enabled(timeout=35000)
    sources=tab("Sources")
    expect(sources.get_by_role("region",name="Flight source")).to_contain_text("reports",timeout=30000)
    activate(by_button(sources,"Refresh flight source"))
    expect(by_button(sources,"Refresh flight source")).to_be_enabled(timeout=35000)
    expect(sources.get_by_role("region",name="Traffic camera sources")).to_be_visible()
    snap("source-health")
    note("ISS position, predicted track, locate and disable, NOAA space forecast and manual source check")


def responses(response):
    parts=urlsplit(response.url)
    if parts.path.startswith("/api/") or parts.hostname=="tilecache.rainviewer.com":
        report["responses"].append([response.url,response.status])


with sync_playwright() as pw:
    browser=launch(pw,engine)
    page=new_page(browser,width,height,"3d",report["errors"])
    page.set_default_timeout(30000)
    page.on("response",responses)
    page.on("console",lambda msg: report["console"].append(msg.text[:300]) if msg.type=="error" else None)
    page.on("requestfailed",lambda req: report["network"].append([urlsplit(req.url).hostname,req.failure]))
    globe=page.locator(".immersive-globe")
    nav=page.get_by_role("navigation",name="3D workspace tools")
    try:
        page.goto(BASE,wait_until="domcontentloaded")
        wait_for_globe(page)
        page.wait_for_function("Number(document.querySelector('.immersive-globe').dataset.aircraft)>0",timeout=50000)
        snap("satellite")
        steps = os.environ.get("TW_GLOBE_STEPS","move flights cameras weather space").split()
        for task in (move,flights,cameras,weather,space):
            if task.__name__ in steps:
                print("Checking",task.__name__,flush=True)
                task()
        assert not report["errors"],report["errors"]
    except Exception:
        page.screenshot(path=out/"failure.png",scale="css",timeout=45000)
        (out/"failure.txt").write_text(page.locator("body").aria_snapshot())
        raise
    finally:
        (out/"report.json").write_text(json.dumps(report,indent=2))
        browser.close()
