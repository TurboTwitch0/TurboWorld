"""Production directory, map, shared links and saved wall with controlled images.

No fixture asserts real provider availability. Run camera-provider-audit.py
with TW_REGIONAL_CAMERAS=1 to inspect the actual operator media separately.
"""
import base64
import io
import json
import os
import re
import time
from email.utils import formatdate
from pathlib import Path
from urllib.parse import urlsplit

from PIL import Image, ImageStat
from playwright.sync_api import sync_playwright, expect
from browser_helpers import BASE, OUTPUT, by_button, extension, launch, new_page, wait_for_globe

engine = os.getenv("TW_ENGINE", "chromium")
out = OUTPUT / ("regional-" + engine)
out.mkdir(parents=True, exist_ok=True)
errors = []
hosts = {"www.foto-webcam.eu", "obs-view.met.no", "www.meteogalicia.gal", "produkty.chmi.cz",
         "trafficcam.calgary.ca", "www.eso.org", "mct.gencat.cat", "www.usap.gov", "images.geonet.org.nz", "geonet-open-data.s3.ap-southeast-2.amazonaws.com",
         "vreme.arso.gov.si", "www.ct.ingv.it", "garr.tv",
         "tdcctv.data.one.gov.hk", "www.drivebc.ca",
         "weathercam.digitraffic.fi", "www.nps.gov",
         "www.data.jma.go.jp", "www.sizenken.biodic.go.jp", "camera.mics.kaiho.mlit.go.jp",
         "kamera.vegvesen.no", "kamera.atlas.vegvesen.no", "video.iowadot.gov", "atmsqf.iowadot.gov",
         "www.vegagerdin.is", "cameras.qldtraffic.qld.gov.au", "61e0c5d388c2e.streamlock.net"}


def setup(browser, width, height, mode, norwegian_images=True):
    page = new_page(browser, width, height, mode, errors)
    page.set_default_timeout(45_000)
    media, indices = [], []

    def intercept(route):
        url = urlsplit(route.request.url)
        if url.hostname == "gibs.earthdata.nasa.gov" and url.path.startswith("/wms/epsg4326/"):
            # Verify both the local reference fallback and the opt-in real strip.
            if os.getenv("TW_REAL_POLAR") == "1":
                return route.continue_()
            return route.abort()
        if url.hostname in hosts:
            media.append((route.request.method, url.path))
            road_image = url.hostname == "kamera.atlas.vegvesen.no" and url.path.startswith("/api/images/")
            if url.path.endswith(".m3u8") or (road_image and not norwegian_images):
                return route.fulfill(status=404, headers={"Access-Control-Allow-Origin": "*"},
                                     body="Controlled operator outage")
            if not road_image and not url.path.lower().endswith((".jpg", ".jpeg")):
                return route.abort()
            return route.fulfill(content_type="image/svg+xml", headers={
                "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store",
                "Last-Modified": "Sat, 01 Jan 2000 00:00:00 GMT",
            }, body='<svg xmlns="http://www.w3.org/2000/svg" width="480" height="270">'
                    '<rect width="480" height="270" fill="#24435a"/>'
                    '<text x="55" y="150" font-size="20" fill="white">Controlled image for testing</text></svg>')
        if url.path.startswith("/assets/publicCameraDirectory-"):
            indices.append(url.path)
        if url.hostname == urlsplit(BASE).hostname and url.path == "/api/galicia":
            # Static preview. This wall still needs to request only the
            # operator thumbnail, never its 4K image as well.
            return route.fulfill(status=404)
        if url.hostname == urlsplit(BASE).hostname and url.path.startswith("/api/"):
            return route.fulfill(json={"items": [], "source": "Controlled directory test",
                                       "status": "available", "updatedAt": "2026-12-30T00:00:00Z"})
        return route.continue_()

    page.route("**/*", intercept)
    return page, media, indices


def image(page, camera_id, width=480):
    player = page.locator(f'.tw-camera-player[data-camera-id="{camera_id}"]')
    expect(player.locator(".tw-camera-playback-status")).to_have_text("Snapshot", timeout=25_000)
    expect(player.locator(".tw-camera-picture img")).to_have_js_property("naturalWidth", width)
    return player


def capture(page, label):
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    expect(page.locator(".workspace-recovery,.cinema-error,.cesium-widget-errorPanel")).to_have_count(0)
    page.screenshot(path=out / (label + ".png"), scale="css", timeout=60_000)


def camera_before_map(browser):
    """A valid photo should open even when the engine or its renderer fails."""
    for asset in ("cesium-engine", "ImmersiveGlobe"):
        photo_during_outage(browser, asset)


def photo_during_outage(browser, asset):
    page, media, indices = setup(browser, 390, 844, "3d")
    pattern = f"**/assets/{asset}-*.js*"
    page.route(pattern, lambda r: r.fulfill(status=503, content_type="text/plain",
                                           body="Controlled globe outage"))
    try:
        page.goto(BASE + "/?camera=hktd-H429F", wait_until="domcontentloaded")
        retry = by_button(page, "Retry 3D globe")
        expect(retry).to_be_visible(timeout=35000)
        player = image(page, "hktd-H429F")
        photo = player.locator(".tw-camera-picture img")
        photo.evaluate("el => window.sharedPhoto = el")
        expect(player).to_contain_text("Government of the Hong Kong SAR")
        expect(page.locator(".cinema-camera-player .cinema-error")).to_contain_text("could not load")
        for width, height in [(390, 844), (844, 390), (320, 568)]:
            page.set_viewport_size({"width": width, "height": height})
            for target in (photo, retry, by_button(page, "Open Atlas")):
                target.scroll_into_view_if_needed()
                assert target.evaluate("""e => {
                    const b = e.getBoundingClientRect();
                    return e.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2));
                }""")
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            page.screenshot(path=out/f"camera-first-{asset}-{width}.png", scale="css")
        page.unroute(pattern)
        retry.tap()
        page.wait_for_function("""() => {
          const view = JSON.parse(document.querySelector('.immersive-globe')?.dataset.view || 'null');
          return view && Math.abs(view.lat-22.24845)<.002 && Math.abs(view.lon-114.1505)<.002;
        }""", timeout=60000)
        expect(page.locator(".cinema-error")).to_have_count(0)
        expect(player.locator(".tw-camera-playback-status")).to_have_text("Snapshot")
        assert photo.evaluate("el => el === window.sharedPhoto")
        assert media == [("GET", "/H429F.JPG")] and len(indices) == 1, (media, indices)
        print(f"PASS shared photo survives {asset} outage and opens at the right site after Retry")
    except Exception:
        page.screenshot(path=out/f"camera-first-{asset}-failed.png", scale="css")
        raise
    finally:
        page.close()


def road_map(browser):
    """Saved links stay at their junctions when the operator removes the media."""
    road_map_link(browser, "iowa-bntv07", "Ames/Boone/Nevada", "boone",
                  "https://511ia.org/@-93.951651,42.033489,14?show=normalCameras")
    road_map_link(browser, "sdot-0006", "15th Ave NW & NW 65th St EW", "seattle",
                  "https://web.seattle.gov/travelers/")


def road_map_link(browser, key, label, name, target):
    page, media, _ = setup(browser, 320, 568, "3d")
    opened = []
    def map_request(route):
        opened.append(route.request.url)
        route.abort()
    page.route("https://" + urlsplit(target).hostname + "/**", map_request)
    try:
        page.goto(BASE + "/?camera=" + key, wait_until="domcontentloaded")
        wait_for_globe(page)
        card = page.locator(f'.tw-camera-player[data-camera-id="{key}"]')
        expect(card).to_be_visible()
        expect(card).to_contain_text("Camera unavailable")
        title = page.locator(".cinema-camera-player > header > strong")
        expect(title).to_contain_text(label)
        if key == "iowa-bntv07":
            # A slash is a natural break between place names, even on a 320 px phone.
            assert title.evaluate("""el => {
              const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
              let node;
              while ((node = walker.nextNode())) {
                const start = node.data.indexOf('Nevada');
                if (start < 0) continue;
                const r = document.createRange();
                r.setStart(node, start);
                r.setEnd(node, start + 6);
                return r.getClientRects().length === 1 && el.scrollWidth <= el.clientWidth;
              }
              return false;
            }""")
        expect(card.locator(".tw-camera-playback-status")).to_have_text("Official source")
        expect(card.locator("img,video,iframe")).to_have_count(0)
        link = card.get_by_role("link", name="Open traffic map")
        expect(link).to_have_attribute("href", target)
        expect(link).to_have_attribute("target", "_blank")
        link.scroll_into_view_if_needed()
        expect(link).to_be_in_viewport()
        assert link.bounding_box()["height"] >= 44
        capture(page, name + "-map")
        assert not media and not opened, (media, opened)
        print("PASS", name, "map preserves a former camera without loading missing media or opening another site")
    except Exception:
        page.screenshot(path=out / (name + "-failure.png"), timeout=45_000)
        raise
    finally:
        page.close()


def airfields(browser):
    """Operator links have no playable media and never request remote photos."""
    base = "https://aipchile.dgac.gob.cl/camara/show/id/"
    external = []

    def block_operator(route):
        external.append(route.request.url)
        route.abort()

    def photos(panel):
        group = panel.locator(".airfield-views")
        expect(group).to_have_count(1, timeout=35000)
        group.locator("summary").click()
        links = group.get_by_role("link")
        expect(links).to_have_count(2)
        for index, (code, direction) in enumerate([("16", "Northeast"), ("17", "Southwest")]):
            link = links.nth(index)
            expect(link).to_have_attribute("href", base + code)
            expect(link).to_have_attribute("target", "_blank")
            expect(link).to_contain_text(direction)
            assert link.bounding_box()["height"] >= 44

    page, _, _ = setup(browser, 390, 844, "3d")
    page.route("https://*.dgac.gob.cl/**", block_operator)
    try:
        page.goto(BASE + "/?camera=dgac-SCDA-16", wait_until="domcontentloaded")
        wait_for_globe(page)
        card = page.locator('.tw-camera-player[data-camera-id="dgac-SCDA-16"]')
        expect(card).to_be_visible()
        expect(card.locator(".tw-camera-playback-heading")).to_contain_text("LINK")
        expect(card.locator("video,img,iframe")).to_have_count(0)
        expect(card).to_contain_text("Diego Aracena (IQQ)")
        expect(card.locator("a")).to_have_count(1)
        expect(card.get_by_role("link", name="View source")).to_have_attribute("href", base + "16")
        capture(page, "dgac-page")
        by_button(page, "Close 3D camera").click()
        page.get_by_label("3D camera type").select_option("all")
        page.get_by_role("searchbox", name="Find a camera").fill("IQQ")
        rows = page.locator(".cinema-camera-row-select")
        expect(rows).to_have_count(2)
        expect(rows.first).to_contain_text("Operator page")
        expect(rows.last).to_contain_text("SCDA")
        page.goto(BASE + "/?view=3d&scanLon=-70.18137&scanLat=-20.53627&lon=-70.18&lat=-20.53&height=100000&heading=0&pitch=-90", wait_until="domcontentloaded")
        tabs = page.get_by_role("navigation", name="3D workspace tools")
        controls = page.get_by_role("region", name="Flights controls")
        expect(tabs).to_be_visible()
        if not controls.is_visible():
            by_button(tabs, "Flights").click()
        by_button(controls, "Airfields").click()
        controls.get_by_label("Find a nearby airfield").fill("SCDA")
        photos(controls)
        wait_for_globe(page)
        capture(page, "dgac-nearby")
    except Exception:
        page.screenshot(path=out / "dgac-globe-failure.png", timeout=45_000)
        raise
    finally:
        page.close()

    page, _, _ = setup(browser, 1280, 860, "atlas")
    page.route("https://*.dgac.gob.cl/**", block_operator)
    try:
        page.goto(BASE, wait_until="domcontentloaded")
        field = page.get_by_role("textbox", name="Search the world")
        field.fill("SCDA")
        result = page.locator(".search-results > button").first
        expect(result).to_contain_text("SCDA", timeout=20000)
        expect(result).to_contain_text("Diego Aracena")
        field.press("Enter")
        card = page.locator(".observation-card")
        expect(card).to_contain_text("Diego Aracena")
        photos(card)
        capture(page, "dgac-atlas")
        assert not external, external
        print("PASS DGAC official links in search, shared cameras, nearby airfields and Atlas with no embedded photos")
    except Exception:
        page.screenshot(path=out / "dgac-atlas-failure.png", timeout=45_000)
        raise
    finally:
        page.close()


