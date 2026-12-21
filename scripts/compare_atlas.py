"""Compare two local production builds with identical API data.

Capture unmodified responses from a local preview. Replay is confined to
isolated Playwright pages. These numbers are not current provider checks.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import json
from pathlib import Path
from statistics import mean
import sys
from tempfile import TemporaryDirectory
import time
from urllib.parse import parse_qs, urlsplit
from urllib.request import urlopen

from playwright.sync_api import sync_playwright
from browser_suite import ROOT, server

sys.path.insert(0, str(ROOT/"tests"))
from browser_helpers import launch, new_page

ENDPOINTS = {
    "flights":"feed?kind=flights&lat=40.7&lon=-74", "iss":"feed?kind=iss",
    "earthquakes":"feed?kind=earthquakes", "events":"feed?kind=events",
    "london":"feed?kind=cameras&region=london", "california":"feed?kind=cameras&region=california",
    "news":"feed?kind=news", "markets":"markets",
}
GESTURES = [(1.5,-120,25,0), (5,120,-25,0), (8,0,-90,0), (10.5,0,0,550), (12.3,0,0,-550)]


def capture(origin, data):
    def retrieve(key):
        stamp = round(time.time()*1000)
        with urlopen(origin+"/api/"+ENDPOINTS[key],timeout=35) as response:
            raw = response.read(8_000_001)
        result = json.loads(raw)
        if len(raw)>8_000_000 or result.get("status") not in ("available","live") or not result.get("items"):
            raise ValueError("Unavailable or empty "+key)
        (data/f"{key}{step}.json").write_bytes(raw)
        return {"k":key, "s":step, "at":stamp}
    started = time.monotonic()
    records = []
    for step in range(5):
        if step:
            time.sleep(max(0,started+step*8-time.monotonic()))
        with ThreadPoolExecutor(max_workers=8) as pool:
            records.extend(pool.map(retrieve, ENDPOINTS if step==0 else ("flights","iss")))
    (data/"times.json").write_text(json.dumps(records))


def measure(p, origin, data, epoch):
    browser = launch(p)
    try:
        errors, calls = [], {}
        page = new_page(browser,1440,1000,"atlas",errors)
        # Set the age of the replayed observations consistently in both builds.
        page.add_init_script("""(() => {
            const Clock = Date, epoch = %d;
            window.Date = class extends Clock {
                constructor(...args) { super(...(args.length ? args : [window.Date.now()])); }
                static now() { return epoch+Math.floor(performance.now()); }
            };
            window.twTasks=[];
            new PerformanceObserver(list => {
                for (const e of list.getEntries()) twTasks.push([e.startTime,e.duration]);
            }).observe({type:"longtask",buffered:true});
        })()""" % epoch)

        def replay(route):
            url = urlsplit(route.request.url)
            query = parse_qs(url.query)
            key = (query.get("region") or query.get("kind") or [url.path.split("/")[-1]])[0]
            if key not in ENDPOINTS:
                errors.append("Unexpected API request for "+key)
                return route.abort()
            count = calls.get(key,0)
            index = min(4,count) if key in ("flights","iss") else 0
            calls[key] = count+1
            route.fulfill(content_type="application/json", path=data/f"{key}{index}.json")

        page.route("**/api/**",replay)
        cdp = page.context.new_cdp_session(page)
        cdp.send("Performance.enable")

        def collected_heap():
            cdp.send("HeapProfiler.collectGarbage")
            return next(item["value"] for item in cdp.send("Performance.getMetrics")["metrics"]
                        if item["name"]=="JSHeapUsedSize") / 1e6

        page.goto(origin, wait_until="domcontentloaded",timeout=60000)
        page.wait_for_function("Number(document.querySelector('.world-map')?.dataset.trackedAircraft)>0",timeout=45000)
        page.wait_for_timeout(6200)
        box = page.locator(".world-map canvas").first.bounding_box()
        x, y = box["x"]+box["width"]*.55, box["y"]+box["height"]*.45
        warm = collected_heap()
        page.evaluate("""() => {
            const m=window.twPaired={start:performance.now(),ticks:[],heap:[],last:0,end:0};
            function frame(t) {
                if (m.last) m.ticks.push(t-m.last);
                m.last=t;
                if (!m.heap.length || t-m.heap.at(-1)[0]>480)
                    m.heap.push([t,performance.memory.usedJSHeapSize]);
                if (t-m.start<15000) requestAnimationFrame(frame);
                else {
                    m.end=t;
                    m.tasks=twTasks.filter(v=>v[0]>=m.start);
                }
            }
            requestAnimationFrame(frame);
        }""")
        start = time.monotonic()
        for offset,dx,dy,wheel in GESTURES:
            wait = start+offset-time.monotonic()
            if wait > 0:
                page.wait_for_timeout(wait*1000)
            page.mouse.move(x,y)
            if wheel:
                page.mouse.wheel(0,wheel)
            else:
                page.mouse.down()
                for step in range(1,13):
                    page.mouse.move(x+dx*step/12,y+dy*step/12)
                    page.wait_for_timeout(16)
                page.mouse.up()
        page.wait_for_function("twPaired.end>0")
        phase = page.evaluate("twPaired")
        assert not page.locator(".observation-card").count(), "Pan selected a marker"
        collected_heap()
        page.wait_for_timeout(1800)
        settled = collected_heap()
        assert not errors, errors
        assert set(calls)==set(ENDPOINTS),calls
        return {"origin":origin,"map":box,"apiCalls":calls,"measurements":{
            "rafPerSecond":1000/mean(phase["ticks"]), "longTasks":len(phase["tasks"]),
            "longTaskMs":sum(d[1] for d in phase["tasks"]), "warmHeapMB":warm,
            "sampledPeakMB":max(d[1] for d in phase["heap"])/1e6, "settledHeapMB":settled,
        }}
    finally:
        browser.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--baseline", type=server, required=True)
    parser.add_argument("--current", type=server, default="http://127.0.0.1:4173")
    parser.add_argument("--capture", type=Path, help="Existing local capture folder for a repeated benchmark")
    parser.add_argument("--out", type=Path, default=Path("playwright-results/atlas-comparison.json"))
    args = parser.parse_args()
    if args.baseline == args.current:
        parser.error("Use two separate local builds")
    with TemporaryDirectory() as folder:
        data = args.capture or Path(folder)
        if not args.capture:
            capture(args.current, data)
        epoch = min(r["at"] for r in json.loads((data/"times.json").read_text()))
        reports = len(json.loads((data/"flights0.json").read_text())["items"])
        result = {"measuredAt":datetime.now(timezone.utc).isoformat(),
                  "mode":"Local API replay. Map tiles use the network.",
                  "captureAt":datetime.fromtimestamp(epoch/1000,timezone.utc).isoformat(),
                  "initialFlights":reports,"runs":[],"mean":{}}
        with sync_playwright() as p:
            for origin in (args.baseline,args.current,args.current,args.baseline):
                row = measure(p, origin, data, epoch)
                result["runs"].append(row)
                print(origin, row["measurements"],flush=True)
        for label,origin in (("baseline",args.baseline),("current",args.current)):
            values = [r["measurements"] for r in result["runs"] if r["origin"]==origin]
            result["mean"][label] = {key:round(mean(v[key] for v in values),2) for key in values[0]}
        args.out.parent.mkdir(exist_ok=True,parents=True)
        args.out.write_text(json.dumps(result,indent=2)+"\n")
        print(result["mean"])

if __name__=="__main__":
    main()
