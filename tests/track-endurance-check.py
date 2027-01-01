"""Keep a real aircraft selected across many full scans. Use a local production preview."""
import argparse
import base64
from datetime import datetime, timezone
import json
import math
import re
import time
from urllib.parse import urlsplit
import zlib

from playwright.sync_api import expect, sync_playwright
from browser_helpers import BASE, OUTPUT, launch, new_page, by_button


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--minutes", type=int, default=25)
parser.add_argument("--westbound", action="store_true",
                    help="Choose a westbound high-altitude report for longer overland coverage checks")
args = parser.parse_args()
minutes = args.minutes
if minutes < 2 or minutes > 180 or urlsplit(BASE).hostname not in ("localhost","127.0.0.1","terminal.local"):
    parser.error("Use a local TurboWorld preview and a duration of 2 to 180 minutes")
out = OUTPUT / "track-endurance"
out.mkdir(parents=True,exist_ok=True)
result = {"started":datetime.now(timezone.utc).isoformat(),"minutes":minutes,"samples":[],"errors":[]}

# Observe an unmodified fetch response. Keep only the chosen flight after
# selection. No fixture, generated report, app clock change or request retry.
probe = """(() => {
  const p=window.probe={points:[], areas:[], scans:0, created:0, stopped:0, writes:0, longestWriteMs:0,
                        writeMs:[], postMs:[], blockMs:[], sendWorkMs:[]};
  const fetch=window.fetch;
  window.fetch=async function(input,options){
    const response=await fetch.apply(this,arguments);
    const url=new URL(input instanceof Request ? input.url : input,location.href);
    if(url.pathname==='/api/feed' && url.searchParams.get("kind")==='flights'){
      response.clone().json().then(data=>{
        p.scans++;
        if(data.status!=='live' || data.stale) return;
        if(!p.id) p.initial=data.items;
        const last=p.areas.at(-1);
        if (data.center && (!last || last.lat!==data.center.lat || last.lon!==data.center.lon))
          p.areas.push({lat:data.center.lat, lon:data.center.lon, scan:p.scans,
            confirmed:!p.id || data.items.some(item=>item.id===p.id)});
        for(const item of data.items)
          if(!p.id || item.id===p.id) p.points.push([item.id,item.time,item.lat,item.lon,Date.now()]);
      }).catch(()=>p.unreadable=true);
    }
    return response;
  };
  const set=Storage.prototype.setItem;
  Storage.prototype.setItem=function(key,value){
    const t=performance.now();
    set.call(this,key,value);
    if(key==="turboworld.history"){
      p.writes++;
      const elapsed=performance.now()-t;
      p.longestWriteMs=Math.max(p.longestWriteMs,elapsed);
      p.writeMs.push(elapsed);
    }
  };
  // Include main-thread JSON preparation in the per-part timing. On older
  // builds the worker received all 5,000 objects in a single structured clone.
  const stringify=JSON.stringify;
  let preparation;
  JSON.stringify=function(value){
    const reports=Array.isArray(value) && value[0]?.positionStatus==='observed';
    const started=reports ? performance.now() : 0;
    const text=stringify.apply(this,arguments);
    if(reports) preparation={started,text};
    return text;
  };
  window.Worker=class extends Worker {
    constructor(url,options){
      super(url,options);
      this.historyWorker=options?.name==="TurboWorld history";
      if(this.historyWorker){p.created++;this.sendMs=0;}
    }
    postMessage(...args){
      if(!this.historyWorker) return super.postMessage(...args);
      const t=performance.now();
      const chunk=typeof args[0]?.json==='string';
      const start=chunk && args[0].json===preparation?.text ? preparation.started : t;
      preparation=undefined;
      super.postMessage(...args);
      const end=performance.now();
      p.postMs.push(end-t);
      p.blockMs.push(end-start);
      this.sendMs+=end-start;
      if(!chunk || args[0].last) p.sendWorkMs.push(this.sendMs);
    }
    terminate(){ if(this.historyWorker)p.stopped++; super.terminate(); }
  };
})()"""


def choose(items):
    # Favour high-altitude flights near the centre of the initial New York
    # scan, before seeing how long any of them actually remain in range.
    ranked = []
    for item in items:
        info = item.get("details", {})
        height = info.get("altitude")
        if not isinstance(height, (float,int)) or height < 15000 or (info.get("speed") or 0) < 180:
            continue
        if not re.fullmatch("[A-Z]{3}[0-9]+", item["title"]):
            continue
        lat, lon = item["lat"]-40.7, item["lon"]+74
        track = info.get("track")
        if not isinstance(track, (float,int)):
            continue
        if args.westbound:
            # Prefer a straight, high westbound crossing. No destination,
            # route or future position is assumed by the check.
            if not 215 <= track <= 315 or height < 28000 or info["speed"] < 330:
                continue
            score = (abs(265-track)*4 + max(0,36000-height)/300
                     + abs(info.get("verticalRate") or 0)*.06 + abs(lon)*4)
            ranked.append((score,item))
            continue
        # Prefer aircraft heading into the region.
        angle = math.radians(track)
        north, east = lat*60, lon*45
        outward = north*math.cos(angle)+east*math.sin(angle)
        ranked.append((math.hypot(east,north) + outward*.75 + abs(info.get("verticalRate") or 0)*.05,item))
    assert ranked, "No suitable aircraft in this scan"
    return min(ranked, key=lambda pair:pair[0])[1]