def volcano(browser):
    """Two station lenses, independent URLs and an operator-matched refresh interval."""
    page, media, _ = setup(browser, 390, 844, "3d")
    try:
        page.goto(BASE + "/?camera=geonet-ruapehunorth", wait_until="domcontentloaded")
        player = image(page, "geonet-ruapehunorth")
        expect(player.get_by_role("checkbox", name="Refresh every 10 min")).to_be_checked()
        expect(player.get_by_role("link", name=re.compile("Earth Sciences New Zealand"))).to_have_attribute(
            "href", "https://creativecommons.org/licenses/by/3.0/nz/")
        expect(player).to_contain_text("Observation time appears on the image")
        picker = page.get_by_label("View at this location")
        expect(picker.locator("option")).to_have_count(2)
        for width, height in [(568, 320), (844, 390)]:
            page.set_viewport_size({"width": width, "height": height})
            page.wait_for_function("size => innerWidth === size[0] && innerHeight === size[1]", arg=[width, height])
            expect(player.locator(".tw-camera-picture img")).to_be_in_viewport(ratio=0.99)
            check = player.evaluate("""el => {
                const box = sel => document.querySelector(sel).getBoundingClientRect();
                const panel = box(".cinema-camera-player"), footer = box(".cinema-footer");
                const picture = box(".cinema-camera-player .tw-camera-picture");
                const controls = [...document.querySelectorAll(
                    ".cinema-header button,.cinema-quality,.cinema-nav button,.cinema-camera-player > header button," +
                    ".cinema-camera-navigation button,.cinema-camera-player .camera-site-picker select")];
                return {inside: picture.top >= panel.top && picture.bottom <= panel.bottom &&
                        panel.bottom <= footer.top && panel.left > innerWidth / 2,
                    bad: controls.filter(button => {
                        const r = button.getBoundingClientRect();
                        const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
                        return r.width < 43.9 || r.height < 43.9 || !button.contains(hit) ||
                            r.x < -1 || r.right > innerWidth + 1 || r.bottom > footer.top + 1;
                    }).map(button => button.getAttribute("aria-label") || button.innerText)};
            }""")
            assert check["inside"] and not check["bad"], (width, check)
            capture(page, f"volcano-landscape-{width}")
        picker.select_option("geonet-ngauruhoe")
        image(page, "geonet-ngauruhoe")
        expect(picker).to_have_value("geonet-ngauruhoe")
        assert media == [("GET", "/volcano/cameras/latest/" + key + ".jpg")
                         for key in ("ruapehunorth", "ngauruhoe")], media
        page.set_viewport_size({"width": 390, "height": 844})
        expect(page.locator(".cinema-camera-player img")).to_be_in_viewport(ratio=0.99)
        capture(page, "volcano")
        print("PASS GeoNet mount, switchable volcano views, source and ten-minute refresh")
    finally:
        page.close()


def etna(browser):
    """The ground station has two independent stills and an optional HLS programme."""
    page, media, _ = setup(browser, 390, 844, "3d")
    page.clock.set_fixed_time("2026-12-30T08:35:00Z")
    seen = []

    def index(route):
        code = urlsplit(route.request.url).query
        keys = {"station=ingv-emov": "20261230080101", "station=ingv-emot": "20261230080102"}
        seen.append(code)
        route.fulfill(json={"key": keys[code], "station": code.split("=")[1],
                            "time": "2026-12-30T08:32:00.000Z"})

    page.route("**/api/ingv?*", index)
    try:
        page.goto(BASE + "/?camera=ingv-emov", wait_until="domcontentloaded")
        player = image(page, "ingv-emov")
        expect(player.get_by_role("checkbox", name="Refresh every 3 min")).to_be_checked()
        expect(player).to_contain_text("Snapshot file updated")
        picker = page.get_by_label("View at this location")
        expect(picker.locator("option")).to_have_count(3)
        expect(picker.locator("option[value=ingv-etna]")).to_have_count(1)
        picker.select_option("ingv-emot")
        thermal = image(page, "ingv-emot")
        expect(thermal).to_contain_text("Observation times on the image are UTC")
        expect(thermal.get_by_role("link", name="CC BY 4.0")).to_have_attribute(
            "href", "https://creativecommons.org/licenses/by/4.0/")
        expect(thermal.locator("video")).to_have_count(0)
        assert seen == ["station=ingv-emov", "station=ingv-emot"], seen
        assert media == [("GET", "/dati/webcams/Emov/20261230/0800/Emov0101.jpg"),
                         ("GET", "/dati/webcams/Emot/20261230/0800/Emot0102.jpg")], media
        capture(page, "etna-thermal")
        print("PASS Two independent INGV snapshots share the Etna pin without starting a stream")
    finally:
        page.close()


def slopes(browser):
    """Archived JPEGs need the observation timestamp and cannot roll back."""
    page, media, _ = setup(browser, 360, 800, "3d")
    page.clock.set_fixed_time("2026-12-30T08:35:00Z")
    root = "camera/landslide/images/2026/FOXVF/FOXVF.01/2026.364/"
    calls = []

    def listing(route):
        calls.append(route.request.url)
        clock = {1: "0730", 2: "0700", 3: "0820"}.get(len(calls), "0000")
        key = root + "2026.364." + clock + ".00.FOXVF.01.jpg"
        route.fulfill(content_type="application/xml", headers={"Access-Control-Allow-Origin": "*"},
                      body=f"<ListBucketResult><Prefix>{root}</Prefix><IsTruncated>false</IsTruncated>"
                           f"<Contents><Key>{key}</Key></Contents></ListBucketResult>")

    page.route(re.compile(r"^https://geonet-open-data\.s3\.ap-southeast-2\.amazonaws\.com/\?"), listing)
    try:
        page.goto(BASE + "/?camera=geoslope-FOXVF", wait_until="domcontentloaded")
        player = image(page, "geoslope-FOXVF")
        expect(player).to_contain_text("Captured")
        expect(player).to_contain_text("Archive may lag")
        expect(player).not_to_contain_text("file updated")
        photo = player.locator(".tw-camera-picture img")
        original = photo.get_attribute("src")
        assert original.endswith("2026.364.0730.00.FOXVF.01.jpg")
        capture(page, "fox-glacier")
        refresh = player.get_by_role("checkbox", name="Refresh every 10 min")
        refresh.uncheck()
        refresh.check()
        expect(player).to_contain_text("Refresh failed. Showing the last loaded snapshot.")
        expect(photo).to_have_attribute("src", original)
        refresh.uncheck()
        refresh.check()
        expect(photo).to_have_attribute("src", re.compile(r"0820\.00\.FOXVF\.01\.jpg$"))
        assert len(calls) == 3 and all("prefix=" + root in url for url in calls)
        assert media == [("GET", "/" + root + "2026.364." + hhmm + ".00.FOXVF.01.jpg")
                         for hhmm in ("0730", "0820")], media
        print("PASS GeoNet dated archive, rollback protection and recovery")
    finally:
        page.close()


def desk(browser):
    """The analyst panel leaves sequences, motion JPEG and outage checks to the player."""
    page, _, _ = setup(browser, 1280, 860, "atlas")
    attempted = []

    def prevent(route):
        attempted.append(route.request.url)
        route.abort()

    for host in ["cctv.klcg.gov.tw", "www.cita.lu", "mct.gencat.cat", "tdcctv.data.one.gov.hk"]:
        page.route(f"https://{host}/**", prevent)
    page.route("**/api/sct**", prevent)
    page.route("**/api/keelung**", prevent)
    try:
        page.goto(BASE, wait_until="domcontentloaded")
        by_button(page.get_by_role("navigation", name="TurboWorld sections"), "Cameras").click()
        page.get_by_label("Search this feed").fill("sdot-0261")
        expect(page.locator(".activity-item")).to_have_count(1, timeout=45_000)
        by_button(page, "Expand analyst desk").click()
        panel = page.get_by_role("article", name="Cameras analyst panel")
        for query, label in [
                ("信二路 T000046", "信二路"), ("klcg-T000046", "信二路"), ("Taiwan T000046", "信二路"),
                ("hktd-H429F", "Aberdeen Praya Road"), ("cita-13074", "Camera 13074"),
                ("sct-nc85", "Montcada i Reixac")]:
            by_button(panel, "Configure Cameras panel").click()
            panel.get_by_label("Filter Cameras panel").fill(query)
            by_button(panel, "Done").click()
            tile = panel.locator(".tw-desk-camera-preview")
            expect(tile).to_have_count(1)
            expect(panel).to_contain_text(label)
            expect(tile).to_contain_text("View snapshot")
            expect(tile.locator("img")).to_have_count(0)
        capture(page, "desk")
        assert not attempted, attempted
        print("PASS Analyst Desk camera ID, multilingual search and protected photo previews")
    finally:
        page.close()


