"""Atlas controls, imports, real reference tiles and analyst panels on a built preview.

Use TW_ATLAS_STEPS to run selected workflows. All requests go to real providers.
Temporary changes are made only inside a fresh browser context.
"""
import json
import os
import re
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect
from browser_helpers import BASE, OUTPUT, launch, new_page, by_button, extension, tools

engine = os.getenv("TW_ENGINE", "chromium")
width, height = int(os.getenv("TW_WIDTH","1280")), int(os.getenv("TW_HEIGHT","860"))
mobile = width <= 900
out = OUTPUT / f"atlas-tools-{engine}-{width}"
out.mkdir(parents=True, exist_ok=True)
report = {"checks": [], "errors": [], "console": [], "http": [], "requests": [], "tiles": []}


def activate(control):
    control.scroll_into_view_if_needed()
    if mobile:
        control.tap()
    else:
        control.click()


def note(message):
    report["checks"].append(message)
    print("PASS",message,flush=True)


def snap(name):
    page.screenshot(path=out/(name+".png"),scale="css",timeout=40000)
    assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
    assert not report["errors"], report["errors"]


def kept(key):
    return page.evaluate("key=>JSON.parse(localStorage.getItem('turboworld.'+key))",key)


def load():
    page.goto(BASE,wait_until="domcontentloaded",timeout=60000)
    page.wait_for_function("document.querySelector('.world-map')?.dataset.renderCount>2",timeout=50000)
    # A partial camera-provider response is a supported state. Seven complete
    # feeds plus one partial feed still finishes loading the Atlas.
    expect(page.locator(".source-button")).to_contain_text(re.compile(r"[78] feeds"),timeout=55000)


def respond(response):
    parsed=urlsplit(response.url)
    if parsed.path=="/catalog.pmtiles":
        report["tiles"].append({"status":response.status, "range":response.headers.get("content-range")})
    if parsed.path.startswith("/api/"):
        report["requests"].append(parsed.path+"?"+parsed.query)
    if response.status>=400:
        report["http"].append([response.status,parsed.hostname,parsed.path[:70]])


def layers_open():
    if not layers.is_visible():
        activate(by_button(page,"Layers"))
    expect(layers).to_be_visible()
    activate(layers.locator(".sidebar-tabs button").filter(has_text="Layers"))
    expect(layers.locator(".layer-groups")).to_be_visible()
    assert layers.locator(".layer-groups").bounding_box()["height"] > 100


def close_layers():
    activate(by_button(layers,"Close layers"))
    expect(layers).not_to_be_visible()


def row(name):
    return layers.locator(".layer-row").filter(has_text=re.compile(re.escape(name),re.I)).first


def choose(name, state):
    button=row(name)
    if button.get_attribute("aria-pressed") != str(state).lower():
        activate(button)
    if name == "Local weather" and state:
        expect(layers).not_to_be_visible()
        assert kept("layers")["weather"] is True
    else:
        expect(button).to_have_attribute("aria-pressed",str(state).lower())


def map_action(name):
    if mobile:
        activate(by_button(page,"More map tools"))
        expect(page.locator(".map-actions")).to_be_visible()
    activate(by_button(page.locator(".map-tools"),name))


def click_point(fx, fy):
    surface=page.locator("canvas.maplibregl-canvas").first
    box=surface.bounding_box()
    x=round(box["x"]+box["width"]*fx)
    y=round(box["y"]+box["height"]*fy)
    hit=page.evaluate("([x,y])=>document.elementFromPoint(x,y)?.tagName", [x,y])
    assert hit=="CANVAS", [hit,x,y]
    if mobile:
        page.touchscreen.tap(x,y)
    else:
        page.mouse.click(x,y)


