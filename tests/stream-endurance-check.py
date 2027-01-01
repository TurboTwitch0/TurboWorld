"""Opt-in duration check of one public HLS camera on a local production preview.

Use a single low-bandwidth Caltrans stream by default. A fallback image,
clock alone or a live manifest cannot pass this check. The browser fetches
actual media, map tiles, local assets and the California catalogue if needed.
Published examples include vegvesen-0329007_1, iowa-bntv01, sdot-0261, ingv-etna and ismar-west.
"""
import argparse
from datetime import datetime, timezone
import json
import os
import re
import time
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from browser_helpers import BASE, OUTPUT, by_button, extension, launch, new_page

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--minutes", type=int, default=10)
parser.add_argument("--camera", default="caltrans-3-209")
parser.add_argument("--globe", action="store_true",
    help="Open the full-size player from the globe deep link instead of a wall tile")
parser.add_argument("--native", action="store_true",
    help="Require a native HLS decoder and disable MediaSource in this test tab")
args = parser.parse_args()
engine = os.getenv("TW_ENGINE","chromium")
if not 1 <= args.minutes <= 120 or urlsplit(BASE).hostname not in ("localhost","127.0.0.1","terminal.local"):
    parser.error("Choose 1–120 minutes on a local preview")
if not re.fullmatch(r"caltrans-[0-9]+-[0-9]+|live-wlng-studio|vegvesen-[0-9]+_[0-9]+|"
                    r"iowa-[a-z0-9]+|sdot-[0-9]{4}|ingv-(?:etna|eolie)|mdsha-[a-f0-9]{32}|"
                    r"ismar-(?:underwater|south|west|riva)",
                    args.camera):
    parser.error("Use a published Caltrans, Statens vegvesen, Iowa DOT, SDOT, MDOT SHA, INGV, CNR-ISMAR or WLNG studio ID")
out = OUTPUT/("stream-endurance-"+engine)
out.mkdir(parents=True,exist_ok=True)
report = {"camera":args.camera, "minutes":args.minutes, "started":datetime.now(timezone.utc).isoformat(),
          "nativeOnly":args.native, "globe":args.globe, "hlsChunks":0,
          "engine":engine, "errors":[], "samples":[], "responses":{}, "transitions":[], "interruptions":[]}

start = """(id => {
  localStorage.setItem("turboworld.wallIds", JSON.stringify([id]));
  localStorage.setItem("turboworld.wallLayout", '"grid"');
  const fetch = window.fetch;
  window.fetch = function(input, options) {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    if (url.origin===location.origin && url.pathname.startsWith('/api/') &&
        !(id.startsWith('caltrans-') && url.searchParams.get('region')==='california' &&
          url.searchParams.get('kind')==='cameras'))
      return Promise.resolve(Response.json({status:"unavailable",items:[],source:"Other feeds disabled for test",
        updatedAt:new Date().toISOString()}));
    return fetch.apply(this,arguments);
  };
  window.mediaChanges=[];
  // WPE/GStreamer can reset the cumulative quality counters mid-stream
  // without a load, pause or seek. Independently count real compositor
  // callbacks on this element. A clock or manifest alone cannot pass.
  const presented = new WeakMap();
  window.frameCheck = v => presented.get(v);
  document.addEventListener("playing", event => {
    const v = event.target;
    if (!(v instanceof HTMLVideoElement) || presented.has(v) ||
        typeof v.requestVideoFrameCallback !== "function") return;
    const state = { count:0, distinct:0, longestGapMs:0, gapsOver5s:0, qualityResets:0 };
    presented.set(v,state);
    let previousTime, previousFrames, previousTotal;
    const count = (now, meta) => {
      if (!v.isConnected) return;
      if (previousTime !== undefined) {
        const delay = Math.round(now - previousTime);
        state.longestGapMs = Math.max(state.longestGapMs, delay);
        if (delay > 5000) state.gapsOver5s++;
      }
      if (meta.presentedFrames !== previousFrames) state.distinct++;
      const total = v.getVideoPlaybackQuality?.().totalVideoFrames;
      if (total < previousTotal) state.qualityResets++;
      previousFrames = meta.presentedFrames;
      previousTotal = total;
      previousTime = now;
      state.count++;
      state.mediaTime = meta.mediaTime;
      state.last = now;
      v.requestVideoFrameCallback(count);
    };
    v.requestVideoFrameCallback(count);
  },true);
  for(const event of ["loadstart","playing","waiting","stalled","error","pause","ended"]) {
    document.addEventListener(event,e=>{
      if (e.target instanceof HTMLVideoElement)
        mediaChanges.push([event,Math.round(performance.now()/100)/10]);
    },true);
  }
})(%s)""" % json.dumps(args.camera)