def keelung(browser):
    """Decode one bounded frame, then simulate a failed and recovered refresh."""
    page, media, indices = setup(browser, 390, 844, "3d")
    jpeg = base64.b64decode(page.evaluate("""() => {
      const canvas = document.createElement('canvas');
      canvas.width = 480; canvas.height = 270;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#24435a'; ctx.fillRect(0, 0, 480, 270);
      ctx.fillStyle = 'white'; ctx.font = '20px sans-serif';
      ctx.fillText('Controlled JPEG for testing', 80, 140);
      return canvas.toDataURL('image/jpeg').split(',')[1];
    }"""))
    part = (b"\r\n---mjpeg---\r\nContent-Type: image/jpeg\r\nContent-Length: " +
            str(len(jpeg)).encode() + b"\r\n\r\n" + jpeg)
    api = "/api/keelung?station=T000046"
    target = api if engine == "webkit" else "/5dc09fe8"

    def deliver(route):
        url = urlsplit(route.request.url)
        path = url.path + ("?" + url.query if url.query else "")
        media.append((route.request.method, path))
        headers = {"Access-Control-Allow-Origin": "*", "Cache-Control": "no-store",
                   "Last-Modified": "Sat, 01 Jan 2000 00:00:00 GMT"}
        if len(media) == 2:
            return route.fulfill(status=503, headers=headers, body="Controlled outage")
        if path == api:
            return route.fulfill(content_type="image/jpeg", headers=headers, body=jpeg)
        return route.fulfill(content_type="multipart/x-mixed-replace; boundary=---mjpeg---",
                             headers=headers, body=part * 2)

    page.route("https://cctv.klcg.gov.tw/**", deliver)
    page.route("**/api/keelung**", deliver)
    try:
        page.goto(BASE + "/?camera=klcg-T000046", wait_until="domcontentloaded")
        player = image(page, "klcg-T000046")
        expect(player.locator(".tw-camera-playback-heading")).to_contain_text("480 × 270")
        expect(player).to_contain_text("Provider frame time unavailable")
        terms = player.get_by_role("link", name="Open Government Data License 1.0")
        expect(terms).to_be_visible()
        assert terms.bounding_box()["height"] >= 44
        assert player.locator(".tw-camera-refresh").bounding_box()["height"] >= 44
        assert player.locator(".tw-camera-freshness").evaluate("""panel => {
          const label = getComputedStyle(panel);
          const link = getComputedStyle(panel.querySelector('a'));
          return label.color !== link.color && link.textDecorationLine.includes('underline') &&
            parseFloat(label.fontSize) >= 13 && parseFloat(link.fontSize) >= 13;
        }""")
        photo = player.locator(".tw-camera-picture img")
        original = photo.get_attribute("src")
        assert original.startswith("blob:") and len(indices) == 1
        assert media == [("GET", target)], media
        capture(page, "keelung")
        refresh = player.get_by_role("checkbox", name="Refresh every 5 min")
        refresh.uncheck()
        refresh.check()
        expect(player).to_contain_text("Refresh failed. Showing the last loaded snapshot.")
        expect(player.locator(".tw-camera-playback-heading")).to_contain_text("LAST IMAGE")
        expect(photo).to_have_attribute("src", original)
        expect(photo).to_have_js_property("naturalWidth", 480)
        refresh.uncheck()
        refresh.check()
        expect(photo).not_to_have_attribute("src", original)
        expect(player).not_to_contain_text("Refresh failed")
        expect(player.locator(".tw-camera-playback-heading")).to_contain_text("480 × 270")
        image(page, "klcg-T000046")
        assert media == [("GET", target)] * 3, media
        print("PASS Keelung deep link, bounded JPEG, attribution and same-station recovery")
    except Exception:
        page.screenshot(path=out / "keelung-failure.png", timeout=60_000)
        raise
    finally:
        page.close()


def japan(browser):
    """A dated image must be published, current, and from the selected camera."""
    page, media, indices = setup(browser, 360, 800, "3d")
    page.clock.set_fixed_time("2026-12-30T04:26:00Z")
    api = "/api/japan?station=jma-10401"
    folder = "/vois/data/obs/camera/104_82002710/"
    calls = []

    def metadata(route):
        url = urlsplit(route.request.url)
        calls.append((route.request.method, url.path + "?" + url.query))
        if len(calls) == 3:
            # A static host can send the app page for an unknown API.
            return route.fulfill(content_type="text/html", body="<title>Preview</title>")
        stamps = {1: "20261230131600", 2: "20261230131500", 4: "20261230132000"}
        return route.fulfill(json={"station": "jma-10401", "stamp": stamps.get(len(calls))})

    page.route("**/api/japan**", metadata)
    try:
        page.goto(BASE + "/?camera=jma-10401", wait_until="domcontentloaded")
        player = image(page, "jma-10401")
        expect(player).to_contain_text("Operator time")
        expect(player).to_contain_text("Japan Meteorological Agency")
        expect(player.get_by_role("link", name="Public Data License 1.0 · Original image")).to_be_visible()
        wait_for_globe(page)
        photo = player.locator(".tw-camera-picture img")
        original = photo.get_attribute("src")
        assert original.endswith(folder + "20261230131600.jpg") and len(indices) == 1
        assert calls == [("GET", api)] and media == [("GET", folder + "20261230131600.jpg")]
        capture(page, "japan")
        refresh = player.get_by_role("checkbox", name="Refresh every 5 min")
        for attempt in (2, 3):
            refresh.uncheck()
            refresh.check()
            expect(page.locator(".tw-camera-playback-heading")).to_contain_text("LAST IMAGE")
            expect(player).to_contain_text("Refresh failed. Showing the last loaded snapshot.")
            expect(photo).to_have_attribute("src", original)
            assert calls == [("GET", api)] * attempt
            assert media == [("GET", folder + "20261230131600.jpg")]
        refresh.uncheck()
        refresh.check()
        expect(photo).not_to_have_attribute("src", original)
        assert photo.get_attribute("src").endswith(folder + "20261230132000.jpg")
        expect(player).not_to_contain_text("Refresh failed")
        image(page, "jma-10401")
        assert calls == [("GET", api)] * 4
        assert media == [("GET", folder + stamp + ".jpg") for stamp in ("20261230131600", "20261230132000")]
        print("PASS Japanese observation time, out-of-order and static-host recovery")
    except Exception:
        page.screenshot(path=out / "japan-failure.png", timeout=60_000)
        raise
    finally:
        page.close()


def catalonia(browser):
    """A static preview must never display the raw traffic loop as a photo."""
    page, media, indices = setup(browser, 360, 800, "3d")
    calls = []
    still = io.BytesIO()
    Image.new("RGB", (704, 480), "#24435a").save(still, "GIF")

    def snapshot(route):
        calls.append((route.request.method, urlsplit(route.request.url).query))
        if len(calls) == 2:
            return route.fulfill(content_type="text/html", body="<html>Static host</html>")
        return route.fulfill(content_type="image/gif", body=still.getvalue())

    page.route("**/api/sct**", snapshot)
    try:
        page.goto(BASE + "/?camera=sct-nc85", wait_until="domcontentloaded")
        player = image(page, "sct-nc85", width=704)
        expect(player.locator(".tw-camera-picture img")).to_have_js_property("naturalHeight", 480)
        expect(player.locator(".tw-camera-playback-heading")).to_contain_text("704 × 480")
        expect(player).to_contain_text("Provider frame time unavailable")
        expect(player.get_by_role("link", name="View the photo sequence at SCT")).to_have_attribute(
            "href", "https://mct.gencat.cat/mct2bo/RenderService?sctidcam=nc85.gif")
        expect(player).to_contain_text("Generalitat de Catalunya")
        expect(player.locator("video,iframe,.tw-camera-playback-status.live")).to_have_count(0)
        photo = player.locator(".tw-camera-picture img")
        original = photo.get_attribute("src")
        assert original.startswith("blob:") and len(indices) == 1
        refresh = player.get_by_role("checkbox", name="Refresh every 5 min")
        refresh.uncheck()
        refresh.check()
        expect(player).to_contain_text("Refresh failed. Showing the last loaded snapshot.")
        expect(photo).to_have_attribute("src", original)
        refresh.uncheck()
        refresh.check()
        expect(photo).not_to_have_attribute("src", original)
        assert calls == [("GET", "station=sct-nc85")] * 3 and not media, (calls, media)
        capture(page, "catalonia")
        print("PASS Catalonia single frame, loop link, static host and refresh recovery")
    except Exception:
        page.screenshot(path=out / "sct-failure.png", timeout=45_000)
        raise
    finally:
        page.close()


def airport_photos(browser, globe):
    """A pre-sized still is requested only after selecting one of the airport views."""
    width, height = (390, 844) if globe else (1280, 860)
    page, _, _ = setup(browser, width, height, "3d" if globe else "atlas")
    page.set_default_timeout(75000)
    requests = []
    label = "airport-globe" if globe else "airport-atlas"

    def photo(route):
        requests.append((route.request.method, route.request.url))
        age = 4200 if len(requests) == 1 else 5
        width = 2400 if len(requests) == 1 else 1280
        return route.fulfill(content_type="image/svg+xml", headers={
            "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store",
            "Last-Modified": formatdate(time.time() - age, usegmt=True),
        }, body=f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="720">'
                f'<rect width="{width}" height="720" fill="#24435a"/>'
                '<text x="40" y="285" font-size="60" fill="white">Controlled airport photo</text></svg>')

    page.route("https://api.aviationwx.org/**", photo)
    try:
        if globe:
            loc = "?view=3d&scanLon=-122.59&scanLat=45.216&lon=-122.59&lat=45.216&height=100000&heading=0&pitch=-90"
            page.goto(BASE + "/" + loc, wait_until="domcontentloaded")
            tabs = page.get_by_role("navigation", name="3D workspace tools")
            root = page.get_by_role("region", name="Flights controls")
            expect(tabs).to_be_visible(timeout=30000)
            if not root.is_visible():
                by_button(tabs, "Flights").click()
            by_button(root, "Airfields").click()
            root.get_by_label("Find a nearby airfield").fill("K4S9")
            wait_for_globe(page)
        else:
            page.goto(BASE, wait_until="domcontentloaded")
            search = page.get_by_role("textbox", name="Search the world")
            search.fill("K4S9")
            result = page.locator(".search-results > button").first
            expect(result).to_contain_text("Portland Mulino", timeout=35000)
            search.press("Enter")
            root = page.locator(".observation-card")
            expect(root).to_contain_text("Portland Mulino")
        menu = root.locator(".airfield-views").filter(has_text="Airport photos")
        menu.locator("summary").click()
        view = by_button(menu, "Mulino 4S9 - East Facing")
        expect(view).to_be_visible(timeout=30000)
        print(label, "requests before choosing a photo", requests)
        assert view.bounding_box()["height"] >= 44
        capture(page, label + "-list")
        assert view.evaluate("""node => {
            const r = node.getBoundingClientRect();
            return [r.top + 3, r.bottom - 3].every(y => node.contains(
                document.elementFromPoint(r.left + r.width/2, y)));
        }"""), "Airport photo choice is clipped by the flight panel"
        assert not requests
        view.click()
        player = image(page, "avwx-4s9-1", 2400)
        expect(player).to_contain_text("The operator’s file is older than expected.")
        expect(player).to_contain_text("Use official weather reports")
        credit = player.get_by_role("link", name="Weather data from AviationWX.org", exact=True)
        expect(credit).to_have_attribute("href", "https://4s9.aviationwx.org/")
        expect(credit).to_be_visible()
        refresh = player.get_by_role("checkbox", name="Refresh every 15 min")
        expect(refresh).to_be_checked()
        path = "https://api.aviationwx.org/v1/airports/4s9/webcams/1/image?size=720"
        assert requests == [("GET", path)], requests
        picture = player.locator(".tw-camera-picture")
        expect(picture).to_have_attribute("data-panorama", "fit")
        capture(page, label + "-photo")
        by_button(player, "Enlarge").click()
        expect(picture).to_be_focused()
        assert picture.evaluate("p => p.scrollWidth > p.clientWidth")
        by_button(player, "Fit image").click()
        assert requests == [("GET", path)]
        refresh.uncheck()
        refresh.check()
        expect(player).not_to_contain_text("older than expected")
        expect(picture.locator("img")).to_have_js_property("naturalWidth", 1280)
        expect(player.locator("[data-panorama]")).to_have_count(0)
        assert requests == [("GET", path)] * 2, requests
        print("PASS airport shortcut, photo time and single request per load", label)
    except Exception:
        print(page.locator("body").inner_text()[-1100:], requests, errors[:3])
        capture(page, label + "-failure")
        raise
    finally:
        page.close()