def controls():
    activate(by_button(page,"Zoom in"))
    page.wait_for_function("Number(document.querySelector('.coordinate-readout').textContent.split('Z ')[1])>=7")
    activate(by_button(page,"Zoom out"))
    page.wait_for_function("Number(document.querySelector('.coordinate-readout').textContent.split('Z ')[1])<7")
    if mobile:
        more = by_button(page,"More map tools")
        activate(more)
        snap("map-menu")
        page.keyboard.press("Escape")
        expect(more).to_be_focused()
        expect(page.locator(".map-actions")).to_have_count(0)
    page.wait_for_timeout(700)
    map_action("Measure a distance")
    guide=page.locator(".measure-guide")
    expect(guide).to_contain_text("Choose two")
    click_point(.28,.54)
    expect(guide).to_contain_text("second")
    click_point(.62,.68)
    expect(guide).to_contain_text(re.compile(r"\d[\d,\.]+ km · great circle"))
    snap("distance")
    click_point(.32,.56)
    expect(guide).to_contain_text("second")
    activate(by_button(guide,"Done"))
    expect(guide).to_be_hidden()
    expect(page.locator(".maplibregl-popup").filter(has_text="distance")).to_have_count(0)
    map_action("Fullscreen map")
    expect(page.locator(".topbar")).to_be_hidden()
    expect(page.locator(".tw-desk")).to_be_hidden()
    page.wait_for_timeout(500)
    assert page.locator(".map-area").bounding_box()["height"]>=height-4
    snap("fullscreen")
    layers_open()
    close_layers()
    map_action("Create a geofence")
    expect(page.get_by_role("dialog",name="TurboWorld extensions")).to_be_visible()
    expect(page.get_by_label("Zone name")).to_be_visible()
    activate(by_button(page,"Close extensions"))
    map_action("Exit fullscreen map")
    expect(page.locator(".topbar")).to_be_visible()
    # Air quality and weather are independent requests. Check the initial
    # forecast response within the app's timeout, before checking the DOM.
    with page.expect_response(lambda r: "/api/feed?kind=weather&" in r.url,
                              timeout=20000) as forecast:
        map_action("Weather at map centre")
    response = forecast.value
    assert response.status == 200, (response.status, response.url)
    weather = response.json()
    assert weather["status"] == "available", weather.get("error")
    assert len(weather["items"][0]["details"]["daily"]["time"]) == 5
    expect(page.locator(".env-indices")).to_be_visible(timeout=35000)
    expect(page.locator(".forecast-strip > div")).to_have_count(5)
    snap("center-weather")
    activate(by_button(page,"Close observation"))
    map_action("Reset world view")
    page.wait_for_function("Number(document.querySelector('.coordinate-readout').textContent.split('Z ')[1])<3")
    snap("reset")
    note("Zoom in and out, two-point measurement, reset, map-centre weather, fullscreen and geofence dialog")


