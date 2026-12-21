"""Exercise repeated 3D/Atlas transitions with real traffic and inspect retained resources.

Set TW_CYCLES and TW_DWELL to run a longer session. Results report browser heap
and DOM counters after forced collection. These are diagnostic snapshots, not
measurements of total process or GPU memory. Only the test tab is instrumented.
"""
import json
import os
import time
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect
from browser_helpers import BASE, OUTPUT, by_button, launch, new_page

cycles = int(os.getenv("TW_CYCLES","6"))
dwell = float(os.getenv("TW_DWELL","4"))
out = OUTPUT / "session"
out.mkdir(parents=True,exist_ok=True)
stats = {"cycles":cycles,"dwell":dwell,"errors":[],"console":[],"samples":[],"http":[],"api":[]}
script = """
(() => {
 const references = new Map();
 const get = HTMLCanvasElement.prototype.getContext;
 let counter = 0;
 HTMLCanvasElement.prototype.getContext = function(type,...args) {
   const result = get.call(this,type,...args);
   if (!result || !String(type).includes('webgl') || this.dataset.monitored) return result;
   const key = String(++counter);
   this.dataset.monitored = key;
   references.set(key,{canvas:new WeakRef(this),gl:new WeakRef(result)});
   return result;
 };
 window.allGL = () => {
   const counts={connected:0, detached:0, detachedActive:0, allocated:counter};
   references.forEach((ref,key) => {
     const canvas = ref.canvas.deref();
     if (!canvas) {references.delete(key);return}
     if (canvas.isConnected) counts.connected++;
     else {
       counts.detached++;
       const gl=ref.gl.deref();
       if(gl && !gl.isContextLost()) counts.detachedActive++;
     }
   });
   return counts;
 };
 performance.setResourceTimingBufferSize(4000);
})();
"""


def response(r):
    url = urlsplit(r.url)
    if url.path.startswith('/api/'):
        stats["api"].append([round(time.monotonic()-start,2),url.path+"?"+url.query,r.status])
    if r.status>=400:
        stats["http"].append([r.status,url.hostname,url.path[:80]])


def current(mode):
    if mode=="3d":
        page.wait_for_function("""() => {
          const d=document.querySelector('.immersive-globe')?.dataset;
          return d && Number(d.renderCount)>2 && d.bufferWidth>0 && d.basemap==='ready'
        }""",timeout=70000)
    else:
        page.wait_for_function("""()=>Number(document.querySelector('.world-map')?.dataset.renderCount)>3""",timeout=45000)


def sample(number,mode):
    started = time.monotonic()
    if mode=="atlas":
        by_button(page,"Atlas & tools").click()
    elif number==0:
        page.goto(BASE,wait_until="domcontentloaded",timeout=60000)
    else:
        by_button(page.get_by_role("navigation", name="TurboWorld sections"),"3D").click()
    current(mode)
    elapsed = round(time.monotonic()-started,2)
    page.wait_for_function("""mode => {
      const root = document.querySelector(mode==='3d'?'.immersive-globe':'.world-map');
      return +(root?.dataset.aircraft || root?.dataset.trackedAircraft)>0;
    }""",arg=mode,timeout=50000)
    page.wait_for_timeout(dwell*1000)
    live=page.locator(".immersive-globe canvas" if mode=="3d" else ".world-map canvas.maplibregl-canvas")
    expect(live).to_have_count(1)
    expect(page.locator(".world-map" if mode=="3d" else ".immersive-globe")).to_have_count(0)
    expect(page.locator(".cesium-widget-errorPanel,.map-error,.cinema-error")).to_have_count(0)
    expect(page.locator("video,audio")).to_have_count(0)
    # Pending worker or request callbacks can retain a disposed renderer for one
    # task, and a forced GC can briefly include detached documents while Blink
    # finishes sweeping them. Read several settled snapshots and keep the
    # lowest listener count: a real leak keeps every reading high.
    readings=[]
    for _ in range(4):
        cdp.send("HeapProfiler.collectGarbage")
        page.wait_for_timeout(350)
        readings.append(cdp.send("Memory.getDOMCounters"))
    dom=min(readings,key=lambda entry:entry["jsEventListeners"])
    memory=cdp.send("Runtime.getHeapUsage")
    details={"n":number,"mode":mode,"firstRenderS":elapsed,
             "MiB": round(memory["usedSize"]/1048576,1),
             **dom,
             **page.evaluate("""() => ({
               currentNodes:document.getElementsByTagName('*').length,
               gl:window.allGL(), workers:performance.getEntriesByType('resource').filter(r=>r.name.startsWith('blob:')).length,
               hls:performance.getEntriesByType('resource').filter(r=>/[/]hls[-.].*[.]js/.test(r.name)).length
             })""")}
    stats["samples"].append(details)
    print(details,flush=True)
    assert not details["hls"], "HLS engine loaded on a non-camera view"
    assert details["gl"]["connected"]==1, details
    assert details["gl"]["detachedActive"]==0, details
    assert not stats["errors"],stats["errors"]
    if number in [0,cycles]:
        page.screenshot(path=out/f"{mode}-{number}.png",scale="css")


with sync_playwright() as p:
    b=launch(p,"chromium")
    page=new_page(b,1280,860,"3d",stats["errors"])
    page.add_init_script(script)
    page.on("response",response)
    page.on("console",lambda m:stats["console"].append(m.text[:250]) if m.type=="error" else None)
    cdp=page.context.new_cdp_session(page)
    start=time.monotonic()
    try:
        sample(0,"3d")
        for number in range(1,cycles+1):
            sample(number,"atlas")
            sample(number,"3d")
        for mode in ("3d","atlas"):
            samples=[entry for entry in stats["samples"] if entry["mode"]==mode]
            if len(samples)<4: continue
            # Whole map instances are far larger than these allowances. More
            # substantial growth needs investigation, even with a responsive UI.
            # Start after the two-sample warm-up: CDP counters retain detached
            # nodes and listeners from the previous view until Blink sweeps them,
            # and the first completed switch can leave one old tree pending
            # (about 967 nodes / 95 listeners). From sample 2 onward 3D stays at
            # 508 listeners and Atlas stays near 610-645 over 12 cycles.
            first,last=samples[2],samples[-1]
            assert last["MiB"]-first["MiB"]<40,(first,last)
            assert last["jsEventListeners"]-first["jsEventListeners"]<40,(first,last)
            assert last["gl"]["detached"]<=first["gl"]["detached"]+1,(first,last)
        assert not stats["console"], stats["console"]
    except Exception:
        page.screenshot(path=out/"failure.png",scale="css",timeout=40000)
        raise
    finally:
        stats["elapsed"]=round(time.monotonic()-start,2)
        (out/"session.json").write_text(json.dumps(stats,indent=2))
        b.close()