def swiss_panorama(browser, wall=False):
    """Expand a single angle without replacing the image or losing its credit."""
    page, _, _ = setup(browser, 320, 568, "atlas" if wall else "3d")
    camera_id = "meteoswiss-DIS"
    requests = []

    def station(route):
        requests.append((route.request.method, route.request.url))
        # Second file predates the displayed photo, third is a real advance.
        age = [120, 500, 10][min(2, len(requests) - 1)]
        route.fulfill(content_type="image/svg+xml", headers={
            "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store",
            "Last-Modified": formatdate(time.time() - age, usegmt=True),
        }, body='<svg xmlns="http://www.w3.org/2000/svg" width="980" height="150">'
                '<rect width="980" height="150" fill="#24435a"/>'
                '<path fill="#789992" d="M0 135L80 50 174 120 254 27 401 92 600 15 810 98 900 20 980 110V150H0Z"/>'
                '<text x="10" y="30" font-size="20" fill="white">Controlled panorama %s</text></svg>' % len(requests))

    page.route("https://backend.roundshot.com/**", station)
    if wall:
        page.add_init_script(f"""if (self === top) {{
          localStorage.setItem('turboworld.wallIds', JSON.stringify(['{camera_id}']));
          localStorage.setItem('turboworld.wallLayout', JSON.stringify("grid"));
        }}""")
    try:
        page.goto(BASE if wall else BASE + "/?camera=" + camera_id, wait_until="domcontentloaded")
        root = extension(page, "Camera wall") if wall else page
        player = image(root, camera_id, 980)
        credit = player.get_by_role("link", name="Source: MeteoSwiss", exact=True)
        expect(credit).to_have_attribute("href", "https://www.meteoswiss.admin.ch/services-and-publications/"
                                        "applications/measurement-values.html#param=messnetz-webcams&station=DIS")
        expect(player).to_contain_text("Snapshot file updated")
        photo = player.locator(".tw-camera-picture img")
        first = photo.get_attribute("src")
        if wall:
            by_button(root, "Fit grid").tap()
            notice = root.locator(".tw-wall-credits").get_by_role("link", name="Source: MeteoSwiss", exact=True)
            expect(notice).to_have_attribute("href", "https://www.meteoswiss.admin.ch/about-us/legal-basis.html")
            for width, height in [(844, 390), (320, 568)]:
                page.set_viewport_size({"width": width, "height": height})
                expect(notice).to_be_in_viewport()
                expect(root.locator("[data-panorama]")).to_have_count(0)
                expect(photo).to_be_in_viewport()
                capture(page, "swiss-wall-" + str(width))
            caption = root.locator(".tw-tile-caption")
            expect(caption).to_contain_text("MeteoSwiss · Disentis · DIS")
            caption.tap()
        picture = player.locator(".tw-camera-picture")
        expect(picture).to_have_attribute("data-panorama", "pan")
        fit = by_button(player, "Fit image")
        expect(credit).to_be_in_viewport(ratio=0.98)
        expect(fit).to_be_in_viewport(ratio=0.98)
        assert abs(credit.bounding_box()["y"] - fit.bounding_box()["y"]) <= 1
        assert fit.bounding_box()["height"] >= 44
        assert picture.evaluate("el => el.scrollWidth === 980 && el.clientWidth >= 245 && el.clientWidth < 980")
        capture(page, "swiss-wall-controls" if wall else "swiss-pan")
        picture.press("ArrowRight")
        expect(picture).not_to_have_js_property("scrollLeft", 0)
        fit.tap()
        expect(picture).to_have_attribute("data-panorama", "fit")
        assert picture.evaluate("""el => {
          const photo = el.querySelector("img");
          return el.scrollWidth === el.clientWidth && photo.clientWidth === el.clientWidth &&
            el.scrollLeft === 0 && Math.abs(photo.clientHeight - photo.clientWidth * 150 / 980) < 1;
        }""")
        by_button(player, "Enlarge").tap()
        expect(picture).to_be_focused()
        expect(picture).to_have_attribute("data-panorama", "pan")
        expect(photo).to_have_attribute("src", first)
        assert len(requests) == 1 and requests[0][0] == "GET" and requests[0][1].endswith("/thumbnail"), requests
        if wall:
            caption.tap()
            expect(root.locator("[data-panorama]")).to_have_count(0)
            expect(notice).to_be_in_viewport()
            expect(photo).to_have_attribute("src", first)
            assert len(requests) == 1
        else:
            refresh = player.get_by_role("checkbox", name="Refresh every 10 min")
            expect(refresh).to_be_checked()
            refresh.uncheck()
            refresh.check()
            expect(player).to_contain_text("The operator returned an older file.")
            expect(photo).to_have_attribute("src", first)
            refresh.uncheck()
            refresh.check()
            expect(photo).not_to_have_attribute("src", first)
            expect(player).not_to_contain_text("older file")
            assert requests == [requests[0]] * 3, requests
        print("PASS MeteoSwiss panorama, credits and single GET on", "saved wall" if wall else "direct link")
    except Exception:
        capture(page, "swiss-issue")
        raise
    finally:
        page.close()


def observatories(browser):
    """A delayed observatory image remains dated and credited in a saved phone wall."""
    page, media, indices = setup(browser, 390, 844, "atlas")
    page.add_init_script("""if (self === top) {
      localStorage.setItem('turboworld.wallIds', JSON.stringify(['eso-vlt99']));
      localStorage.setItem('turboworld.wallLayout', JSON.stringify("grid"));
    }""")
    try:
        page.goto(BASE, wait_until="domcontentloaded")
        dialog = extension(page, "Camera wall")
        player = image(dialog, "eso-vlt99")
        expect(player).to_contain_text("The preview can lag by over an hour.")
        expect(player).to_contain_text("The operator’s file is older than expected.")
        expect(player).to_contain_text("Snapshot file updated")
        expect(player.get_by_role("link", name="CC BY 4.0")).to_have_attribute(
            "href", "https://creativecommons.org/licenses/by/4.0/")
        expect(player.get_by_role("checkbox", name="Refresh every 30 min")).to_be_checked()
        by_button(dialog, "Fit grid").tap()
        caption = dialog.locator(".tw-tile-caption")
        expect(caption).to_contain_text("ESO · CC BY 4.0 · Paranal · Circular fisheye")
        expect(caption).to_contain_text("Last image")
        # The single-line caption used to hide the end of the view name.
        assert caption.locator("strong").evaluate("""el =>
            el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1""")
        capture(page, "observatories")
        path = "/public/archives/static/pano/latest/POI/460x/preset_99.jpg"
        assert len(indices) == 1 and set(media) == {("GET", path)}, (indices, media)
        print("PASS ESO credit, delay warning, refresh cadence and dated file on a phone wall")
    except Exception:
        page.screenshot(path=out / "observatories-failure.png", timeout=60_000)
        raise
    finally:
        page.close()


def calgary(browser):
    """The URL names loc0 even though the publisher calls it Camera 1."""
    page, media, indices = setup(browser, 320, 568, "atlas")
    ids = ["calgary-0", "calgary-1", "drivebc-426"]
    page.add_init_script(f"""if (self === top) {{
      localStorage.setItem("turboworld.wallLayout", '"grid"');
      localStorage.setItem("turboworld.wallIds", JSON.stringify({json.dumps(ids)}));
    }}""")
    try:
        page.goto(BASE, wait_until="domcontentloaded")
        wall = extension(page, "Camera wall")
        player = image(wall, ids[0])
        expect(player).to_contain_text("Refresh every 2 min")
        expect(player).to_contain_text("Provider frame time unavailable")
        expect(player).not_to_contain_text("Live HLS")
        picture = player.locator("img").element_handle()
        expect(player.get_by_role("link", name="City of Calgary", exact=True)).to_have_attribute(
            "href", "https://data.calgary.ca/Transportation-Transit/Traffic-Cameras/k7p9-kppz")
        licence = "Contains information licensed under the Open Government Licence – City of Calgary."
        link = player.get_by_role("link", name=licence)
        expect(link).to_have_attribute("href", "https://data.calgary.ca/stories/s/Open-Calgary-Terms-of-Use/u45n-7awa/")
        image(wall, ids[1])
        image(wall, ids[2])
        by_button(wall, "Fit grid").tap()
        credits = wall.locator(".tw-wall-credits")
        expect(credits.get_by_role("link")).to_have_count(2)
        expect(credits.get_by_role("link", name=licence)).to_have_count(1)
        expect(credits).to_contain_text("British Columbia")
        expect(wall.locator(".tw-tile-caption").first).to_contain_text("City of Calgary · Glenmore Trail")
        for w, h in [(320, 568), (844, 390), (1280, 860)]:
            page.set_viewport_size({"width": w, "height": h})
            expect(credits).to_be_in_viewport(ratio=0.99)
            assert credits.evaluate("""c => c.scrollWidth <= c.clientWidth &&
              [...c.children].every(link => link.getBoundingClientRect().height >= 44)""")
            assert wall.evaluate("el => el.scrollWidth <= el.clientWidth")
            capture(page, "canada-" + str(w))
        assert len(indices) == 1 and picture.evaluate("el => el.isConnected")
        assert sorted(media) == [("GET", path) for path in ["/images/426.jpg", "/loc0.jpg", "/loc1.jpg"]], media
        by_button(wall, "Edit wall").click()
        expect(credits).to_have_count(0)
        expect(link).to_be_visible()
        assert page.evaluate("JSON.parse(localStorage.getItem('turboworld.wallIds'))") == ids
        print("PASS Canadian camera ID zero, both licences, three screen sizes and no image reload on Fit grid")
    except Exception:
        page.screenshot(path=out / "calgary-failure.png", timeout=60_000)
        raise
    finally:
        page.close()


