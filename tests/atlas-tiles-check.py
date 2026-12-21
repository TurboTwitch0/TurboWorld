"""Fail individual raster requests and ensure recovery does not reload the map."""
import json
import os
from collections import Counter
from playwright.sync_api import sync_playwright, expect
from browser_helpers import AtlasTiles, BASE, OUTPUT, by_button, launch, new_page

engine = os.getenv("TW_ENGINE","chromium")
width = int(os.getenv("TW_WIDTH","1280"))
height = int(os.getenv("TW_HEIGHT","860"))
out = OUTPUT/f"atlas-tiles-{engine}-{width}"
out.mkdir(parents=True,exist_ok=True)
result = {"errors":[], "blocked":[], "responses":[], "checks":[]}
targets, attempts = {}, Counter()


def intercept(route):
    url = route.request.url
    if not AtlasTiles.tile(url) or "World_Dark_Gray_" not in url:
        return route.continue_()
    layer = "base" if "_Base/" in url else "labels"
    # The first request at each layer is normally a central tile.
    if targets.setdefault(layer,url) != url:
        return route.continue_()
    attempts[layer] += 1
    if attempts[layer] <= (2 if layer == "base" else 1):
        result["blocked"].append(url)
        return route.fulfill(status=503,headers={"Access-Control-Allow-Origin":"*","Cache-Control":"no-store"},
                             body="Intentional one-tile outage")
    return route.continue_()


def received(response):
    if response.url in targets.values():
        result["responses"].append([response.url,response.status])


with sync_playwright() as p:
    b = launch(p,engine)
    page = new_page(b,width,height,"atlas",result["errors"])
    page.on("pageerror", lambda exc: result.setdefault("stacks",[]).append(exc.stack))
    tiles = AtlasTiles(page)
    page.route("**/MapServer/tile/**",intercept)
    page.on("response",received)
    retry = by_button(page,"Retry map tiles")
    try:
        page.goto(BASE,wait_until="domcontentloaded")
        expect(retry).to_be_visible(timeout=45000)
        expect(retry).to_be_enabled()
        tiles.wait()
        page.wait_for_function("document.querySelector('.world-map').dataset.trackedAircraft>10",timeout=45000)
        page.wait_for_timeout(1600)
        assert attempts == {"base":2, "labels":2}, attempts
        assert [targets["labels"],200] in result["responses"]
        assert len(tiles.failures)==3,tiles.failures
        page.screenshot(path=out/"missing.png")
        result["checks"].append("Transient labels recovered. Persistent failure stopped after one retry.")
        assert retry.evaluate("""btn=>{
            const r=btn.getBoundingClientRect();
            return btn.contains(document.elementFromPoint(r.x+r.width/2, r.y+r.height/2)) &&
              r.height >= 44 && r.left>=0 && r.right<=innerWidth && r.top>=0 && r.bottom<=innerHeight;
        }""")
        canvas = page.locator(".world-map canvas").first.element_handle()
        count = tiles.requested
        retry.click()
        expect(retry).to_have_count(0,timeout=30000)
        tiles.wait()
        assert attempts == {"base":3,"labels":2}, attempts
        assert [targets["base"],200] in result["responses"]
        assert canvas.evaluate("node=>node.isConnected")
        assert tiles.requested-count == 1,(tiles.requested,count)
        result["checks"].append("Manual retry restored just the missing tile. Map and live aircraft retained.")
        page.screenshot(path=out/"restored.png")
        # Hold the next level of raster requests in the queue. Dispatch
        # beforeunload without leaving to reproduce a cancelled navigation.
        # A separate workspace check exercises an actual mid-load reload.
        page.evaluate("""() => {
          const fetch = window.fetch.bind(window);
          const probe = window.leaveProbe = {holding:true, started:0, aborted:0, recovered:0};
          window.fetch = (input, init) => {
            const url = input instanceof Request ? input.url : input;
            if (!url.includes("World_Dark_Gray_Base")) return fetch(input,init);
            if (probe.holding) {
              probe.started++;
              const signal = input instanceof Request ? input.signal : init.signal;
              return new Promise((resolve,reject) => {
                signal.addEventListener("abort",()=>{
                  probe.aborted++;
                  reject(new DOMException("Cancelled","AbortError"));
                },{once:true});
              });
            }
            return fetch(input,init).then(r=>{if(r.ok) probe.recovered++;return r;});
          };
        }""")
        by_button(page,"Zoom in").click()
        page.wait_for_function("leaveProbe.started>leaveProbe.aborted")
        page.wait_for_timeout(450)
        page.evaluate("""() => {
          leaveProbe.holding=false;
          window.dispatchEvent(new Event("beforeunload",{cancelable:true}));
        }""")
        page.wait_for_function("leaveProbe.recovered && leaveProbe.started===leaveProbe.aborted",timeout=15000)
        tiles.wait()
        assert canvas.evaluate("node=>node.isConnected")
        expect(retry).to_have_count(0)
        result["interrupted"] = page.evaluate("leaveProbe")
        result["checks"].append("Cancellation releases pending requests and restores real tiles on the same map.")
        page.screenshot(path=out/"cancelled.png")
        assert not result["errors"],result["errors"]
        for message in result["checks"]:
            print("PASS",message)
    except Exception:
        page.screenshot(path=out/"failure.png")
        raise
    finally:
        (out/"results.json").write_text(json.dumps(result,indent=2))
        b.close()