def catalog():
    page.keyboard.press("/")
    expect(layers.get_by_label("Find a layer")).to_be_focused()
    snap("layers")
    search=layers.get_by_label("Find a layer")
    search.fill("zz-no-such-layer")
    expect(layers.locator(".no-layer-results")).to_be_visible()
    search.fill("earth")
    expect(layers.locator(".layer-row")).to_have_count(1)
    expect(row("Earthquakes")).to_be_visible()
    search.fill("")
    page.keyboard.press("Escape")
    expect(by_button(page,"Layers")).to_be_focused()
    dialog=extension(page,"Import & export")
    feature={"type":"Feature","geometry":{"type":"Point","coordinates":[-74,40.7]},"properties":{"title":"Layer audit pin"}}
    dialog.locator(".tw-ext-import input[type=file]").set_input_files(
        {"name":"atlas.geojson","mimeType":"application/geo+json",
         "buffer":json.dumps({"type":"FeatureCollection","features":[feature]}).encode()})
    page.wait_for_function("JSON.parse(localStorage.getItem('turboworld.imported'))?.length===1")
    activate(by_button(dialog,"Close extensions"))
    layers_open()
    choose("Imported points",False)
    assert not kept("layers")["custom"]
    choose("Imported points",True)
    activate(by_button(layers,"Clear all"))
    page.wait_for_function("Object.values(JSON.parse(localStorage.getItem('turboworld.layers'))).every(x=>!x)")
    assert not kept("layers")["custom"]
    expect(layers.locator('.layer-row[aria-pressed=true]')).to_have_count(0)
    close_layers()
    load()
    layers_open()
    expect(layers.locator('.layer-row[aria-pressed=true]')).to_have_count(0)
    expect(world).to_have_attribute("data-tracked-aircraft","0",timeout=20000)
    expect(world).to_have_attribute("data-camera-count","0")
    expect(row("Populated places")).to_contain_text("237,174",timeout=20000)
    expect(row("Airfield records")).to_contain_text("86,366")
    choose("Populated places", True)
    choose("Airfield records", True)
    close_layers()
    expect(world).to_have_attribute("data-catalog-loaded","true",timeout=45000)
    page.wait_for_timeout(1600)
    assert report["tiles"] and all(t["status"]==206 and t["range"] for t in report["tiles"]),report["tiles"][:3]
    snap("catalog")
    layers_open()
    choose("Populated places",False)
    choose("Airfield records",False)
    for label in ["Country profiles","Live TV","Earthquakes","Natural events","Aircraft",
                  "Space station","Public cameras","Airports","Seaports","Power plants","Stock exchanges","Imported points"]:
        choose(label,True)
        choose(label,False)
    for label,credit in [("AIS vessels","Fintraffic"),("Conflict statistics","UCDP"),("Submarine cables","EMODnet")]:
        choose(label,True)
        expect(row(label).locator(".layer-count")).to_have_text(re.compile(r"[1-9][0-9,]*"),timeout=30000)
        surface=layers.locator(".layer-coverage") if credit=="UCDP" else page.locator(".maplibregl-ctrl-attrib")
        expect(surface).to_contain_text(credit)
        choose(label,False)
        if credit!="UCDP":
            expect(surface).not_to_contain_text(credit)
        expect(layers.locator(".layer-coverage")).to_have_count(0)
    choose("Weather radar",True)
    expect(page.locator(".radar-timestamp")).to_contain_text("UTC",timeout=30000)
    expect(page.locator(".maplibregl-ctrl-attrib")).to_contain_text("RainViewer")
    choose("Weather radar",False)
    expect(page.locator(".radar-timestamp")).to_have_count(0)
    choose("Local weather",True)
    expect(page.locator(".env-indices")).to_be_visible(timeout=30000)
    layers_open()
    choose("Local weather",False)
    expect(page.locator(".observation-card")).to_have_count(0)
    choose("Aircraft",True)
    choose("Public cameras",True)
    close_layers()
    note("Slash shortcut, layer search, imported visibility, all live, regional and reference toggles with their source credits, clear and reload")
    note(f"323,540 records listed, map loaded {len(report['tiles'])} real PMTiles byte ranges with HTTP 206")


def preferences():
    layers_open()
    activate(by_button(layers,"Options"))
    style=layers.get_by_label("Map style",exact=True)
    expect(style).to_be_focused()
    snap("options")
    for mode in ["performance","quality","auto"]:
        layers.get_by_label("Rendering quality").select_option(mode)
        expect(world).to_have_attribute("data-rendering-mode",re.compile("^"+mode))
        assert kept("performanceMode")==mode
    for theme in ["satellite","light","dark"]:
        style.select_option(theme)
        assert kept("clearMapStyle")==theme
        close_layers()
        page.wait_for_timeout(2000)
        snap("map-"+theme)
        layers_open()
    auto=layers.get_by_role("checkbox",name="Auto-scan aircraft")
    auto.uncheck()
    projection=layers.get_by_label("Map projection")
    projection.select_option("map")
    choose("Aircraft",True)
    choose("Regional flight trails",True)
    close_layers()
    activate(by_button(nav,"Flights"))
    page.wait_for_function("Number(document.querySelector('.world-map').dataset.flightPaths)>0",timeout=55000)
    expect(world).to_have_attribute("data-flight-trail-renderer","deck.gl",timeout=30000)
    snap("deck-trails")
    layers_open()
    projection.select_option("globe")
    expect(world).to_have_attribute("data-flight-trail-renderer","maplibre",timeout=20000)
    close_layers()
    map_action("Reset world view")
    page.wait_for_timeout(2200)
    snap("atlas-globe")
    layers_open()
    selector=layers.get_by_label("Aircraft filter",exact=True)
    for entry in ["all","military","emergency","jets","airborne"]:
        selector.select_option(entry)
        page.wait_for_function("entry=>JSON.parse(localStorage.getItem('turboworld.atlasOptions')).flightFilter===entry",arg=entry)
    layers.get_by_label("Camera type",exact=True).select_option("streams")
    layers.get_by_label("Camera network").select_option("california")
    close_layers()
    load()
    layers_open()
    expect(projection).to_have_value("globe")
    expect(auto).not_to_be_checked()
    expect(layers.get_by_label("Camera type",exact=True)).to_have_value("streams")
    expect(layers.get_by_label("Camera network")).to_have_value("california")
    expect(row("Regional flight trails")).to_have_attribute("aria-pressed","true")
    projection.select_option("map")
    choose("Regional flight trails", False)
    close_layers()
    note("Atlas projections, basemaps, resolution settings, real ADS-B deck.gl paths and fallback, network, aircraft and HLS preferences persist")


