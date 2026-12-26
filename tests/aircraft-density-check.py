"""Verify progressive disclosure and the actual silhouette orientation in both renderers.

Use a dense live regional scan. No route overrides. Screen captures are compared
with the North-facing texture and independent projections of provider reports.
"""
import base64
from functools import lru_cache
from io import BytesIO
import json
import math
import os
import re
from statistics import median
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import urlopen

from PIL import Image, ImageChops
from playwright.sync_api import expect, sync_playwright

from browser_helpers import AtlasTiles, BASE, OUTPUT, by_button, launch, new_page, wait_for_globe

engine = os.getenv("TW_ENGINE", "chromium")
out = OUTPUT / f"aircraft-density-{engine}"
out.mkdir(parents=True, exist_ok=True)
report = {"checks": [], "errors": [], "tileErrors": []}
width, height = 1440, 1000
regions = {"new-york": (-74, 40.7), "london": (-0.12, 51.5), "tokyo": (139.76, 35.68)}


def choose_scan():
    """Choose before launching either renderer. Never retry based on a screenshot."""
    fixed = os.getenv("TW_DENSITY_REGION")
    if fixed:
        assert fixed in regions, f"Use one of {list(regions)}"
        return fixed
    # At night most of a New York scan can be parked aircraft. Count genuine
    # moving reports, independent of the application's zoom and visibility logic.
    counts = report["movingReports"] = {}
    for name, (x, y) in regions.items():
        query = urlencode({"kind": "flights", "lon": x, "lat": y})
        with urlopen(f"{BASE}/api/feed?{query}", timeout=30) as response:
            feed = json.load(response)
        assert feed.get("status") == "live" and not feed.get("stale"), name
        counts[name] = sum(1 for item in feed["items"]
                           if (item["details"].get("speed") or 0) > 80)
        if counts[name] > 65:
            return name
    raise AssertionError(f"No dense live regional scan available: {counts}")


