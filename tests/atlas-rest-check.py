"""Measure actual Atlas callback frequency during moving, empty and stale scans."""
from datetime import timedelta
import json
import os
from playwright.sync_api import sync_playwright
from browser_helpers import BASE, OUTPUT, launch, new_page
from flight_replay import capture, when

engine = os.getenv("TW_ENGINE", "chromium")
out = OUTPUT / ("atlas-rest-" + engine)
out.mkdir(parents=True, exist_ok=True)
errors = []
script = """(feed => {
  const raf = window.requestAnimationFrame.bind(window);
  let counts = new WeakMap();
  let most = 0, calls = 0;
  window.startSample = ()=>{ counts = new WeakMap(); most = calls = 0; };
  window.sample = ()=> {
    const d=document.querySelector('.world-map').dataset;
    return {most, calls, renders:+d.renderCount, updates:+d.motionUpdates,
      tracked:+d.trackedAircraft, visible:+d.visibleAircraft, stale:+d.staleAircraft, estimated:+d.estimatedAircraft};
  };
  window.requestAnimationFrame = fn=>raf(time=>{
    const n=(counts.get(fn)||0)+1;
    counts.set(fn,n);
    most=Math.max(most,n);
    calls++;
    return fn(time);
  });
  const fetch = window.fetch;
  window.empty = true;
  window.fetch = function(input, options) {
    const url = new URL(input instanceof Request ? input.url : input,location.href);
    if (!url.pathname.startsWith('/api/')) return fetch.apply(this,arguments);
    if (url.searchParams.get('kind')==='flights') {
      return Promise.resolve(Response.json(empty ?
        {...feed, items:[], updatedAt:new Date().toISOString()} : feed));
    }
    return Promise.resolve(Response.json({status:'unavailable', source:'Disabled for replay',items:[],
      updatedAt:new Date().toISOString()}, {status:503}));
  };
})(%s)""" % json.dumps(capture["flights"])
report={}


def watch(name):
    page.wait_for_timeout(1300)
    before = page.evaluate("()=>{startSample();return sample()}")
    page.wait_for_timeout(4200)
    after = page.evaluate("sample()")
    report[name]=dict(before=before,after=after)
    print(name, after,flush=True)
    (out/"report.json").write_text(json.dumps(report,indent=2))
    assert after["updates"]==before["updates"], report[name]


def run():
    page.clock.set_fixed_time(when-timedelta(seconds=45))
    page.add_init_script(script)
    page.goto(BASE,wait_until="domcontentloaded")
    page.wait_for_function("""()=>document.querySelector('.world-map')?.dataset.trackedAircraft==='0'
      && sample().renders>0""",timeout=35000)
    watch("empty")
    page.clock.set_fixed_time(when)
    page.evaluate("()=>{empty=false;dispatchEvent(new Event('pageshow'))}")
    page.wait_for_function("sample().tracked>0")
    # Let the delayed display clock move forward within the estimate limit.
    page.clock.set_fixed_time(when+timedelta(seconds=6))
    page.wait_for_function("sample().estimated>0")
    report["active"]=page.evaluate("sample()")
    # Advance only the replay age. Scheduling, rendering and frame times use
    # the browser's own clock, including on high refresh rate displays.
    moving = page.evaluate("""async () => {
        const now = Date.now, epoch = now(), begin = performance.now();
        startSample();
        const before = sample();
        Date.now = () => epoch + Math.floor(performance.now()-begin);
        try {
          await new Promise(done => setTimeout(done,4500));
          return {before, after:sample(), elapsed:performance.now()-begin};
        } finally {
          Date.now = now;
        }
    }""")
    report["moving"] = moving
    print("moving",moving,flush=True)
    assert moving["after"]["updates"] > moving["before"]["updates"], moving
    # A position change is considered at most every 80 ms. Allow up to
    # three callbacks per step for frame alignment on fast monitors.
    assert moving["after"]["most"] <= 3 * (1 + moving["elapsed"] / 80), moving
    page.clock.set_fixed_time(when+timedelta(seconds=22))
    # The map can show fewer icons than the number of reports in the scan.
    # Expiry is counted for every rendered symbol, including the selection.
    page.wait_for_function("sample().stale===sample().visible && sample().visible>0 && !sample().estimated")
    held = page.locator(".world-map").evaluate("""el => JSON.parse(el.dataset.motionSample)""")
    assert held and held["mode"] == "stale" and held["ageMs"] >= 15000, held
    report["lastPosition"] = held
    watch("stale")
    still = page.locator(".world-map").evaluate("""el => JSON.parse(el.dataset.motionSample)""")
    assert still["mode"] == "stale" and all(still[k] == held[k] for k in ("id","lat","lon")), still
    assert not errors,errors
    # Even a perfectly still map can be waiting for a tile. Bound
    # callbacks for any one recurring function separately from tile draws.
    for name in ("empty","stale"):
        assert report[name]["after"]["most"]<=8, (name,report[name])
    print("PASS dormant animation, fresh reports resume, old reports settle")


with sync_playwright() as pw:
    browser=launch(pw,engine)
    page=new_page(browser,960,700,"atlas",errors)
    try:
        run()
    finally:
        page.screenshot(path=out/"end.png",scale="css")
        browser.close()