def slovenia(browser):
    """Keep credit on the compact tile and never mix two weather-camera angles."""
    page, media, indices = setup(browser, 844, 390, "atlas")
    station = "arso-1402-n"
    calls = []
    page.clock.set_fixed_time("2026-12-30T07:25:00Z")
    page.add_init_script("""if (self === top) {
      localStorage.setItem('turboworld.wallIds', JSON.stringify(['arso-1402-n']));
      localStorage.setItem('turboworld.wallLayout', JSON.stringify("grid"));
    }""")

    def metadata(route):
        calls.append((route.request.method, urlsplit(route.request.url).query))
        return route.fulfill(json={"station": "arso-1402-s" if len(calls) == 2 else station,
                                   "stamp": "202612300710" if len(calls) == 1 else "202612300720"})

    page.route("**/api/arso**", metadata)
    try:
        page.goto(BASE, wait_until="domcontentloaded")
        dialog = extension(page, "Camera wall")
        player = image(dialog, station)
        expect(player).to_contain_text("Operator time")
        expect(player.get_by_role("link", name="Vir: ARSO")).to_be_visible()
        expect(player.get_by_role("link", name="Slovenian Environment Agency · Terms")).to_have_attribute(
            "href", "https://vreme.arso.gov.si/pogoji-ponovne-uporabe")
        picture = player.locator(".tw-camera-picture img")
        first = picture.get_attribute("src")
        prefix = "/uploads/probase/www/observ/webcam/NOVA-GOR_BILJE_dir/siwc_20261230-"
        assert first.endswith(prefix + "0710_NOVA-GOR_BILJE_n.jpg")
        refresh = player.get_by_role("checkbox", name="Refresh every 10 min")
        refresh.uncheck()
        refresh.check()
        expect(player).to_contain_text("Refresh failed. Showing the last loaded snapshot.")
        expect(picture).to_have_attribute("src", first)
        assert len(media) == 1
        refresh.uncheck()
        refresh.check()
        expect(picture).not_to_have_attribute("src", first)
        by_button(dialog, "Fit grid").tap()
        caption = dialog.locator(".tw-tile-caption")
        expect(caption).to_contain_text("Vir: ARSO · Bilje pri Novi Gorici · North")
        expect(caption).to_contain_text("Snapshot")
        capture(page, "arso-credit")
        assert calls == [("GET", "station=" + station)] * 3 and len(indices) == 1
        assert media == [("GET", prefix + stamp + "_NOVA-GOR_BILJE_n.jpg") for stamp in ("0710", "0720")]
        print("PASS Slovenia wall attribution, angle identity, time and recovery")
    except Exception:
        page.screenshot(path=out / "arso-failure.png", timeout=60_000)
        raise
    finally:
        page.close()


def antarctica(browser):
    """Rotating filenames may wrap and the two South Pole views share a pin."""
    page, media, indices = setup(browser, 320, 568, "3d")
    page.clock.set_fixed_time("2026-12-30T06:15:00Z")
    folder = "/videoClipsAndMaps/SouthPoleWebcam/"
    calls = []

    def metadata(route):
        query = urlsplit(route.request.url).query
        station = query.removeprefix("station=")
        calls.append((route.request.method, query))
        # The operator reuses numbered slots. Slot 1 can be newer than slot 60.
        name, time = {
            1: ("darksector00060.jpg?=18966871.2928", "06:12:15"),
            2: ("spole00042.jpg?=65085462.1381", "06:13:01"),
            3: ("darksector00001.jpg?=38942652.8392", "06:14:15"),
            4: ("spole00042.jpg?=65085462.1381", "06:13:50"),
        }.get(len(calls), ("unexpected", "06:00:00"))
        return route.fulfill(json={"station": station, "name": name,
                                   "time": "2026-12-30T" + time + ".000Z"})

    page.route("**/api/usap**", metadata)
    try:
        page.goto(BASE + "/?camera=usap-darksector", wait_until="domcontentloaded")
        player = image(page, "usap-darksector")
        expect(player).to_contain_text("Snapshot file updated")
        expect(player).to_contain_text("United States Antarctic Program")
        expect(player).not_to_contain_text("Operator time")
        photo = player.locator(".tw-camera-picture img")
        original = photo.get_attribute("src")
        assert original.endswith(folder + "darksector00060.jpg?=18966871.2928")
        wait_for_globe(page)
        capture(page, "south-pole")
        refresh = player.get_by_role("checkbox", name="Refresh every 3 min")
        refresh.uncheck()
        refresh.check()
        expect(player).to_contain_text("Refresh failed. Showing the last loaded snapshot.")
        expect(photo).to_have_attribute("src", original)
        assert media == [("GET", folder + "darksector00060.jpg")]
        refresh.uncheck()
        refresh.check()
        expect(photo).not_to_have_attribute("src", original)
        assert photo.get_attribute("src").endswith("darksector00001.jpg?=38942652.8392")
        image(page, "usap-darksector")
        page.get_by_label("View at this location").select_option("usap-aro")
        image(page, "usap-aro")
        assert len(indices) == 1
        assert calls == [("GET", "station=usap-darksector")] * 3 + [("GET", "station=usap-aro")]
        assert media == [("GET", folder + name + ".jpg") for name in
                         ("darksector00060", "darksector00001", "spole00042")]
        # ArcGIS elevation and satellite tiles stop around 85°. A working
        # player and a report of "tiles loaded" can still hide a hole in
        # the globe. Sample the ice next to the marker, outside its glow.
        scene = page.locator(".immersive-globe")
        page.set_viewport_size({"width": 1280, "height": 860})
        wait_for_globe(page, stable_ms=1500)
        capture(page, "polar-surface")
        with Image.open(out / "polar-surface.png") as shot:
            ice = shot.crop((540, 360, 608, 493)).convert("L")
            mean = ImageStat.Stat(ice).mean[0]
            assert mean > 90, f"no ice sheet underneath the South Pole marker, brightness {mean:.1f}"
        expect(scene).to_have_attribute("data-terrain-grid", "ellipsoid")
        assert json.loads(scene.get_attribute("data-view"))["lat"] < -89.9
        source = "NASA BLUE MARBLE" if os.getenv("TW_REAL_POLAR") == "1" else "NATURAL EARTH"
        expect(page.locator(".cinema-footer")).to_contain_text(source)
        by_button(page, "Close 3D camera").click()
        panel = page.get_by_role("region", name="Cameras controls")
        by_button(panel, "Browse all").click()
        panel.get_by_role("searchbox", name="Find a camera").fill("fintraffic-C0150301")
        panel.locator(".cinema-camera-row-select").first.click()
        image(page, "fintraffic-C0150301")
        expect(scene).to_have_attribute("data-terrain-grid", re.compile("^(full|reduced)$"), timeout=45000)
        wait_for_globe(page)
        expect(page.locator(".cinema-footer")).to_contain_text("ESRI WORLD IMAGERY")
        print("PASS polar ground pixels, attribution and regional terrain restoration", round(mean))
        print("PASS South Pole shared link, same-station selection and rotating slot recovery")
    except Exception:
        page.screenshot(path=out / "south-pole-failure.png", timeout=60_000)
        raise
    finally:
        page.close()


def globe(browser):
    page, media, indices = setup(browser, 390, 844, "3d")
    try:
        page.goto(BASE, wait_until="domcontentloaded")
        wait_for_globe(page)
        assert not indices and not media, (indices, media)
        scene = page.locator(".immersive-globe")
        initial = json.loads(scene.get_attribute("data-view"))
        by_button(page, "Cameras").tap()
        panel = page.get_by_role("region", name="Cameras controls")
        by_button(panel, "Browse all").tap()
        search = panel.get_by_role("searchbox", name="Find a camera")
        rows = panel.locator(".cinema-camera-row-select")
        panel.get_by_label("3D camera type").select_option("snapshots")
        panel.get_by_label("3D camera area").select_option("Norway")
        search.fill("Tromso")
        expect(rows.filter(has_text="Tromsø").first).to_be_visible()
        info = rows.filter(has_text="Breivikeidet").first.locator(".cinema-camera-row-meta small:last-child")
        expect(info).to_have_text("Statens vegvesen")
        expect(info).to_have_attribute("title", re.compile(r"Norway · Statens vegvesen · Norwegian Public Roads"))
        assert info.evaluate("e => e.scrollWidth <= e.clientWidth + 1 && e.scrollHeight <= e.clientHeight + 1")
        capture(page, "plain-spelling")
        panel.get_by_label("3D camera area").select_option("Finland")
        search.fill("C01503")
        expect(rows).to_have_count(3, timeout=25_000)
        assert len(indices) == 1 and not media, (indices, media)
        view = json.loads(scene.get_attribute("data-view"))
        assert all(abs(view[key] - initial[key]) < 0.001 for key in ("lat", "lon", "height"))
        capture(page, "directory")
        page.set_viewport_size({"width":320, "height":568})
        actions = panel.locator(".cinema-camera-result-actions button")
        expect(actions).to_have_count(3)
        boxes = actions.evaluate_all("buttons => buttons.map(b => b.getBoundingClientRect().toJSON())")
        assert len({round(b["top"]) for b in boxes}) == 1, boxes
        assert all(b["height"] >= 44 and b["left"] >= 0 and b["right"] <= 320 for b in boxes)
        capture(page, "small-directory")
        page.set_viewport_size({"width":390, "height":844})
        rows.first.tap()
        player = image(page, "fintraffic-C0150301")
        expect(player).to_contain_text("Snapshot file updated")
        expect(player).to_contain_text("file is older than expected")
        expect(player.locator(".tw-camera-playback-heading")).to_contain_text("LAST IMAGE")
        expect(player.get_by_role("link", name="CC BY 4.0")).to_be_visible()
        picker = page.get_by_label("View at this location")
        expect(picker).to_have_value("fintraffic-C0150301")
        assert picker.bounding_box()["height"] >= 44
        picker.select_option("fintraffic-C0150302")
        image(page, "fintraffic-C0150302")
        assert media == [("GET", "/C0150301.jpg"), ("GET", "/C0150302.jpg")], media
        expect(scene).to_have_attribute("data-camera-markers", "1", timeout=35_000)
        capture(page, "directions")
        by_button(page, "Share camera").tap()
        link = page.get_by_label("Camera link", exact=True).input_value()
        assert link == BASE + "/?camera=fintraffic-C0150302"
        page.goto(link, wait_until="domcontentloaded")
        image(page, "fintraffic-C0150302")
        expect(picker).to_have_value("fintraffic-C0150302")
        by_button(page, "Close 3D camera").tap()
        expect(panel).to_be_visible()
        assert all(path in ("/C0150301.jpg", "/C0150302.jpg") for _, path in media), media
        print("PASS lazy directory, unchanged map, one marker for three views, file date, phone switch and deep link")
    except Exception:
        page.screenshot(path=out / "globe-failure.png", timeout=60_000)
        raise
    finally:
        page.close()