def records():
    page.keyboard.press("Control+k")
    search=page.get_by_label("Search the world",exact=True)
    search.fill("WLNG studio")
    expect(page.locator(".search-results button").first).to_contain_text("WLNG",timeout=25000)
    search.press("Enter")
    expect(page.locator('.tw-camera-player[data-camera-id="live-wlng-studio"]')).to_be_visible()
    activate(by_button(page,"Save to watchlist"))
    activate(by_button(page,"Close observation"))
    tools(page,"Watchlist")
    saved=layers.locator(".watchlist-row").filter(has_text="WLNG")
    expect(saved).to_be_visible()
    activate(saved)
    expect(layers).not_to_be_visible()
    expect(page.locator(".observation-card")).to_contain_text("WLNG")
    expect(by_button(page,"Remove from watchlist")).to_be_enabled()
    snap("saved-camera")
    activate(by_button(page,"Close observation"))
    tools(page,"Local data assistant")
    assistant=page.locator(".assistant-panel")
    expect(assistant.get_by_label("Ask about your observations")).to_be_focused()
    activate(by_button(assistant,"Strongest earthquake"))
    first=assistant.locator(".assistant-answer button").first
    expect(first).to_be_visible(timeout=12000)
    activate(first)
    expect(assistant).not_to_be_visible()
    expect(page.locator(".observation-card")).to_contain_text("USGS")
    activate(by_button(page,"Close observation"))
    note("Saved camera reopens from the watchlist, and local assistant results dismiss the drawer and select an observation")

    for menu,kind in [("World news","news"),("Live markets","quote")]:
        tools(page,menu)
        row=pulse.locator(".activity-item").first
        expect(row).to_be_visible(timeout=18000)
        name=row.locator("h3").inner_text()
        activate(row)
        card=page.locator(".source-detail-"+kind)
        expect(card.locator("h2")).to_have_text(name)
        target=card.locator("a[href]").first.get_attribute("href")
        assert target.startswith("https://") and card.locator("time[datetime]").count()
        if kind=="quote":
            expect(card.locator(".source-quote-price strong")).to_contain_text("$")
            assert card.locator(".source-quote-metrics dd").count()>=3
        else:
            expect(card.locator(".source-detail-summary")).not_to_be_empty()
        snap("detail-"+kind)
        page.keyboard.press("Escape")
        expect(card).to_be_hidden()
    tools(page,"Data & connection status")
    health=page.get_by_role("region",name="Atlas connections")
    expect(health.locator("li time")).to_have_count(8,timeout=30000)
    expect(health.locator("li").filter(has_text="Space station")).to_contain_text("1 record ·")
    with page.expect_response(lambda r:"/api/markets" in r.url and r.status==200,timeout=35000):
        activate(by_button(health,"Check feeds"))
    expect(by_button(health,"Check feeds")).to_be_enabled(timeout=45000)
    snap("connections")
    activate(by_button(page,"Close extensions"))
    note("Actual BBC and Coinbase cards have timestamps, links and content, connection list shows eight response times and refreshes")