def blobs(image):
    """Find connected aircraft-colour pixels, tolerating alpha and antialiasing."""
    r, g, b = image.convert("RGB").split()
    mask = ImageChops.darker(r.point(lambda c: 255 if c > 220 else 0),
                              g.point(lambda c: 255 if c > 204 else 0))
    mask = ImageChops.darker(mask, ImageChops.subtract(r, b).point(lambda c: 255 if 56 < c < 104 else 0))
    mask = ImageChops.darker(mask, ImageChops.subtract(r, g).point(lambda c: 255 if 5 < c < 28 else 0))
    pixels = mask.tobytes()
    stride = mask.width
    points = {m.start() for m in re.finditer(b"\xff", pixels)}
    while points:
        component = [points.pop()]
        for i in component:
            for j in (i-1, i+1, i-stride, i+stride, i-stride-1, i-stride+1, i+stride-1, i+stride+1):
                if j in points:
                    component.append(j)
                    points.remove(j)
        if len(component) < 55:
            continue
        x = [i % stride for i in component]
        y = [i // stride for i in component]
        box = (min(x), min(y), max(x)+1, max(y)+1)
        crop = mask.crop(box)
        if 12 <= min(crop.size) and max(crop.size) <= 40:
            yield ((box[0]+box[2])/2, (box[1]+box[3])/2, crop)


def fit_angles(texture):
    # Use the alpha-bearing bright interior. The dark stroke is intentionally
    # excluded so the background and outlines cannot dictate the result.
    sprite = ImageChops.darker(texture.getchannel("R"), texture.getchannel("A"))
    targets = []
    for angle in range(0, 360, 3):
        mask = sprite.rotate(-angle, resample=Image.Resampling.BICUBIC, expand=True).point(lambda c: 255 if c >= 184 else 0)
        targets.append((mask.crop(mask.getbbox()), angle))

    @lru_cache(maxsize=80)
    def options(size):
        return [(mask.resize(size, Image.Resampling.LANCZOS), angle) for mask, angle in targets]

    def compare(crop):
        return min((sum(ImageChops.difference(crop, mask).tobytes()) / (255*crop.width*crop.height), angle)
                   for mask, angle in options(crop.size))
    return compare


def projection(mode, scale, bounds, view):
    # Atlas starts north up, centred on the scan. For Cesium use the reported
    # camera orientation and independently compute the WGS84 camera basis.
    rad, sin, cos = math.radians, math.sin, math.cos
    mx = bounds["x"] + bounds["width"]/2
    my = bounds["y"] + bounds["height"]/2
    if mode == "atlas":
        px = 512 * 2**scale / (2*math.pi)
        def mercator(x, y, _):
            offset = math.asinh(math.tan(rad(y)))-math.asinh(math.tan(rad(lat)))
            return mx+px*rad(x-lon), my-px*offset
        return mercator
    focal = max(bounds["width"],bounds["height"])/(2*math.tan(rad(30)))
    def world(x, y, altitude):
        x, y = rad(x), rad(y)
        eccentricity2 = .00669437999014
        n = 6378137 / math.sqrt(1-eccentricity2*sin(y)**2)
        return ((n+altitude)*cos(y)*cos(x), (n+altitude)*cos(y)*sin(x),
                (n*(1-eccentricity2)+altitude)*sin(y))

    eye = world(view["lon"], view["lat"], scale)
    heading, pitch = rad(view["heading"]), rad(view["pitch"])
    a, b = rad(view["lon"]), rad(view["lat"])

    def globe(x, y, altitude):
        dx,dy,dz = (v-u for u,v in zip(eye,world(x,y,altitude*.3048)))
        east = -dx*sin(a) + dy*cos(a)
        north = dz*cos(b)-(dx*cos(a)+dy*sin(a))*sin(b)
        up = dz*sin(b)+(dx*cos(a)+dy*sin(a))*cos(b)
        right = east*cos(heading)-north*sin(heading)
        along = east*sin(heading)+north*cos(heading)
        vertical = up*cos(pitch)-along*sin(pitch)
        depth = up*sin(pitch)+along*cos(pitch)
        return mx+focal*right/depth, my-focal*vertical/depth

    # A zoom should keep the requested ground point under the centre of
    # the camera, even if the geodetic eye moves while adjusting range.
    assert math.dist(globe(lon,lat,0),(mx,my))<12,view
    return globe


def angles(markers, items, project):
    # Discard ambiguous matches by distance alone before reading heading.
    reports = []
    for item in items:
        details = item["details"]
        altitude = details.get("altitude")
        position = project(item["lon"], item["lat"], altitude if isinstance(altitude,(float,int)) else 0)
        reports.append((position, item["id"], details.get("heading")))
    deviations = []
    for x, y, (residual, angle) in markers:
        order = sorted((math.dist((x,y), pt), fid, bearing) for pt, fid, bearing in reports)
        if order[0][0] > 8 or order[1][0] < 13 or order[0][2] is None:
            continue
        _, flight, actual = order[0]
        delta = round(abs((angle-actual+180) % 360-180), 2)
        deviations.append({"id":flight, "heading":actual, "measured":angle,
                           "difference":delta, "residual":round(residual,3)})
    return deviations


def record(mode, label):
    if mode == "3d":
        wait_for_globe(page)
    else:
        # Wait for both labels and base tiles in the visible region.
        tiles.wait()
        expect(page.locator(".world-map")).to_have_attribute("data-motion-errors", "0")
    state = layer.evaluate("e=>({...e.dataset})")
    if mode == "3d":
        view = json.loads(state["view"])
        scale = view["height"]
        shown = int(state["shownAircraft"])
    else:
        view = None
        readout = page.locator(".coordinate-readout").text_content()
        scale = float(re.search(r"Z ([0-9.]+)", readout).group(1))
        shown = int(state["visibleAircraft"])
    assert latest and len(latest) > 65, "A dense genuine regional scan is required"
    items = latest
    bounds = layer.bounding_box()
    left, top = round(bounds["x"]), round(bounds["y"])
    right = round(bounds["x"] + bounds["width"])
    bottom = round(bounds["y"] + bounds["height"])
    path = out / (mode + "-" + label + ".png")
    page.screenshot(path=path, scale="css", timeout=45000)
    sprite = page.evaluate("window.__planeTexture.toDataURL()")
    measure = fit_angles(Image.open(BytesIO(base64.b64decode(sprite.split(',')[1]))))
    # Desert features can have the same colour and dimensions as a plane.
    # Also require a rotated sprite match with at most 20% pixel disagreement.
    # The sidebar shares the north-up sprite. Only count pixels on the
    # actual map, retaining viewport coordinates for the heading checks.
    with Image.open(path) as image:
        viewport = image.crop((left, top, right, bottom))
        markers = [(left+x, top+y, measure(crop)) for x, y, crop in blobs(viewport)]
    silhouettes = sum(residual <= 0.20 for _, _, (residual, _) in markers)
    samples = angles(markers, items, projection(mode, scale, bounds, view))
    result = {"map":mode, "level":label, "scale":round(scale,1), "reports":len(items),
              "viewport":bounds, "shown":shown, "pixels":len(markers), "silhouettes":silhouettes, "orientations":samples}
    report["checks"].append(result)
    print({**result, "orientations":len(samples)}, flush=True)
    assert shown and markers and silhouettes, result
    return result


def receive(response):
    global latest
    url = urlsplit(response.url)
    if url.path == "/api/feed" and parse_qs(url.query).get("kind") == ["flights"] and response.ok:
        query = parse_qs(url.query)
        if float(query["lat"][0]) == lat and float(query["lon"][0]) == lon:
            latest = response.json()["items"]
    if AtlasTiles.tile(response.url) and response.status >= 400:
        report["tileErrors"].append([url.path, response.status])


def zoom(direction, steps, mode):
    for _ in range(steps):
        control = by_button(page, "Zoom "+direction)
        control.click()
        # MapLibre animates the control change. Do not predict its completion
        # from the number of clicks alone when running on a software GPU.
        page.wait_for_timeout(575 if mode == "atlas" else 180)


def check_map(mode):
    global layer, latest, page, tiles
    latest = []
    page = new_page(browser,width,height,mode=mode,errors=report["errors"])
    page.on("response", receive)
    tiles = AtlasTiles(page)
    page.add_init_script("""
        const original = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function(...args) {
            if (this.dataset.aircraftSprite==='ordinary') window.__planeTexture=this;
            return original.apply(this,args);
        };
    """)
    page.goto(BASE+(f"/?view=3d&lon={lon}&lat={lat}&height=4800000&pitch=-90&heading=0&scanLat={lat}&scanLon={lon}"
                    if mode=="3d" else "/"),wait_until="domcontentloaded")
    if mode == "3d":
        layer = page.locator(".immersive-globe")
        wait_for_globe(page)
        nav = page.get_by_role("navigation", name="3D workspace tools")
        active = nav.locator("button[aria-pressed=true]")
        if active.count():
            active.click()
        page.wait_for_function("document.querySelector('.immersive-globe').dataset.shownAircraft>0",timeout=45000)
    else:
        layer = page.locator(".world-map")
        if region != "new-york":
            picker = page.get_by_role("combobox", name="Live flight region")
            page.wait_for_function("document.querySelector('.world-map')?.dataset.visibleAircraft>0",timeout=45000)
            picker.select_option(region)
            expect(picker).to_have_value(region)
            readout = page.locator(".coordinate-readout")
            expect(readout).to_contain_text(f"{lat:.3f}° N", timeout=30000)
            expect(readout).to_contain_text(f"{abs(lon):.3f}° {'E' if lon > 0 else 'W'}")
        page.wait_for_function("document.querySelector('.world-map')?.dataset.visibleAircraft>15",timeout=45000)
        zoom("out",4,mode)
    views = []
    for label in ("wide","regional","near"):
        if label != "wide":
            zoom("in",2,mode)
        views.append(record(mode,label))
    if mode == "atlas":
        print(f"Atlas responses: {tiles.completed} completed, {len(tiles.failures)} failed",flush=True)
        assert not tiles.failures, tiles.failures[:5]
    for key in ("shown","pixels","silhouettes"):
        assert views[0][key]<views[1][key]<views[2][key],(mode,key,[v[key] for v in views])
    samples = [s for view in views for s in view["orientations"]]
    deviations = [s["difference"] for s in samples]
    assert len(samples)>=8 and median(deviations) < 8, samples
    assert sum(d<=15 for d in deviations) >= .85*len(samples), samples
    print(f"PASS {mode}: {len(samples)} heading checks, median error {median(deviations):.1f}°",flush=True)
    page.close()


with sync_playwright() as playwright:
    browser = page = None
    try:
        region = report["region"] = choose_scan()
        lon, lat = regions[region]
        print("Density region", region, report.get("movingReports", {}), flush=True)
        browser = launch(playwright,engine)
        for name in os.getenv("TW_DENSITY_MAPS", "3d atlas").split():
            check_map(name)
        assert not report["errors"],report["errors"]
    except Exception:
        if page and not page.is_closed():
            page.screenshot(path=out/"failure.png",scale="css")
        raise
    finally:
        (out/"results.json").write_text(json.dumps(report,indent=2))
        if browser:
            browser.close()
