"""Exercise optional Atlas layers on the real map, including interrupted requests.

Picks use projected coordinates of the provider records, never internals of the
map instance. Only the deliberate 503 responses are test fixtures.
"""
import json
import math
import os
import re
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from browser_helpers import BASE, OUTPUT, launch, new_page, by_button

engine = os.getenv("TW_ENGINE", "chromium")
width = int(os.getenv("TW_WIDTH", "1280"))
height = int(os.getenv("TW_HEIGHT", "860"))
touch = width <= 900
out = OUTPUT / f"regional-{engine}-{width}"
out.mkdir(exist_ok=True, parents=True)
report = {"checks": [], "errors": [], "console": [], "counts": {}}

# Fail one request for each of two sources, without substituting any observations.
probe = """(() => {
    const fetch = window.fetch.bind(window);
    const audit = window.twAudit = {calls: [], fail: []};
    window.fetch = (input, init) => {
        const u = new URL(input instanceof Request ? input.url : input, location.href);
        const layer = u.pathname.startsWith('/reference/') ? u.pathname.split('/').pop().split('.')[0]
            : u.searchParams.get('kind') === 'ships' ? 'ships' : undefined;
        if (layer) {
            audit.calls.push(layer);
            if (audit.fail.includes(layer)) {
                const body = {items:[],status:'unavailable',error:'Test outage',source:layer};
                return Promise.resolve(new Response(JSON.stringify(body),
                    {status:503,headers:{'Content-Type':'application/json'}}));
            }
        }
        return fetch(input, init);
    };
})()"""


def note(message):
    report["checks"].append(message)
    print("PASS", message, flush=True)


def narrow_credits():
    page.set_viewport_size({"width": 320, "height": 568})
    try:
        more = by_button(credits, "All credits")
        expect(more).to_be_visible()
        controls = credits.locator(".atlas-credit-bar")
        assert controls.evaluate("""el => el.scrollWidth <= el.clientWidth &&
          [...el.querySelectorAll('a,button')].every(item => {
            const r = item.getBoundingClientRect();
            return r.left >= 0 && r.right <= innerWidth && r.height >= 44 &&
              item.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
          })""")
        more.press("Enter")
        dialog = page.get_by_role("dialog", name="Map credits")
        expect(dialog).to_be_visible()
        expect(by_button(dialog, "Close")).to_be_focused()
        for provider in ("Fintraffic", "EMODnet"):
            expect(dialog.get_by_role("link", name=re.compile(provider))).to_be_visible()
        expect(dialog.get_by_role("link", name="CC BY 4.0")).to_have_count(2)
        assert dialog.evaluate("el => el.scrollWidth <= el.clientWidth")
        snap("map-credits")
        page.keyboard.press("Escape")
        expect(dialog).to_be_hidden()
        expect(more).to_be_focused()
        note("320px credits stay within the map, with keyboard access to sources and licences")
    finally:
        page.set_viewport_size({"width": width, "height": height})


def snap(name):
    page.screenshot(path=out / (name + ".png"), scale="css")
    assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
    assert not report["errors"], report["errors"]


def click(button):
    button.scroll_into_view_if_needed()
    if touch:
        button.tap()
    else:
        button.click()


def open_layers():
    if not layers.is_visible():
        click(by_button(page, "Layers"))
    expect(layers.locator(".layer-groups")).to_be_visible()


def row(label):
    return layers.locator(".layer-row").filter(has_text=label).first


def count(label, expected):
    expect(row(label).locator(".layer-count")).to_have_text(f"{expected:,}", timeout=30000)


def view(label, zoom):
    click(by_button(layers, label))
    expect(layers).to_be_hidden()
    expect(page.locator(".coordinate-readout")).to_contain_text(re.compile(r"Z " + re.escape(f"{zoom:.1f}")))
    page.wait_for_timeout(1050)


def project(lon, lat, zoom):
    box = page.locator("canvas.maplibregl-canvas").first.bounding_box()
    world = 512 * 2**zoom
    cx, cy = box["x"] + box["width"]/2, box["y"] + box["height"]/2

    def mercator(latitude):
        return math.asinh(math.tan(math.radians(latitude)))

    def xy(item):
        return (cx + (item["lon"]-lon)*world/360,
                cy - (mercator(item["lat"])-mercator(lat))*world/(2*math.pi))

    def exposed(point):
        x, y = point
        return (12 < x < width-12 and 12 < y < height-12 and
                page.evaluate("([x,y])=>document.elementFromPoint(x,y)?.tagName==='CANVAS'", point))
    return xy, exposed, (cx, cy)


