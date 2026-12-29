"""Check the first Follow paint while the selected GLB is still in transit."""
from datetime import timedelta
import json
import os

from playwright.sync_api import expect, sync_playwright

from browser_helpers import BASE, OUTPUT, by_button, launch, new_page, wait_for_globe
from flight_replay import capture, flight_script, when

engine = os.getenv("TW_ENGINE", "chromium")
out = OUTPUT / ("selection-paint-" + engine)
out.mkdir(parents=True, exist_ok=True)
report = {"errors": [], "engine": engine, "replay": capture["provenance"]}

# Inspect the draw before the browser discards its WebGL buffer. A late
# screenshot alone cannot expose an invisible first frame on a fast device.
inspect = """(() => {
  const frames = window.selectionPaint = [];
  let engine;
  Object.defineProperty(window, "Cesium", {configurable: true, get() {return engine}, set(module) {
    class Viewer extends module.Viewer {
      constructor(...args) {
        super(...args);
        const gl = this.canvas.getContext("webgl2");
        this.scene.postRender.addEventListener(() => {
          if (frames.length >= 8 || (frames.at(-1)?.ring && frames.at(-1)?.ready)) return;
          const state = document.querySelector(".immersive-globe")?.dataset;
          if (state?.cameraMode !== "follow" || state.selectedVisual !== "symbol") return;
          const list = this.scene.primitives, shown = [];
          for (let i = 0; i < list.length; i++) {
            const layer = list.get(i);
            if (!(layer instanceof module.BillboardCollection)) continue;
            for (let j = 0; j < layer.length; j++) {
              const b = layer.get(j);
              if (b.id === "4ba947" && b.show) shown.push(b);
            }
          }
          const icon = shown[0];
          const entry = {visible:shown.length, ready:!!icon?.ready, ring:icon?.image?.startsWith("selected-")};
          frames.push(entry);
          if (!icon) return;
          const p = icon.computeScreenSpacePosition(this.scene);
          const x = Math.round(p.x * gl.drawingBufferWidth / this.canvas.clientWidth);
          const y = gl.drawingBufferHeight - Math.round(p.y * gl.drawingBufferHeight / this.canvas.clientHeight);
          const data = new Uint8Array(40 * 40 * 4);
          gl.readPixels(x - 20, y - 20, 40, 40, gl.RGBA, gl.UNSIGNED_BYTE, data);
          entry.lit = 0;
          for (let k = 0; k < data.length; k += 4) {
            if (data[k] > 112 && data[k+1] > 116) entry.lit++;
          }
        });
      }
    }
    engine = {...module, Viewer};
  }});
})();"""

with sync_playwright() as p:
    browser = launch(p, engine)
    page = new_page(browser, 390, 844, "3d", report["errors"])
    pending = []
    try:
        page.clock.set_fixed_time(when + timedelta(seconds=35))
        page.add_init_script(flight_script(capture))
        page.add_init_script(inspect)
        page.route("**/models/**", lambda route: pending.append(route))
        page.goto(BASE, wait_until="domcontentloaded", timeout=90000)
        wait_for_globe(page)
        by_button(page.get_by_role("navigation", name="3D workspace tools"), "Flights").click()
        search = page.get_by_label("Find aircraft", exact=True)
        search.fill("THY1")
        expect(page.locator(".cinema-flight-row-select").filter(has_text="THY1")).to_be_visible(timeout=20000)
        search.press("Enter")
        page.wait_for_function("selectionPaint.at(-1)?.ring && selectionPaint.at(-1)?.ready", timeout=35000)
        frames = page.evaluate("selectionPaint")
        report.update(frames=frames, delayedModels=len(pending))
        page.screenshot(path=out/"selected.png", scale="css")
        assert frames and all(f["visible"] == 1 and f["ready"] and f["lit"] >= 10 for f in frames), frames
        assert not report["errors"], report["errors"]
        print("PASS single visible aircraft from first Follow paint to selected ring", engine, frames)
    finally:
        for route in pending:
            route.continue_()
        (out/"report.json").write_text(json.dumps(report, indent=2))
        browser.close()