probe = """el => {
  const v=el.querySelector("video"), q=v?.getVideoPlaybackQuality?.();
  // A few decoders expose unsupported or resetting statistics as -1, or
  // briefly report more drops than total frames during a quality switch.
  // A negative difference is truthy in Python. Keep the raw counters in
  // the report but never accept that sample as proof of decoded video.
  const valid = Number.isInteger(q?.totalVideoFrames) && q.totalVideoFrames >= 0 &&
      Number.isInteger(q.droppedVideoFrames) && q.droppedVideoFrames >= 0 &&
      q.droppedVideoFrames <= q.totalVideoFrames;
  const frames = v && window.frameCheck(v);
  const span=r=>r?.length ? r.end(r.length-1)-r.start(0) : 0;
  return {label:el.querySelector('[role=status]')?.textContent,
    playing:!!v && !v.paused && !v.seeking && v.readyState>=2, t:v?.currentTime,
    width:v?.videoWidth, height:v?.videoHeight, total:q?.totalVideoFrames,
    displayed:valid ? q.totalVideoFrames-q.droppedVideoFrames : null,
    dropped:q?.droppedVideoFrames, bufferSeconds:Math.round(span(v?.buffered)*10)/10,
    ready:v?.readyState, ahead:v?.buffered?.length
      ? Math.round(10*(v.buffered.end(v.buffered.length-1)-v.currentTime))/10 : 0,
    at:Math.round(performance.now()/100)/10,
    compositor: frames && {...frames, ageMs:Number.isFinite(frames.last) ? Math.round(performance.now()-frames.last) : null},
    transport:!v?.currentSrc ? null : v.currentSrc.startsWith("blob:") ? "MediaSource" : "native"};
}"""


def response(r):
    # Keep the status, timing and resource type without saving URLs or tokens.
    url = urlsplit(r.url)
    origin = url.hostname
    if re.search(r"/assets/hls-[\w-]+\.js$",url.path):
        report["hlsChunks"] += 1
    if origin and (origin.endswith(".dot.ca.gov") or origin.endswith(".serverroom.net") or
                   origin in {"kamera.vegvesen.no", "61e0c5d388c2e.streamlock.net", "garr.tv",
                              "strmr3.sha.maryland.gov", "strmr5.sha.maryland.gov", "strmr10.sha.maryland.gov",
                              "video.iowadot.gov", "atmsqf.iowadot.gov"}):
        key = f"{origin} {r.status}"
        stats = report["responses"]
        stats[key] = stats.get(key,0)+1
        if r.status >= 400:
            kind = ("manifest" if url.path.endswith(".m3u8") else
                    "segment" if url.path.endswith((".ts",".m4s",".mp4")) else r.request.resource_type)
            report["interruptions"].append({"at":round(time.monotonic()-opened,1),
                                             "kind":kind,"status":r.status})


