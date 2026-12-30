"""Interrupt one tile without an offline event. Keep every other request local."""
from collections import Counter
from io import BytesIO
import os
import re
from urllib.parse import urlsplit

from PIL import Image
from playwright.sync_api import expect, sync_playwright
from browser_helpers import BASE, OUTPUT, launch, new_page, wait_for_globe

engine = os.getenv("TW_ENGINE", "chromium")
out = OUTPUT / ("tile-retry-" + engine)
out.mkdir(parents=True, exist_ok=True)
errors = []
hits = Counter()
interrupted = []
headers = {"Access-Control-Allow-Origin": "*", "Cache-Control": "no-store"}
metadata = {"tileInfo": {"rows": 256, "cols": 256, "spatialReference": {"wkid": 102100},
                         "lods": [{"level": n} for n in range(19)]}}


def png(color):
    data = BytesIO()
    Image.new("RGBA", (256, 256), color).save(data, format="PNG")
    return data.getvalue()


blank = png((0, 0, 0, 0))
tile = png((30, 96, 122, 255))


def intercept(route):
    url = urlsplit(route.request.url)
    if url.hostname == urlsplit(BASE).hostname:
        if url.path.startswith("/api/"):
            return route.fulfill(json={"items": [], "source": "Controlled tile test", "status": "available"})
        return route.continue_()
    if url.hostname != "server.arcgisonline.com":
        return route.abort()
    if "/MapServer/tile/" not in url.path:
        hits["metadata"] += 1
        return route.fulfill(json=metadata, headers=headers)
    if url.path.endswith("/tile/18/0/0"):
        # Cesium's missing-image reference is not a map tile.
        return route.fulfill(content_type="image/png", headers=headers, body=blank)
    hits[url.path] += 1
    if not interrupted:
        interrupted.append(url.path)
        print("503", url.path, flush=True)
        return route.fulfill(status=503, headers=headers, body="Short interruption")
    return route.fulfill(content_type="image/png", headers=headers, body=tile)


with sync_playwright() as pw:
    browser = launch(pw, engine)
    page = new_page(browser, 390, 844, "3d", errors)
    try:
        # WebKit decodes the fetched bytes through a browser-local blob URL.
        # Only intercept network requests so the image can actually decode.
        page.route(re.compile(r"^https?://"), intercept)
        page.goto(BASE + "/?view=3d&lat=51.5&lon=-0.12&height=2400000&pitch=-90",
                  wait_until="domcontentloaded")
        scene = page.locator(".immersive-globe")
        expect(scene).to_have_attribute("data-basemap", "ready", timeout=80_000)
        wait_for_globe(page)
        assert interrupted and hits[interrupted[0]] == 2, hits
        assert hits["metadata"] == 1, "The entire layer was reloaded"
        assert len(hits) > 3 and not errors, (len(hits), errors)
        print("PASS", engine, "one interrupted tile recovered without replacing the imagery layer")
    except Exception:
        print("requests", len(hits), "interrupted attempts", hits[interrupted[0]] if interrupted else 0)
        page.screenshot(path=out / "failure.png", scale="css")
        raise
    finally:
        browser.close()