def sample(page, cdp, start, last):
    if last:
        page.evaluate("window.dispatchEvent(new Event('tw-history-flush'))")
    info = page.evaluate("""() => {
      const {scans,created,stopped,writes,longestWriteMs,unreadable}=probe;
      return {scans,created,stopped,writes,longestWriteMs,unreadable,
        following:!!document.querySelector('.following-chip'),
        feed:document.querySelector('.source-button')?.innerText,
        state:document.querySelector('.flight-report-health strong')?.innerText};
    }""")
    info["elapsed"] = round(time.monotonic()-start,1)
    cdp.send("HeapProfiler.collectGarbage")
    info["heapMiB"] = round(cdp.send("Runtime.getHeapUsage")["usedSize"]/1048576,1)
    info.update(cdp.send("Memory.getDOMCounters"))
    stored = page.evaluate("localStorage.getItem('turboworld.history')")
    assert stored and not info.get("unreadable"), info
    data = json.loads(stored)
    raw_chars = len(stored.encode("utf-16-le")) // 2
    if isinstance(data,dict):
        # Decode independently from TurboWorld's fflate reader.
        raw = zlib.decompress(base64.b64decode(data["deflate"],validate=True))
        assert len(raw)==data["bytes"]
        raw_chars = len(raw.decode("utf-8").encode("utf-16-le")) // 2
        assert raw_chars > len(stored), "The compressed copy takes more storage than the original"
        data = json.loads(raw)
    assert 0 < len(data) <= 5000 and all(row["positionStatus"]=="observed" for row in data)
    fixes = [row for row in data if row["id"]==result["aircraft"]]
    received = page.evaluate("probe.points")
    result["areas"] = page.evaluate("probe.areas")
    seen = {tuple(row[:4]) for row in received}
    positions = {(row["id"],row["time"],row["lat"],row["lon"]) for row in fixes}
    assert positions <= seen, "Saved a position absent from the provider responses"
    assert 0 <= info["created"] - info["stopped"] <= (0 if last else 1)
    if last:
        for key in ("writeMs", "postMs", "blockMs", "sendWorkMs"):
            durations = sorted(page.evaluate("key => probe[key]", key))
            if durations:
                result[key] = {"n":len(durations), **{
                    name:round(durations[math.ceil(p*len(durations))-1],1)
                    for name,p in (("median",.5), ("p95",.95), ("max",1))}}
        # Skip the boundary minute and the in-flight poll. A real departure
        # from coverage must not create an invented continuation.
        now = page.evaluate("Date.now()")
        recent = {tuple(row[:4]) for row in received if 2000 <= now-row[4] <= 19*60000}
        assert recent <= positions, (len(recent - positions), "recent reports missing")
        # The earlier part of a long trip should not disappear when the
        # aircraft leaves the scan. This run starts with an empty archive.
        # If there is headroom, require the exact first provider fix, too.
        if minutes >= 25 and received:
            assert fixes, "The selected flight disappeared from history"
            first = min(row[4] for row in received)
            assert fixes[0]["observedAt"] - first <= 11*60000, "Lost the beginning of the trip"
            info["preservedStart"] = tuple(received[0][:4]) in positions
            if len(fixes) < 240:
                assert info["preservedStart"], "Lost the first observed fix despite spare history slots"
            info["earliestOffsetS"] = round((fixes[0]["observedAt"] - first)/1000,1)
    span = (fixes[-1]["observedAt"]-fixes[0]["observedAt"])/1000 if fixes else 0
    info.update(chars=len(stored.encode("utf-16-le"))//2,plainChars=raw_chars,rows=len(data),
                received=len(seen),stored=len(fixes),span=round(span,1))
    result["samples"].append(info)
    print(f"{info['elapsed']}s  {len(data)} rows  {len(fixes)} verified positions  "
          f"{info['heapMiB']} MiB  {info['stopped']}/{info['created']} workers released",flush=True)


def run(browser):
    page = new_page(browser,1280,860,"atlas",result["errors"])
    page.add_init_script(probe)
    page.goto(BASE,wait_until="domcontentloaded")
    page.wait_for_function("probe.initial?.length>10 && +document.querySelector('.world-map')?.dataset.trackedAircraft>0",
                           timeout=60000)
    items = page.evaluate("probe.initial")
    flight = choose(items)
    result.update(aircraft=flight["id"],callsign=flight["title"],source=flight["source"],
                  initialCount=len(items),westbound=args.westbound)
    page.evaluate("""id=>{probe.id=id;delete probe.initial;probe.points=probe.points.filter(row=>row[0]===id)}""",
                  flight["id"])
    page.get_by_label("Search this feed",exact=True).fill(flight["title"])
    page.locator(".flight-row").filter(has_text=flight["title"]).first.click()
    page.wait_for_function("JSON.parse(document.querySelector('.world-map').dataset.selectedAircraft||'null')?.id===probe.id")
    by_button(page,"Follow aircraft on the map").click()
    expect(by_button(page,"Stop following aircraft")).to_have_attribute("aria-pressed","true")
    print("Following", flight["title"], "from",len(items),"reports",flush=True)
    cdp = page.context.new_cdp_session(page)
    start = time.monotonic()
    for minute in range(1,minutes+1):
        page.wait_for_timeout(max(1,(start+60*minute-time.monotonic())*1000))
        sample(page,cdp,start,minute==minutes)
        if minute in (1,10,20,minutes) or minute%30==0:
            page.screenshot(path=out/f"minute-{minute}.png",scale="css")
        (out/"report.json").write_text(json.dumps(result,indent=2))
    samples = result["samples"]
    assert not result["errors"],result["errors"]
    assert max(s["stored"] for s in samples) > 2
    assert samples[-1]["heapMiB"] < samples[0]["heapMiB"] + 40


with sync_playwright() as pw:
    browser = launch(pw)
    try:
        run(browser)
    finally:
        (out/"report.json").write_text(json.dumps(result,indent=2))
        browser.close()