def missing_index(browser):
    """A temporary index outage must not mark a shared link as removed or trap the user."""
    page, media, indices = setup(browser, 390, 844, "3d")
    pattern = "**/assets/publicCameraDirectory-*.js"
    page.route(pattern, lambda route: route.fulfill(status=503, body="Directory temporarily unavailable"))
    try:
        page.goto(BASE + "/?camera=fintraffic-C0150302", wait_until="domcontentloaded")
        wait_for_globe(page)
        panel = page.get_by_role("region", name="Cameras controls")
        expect(by_button(panel, "Retry listings")).to_be_visible()
        expect(panel).not_to_contain_text("This shared camera isn’t in the available listings")
        assert not media
        by_button(page, "Flights").tap()
        flights = page.get_by_role("region", name="Flights controls")
        expect(flights).to_be_visible(timeout=8_000)
        # Re-render the parent while the failed listings notice exists.
        page.set_viewport_size({"width": 430, "height": 932})
        page.wait_for_function("innerWidth === 430")
        wait_for_globe(page)
        expect(flights).to_be_visible()
        expect(panel).to_have_count(0)
        page.unroute(pattern)
        page.reload(wait_until="domcontentloaded")
        image(page, "fintraffic-C0150302")
        assert indices and media
        print("PASS failed listings, usable flight controls and shared link recovery")
    except Exception:
        page.screenshot(path=out / "outage-failure.png", timeout=60_000)
        raise
    finally:
        page.close()


def photo_outage(browser):
    """An unavailable photo can be swapped without losing a saved viewpoint."""
    page, media, indices = setup(browser, 320, 568, "atlas")
    page.clock.set_fixed_time("2026-12-30T06:15:00Z")
    calls, failures = [], []
    def unavailable(route):
        failures.append(urlsplit(route.request.url).path)
        route.fulfill(status=503, headers={"Access-Control-Allow-Origin": "*"},
                      body="Controlled station outage")
    def usap(route):
        calls.append(urlsplit(route.request.url).query)
        route.fulfill(json={"station": "usap-aro", "name": "spole00042.jpg?=65085462.1381",
                            "time": "2026-12-30T06:13:01.000Z"})
    page.route("https://gml.noaa.gov/**", unavailable)
    page.route("**/api/usap**", usap)
    ids = ["noaa-spo", "drivebc-426"]
    page.add_init_script(f"""if (self === top && !localStorage.getItem("turboworld.wallIds"))
      localStorage.setItem("turboworld.wallIds", JSON.stringify({json.dumps(ids)}))""")
    try:
        page.goto(BASE, wait_until="domcontentloaded")
        wall = extension(page, "Camera wall")
        tiles = wall.locator(".tw-camera-tile")
        expect(tiles).to_have_count(2, timeout=35_000)
        tile = tiles.first
        expect(tile.locator(".tw-camera-playback-status")).to_have_text("Feed unavailable", timeout=30_000)
        # Wait for the one allowed transient retry. It must stay on NOAA.
        expect(tile.locator(".tw-camera-other")).to_have_count(1)
        tile.locator(".tw-camera-picture").scroll_into_view_if_needed()
        if len(failures) < 2:
            page.wait_for_event("response", predicate=lambda r: len(failures) == 2 and
                                urlsplit(r.url).hostname == "gml.noaa.gov" and r.status == 503,
                                timeout=25_000)
        expect(tile.locator(".tw-camera-playback-status")).to_have_text("Feed unavailable")
        summary = tile.get_by_text("Try other snapshots", exact=True)
        summary.tap()
        option = tile.locator(".tw-camera-other").get_by_role("button")
        expect(option).to_have_count(1)
        expect(option).to_contain_text("Elevated station from ARO")
        expect(option).to_contain_text("2 km away · Snapshot")
        assert option.bounding_box()["height"] >= 44
        assert len(indices) == 1 and not calls and failures == ["/webdata/spo/webcam/cmdlfullsize.jpg"] * 2
        assert all(path == "/images/426.jpg" for _, path in media)
        sibling = tiles.last.locator(".tw-camera-player").element_handle()
        capture(page, "photo-options")
        option.tap()
        back = tile.locator(".tw-wall-restore")
        expect(back).to_be_focused()
        expect(back).to_contain_text("Return to South Pole · Amundsen")
        next_photo = image(tile, "usap-aro")
        expect(next_photo).to_contain_text("United States Antarctic Program")
        expect(next_photo).not_to_contain_text("Live HLS")
        assert calls == ["station=usap-aro"]
        assert page.evaluate("JSON.parse(localStorage.getItem('turboworld.wallIds'))") == ids
        capture(page, "photo-swap")
        back.tap()
        expect(tile.locator(".tw-camera-player")).to_have_attribute("data-camera-id", ids[0])
        expect(tile).to_be_focused()
        assert sibling.evaluate("el => el.isConnected")
        assert page.evaluate("JSON.parse(localStorage.getItem('turboworld.wallIds'))") == ids
        assert not page.evaluate("document.documentElement.scrollWidth > innerWidth")
        print("PASS 320px photo outage offers a single local pin without preloading or editing the saved wall")
    except Exception:
        print("Photo requests", failures, calls, media)
        page.screenshot(path=out / "photo-swap-failure.png", timeout=60_000)
        raise
    finally:
        page.close()


def second_angle(browser):
    """An unavailable replacement can still offer a distinct lens at that site."""
    page, media, indices = setup(browser, 320, 568, "atlas")
    page.clock.set_fixed_time("2026-12-30T06:15:00Z")
    ids = ["noaa-spo", "drivebc-426"]
    calls = []
    def usap(route):
        key = urlsplit(route.request.url).query
        calls.append(key)
        if key == "station=usap-aro":
            return route.fulfill(status=503, headers={"Retry-After":"120",
                "X-Camera-Stale-At":"2026-12-30T05:01:02.000Z"})
        assert key == "station=usap-darksector"
        route.fulfill(json={"station":"usap-darksector", "name":"darksector00002.jpg?=65841.51",
                            "time":"2026-12-30T06:14:01.000Z"})
    page.route("https://gml.noaa.gov/**", lambda route:
        route.fulfill(status=410, headers={"Access-Control-Allow-Origin":"*"}))
    page.route("**/api/usap**", usap)
    page.add_init_script(f"""if (self === top && !localStorage.getItem("turboworld.wallIds"))
      localStorage.setItem("turboworld.wallIds", JSON.stringify({json.dumps(ids)}))""")
    try:
        page.goto(BASE, wait_until="domcontentloaded")
        wall = extension(page, "Camera wall")
        tiles = wall.locator(".tw-camera-tile")
        expect(tiles).to_have_count(2, timeout=35000)
        tile = tiles.first
        sibling = tiles.last.locator(".tw-camera-player").element_handle()
        summary = tile.get_by_text("Try other snapshots", exact=True)
        summary.tap()
        tile.get_by_role("button").filter(has_text="Elevated station from ARO").tap()
        expect(tile).to_contain_text("Station file is too old.")
        expect(tile).not_to_contain_text("Provider frame time unavailable.")
        back = tile.locator(".tw-wall-restore")
        expect(back).to_have_count(1)
        expect(back).to_be_focused()
        summary.tap()
        choices = tile.locator(".tw-camera-other").get_by_role("button")
        expect(choices).to_have_count(1)
        expect(choices).to_contain_text("Radio telescopes")
        expect(choices).to_contain_text("Same site · Snapshot")
        assert len(indices) == 1 and calls == ["station=usap-aro"], (indices, calls)
        assert choices.bounding_box()["height"] >= 44
        choices.scroll_into_view_if_needed()
        capture(page, "same-site")
        choices.tap()
        image(tile, "usap-darksector")
        expect(back).to_have_count(1)
        expect(back).to_be_focused()
        expect(back).to_contain_text("Return to South Pole · Amundsen")
        expect(wall.locator(".tw-wall-toolbar")).to_contain_text("1 temporary")
        assert calls == ["station=usap-aro", "station=usap-darksector"]
        assert [path for method, path in media if "SouthPoleWebcam" in path] == [
            "/videoClipsAndMaps/SouthPoleWebcam/darksector00002.jpg"]
        assert page.evaluate("JSON.parse(localStorage.getItem('turboworld.wallIds'))") == ids
        back.tap()
        expect(tile.locator(".tw-camera-player")).to_have_attribute("data-camera-id", ids[0])
        assert sibling.evaluate("el => el.isConnected")
        assert page.evaluate("JSON.parse(localStorage.getItem('turboworld.wallIds'))") == ids
    except Exception:
        page.screenshot(path=out/"same-site-error.png", scale="css", timeout=60000)
        raise
    finally:
        page.close()


def wall_outage(browser):
    page, media, _ = setup(browser, 320, 568, "atlas", norwegian_images=False)
    ids = ["vegvesen-0329007_1", "vegvesen-1029002_1"]
    page.add_init_script(f"""if (self === top && !localStorage.getItem("turboworld.wallIds"))
      localStorage.setItem("turboworld.wallIds", JSON.stringify({json.dumps(ids)}))""")
    try:
        page.goto(BASE, wait_until="domcontentloaded")
        dialog = extension(page, "Camera wall")
        tiles = dialog.locator(".tw-camera-tile")
        expect(tiles).to_have_count(2, timeout=35_000)
        tile = tiles.first
        expect(tile.locator(".tw-camera-playback-status")).to_have_text("Feed unavailable", timeout=30_000)
        choices = tile.locator(".tw-camera-other")
        expect(choices).to_be_visible()
        choices.locator("summary").tap()
        buttons = choices.get_by_role("button")
        expect(buttons).to_have_count(3)
        expect(choices).not_to_contain_text("Agder")
        expect(choices).not_to_contain_text("Fiskevollbukta")
        expect(buttons.first).to_contain_text("Oslo · Furuset mot Alnabru (E6)")
        expect(buttons.first).to_contain_text("13 km away · Direct stream")
        assert buttons.first.bounding_box()["height"] >= 44
        buttons.first.scroll_into_view_if_needed()
        capture(page, "stream-options")
        assert ("GET", "/public/0329007_1/manifest.m3u8") in media
        assert ("GET", "/api/images/0329007_1") in media
        assert all(path in ("/public/0329007_1/manifest.m3u8", "/public/1029002_1/manifest.m3u8",
                            "/api/images/0329007_1", "/api/images/1029002_1") for _, path in media), media
        sibling = tiles.last.locator(".tw-camera-player").element_handle()
        buttons.first.tap()
        back = tile.locator(".tw-wall-restore")
        expect(back).to_contain_text("Return to Oslo")
        expect(back).to_be_focused()
        expect(tile.locator(".tw-camera-player")).to_have_attribute("data-camera-id", "vegvesen-0329004_1")
        expect(tile.locator(".tw-camera-playback-status")).to_have_text("Feed unavailable", timeout=30_000)
        expect(tile.locator(".tw-camera-other")).to_have_count(0)
        assert any(path == "/public/0329004_1/manifest.m3u8" for _, path in media)
        assert page.evaluate("JSON.parse(localStorage.getItem('turboworld.wallIds'))") == ids
        capture(page, "stream-swap")
        back.tap()
        expect(tile.locator(".tw-camera-player")).to_have_attribute("data-camera-id", ids[0])
        expect(tile).to_be_focused()
        expect(tiles).to_have_count(2)
        assert sibling.evaluate("el => el.isConnected")
        assert page.evaluate("JSON.parse(localStorage.getItem('turboworld.wallIds'))") == ids
        print("PASS failed stream choices exclude occupied cameras, wait for selection, restore focus and saved tile")
    except Exception:
        page.screenshot(path=out / "stream-swap-failure.png", timeout=60_000)
        raise
    finally:
        page.close()