def cameras():
    layers_open()
    layers.get_by_label("Camera network").select_option("all")
    layers.get_by_label("Camera type",exact=True).select_option("live")
    close_layers()
    activate(by_button(nav,"Cameras"))
    types=pulse.get_by_role("group",name="Camera feed types")
    labels={"Live":"live","HLS":"streams","Clips":"clips","Images":"snapshots","YouTube":"youtube",
            "Nature":"nature","Roads":"roads","All":"all"}
    totals={}
    for label,key in labels.items():
        activate(by_button(types,label))
        expect(by_button(types,label)).to_have_attribute("aria-pressed","true")
        page.wait_for_function("k=>JSON.parse(localStorage.getItem('turboworld.atlasOptions')).cameraFilter===k",arg=key)
        count=int(pulse.locator(".feed-heading > span").last.inner_text().replace(",",""))
        assert count>0
        totals[label]=count
    # Caltrans publishes three district files. When one times out, the app
    # reports a partial camera feed and lists the districts that answered.
    partial = "partial" in page.locator(".source-button").inner_text()
    assert totals["All"] > (1000 if partial else 2400) and totals["Live"]>=10 and totals["YouTube"]>=16, (totals, partial)
    expect(pulse.locator(".activity-item")).to_have_count(50)
    activate(pulse.locator(".activity-load-more"))
    expect(pulse.locator(".activity-item")).to_have_count(100)
    if by_button(pulse,"Filters and sort").get_attribute("aria-expanded")!="true":
        activate(by_button(pulse,"Filters and sort"))
    sort=pulse.get_by_label("Sort activity")
    sort.select_option("nearest")
    assert kept("atlasOptions")["explorerSorts"]["cameras"]=="nearest"
    sort.select_option("az")
    names=pulse.locator(".activity-item h3").all_text_contents()
    assert len(names)==50
    assert page.evaluate("n=>n.every((s,i)=>!i||n[i-1].localeCompare(s,'en',{numeric:true,sensitivity:'base'})<=0)",names),names[:4]
    query=pulse.get_by_label("Search this feed")
    query.fill("no-such-camera-exists")
    expect(pulse.locator(".explorer-empty")).to_be_visible()
    activate(by_button(pulse,"Show worldwide live cameras"))
    expect(query).to_have_value("")
    expect(by_button(types,"Live")).to_have_attribute("aria-pressed","true")
    expect(pulse.locator(".activity-item")).to_have_count(totals["Live"])
    snap("camera-feed")
    query.fill("WLNG")
    query.press("ArrowDown")
    expect(pulse.locator(".activity-item").first).to_be_focused()
    page.keyboard.press("ArrowUp")
    expect(query).to_be_focused()
    query.press("Enter")
    player=page.locator('.tw-camera-player[data-camera-id="live-wlng-studio"]')
    expect(player).to_be_visible()
    page.wait_for_function("""() => {
      const v = document.querySelector('.camera-detail video');
      return v?.readyState >= 2 && !v.paused && v.currentTime > .25 &&
        v.getVideoPlaybackQuality().totalVideoFrames > 1
    }""", timeout=50000)
    # Media should be visible without scrolling past navigation and metadata.
    expect(player.locator(".tw-camera-picture")).to_be_in_viewport(ratio=.92)
    snap("camera-playing")
    activate(by_button(page,"Close observation"))
    if mobile:
        activate(by_button(page,"Activity"))
    query.fill("")
    if mobile:
        activate(by_button(pulse,"Close world pulse"))
    note(f"Camera types {totals}{' (partial provider feed)' if partial else ''}, pagination, alphabetic sort, persistent nearest and empty-state recovery")


