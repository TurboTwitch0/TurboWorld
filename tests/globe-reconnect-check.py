"""Repair interrupted imagery tiles and elevation metadata on network return."""
import json
import os
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from browser_helpers import BASE, OUTPUT, launch, new_page, wait_for_globe

engine = os.getenv("TW_ENGINE", "chromium")
out = OUTPUT / ("globe-reconnect-" + engine)
out.mkdir(parents=True, exist_ok=True)
errors = []
failures = {"imagery": 0, "terrain": 0}
responses = {"imagery": 0, "terrain": 0}


def run(page):
    offline = True

    # Reproduce a quick 503 racing a slow local image capability check. Keep
    # real tile decoding, error listeners and the recovery assertions intact.
    page.add_init_script("""(() => {
      const decode = window.createImageBitmap;
      if (!decode) return;
      let probes = 0;
      window.createImageBitmap = async function(...args) {
        const blob = args[0];
        if (blob instanceof Blob && blob.type === "image/png" && blob.size < 256 && probes < 2) {
          probes++;
          await new Promise(resolve => setTimeout(resolve, 2500));
        }
        return decode.apply(this, args);
      };
    })()""")

    def service(url):
        parsed = urlsplit(url)
        if parsed.hostname == "server.arcgisonline.com" and "/World_Imagery/MapServer/tile/" in parsed.path:
            return "imagery"
        if parsed.hostname == "elevation3d.arcgis.com" and "/Terrain3D/ImageServer" in parsed.path:
            return "terrain"

    def intercept(route):
        key = service(route.request.url)
        if key and offline:
            failures[key] += 1
            route.fulfill(status=503, headers={"Access-Control-Allow-Origin": "*"}, body="Interrupted layer")
            return
        route.continue_()

    def response(res):
        key = service(res.url)
        if key and res.ok:
            responses[key] += 1

    page.route("https://server.arcgisonline.com/**", intercept)
    page.route("https://elevation3d.arcgis.com/**", intercept)
    page.on("response", response)
    page.goto(BASE, wait_until="domcontentloaded")
    globe = page.locator(".immersive-globe")
    terrain = page.locator(".immersive-terrain-status")
    expect(globe).to_have_attribute("data-basemap", "partial", timeout=70000)
    expect(terrain).to_contain_text("elevation unavailable", timeout=30000)
    assert min(failures.values()) > 0
    canvas = page.locator(".cesium-widget canvas").first.element_handle()
    page.wait_for_function("document.querySelector('.immersive-globe').dataset.view")
    view = json.loads(globe.get_attribute("data-view"))
    page.screenshot(path=out/"interrupted.png", scale="css")
    page.context.set_offline(True)
    page.wait_for_function("!navigator.onLine")
    offline = False
    page.context.set_offline(False)
    page.wait_for_function("navigator.onLine")
    page.wait_for_function("""()=> {
      const g=document.querySelector('.immersive-globe');
      return g?.dataset.basemap !== 'partial' && g?.dataset.terrainGrid;
    }""", timeout=20000)
    wait_for_globe(page, timeout=120000)
    assert min(responses.values()) > 0, responses
    expect(terrain).to_contain_text("3D terrain")
    assert canvas.evaluate("canvas=>canvas.isConnected")
    after = json.loads(globe.get_attribute("data-view"))
    assert all(abs(after[k]-view[k]) < 0.0001 for k in ("lat","lon","height"))
    # Returning to a healthy connection must not rebuild the layers again.
    globe.evaluate("""g => {
      window.layerChanges = [];
      const observer = new MutationObserver(events => {
        for (const item of events) window.layerChanges.push(item.attributeName);
      });
      observer.observe(g, {attributes:true, attributeFilter:['data-basemap','data-terrain-grid']});
      window.dispatchEvent(new Event("online"));
    }""")
    page.wait_for_timeout(1250)
    assert page.evaluate("window.layerChanges") == []
    assert not errors, errors
    page.screenshot(path=out/"restored.png", scale="css")
    print("PASS", engine, "same view and canvas, real imagery and elevation restored", responses)


with sync_playwright() as pw:
    browser = launch(pw, engine)
    page = new_page(browser, 390, 844, "3d", errors)
    try:
        run(page)
    except Exception:
        page.screenshot(path=out/"failure.png", scale="css")
        raise
    finally:
        (out/"report.json").write_text(json.dumps(
            dict(failures=failures, responses=responses, errors=errors), indent=2))
        browser.close()