def check(page):
    global opened
    cdp = page.context.new_cdp_session(page) if engine=="chromium" else None
    if args.native:
        page.add_init_script("delete window.MediaSource; delete window.ManagedMediaSource;")
    page.add_init_script(start)
    opened = time.monotonic()
    page.on("response", response)
    page.goto(BASE + ("/?camera=" + args.camera if args.globe else ""),wait_until="domcontentloaded")
    if args.native:
        assert page.evaluate("""() => {
          const v=document.createElement('video');
          return !('MediaSource' in window || 'ManagedMediaSource' in window) &&
            !!(v.canPlayType('application/vnd.apple.mpegurl') || v.canPlayType('application/x-mpegURL'));
        }"""), "Native HLS unavailable"
    if args.globe:
        dialog = page
        tile = page.locator(".tw-camera-player")
    else:
        dialog = extension(page,"Camera wall")
        tile = dialog.locator(".tw-camera-player")
    expect(tile).to_have_attribute("data-camera-id", args.camera, timeout=55000)
    if args.camera.startswith("ismar-"):
        expect(tile).to_contain_text("CNR-ISMAR")
        expect(tile.get_by_role("link", name="CC BY 4.0")).to_have_attribute(
            "href", "https://creativecommons.org/licenses/by/4.0/")
    # Saved road cameras with unverified playback default to stills. Select
    # video explicitly as a user would, without changing the saved wall.
    if args.camera.startswith(("caltrans-", "iowa-")) and by_button(tile,"Try video stream").count():
        by_button(tile,"Try video stream").click()
    if not args.globe:
        by_button(dialog,"Fit grid").click()
    expect(tile.locator("[role=status]")).to_have_text("Live HLS",timeout=60000)
    assert page.locator("video").count()==1
    # The decoder's frame count can advance before the first compositor
    # callback. Start the full observation period only after distinct
    # pictures have been presented, including on a busy rendering host.
    page.wait_for_function("""() => {
      const v = document.querySelector("video");
      if (!v) return false;
      if (typeof v.requestVideoFrameCallback !== "function") return true;
      const f = window.frameCheck(v);
      return f?.distinct >= 2 && Number.isFinite(f.mediaTime) &&
        Number.isFinite(f.last) && performance.now() - f.last < 5000;
    }""", timeout=10_000)
    t0 = time.monotonic()
    for i in range(args.minutes*2+1):
        page.wait_for_timeout(max(1,(t0+30*i-time.monotonic())*1000))
        row = tile.evaluate(probe)
        row["seconds"] = round(time.monotonic()-t0,1)
        if cdp:
            cdp.send("HeapProfiler.collectGarbage")
            row.update(heapMiB=round(cdp.send("Runtime.getHeapUsage")["usedSize"]/1048576,1),
                       **cdp.send("Memory.getDOMCounters"))
        report["samples"].append(row)
        report["transitions"] = page.evaluate("mediaChanges")
        save()
        print(row["seconds"],row["label"],row.get("displayed"),"frames,",row["bufferSeconds"],"s buffered",flush=True)
        if i in (0,args.minutes*2):
            page.screenshot(path=out/f"sample-{i}.png",scale="css")
    if not args.globe:
        by_button(dialog,"Edit wall").click()
    if args.camera.startswith("caltrans-") and tile.locator("video").count():
        by_button(tile,"Use snapshot instead").click()
        expect(tile.locator(".tw-camera-source-switch")).to_contain_text("Snapshot selected")
        expect(tile.locator("[role=status]")).to_have_text("Snapshot",timeout=30000)
        expect(tile).not_to_contain_text("Video unavailable")
    by_button(dialog, "Close 3D camera" if args.globe else "Close extensions").click()
    expect(page.locator("video")).to_have_count(0)
    report["requestsAtClose"] = sum(report["responses"].values())
    page.wait_for_timeout(8000)
    assert sum(report["responses"].values())==report["requestsAtClose"], "Requests persisted after close"
    assert not report["errors"], report["errors"]
    if args.native:
        assert report["hlsChunks"] == 0, "HLS.js loaded during native playback"
        assert all(row["transport"] == "native" for row in report["samples"])
        if args.camera.startswith(("ingv-","ismar-")) and engine == "webkit" and page.evaluate("navigator.platform.startsWith('Linux')"):
            expected = (1280, 720) if args.globe else (640, 360)
            assert all((row["width"], row["height"]) == expected for row in report["samples"])
    for row in report["samples"]:
        assert row["label"]=="Live HLS" and row["playing"] and row.get("width") and row.get("height"), row
        assert (row.get("displayed") or 0) > 0, row
        if frame := row.get("compositor"):
            assert frame["distinct"] >= 2 and frame.get("mediaTime") is not None, row
            assert frame.get("ageMs") is not None and frame["ageMs"] < 5000, row
    for first,last in zip(report["samples"],report["samples"][1:]):
        assert last["t"]>first["t"], (first,last)
        a,b = first.get("compositor"),last.get("compositor")
        if a or b:
            assert a and b and b["count"]>a["count"] and b["distinct"]>a["distinct"], (first,last)
            assert b["mediaTime"]>a["mediaTime"] and b["ageMs"]<5000, (first,last)
        if last["displayed"]<=first["displayed"]:
            assert a and b and b["qualityResets"]>a["qualityResets"], (first,last)
            print("Quality counter reset independently confirmed by the compositor", b["count"]-a["count"], "frames")
    # Even a long freeze can fit entirely between two successful samples.
    # Keep stalls visible in the verdict as well as the diagnostic JSON.
    observed = [row["compositor"] for row in report["samples"] if row.get("compositor")]
    if observed:
        longest = max(frame["longestGapMs"] for frame in observed)
        print("Longest interval between video frames", longest, "ms")
        assert longest <= 5000, f"No new frame for {longest} ms"
    print("PASS displayed frames and clock advanced in every sample, no media requests after close")


def save():
    (out/"report.json").write_text(json.dumps(report,indent=2,allow_nan=False))


with sync_playwright() as pw:
    browser = launch(pw, engine)
    try:
        page = new_page(browser,960,680,"3d" if args.globe else "atlas",report["errors"])
        check(page)
    finally:
        save()
        browser.close()