def desk():
    activate(by_button(page,"Show analyst desk"))
    area=page.get_by_role("region",name="Analyst desk")
    picker=by_button(area,"Add panel")
    activate(picker)
    query=page.get_by_label("Find an analyst panel")
    expect(query).to_be_focused()
    query.fill("zz-no-match")
    expect(page.get_by_role("dialog",name="Add analyst panel")).to_contain_text("No panels match")
    query.fill("Markets")
    query.press("ArrowDown")
    expect(page.locator(".tw-desk-picker-list button").first).to_be_focused()
    page.keyboard.press("Enter")
    markets=area.get_by_role("article",name="Markets analyst panel").last
    expect(markets).to_be_in_viewport(ratio=.99,timeout=15000)
    expect(markets.locator(".tw-desk-quote")).to_have_count(3,timeout=25000)
    snap("desk-markets")
    for mode,selector in (("Table","table tr"),("List",".tw-desk-list > button"),("Tiles",".tw-desk-tiles > button"),("Figures",".tw-desk-quote")):
        action=by_button(markets,"Markets: "+mode+" view")
        activate(action)
        expect(action).to_have_attribute("aria-pressed","true")
        expect(markets.locator(selector).first).to_be_visible()
    activate(by_button(markets,"Configure Markets panel"))
    activate(by_button(markets,"Wide panel"))
    activate(by_button(markets,"Done"))
    expect(by_button(markets,"Configure Markets panel")).to_be_focused()
    expect(markets).to_have_class(re.compile("is-wide"))
    activate(by_button(area,"Previous analyst panel"))
    page.wait_for_timeout(750)
    news=area.get_by_role("article",name="World news analyst panel").first
    expect(news).to_be_in_viewport(ratio=.99)
    snap("desk-news")
    activate(news.locator(".tw-desk-list > button").first)
    expect(page.locator(".source-detail-news")).to_be_visible()
    activate(by_button(page,"Close source details"))
    if area.locator(".tw-desk-board").count()==0: activate(by_button(page,"Show analyst desk"))
    activate(by_button(markets,"Remove Markets panel"))
    expect(markets).to_have_count(0)
    expect(news.locator("h3")).to_be_focused()
    activate(picker)
    query.fill("Feed status")
    query.press("Enter")
    health=area.get_by_role("article",name="Feed status analyst panel").last
    expect(health).to_be_in_viewport(ratio=.99)
    expect(health.locator(".tw-desk-health-list > button")).to_have_count(8)
    expect(health).to_contain_text("London cameras")
    expect(health).to_contain_text("California cameras")
    expect(health.locator("button").filter(has_text="Space station")).not_to_contain_text("1 records")
    activate(by_button(health,"Configure Feed status panel"))
    activate(by_button(health,"Move left · Feed status panel"))
    expect(health).to_be_in_viewport(ratio=.99)
    assert health.evaluate("node=>node.contains(document.activeElement)")
    page.keyboard.press("Escape")
    expect(by_button(health,"Configure Feed status panel")).to_be_focused()
    snap("desk-health")
    activate(by_button(health,"Remove Feed status panel"))
    expect(news.locator("h3")).to_be_focused()
    activate(by_button(page,"Hide analyst desk"))
    note("Desk keyboard search, empty result, all four presentation modes, wide layout, navigation, news detail and removal")


with sync_playwright() as p:
    browser = launch(p,engine)
    page = new_page(browser,width,height,"atlas",report["errors"])
    page.set_default_timeout(25000)
    page.on("response",respond)
    page.on("console",lambda m: report["console"].append(m.text[:240]) if m.type=="error" else None)
    layers = page.get_by_role("complementary",name="Map layers")
    pulse = page.get_by_role("complementary",name="World pulse")
    nav = page.get_by_role("navigation",name="TurboWorld sections")
    world = page.locator(".world-map")
    try:
        load()
        tasks={fn.__name__:fn for fn in (controls,catalog,preferences,records,cameras,desk)}
        for key in os.getenv("TW_ATLAS_STEPS"," ".join(tasks)).split():
            print("Checking",key,flush=True)
            tasks[key]()
        assert not report["errors"],report["errors"]
    except Exception:
        snap("failure")
        (out/"failure.txt").write_text(page.locator("body").aria_snapshot())
        raise
    finally:
        (out/"report.json").write_text(json.dumps(report,indent=2))
        browser.close()