def pick(point):
    if touch:
        page.touchscreen.tap(*point)
    else:
        page.mouse.click(*point)
    expect(card).to_be_visible()
    expect(card.locator('a[href="https://creativecommons.org/licenses/by/4.0/"]')).to_have_count(1)


def ships():
    with page.expect_response(lambda r: "/api/feed?kind=ships" in r.url) as response:
        click(row("AIS vessels"))
    data = response.value.json()
    assert data["status"] == "live" and not data.get("stale"), data.get("error")
    items = data["items"]
    assert items and len(items) == len({item["id"] for item in items})
    report["counts"]["vessels"] = len(items)
    count("AIS vessels", len(items))
    expect(credits).to_contain_text("Fintraffic")
    view("View Baltic", 6)
    snap("baltic")
    for zoom in (6, 7, 8):
        if zoom > 6:
            click(by_button(page, "Zoom in"))
            expect(page.locator(".coordinate-readout")).to_contain_text(f"Z {zoom:.1f}")
            page.wait_for_timeout(850)
        xy, exposed, centre = project(24.6, 59.95, zoom)
        points = [(xy(item), item) for item in items]
        hits = [(point, item) for point, item in points
                if exposed(point) and all(other is item or math.dist(point, p) > 46 for p, other in points)]
        if hits:
            break
    assert hits, "No isolated AIS report visible. Check current regional coverage."
    point, vessel = min(hits, key=lambda hit: math.dist(centre, hit[0]))
    pick(point)
    expect(card.locator("h2")).to_have_text(vessel["title"])
    expect(card).to_contain_text(vessel["details"]["mmsi"])
    expect(card.locator("time").first).to_have_attribute("datetime", vessel["time"])
    expect(card).to_contain_text("Unsuitable for navigation")
    snap("vessel")
    click(by_button(card, "Close observation"))
    note("Real AIS marker selects the corresponding MMSI, report time and source")
    search = page.get_by_label("Search the world",exact=True)
    search.fill(vessel["details"]["mmsi"])
    expect(page.locator(".search-results > button").first).to_contain_text(vessel["title"])
    search.press("Enter")
    expect(card.locator("h2")).to_have_text(vessel["title"])
    expect(card).to_contain_text(vessel["details"]["mmsi"])
    expect(card.locator("time").first).to_have_attribute("datetime",vessel["time"])
    click(by_button(card,"Close observation"))
    expect(page.locator(".coordinate-readout")).to_contain_text("Z 11.0")
    note("Exact MMSI lookup selects the same real vessel and timestamp")
    open_layers()
    page.evaluate("twAudit.fail=['ships']")
    click(by_button(layers, "Check AIS"))
    expect(layers.locator(".layer-coverage")).to_contain_text("Last known positions")
    count("AIS vessels", len(items))
    snap("stale")
    page.evaluate("twAudit.fail=[]")
    click(by_button(layers, "Check AIS"))
    expect(layers.locator(".layer-coverage")).not_to_contain_text("Last known positions")
    expect(layers.locator(".layer-coverage")).not_to_contain_text("AIS unavailable")
    click(row("AIS vessels"))
    expect(credits).not_to_contain_text("Fintraffic")
    note("Failed AIS refresh retains labeled results until successful retry")