def polar_atlas(browser):
    """The flat map cannot show the South Pole. Preserve its actual center."""
    page, media, _ = setup(browser, 1280, 860, "atlas")
    page.clock.set_fixed_time("2026-12-30T06:15:00Z")
    page.route("**/api/usap**", lambda route: route.fulfill(json={
        "station": "usap-darksector", "name": "darksector00060.jpg?=18966871.2928",
        "time": "2026-12-30T06:12:15.000Z",
    }))
    try:
        page.goto(BASE, wait_until="domcontentloaded")
        by_button(page.get_by_role("navigation", name="TurboWorld sections"), "Cameras").click()
        by_button(page.get_by_role("group", name="Camera feed types"), "Images").click()
        page.get_by_label("Search this feed").fill("usap-darksector")
        rows = page.locator(".activity-item")
        expect(rows).to_have_count(1, timeout=30_000)
        page.wait_for_function("document.querySelector('.world-map')?.dataset.renderCount > 2")
        centre = page.get_by_label("Map centre", exact=True)
        before = centre.inner_text()
        assert not media
        rows.first.click()
        image(page, "usap-darksector")
        note = page.locator(".polar-camera-note")
        expect(note).to_contain_text("Outside Atlas map coverage")
        handoff = by_button(page, "Open in 3D globe")
        expect(handoff).to_be_in_viewport()
        assert handoff.bounding_box()["height"] >= 44
        page.wait_for_timeout(1100)  # Let any unintended focus animation finish.
        assert centre.inner_text() == before, (before, centre.inner_text())
        capture(page, "polar-atlas")
        handoff.click()
        image(page, "usap-darksector")
        wait_for_globe(page)
        assert json.loads(page.locator(".immersive-globe").get_attribute("data-view"))["lat"] < -89.9
        by_button(page, "Atlas & tools").click()
        image(page, "usap-darksector")
        page.wait_for_function("document.querySelector('.world-map')?.dataset.renderCount > 2")
        expect(note).to_be_visible()
        expect(centre).to_have_text(before)
        print("PASS outside Atlas coverage, stable viewport on selection and round trip to 3D")
    except Exception:
        page.screenshot(path=out / "polar-atlas-failure.png", timeout=60_000)
        raise
    finally:
        page.close()


def atlas(browser):
    page, media, indices = setup(browser, 1280, 860, "atlas")
    page.add_init_script("""if (self === top) {
      if (localStorage.getItem("turboworld.wallIds") === null) localStorage.setItem("turboworld.wallIds", "[]");
      // Simulate an image host which permits img but disallows reading response headers.
      const original = window.fetch;
      window.bcFetch = 0;
      window.fetch = function(input, options) {
        if (String(input).startsWith("https://www.drivebc.ca/images/")) {
          window.bcFetch++;
          return Promise.reject(new TypeError("Image-only test origin"));
        }
        return original.apply(this, arguments);
      };
    }""")
    try:
        page.goto(BASE, wait_until="domcontentloaded")
        nav = page.get_by_role("navigation", name="TurboWorld sections")
        by_button(nav, "Cameras").click()
        types = page.get_by_role("group", name="Camera feed types")
        search = page.get_by_label("Search this feed")
        rows = page.locator(".activity-item")
        search.fill("sdot-0261")
        expect(rows).to_have_count(1, timeout=30_000)
        expect(rows.first).to_contain_text("Alaskan Way")
        search.fill("sdot-0001")
        expect(rows).to_have_count(0)
        by_button(page, "Search all cameras").click()
        expect(search).to_have_value("sdot-0001")
        expect(search).to_be_focused()
        expect(rows.first).to_contain_text("11th Ave")
        assert not media, media
        by_button(types, "HLS").click()
        expect(rows.first).to_contain_text("11th Ave")
        by_button(types, "Images").click()
        search.fill("drivebc-426")
        expect(rows).to_have_count(1)
        expect(rows.first).to_contain_text("Tsitika")
        assert len(indices) == 1 and not media, (indices, media)
        rows.first.click()
        player = image(page, "drivebc-426")
        expect(player).to_contain_text("Open Government Licence")
        expect(player).to_contain_text("Provider frame time unavailable")
        refresh = player.get_by_role("checkbox")
        refresh.uncheck()
        refresh.check()
        expect(player.locator("img")).to_have_attribute("src", re.compile(r"_tw_refresh="))
        assert page.evaluate("window.bcFetch") == 1
        assert media.count(("GET", "/images/426.jpg")) >= 2
        capture(page, "atlas")
        by_button(page, "Close observation").click()
        search.fill("C01503")
        expect(rows).to_have_count(3)
        rows.first.click()
        page.get_by_label("View at this location").select_option("fintraffic-C0150309")
        image(page, "fintraffic-C0150309")
        by_button(page, "Close observation").click()
        assert all(method == "GET" and path in ("/images/426.jpg", "/C0150301.jpg", "/C0150309.jpg")
                   for method, path in media), media
        media.clear()
        by_button(types, "HLS").click()
        search.fill("vegvesen-0329007_1")
        expect(rows).to_have_count(1)
        expect(rows.first).to_contain_text("Oslo")
        rows.first.click()
        player = image(page, "vegvesen-0329007_1")
        expect(player).to_contain_text("Snapshot fallback")
        expect(player).to_contain_text("Refresh every 3 min")
        expect(player.get_by_role("button", name="Try video stream")).to_be_visible()
        expect(player).to_contain_text("Norwegian licence for Open Government data")
        expect(player.get_by_role("link", name="CC BY 4.0")).to_be_visible()
        expect(player.get_by_role("link", name=re.compile("Live Environment Streams"))).to_be_visible()
        expect(player).not_to_contain_text("Live HLS")
        alternatives = player.locator(".tw-camera-other")
        alternatives.locator("summary").click()
        nearest = alternatives.get_by_role("button").first
        expect(nearest).to_contain_text("Oslo · Furuset mot Alnabru (E6)")
        expect(nearest).to_contain_text("13 km away · Direct stream")
        expect(alternatives).not_to_contain_text("Fiskevollbukta")
        assert set(media) == {("GET", "/public/0329007_1/manifest.m3u8"),
                              ("GET", "/api/images/0329007_1")}, media
        capture(page, "oslo-snapshot")
        by_button(page, "Close observation").click()
        media.clear()
        search.fill("vegvesen-0629020_2")
        expect(rows).to_have_count(0)
        by_button(types, "Images").click()
        expect(rows).to_have_count(1)
        expect(rows.first).to_contain_text("Bjøberg")
        rows.first.click()
        player = image(page, "vegvesen-0629020_2")
        expect(player).not_to_contain_text("Try video stream")
        assert media == [("GET", "/api/images/0629020_2")], media
        by_button(page, "Close observation").click()
        media.clear()
        by_button(types, "HLS").click()
        search.fill("iowa-amtv06")
        expect(rows).to_have_count(2)
        expect(rows.first).not_to_contain_text("(US 30)-Q")
        expect(rows.last).to_contain_text("(US 30)-Q")
        search.fill("iowa-bntv01")
        # bntv01q now has a photo only. It must still rank after bntv01
        # in All without appearing among the playable video streams.
        expect(rows).to_have_count(1)
        expect(rows.first).not_to_contain_text("Story St)-Q")
        by_button(types, "Images").click()
        expect(rows).to_have_count(1)
        expect(rows.first).to_contain_text("Story St)-Q")
        rows.first.click()
        player = image(page, "iowa-bntv01q")
        expect(player).to_contain_text("Refresh every 5 min")
        expect(player.get_by_role("button", name="Try video stream")).to_have_count(0)
        assert media == [("GET", "/SNAPSHOTS/PUBLIC/Metro/bntv01qhd.jpeg")], media
        capture(page, "boone-image")
        by_button(page, "Close observation").click()
        media.clear()
        by_button(types, "All").click()
        expect(rows).to_have_count(2)
        expect(rows.last).to_contain_text("Story St)-Q")
        rows.first.click()
        player = image(page, "iowa-bntv01")
        expect(player).to_contain_text("Snapshot fallback")
        expect(player).not_to_contain_text("Live HLS")
        expect(player.locator(".tw-camera-other summary")).to_be_visible()
        assert set(media) == {("GET", "/hls/ames/bntv01lb/playlist.m3u8"),
                              ("GET", "/SNAPSHOTS/PUBLIC/Metro/bntv01hd.jpeg")}, media
        capture(page, "same-station")
        by_button(page, "Close observation").click()
        print("PASS operator failure, Norway credits and Iowa same-station snapshot")
        media.clear()
        by_button(types, "HLS").click()
        search.fill("Washburn Yellowstone")
        expect(rows).to_have_count(0)
        by_button(page, "Search all cameras").click()
        expect(rows).to_have_count(2)
        expect(search).to_have_value("Washburn Yellowstone")
        notice = page.locator(".source-state-banner details")
        expect(notice.locator("summary")).to_contain_text("California · unavailable")
        expect(notice.locator("summary")).to_contain_text("London · unavailable")
        notice.locator("summary").click()
        expect(notice.get_by_text("Source temporarily unavailable").first).to_be_visible()
        notice.locator("summary").click()
        assert not media, media
        rows.filter(has_text="Washburn south").click()
        player = image(page, "nps-yell-washburn_sw")
        expect(player).to_contain_text("Approximate viewpoint")
        expect(player.get_by_role("link", name="National Park Service")).to_have_attribute(
            "href", "https://www.nps.gov/yell/learn/photosmultimedia/webcams.htm")
        picker = page.get_by_label("View at this location")
        expect(picker).to_be_in_viewport(ratio=1)
        assert picker.bounding_box()["y"] < player.bounding_box()["y"]
        picker.select_option("nps-yell-washburn_ne")
        player = image(page, "nps-yell-washburn_ne")
        expect(player).to_contain_text("Refresh every 2 min")
        assert media == [("GET", "/webcams-yell/washburn_sw.jpg"),
                         ("GET", "/webcams-yell/washburn_ne.jpg")], media
        capture(page, "yellowstone")
        by_button(page, "Close observation").click()
        print("PASS park search, two mountain views, correct official attribution and refresh")
        media.clear()
        dialog = extension(page, "Camera wall")
        by_button(dialog, "Choose cameras").first.click()
        chooser = dialog.get_by_role("region", name="Choose wall cameras")
        # Accept a phone keyboard without Nordic characters. Keep operator spelling.
        search = chooser.get_by_label("Find a camera")
        for query in ("Tromso", "Tromsø"):
            search.fill(query)
            expect(chooser.get_by_role("button", name=re.compile(r"^Add .*Tromsø")).first).to_be_visible()
        search.fill("H429F")
        chooser.get_by_role("button", name=re.compile(r"^Add Aberdeen Praya Road")).click()
        player = image(dialog, "hktd-H429F")
        expect(player).to_contain_text("Government of the Hong Kong SAR")
        assert page.evaluate("JSON.parse(localStorage.getItem('turboworld.wallIds'))") == ["hktd-H429F"]
        capture(page, "wall")
        page.reload(wait_until="domcontentloaded")
        dialog = extension(page, "Camera wall")
        image(dialog, "hktd-H429F")
        assert media and set(media) == {("GET", "/H429F.JPG")}, media
        print("PASS verified versus listed video, snapshots, attribution, Atlas angles, ID search and persisted wall")
    except Exception:
        page.screenshot(path=out / "atlas-failure.png", timeout=60_000)
        raise
    finally:
        page.close()


