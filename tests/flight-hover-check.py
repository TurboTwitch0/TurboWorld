"""Deliver the real GeoJSON work for the hovered aircraft after adjacent tiles."""
import os

from playwright.sync_api import expect, sync_playwright

from browser_helpers import BASE, OUTPUT, by_button, launch, new_page
from flight_replay import capture, replay, when


engine = os.getenv("TW_ENGINE", "chromium")
out = OUTPUT / ("flight-hover-" + engine)
out.mkdir(parents=True, exist_ok=True)
errors = []
flight = next(item for item in capture["flights"]["items"] if item["title"] == "THY1")

# Hold only aircraft tile requests. Do not invent hits, alter the map's
# responses, or delay country labels, route lookups or position reports.
delay = """(() => {
  const send = Worker.prototype.postMessage, queue = [];
  let done = false;
  Worker.prototype.postMessage = function(msg,...options) {
    const data = msg?.data;
    if (done || data?.source !== "aircraft" || !data.tileID)
      return send.call(this,msg,...options);
    const {x,y,z} = data.tileID.canonical;
    queue.push({x,y,z,send:()=>send.call(this,msg,...options)});
  };
  window.releaseNeighbours = ({lat,lon}) => {
    const x = Math.floor((lon+180)*512/360);
    const y = Math.floor((1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)*256);
    const neighbours = queue.filter(t=>t.z===9 && (t.x!==x || t.y!==y));
    if (!neighbours.length || !queue.some(t=>t.z===9 && t.x===x && t.y===y)) return false;
    for (const tile of neighbours) {
      queue.splice(queue.indexOf(tile),1);
      tile.send();
    }
    return true;
  };
  window.releaseAircraft = () => {
    done = true;
    for (const tile of queue.splice(0)) tile.send();
    Worker.prototype.postMessage = send;
  };
})();"""


def run(page):
    page.clock.set_fixed_time(when)
    page.add_init_script(replay)
    page.add_init_script(delay)
    page.goto(BASE, wait_until="domcontentloaded")
    expect(page.locator(".flight-row")).to_have_count(3, timeout=60000)
    if not page.locator(".pulse-sidebar").is_visible():
        by_button(page, "Activity").click()
    page.locator(".flight-row").filter(has=page.get_by_role("heading", name="THY1", exact=True)).click()
    expect(page.locator(".flight-detail h2")).to_have_text("THY1")
    point = page.wait_for_function("""id => {
      const host = document.querySelector('.world-map');
      const p = JSON.parse(host.dataset.selectedAircraft || 'null');
      if (p?.id !== id || !document.querySelector('.coordinate-readout')?.textContent.includes('Z 9.0'))
        return false;
      const r = host.getBoundingClientRect(), x=r.x+p.x, y=r.y+p.y;
      return document.elementFromPoint(x,y) === host.querySelector('canvas.maplibregl-canvas') && [x,y];
    }""", arg=flight["id"]).json_value()
    page.mouse.move(*point)
    page.wait_for_function("position=>releaseNeighbours(position)", arg=flight)
    page.wait_for_timeout(940)  # Let non-target tiles paint well beyond the hover throttle.
    tooltip = page.locator(".flight-tooltip")
    expect(tooltip).to_have_count(0)
    page.evaluate("releaseAircraft()")
    expect(tooltip).to_contain_text("27,700 ft")
    expect(tooltip).to_contain_text("Ground track 178°")
    page.screenshot(path=out / "late-tile.png", scale="css")
    page.mouse.move(point[0]-75, point[1])
    expect(tooltip).to_have_count(0)
    assert not errors, errors
    print("PASS stationary pointer sees the late aircraft tile and leaving clears the tooltip", engine)


with sync_playwright() as pw:
    browser = launch(pw, engine)
    page = new_page(browser, 1280, 860, "atlas", errors)
    try:
        run(page)
    except Exception:
        page.screenshot(path=out / "failure.png", scale="css")
        raise
    finally:
        browser.close()