def cable():
    page.evaluate("twAudit.fail=['cables']")
    click(row("Submarine cables"))
    expect(layers.locator(".layer-coverage")).to_contain_text("Reference file unavailable")
    expect(credits).not_to_contain_text("EMODnet")
    page.evaluate("twAudit.fail=[]")
    with page.expect_response("**/reference/cables.json") as response:
        click(by_button(layers, "Retry layer"))
    data = response.value.json()
    features = data["features"]
    report["counts"]["collections"] = len(features)
    count("Submarine cables", len(features))
    # MMSI search took us to zoom 11. The layer is credited in the
    # sidebar but excluded from map rendering above its regional maxzoom.
    expect(layers.locator(".layer-coverage")).to_contain_text("EMODnet")
    expect(layers.locator(".layer-coverage")).to_contain_text("Regional zoom only")
    expect(credits).not_to_contain_text("EMODnet")
    view("View cable corridors", 4.5)
    expect(credits).to_contain_text("EMODnet")
    snap("corridors")
    xy, exposed, centre = project(-3.5, 48.7, 4.5)
    coords = {xy(dict(lon=lon, lat=lat)) for f in features
              for line in f["geometry"]["coordinates"] for lon, lat in line}
    point = next(p for p in sorted(coords, key=lambda p: math.dist(p, centre)) if exposed(p))
    pick(point)
    expect(card.locator("h2")).to_contain_text("Submarine cables")
    expect(card).to_contain_text("quarter-degree")
    expect(card).to_contain_text("historical")
    expect(card).to_contain_text("Cogea Srl")
    snap("corridor-selection")
    click(by_button(card, "Close observation"))
    open_layers()
    click(row("Submarine cables"))
    expect(credits).not_to_contain_text("EMODnet")
    note("Local file retry, regional paths, map pick, historical coverage and license")


def conflict():
    with page.expect_response("**/reference/conflict.json") as response:
        click(row("Conflict statistics"))
    data = response.value.json()
    report["counts"]["estimates"] = len(data["counts"])
    count("Conflict statistics", len(data["counts"]))
    view("View country estimates", 2.1)
    snap("estimates")
    countries = json.loads((Path(__file__).resolve().parents[1] / "public/countries.geojson").read_text())
    xy, exposed, centre = project(23, 16, 2.1)
    options = [f["properties"] for f in countries["features"] if f["properties"]["iso3"] in data["counts"]]
    country = min((c for c in options if exposed(xy(c))), key=lambda item: math.dist(xy(item), centre))
    pick(xy(country))
    expect(card.locator("h2")).to_have_text(f"{country['name']} · {data['year']}")
    expect(card).to_contain_text(f"{data['counts'][country['iso3']]:,} estimated battle-related deaths")
    expect(card).to_contain_text("UCDP")
    snap("country-estimate")
    click(by_button(card, "Close observation"))
    note("Annual country marker and estimate match the source file and Natural Earth label")
    open_layers()
    click(row("AIS vessels"))
    click(row("Submarine cables"))
    click(by_button(layers, "Close layers"))
    expect(credits).to_contain_text("EMODnet")
    expect(credits).to_contain_text("Fintraffic")
    page.wait_for_timeout(550)
    snap("together")
    assert credits.bounding_box()["y"] >= page.locator(".mobile-layer-toggle").evaluate(
        "e=>e.getBoundingClientRect().bottom")
    narrow_credits()
    page.reload(wait_until="domcontentloaded")
    open_layers()
    for label in ("AIS vessels", "Submarine cables", "Conflict statistics"):
        expect(row(label)).to_have_attribute("aria-pressed", "true")
    expect(credits).to_contain_text("Fintraffic", timeout=30000)
    expect(credits).to_contain_text("EMODnet")
    expect(layers.locator(".layer-coverage")).to_have_count(3)
    click(by_button(layers, "Clear all"))
    expect(layers.locator(".layer-coverage")).to_have_count(0)
    expect(credits).not_to_contain_text("Fintraffic")
    expect(credits).not_to_contain_text("EMODnet")
    expect(by_button(credits, "All credits")).to_have_count(0)
    note("Combined attribution, reload and removal of all three sources")


with sync_playwright() as pw:
    browser = launch(pw, engine)
    page = new_page(browser, width, height, "atlas", report["errors"])
    page.add_init_script(probe)
    page.on("console", lambda msg: report["console"].append(msg.text[:190]) if msg.type == "error" else None)
    layers = page.get_by_role("complementary", name="Map layers")
    credits = page.locator(".maplibregl-ctrl-attrib")
    card = page.locator(".observation-card")
    try:
        page.goto(BASE, wait_until="domcontentloaded")
        page.wait_for_function("document.querySelector('.world-map')?.dataset.renderCount>2", timeout=50000)
        open_layers()
        click(by_button(layers, "Clear all"))
        assert page.evaluate("twAudit.calls") == []
        note("No optional data downloaded before activation")
        ships()
        cable()
        conflict()
    except Exception:
        page.screenshot(path=out/"failure.png", scale="css")
        (out/"failure.txt").write_text(page.locator("body").aria_snapshot())
        raise
    finally:
        (out/"report.json").write_text(json.dumps(report, indent=2))
        browser.close()
