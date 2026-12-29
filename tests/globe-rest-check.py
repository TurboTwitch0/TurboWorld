"""Count actual Cesium renders during distant motion and after the reports expire."""
import json
import os

from playwright.sync_api import sync_playwright

from browser_helpers import BASE, OUTPUT, launch, new_page, wait_for_globe
from flight_replay import replay, when


engine = os.getenv("TW_ENGINE", "chromium")
out = OUTPUT / ("globe-rest-" + engine)
out.mkdir(exist_ok=True, parents=True)
errors = []


def run(page):
    page.clock.set_fixed_time(when)
    page.add_init_script(replay)
    page.goto(BASE, wait_until="domcontentloaded")
    wait_for_globe(page, timeout=95000, stable_ms=2000)
    host = page.locator(".immersive-globe")
    page.wait_for_function("Number(document.querySelector('.immersive-globe')?.dataset.shownAircraft)>0")
    page.screenshot(path=out/"before.png", scale="css")
    # Advance the age of the recorded reports only. Navigation, frame intervals,
    # tile delivery and the Cesium render counter use the actual browser clock.
    samples = host.evaluate("""async host => {
      const d = host.dataset, points = [];
      const t = performance.now(), original = Date.now, epoch = original();
      const read = () => points.push({
        ms: Math.round(performance.now()-t), age: Date.now()-epoch,
        renders: Number(d.renderCount), drawn: Number(d.shownAircraft),
        tiles: d.tilesLoaded, view: d.view, mode: d.cameraMode,
        width: Number(d.bufferWidth), height: Number(d.bufferHeight)
      });
      const observer = new MutationObserver(read);
      observer.observe(host, {attributes:true, attributeFilter:['data-render-count']});
      try {
        Date.now = () => epoch + Math.max(0, Math.floor(performance.now()-t)-1800);
        read();
        await new Promise(resolve => setTimeout(resolve, 22000));
        read();
      } finally {
        observer.disconnect();
        Date.now = original;
      }
      return points;
    }""")
    active = [p for p in samples if 4000 <= p["ms"] <= 15000]
    expired = [p for p in samples if p["age"] >= 17000]
    (out/"report.json").write_text(json.dumps(dict(engine=engine, samples=samples, errors=errors), indent=2))
    assert len(active) > 3 and len(expired) > 1, samples
    assert all(p["mode"] == "orbit" and p["drawn"] > 0 and p["width"] == 640 and p["height"] == 480
               for p in active + expired), samples
    assert len({p["view"] for p in active + expired}) == 1, "Camera moved during measurement"
    duration = (active[-1]["ms"] - active[0]["ms"]) / 1000
    renders = active[-1]["renders"] - active[0]["renders"]
    print(engine, renders, "renders over", duration, "seconds,", round(renders/duration, 2), "per second")
    assert 0 < renders <= 5 * duration + 2, active
    assert expired[-1]["renders"] - expired[0]["renders"] <= 2, expired
    assert not errors, errors
    print("PASS moving aircraft in a settled wide view and idle rendering after expiry")


with sync_playwright() as pw:
    browser = launch(pw, engine)
    page = new_page(browser, 640, 480, "3d", errors)
    try:
        run(page)
    finally:
        browser.close()
