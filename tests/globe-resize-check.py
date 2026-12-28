"""Inspect buffer changes during zoom and quality changes.

Changing canvas dimensions clears WebGL. Verify new drawing commands are
issued in the same task, before the browser can composite an empty frame.
"""
import json
import os
from playwright.sync_api import expect, sync_playwright
from browser_helpers import BASE, OUTPUT, by_button, launch, new_page, wait_for_globe

engine = os.getenv("TW_ENGINE", "chromium")
out = OUTPUT / ("globe-resize-" + engine)
out.mkdir(exist_ok=True, parents=True)
errors = []
events = []
probe = """(() => {
  const logs = window.bufferChanges = [];
  let pending;
  const canvas = HTMLCanvasElement.prototype;
  for (const name of ['width','height']) {
    const prop = Object.getOwnPropertyDescriptor(canvas, name);
    Object.defineProperty(canvas, name, {...prop, set(value) {
      prop.set.call(this,value);
      if (!this.closest('.cesium-widget')) return;
      const event = pending = {width:this.width, height:this.height, drawn:false};
      queueMicrotask(() => {
        if (pending !== event) return;
        logs.push(event);
        pending = undefined;
      });
    }});
  }
  for (const name of ['drawArrays','drawElements','drawArraysInstanced','drawElementsInstanced']) {
    const gl = WebGL2RenderingContext.prototype;
    const draw = gl[name];
    gl[name] = function(...args) {
      if (pending && !pending.drawn && this.canvas.closest?.('.cesium-widget')) pending.drawn = true;
      return draw.apply(this,args);
    };
  }
  // No flight or station traffic is needed here.
  const real = window.fetch;
  window.fetch = function(input, init) {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    if (url.pathname.startsWith('/api/'))
      return Promise.resolve(Response.json({status:'unavailable',items:[]},{status:503}));
    return real.apply(this,arguments);
  };
})();"""


def run():
    page.add_init_script(probe)
    page.goto(BASE, wait_until="domcontentloaded")
    wait_for_globe(page)
    page.evaluate("bufferChanges.length = 0")
    quality = page.get_by_role("combobox", name="Map rendering quality")
    canvas = page.locator(".immersive-globe .cesium-widget canvas")
    for mode in ("speed", "native", "auto"):
        quality.select_option(mode)
        expect(page.locator(".immersive-globe")).to_have_attribute("data-quality",mode)
        if mode != "auto":
            width = canvas.evaluate("e=>e.width")
            assert width == (640 if mode=="speed" else 1280), (mode,width)
    page.evaluate("window.autoStart = bufferChanges.length")
    by_button(page, "Zoom in").click()
    page.wait_for_function("bufferChanges.slice(autoStart).some(e=>e.width===640)")
    page.wait_for_function("bufferChanges.slice(autoStart).some(e=>e.width>640)")
    wait_for_globe(page)
    events.extend(page.evaluate("bufferChanges"))
    print("Buffer changes", events)
    assert len(events)>=4 and all(event["drawn"] for event in events), events
    assert not errors, errors


with sync_playwright() as pw:
    browser = launch(pw,engine)
    page = new_page(browser,640,440,"3d",errors,dpr=2,touch=False)
    page.set_default_timeout(35000)
    try:
        run()
    finally:
        (out/"report.json").write_text(json.dumps({"changes":page.evaluate("bufferChanges"),"errors":errors},indent=2))
        page.screenshot(path=out/"settled.png",scale="css")
        browser.close()