def photo_links(browser):
    """Each operator picture stays inside its own safe link, including in Fit grid."""
    listing = Path(__file__).resolve().parents[1] / "src" / "camera-data" / "fweu.json"
    codes = [c[0] for c in json.loads(listing.read_text())["rows"][:2]]
    ids = ["fweu-" + code for code in codes]
    host = "https://www.foto-webcam.eu"

    def check_link(player, code):
        url = host + "/webcam/" + code + "/"
        link = player.locator(".tw-camera-picture a")
        expect(link).to_have_attribute("href", url)
        expect(link).to_have_attribute("target", "_blank")
        expect(link).to_have_attribute("rel", "noreferrer")
        picture = link.locator("img")
        picture.scroll_into_view_if_needed()
        assert picture.evaluate("""img => {
            const box = img.getBoundingClientRect();
            const outer = img.closest('.tw-camera-picture').getBoundingClientRect();
            const hit = document.elementFromPoint(box.x+box.width/2, box.y+box.height/2);
            return Math.abs(outer.width-box.width) <= 1 && Math.abs(outer.height-box.height) <= 1 &&
              box.height >= 90 && box.width > 150 && getComputedStyle(img).objectFit === 'contain' &&
              img.naturalWidth * 9 === img.naturalHeight * 16 && img.closest('a').contains(hit);
        }""")
        return url

    page, media, indices = setup(browser, 390, 844, "3d")
    try:
        page.goto(BASE + "/?camera=" + ids[0], wait_until="domcontentloaded")
        player = image(page, ids[0])
        url = check_link(player, codes[0])
        credit = player.get_by_role("link", name="www.foto-webcam.eu", exact=True)
        expect(credit).to_have_attribute("href", url)
        expect(credit).to_be_visible()
        assert media == [("GET", "/webcam/" + codes[0] + "/current/720.jpg")], media
        capture(page, "linked-weather")
    finally:
        page.close()

    page, media, indices = setup(browser, 844, 390, "atlas")
    page.add_init_script(f"""if (top === window) {{
        localStorage.setItem("turboworld.wallLayout", '"grid"');
        localStorage.setItem("turboworld.wallIds", JSON.stringify({json.dumps(ids)}));
    }}""")
    try:
        page.goto(BASE, wait_until="domcontentloaded")
        wall = extension(page, "Camera wall")
        for camera in ids:
            image(wall, camera)
        by_button(wall, "Fit grid").tap()
        for width,height in [(844,390),(320,568),(360,800),(390,844),(430,932),
                             (568,320),(768,1024),(1280,860),(1920,1080)]:
            page.set_viewport_size({"width":width, "height":height})
            # Check both tiles at the same time, before scrolling to either link.
            # A visible DOM element can still be below the phone's bottom edge.
            bounds = wall.locator(".tw-camera-tile").evaluate_all("""tiles => tiles.map(tile => {
                const {top,bottom,left,right}=tile.getBoundingClientRect();
                const toolbar=document.querySelector(".tw-wall-toolbar").getBoundingClientRect();
                const credit=tile.querySelector(".tw-wall-credits a");
                const a=credit.getBoundingClientRect();
                return {top,bottom,left,right,start:toolbar.bottom,
                  hit:credit.contains(document.elementFromPoint(a.x+a.width/2, a.y+a.height/2))};
            })""")
            assert len(bounds)==2
            for tile in bounds:
                assert tile["start"] <= tile["top"] < tile["bottom"] <= height+1, (width,height,bounds)
                assert 0 <= tile["left"] < tile["right"] <= width+1 and tile["hit"], (width,height,bounds)
            for code, key in zip(codes, ids):
                url = check_link(image(wall, key), code)
                credit = wall.locator(f'.tw-camera-tile > .tw-wall-credits a[href="{url}"]')
                expect(credit).to_be_visible()
                expect(credit).to_have_text("www.foto-webcam.eu")
                assert credit.evaluate("e=>e.scrollWidth<=e.clientWidth+1 && e.offsetHeight>=44")
            capture(page, f"linked-photos-{width}")
        assert sorted(media) == sorted(("GET", "/webcam/" + code + "/current/400.jpg") for code in codes), media
        assert len(indices) == 1
        print("PASS operator size, picture link and individual source attributions")
    finally:
        page.close()


def multi_licence(browser):
    """A small fitted wall must keep its credits, first picture and navigation usable."""
    networks = ["calgary", "drivebc", "metno", "chmi", "galicia"]
    def code(network):
        records = Path(__file__).resolve().parents[1] / "src" / "camera-data" / (network + ".json")
        return str(json.loads(records.read_text())["rows"][0][0])
    ids = [k+"-"+code(k) for k in networks]
    page, media, indices = setup(browser, 320, 568, "atlas")
    page.add_init_script(f"""if (top === window) {{
      localStorage.setItem("turboworld.wallLayout", '"grid"');
      localStorage.setItem("turboworld.wallIds", JSON.stringify({json.dumps(ids)}));
    }}""")
    try:
        page.goto(BASE, wait_until="domcontentloaded")
        wall = extension(page, "Camera wall")
        expected = ["City of Calgary", "British Columbia", "MET Norway · CC BY 4.0", "ČHMÚ · CC BY 4.0",
                    "MeteoGalicia e Consellería de Medio Ambiente e Cambio Climático da Xunta de Galicia"]
        for i, camera in enumerate(ids):
            player = image(wall, camera)
            if i < len(expected):
                prefix = "Contains information licensed under the Open Government Licence – " if i in (0,1) else ""
                selector = '.tw-camera-provenance[href$="/aviso-legal"]' if networks[i] == "galicia" else '.tw-camera-provenance'
                expect(player.locator(selector).filter(has_text=prefix + expected[i])).to_have_count(1)
            expect(player.locator(".tw-camera-playback-status")).to_have_text("Snapshot")
        by_button(wall, "Fit grid").tap()
        credit = wall.locator(".tw-camera-tile > .tw-wall-credits")
        expect(credit.get_by_role("link")).to_have_count(len(expected))
        for name in expected:
            expect(credit.get_by_role("link").filter(has_text=name)).to_have_count(1)
        for w, h in [(320,568), (360,800), (390,844), (430,932), (568,320), (844,390), (768,1024), (1280,860)]:
            page.set_viewport_size({"width":w, "height":h})
            wall.locator(".tw-ext-main").evaluate("main=>{main.scrollTop=0;}")
            capture(page, f"licences-{w}")
            data = credit.first.evaluate("""credits => {
                const panel=credits.closest('.tw-ext-main');
                const first=panel.querySelector(".tw-camera-tile img").getBoundingClientRect();
                const box=credits.getBoundingClientRect();
                return {width:Math.max(...[...panel.querySelectorAll(".tw-wall-credits")].map(c=>c.scrollWidth-c.clientWidth), panel.scrollWidth-panel.clientWidth),
                    footer:[Math.floor(box.top),Math.ceil(box.bottom)], h:innerHeight,
                    clipped:[...panel.querySelectorAll(".tw-tile-caption strong")].filter(
                      el=>el.scrollHeight>el.clientHeight+1 || el.scrollWidth>el.clientWidth+1).map(el=>el.textContent),
                    first:[Math.round(first.top),Math.round(first.height)],
                    target:Math.min(...[...panel.querySelectorAll(".tw-wall-credits a")].map(a=>a.offsetHeight))};
            }""")
            print(w,data,flush=True)
            assert data["width"] <= 1 and data["target"] >= 44, data
            assert data["first"][0]+data["first"][1] <= h+1 and data["first"][1] >= 140, data
            assert data["footer"][0] >= sum(data["first"])-1, data
            if w <= 900:
                assert not data["clipped"], data
        assert len(indices)==1 and len(media)==len(networks) and all(m=="GET" for m,_ in media), media
        assert sum(path.endswith("/miniUltima.jpg") for m,path in media)==1, media
        by_button(wall,"Edit wall").click()
        expect(credit).to_have_count(0)
        assert page.evaluate("JSON.parse(localStorage.getItem('turboworld.wallIds'))")==ids
    except Exception:
        page.screenshot(path=out/"licences-error.png", scale="css")
        raise
    finally:
        page.close()


with sync_playwright() as pw:
    browser = launch(pw, engine)
    try:
        missing_index(browser)
        atlas(browser)
        globe(browser)
        wall_outage(browser)
        photo_outage(browser)
        multi_licence(browser)
        photo_links(browser)
        second_angle(browser)
        keelung(browser)
        japan(browser)
        slovenia(browser)
        calgary(browser)
        observatories(browser)
        swiss_panorama(browser)
        swiss_panorama(browser, wall=True)
        airport_photos(browser, globe=False)
        airport_photos(browser, globe=True)
        catalonia(browser)
        antarctica(browser)
        volcano(browser)
        airfields(browser)
        road_map(browser)
        camera_before_map(browser)
        etna(browser)
        slopes(browser)
        polar_atlas(browser)
        desk(browser)
    finally:
        browser.close()
        (out / "errors.json").write_text(json.dumps(errors, indent=2))
    assert not errors, errors
