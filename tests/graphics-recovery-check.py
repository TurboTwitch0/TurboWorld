"""Exercise real WEBGL_lose_context events and verify renderer recovery."""
import json
import os
from playwright.sync_api import expect, sync_playwright
from browser_helpers import BASE, OUTPUT, by_button, launch, new_page, wait_for_globe

engine=os.getenv("TW_ENGINE","chromium")
width=int(os.getenv("TW_WIDTH","1280"))
height=int(os.getenv("TW_HEIGHT","860"))
out=OUTPUT / f"graphics-{engine}-{width}"
out.mkdir(parents=True,exist_ok=True)
report={"checks":[],"console":[],"errors":[]}


def note(text):
    report["checks"].append(text)
    print("PASS",text,flush=True)


def lose(selector):
    page.locator(selector).evaluate("""canvas=>{
      const gl=canvas.getContext("webgl2")||canvas.getContext("webgl");
      if(!gl||gl.isContextLost()) throw Error("No active WebGL context");
      const control=gl.getExtension("WEBGL_lose_context");
      if(!control)throw Error("WEBGL_lose_context unavailable");
      window.twLostCanvas=canvas;
      window.twContextControl=control;
      control.loseContext();
    }""")


def globe():
    page.goto(BASE,wait_until="domcontentloaded")
    wait_for_globe(page,120000)
    root=page.locator(".immersive-globe")
    by_button(page,"Zoom in").click()
    page.wait_for_function("JSON.parse(document.querySelector('.immersive-globe').dataset.view).height<900000")
    page.wait_for_timeout(1400)
    wait_for_globe(page)
    before=json.loads(root.get_attribute("data-view"))
    report["before"]=before
    lose(".cesium-widget > canvas")
    retry=by_button(page,"Retry 3D globe")
    expect(retry).to_be_visible(timeout=8000)
    page.screenshot(path=out/"globe-lost.png",scale="css")
    expect(page.locator(".cesium-widget-errorPanel")).to_have_count(0)
    retry.click()
    wait_for_globe(page,120000)
    expect(page.locator(".cesium-widget > canvas")).to_have_count(1)
    assert not page.evaluate("twLostCanvas.isConnected")
    after=json.loads(root.get_attribute("data-view"))
    report["after"]=after
    for key,tolerance in [("lat",.001),("lon",.001),("height",1),("pitch",.05)]:
        assert abs(before[key]-after[key])<tolerance,(before,after)
    page.wait_for_function("Number(document.querySelector('.immersive-globe').dataset.aircraftIcons)>0")
    page.screenshot(path=out/"globe-restored.png",scale="css")
    expect(page.locator(".cinema-error")).to_have_count(0)
    note("Real WebGL context loss replaces the stopped Cesium canvas. Retry restores the user's zoom, position and aircraft")


def atlas(manual=False):
    if not page.url.startswith(BASE):
        page.goto(BASE,wait_until="domcontentloaded")
    else:
        by_button(page,"Atlas & tools").click()
    root=page.locator(".world-map")
    coords=page.locator(".coordinate-readout")
    page.wait_for_function("Number(document.querySelector('.world-map')?.dataset.trackedAircraft)>0",timeout=70000)
    page.wait_for_timeout(1600)
    initial=coords.text_content()
    by_button(page.locator(".map-tools"),"Zoom in").click()
    expect(coords).not_to_have_text(initial,timeout=15000)
    page.wait_for_timeout(900)
    before=coords.text_content()
    report["atlasBefore"]=before
    lose(".maplibregl-canvas")
    expect(page.locator(".map-error")).to_contain_text("graphics",timeout=8000)
    page.screenshot(path=out/"atlas-lost.png",scale="css")
    if manual:
        by_button(page.locator(".map-error"),"Retry map").click()
    else:
        page.evaluate("twContextControl.restoreContext()")
    expect(page.locator(".map-error")).to_have_count(0,timeout=30000)
    page.wait_for_function("""() => !twLostCanvas.isConnected &&
        Number(document.querySelector('.world-map')?.dataset.trackedAircraft)>0 &&
        !document.querySelector('.maplibregl-canvas').getContext('webgl2').isContextLost()""",timeout=50000)
    page.wait_for_timeout(2200)
    assert int(root.get_attribute("data-tracked-aircraft"))>0
    report["atlasAfter"]=coords.text_content()
    assert before==report["atlasAfter"],(before,report["atlasAfter"])
    page.screenshot(path=out/"atlas-restored.png",scale="css")
    expect(page.locator(".maplibregl-canvas")).to_have_count(1)
    note("Atlas restores map centre, zoom and traffic after context loss and " +
         ("manual retry" if manual else "automatic layer reinitialization"))


def blocked(mode):
    page.add_init_script("""(()=>{
      window.graphicsBlocked=true;
      const native=HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext=function(name,...args){
        return window.graphicsBlocked&&name.includes('webgl')?null:native.call(this,name,...args)
      }
    })()""")
    page.goto(BASE,wait_until="domcontentloaded")
    if mode=="atlas":
        message=page.locator(".map-error")
        expect(message).to_contain_text("WebGL",timeout=45000)
        retry=by_button(message,"Retry map")
    else:
        message=page.locator(".cinema-error")
        expect(message).to_contain_text("WebGL",timeout=50000)
        retry=by_button(page,"Retry 3D globe")
    page.screenshot(path=out/(mode+"-disabled.png"),scale="css")
    page.evaluate("window.graphicsBlocked=false")
    retry.click()
    if mode=="atlas":
        page.wait_for_function("Number(document.querySelector('.world-map')?.dataset.trackedAircraft)>0",timeout=65000)
        expect(page.locator(".maplibregl-canvas")).to_have_count(1)
    else:
        wait_for_globe(page,120000)
        expect(page.locator(".cesium-widget > canvas")).to_have_count(1)
    expect(message).to_have_count(0)
    note(mode+" starts after graphics were unavailable at launch, without a page reload")


with sync_playwright() as p:
    browser=launch(p,engine)
    steps=os.getenv("TW_GRAPHICS_STEPS","3d atlas").split()
    page=new_page(browser,width,height,steps[0].split("-")[0],report["errors"])
    page.on("console",lambda m:report["console"].append(m.text[:270]) if m.type=="error" else None)
    try:
        for step in steps:
            if step=="3d":globe()
            if step in ("atlas","atlas-retry"):atlas(step=="atlas-retry")
            if step.endswith("-disabled"):blocked(step.split("-")[0])
        assert not report["errors"],report["errors"]
    except Exception:
        page.screenshot(path=out/"failure.png",scale="css")
        raise
    finally:
        (out/"report.json").write_text(json.dumps(report,indent=2))
        browser.close()
