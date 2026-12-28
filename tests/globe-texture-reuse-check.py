"""Verify globe sprites are shared across real aircraft and region changes."""

import json
import os
from urllib.parse import parse_qs, urlparse

from browser_helpers import CHROMIUM
from playwright.sync_api import expect, sync_playwright


base = os.environ.get("TURBOWORLD_TEST_URL", "http://127.0.0.1:4173")
proxy = os.environ.get("HTTPS_PROXY")
errors = []

with sync_playwright() as playwright:
    browser = playwright.chromium.launch(
        executable_path=CHROMIUM,
        args=["--no-sandbox", "--enable-unsafe-swiftshader", "--use-angle=swiftshader"],
        proxy={"server": proxy, "bypass": "localhost,127.0.0.1,terminal.local"}
        if proxy else None,
    )
    page = browser.new_page(viewport={"width": 780, "height": 650})
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.add_init_script("""(() => {
      localStorage.setItem('turboworld.renderQuality', JSON.stringify('speed'));
      // Vite development builds inject workspace CSS before Cesium starts.
      // A rule targeting the overlay must not replace its base stylesheet.
      document.addEventListener('DOMContentLoaded', () => {
        const style = document.createElement('style');
        style.id = 'credit-override';
        style.textContent = '.cinema-workspace .cesium-credit-lightbox-overlay { --qa-overlay: 1 }';
        document.head.append(style);
      }, {once:true});
      window.planeTextureUploads = 0;
      window.planeVariants = [];
      for (const engine of [WebGLRenderingContext, WebGL2RenderingContext]) {
        for (const name of ['texImage2D', 'texSubImage2D']) {
          const upload = engine.prototype[name];
          engine.prototype[name] = function(...args) {
            for (const image of args) {
              if (image instanceof HTMLCanvasElement && image.dataset.aircraftSprite) {
                window.planeTextureUploads++;
                window.planeVariants.push([image.dataset.aircraftSprite, image.width, image.height]);
              }
            }
            return upload.apply(this, args);
          };
        }
      }
    })();""")
    page.goto(base, wait_until="domcontentloaded", timeout=60000)
    globe = page.locator(".immersive-globe")
    page.wait_for_function(
        "Number(document.querySelector('.immersive-globe')?.dataset.aircraftIcons)>1",
        timeout=60000,
    )
    page.wait_for_function("window.planeTextureUploads>0")
    first_count = int(globe.get_attribute("data-aircraft-icons"))
    assert page.evaluate("window.planeTextureUploads") == 1

    credits = page.get_by_role("button", name="Data attribution", exact=True)
    overlay = page.locator(".cesium-credit-lightbox-overlay")
    expect(overlay).to_be_hidden()
    expect(page.locator("#credit-override")).to_have_count(1)
    credits.press("Enter")
    expect(overlay).to_be_visible()
    expect(overlay).to_have_css("position", "absolute")
    expect(page.locator(".cesium-credit-lightbox-close")).to_be_focused()
    assert overlay.bounding_box() == globe.bounding_box()
    page.keyboard.press("Escape")
    expect(overlay).to_be_hidden()
    expect(credits).to_be_focused()

    flight = page.locator(".cinema-flight-row-select").first
    flight.press("Enter")
    panel = page.get_by_role("region", name="Flights controls")
    expect(panel).to_be_hidden()
    expect(page.get_by_role("button", name="Clear selected 3D aircraft")).to_be_focused()
    page.wait_for_function("window.planeTextureUploads>=2")
    assert page.evaluate("window.planeTextureUploads") == 2

    page.get_by_role("navigation", name="3D workspace tools").get_by_role(
        "button", name="Flights", exact=True,
    ).press("Enter")
    expect(panel).to_be_visible()

    def is_london_feed(response):
        path = urlparse(response.url)
        query = parse_qs(path.query)
        return (path.path == "/api/feed" and query.get("kind") == ["flights"]
                and query.get("lat") == ["51.5"])

    with page.expect_response(is_london_feed, timeout=45000) as london:
        page.get_by_role("combobox", name="3D flight region").select_option("london")
    result = london.value.json()
    assert result["status"] == "live" and result["items"], result.get("status")
    expect(globe).to_have_attribute("data-aircraft-icons", str(len(result["items"])))
    assert page.evaluate("window.planeTextureUploads") == 2
    # Each of the same two uploads now contains two 48 × 48 symbols.
    # Changing airframe or scan must never re-upload the sheet.
    # Seven 48px airframes, still exactly one upload per selection state.
    assert page.evaluate("window.planeVariants") == [["ordinary", 336, 48], ["selected", 336, 48]]
    assert not errors, errors
    print(json.dumps({"initialAircraft": first_count, "londonAircraft": len(result["items"]),
                      "textureUploads": 2, "tabletDrawerClosesOnSelection": True}))
    browser.close()
