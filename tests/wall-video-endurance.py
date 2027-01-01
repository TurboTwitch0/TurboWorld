"""Watch a real-time wall of local H.264 patterns across pause and network loss.

No camera, provider or live feed is contacted. Each four-second segment has
its sequence number painted across the top row as 16 black/white squares.
Read the decoded picture, since media clocks can reset on a reconnect.
"""
import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import time
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from browser_helpers import BASE, OUTPUT, by_button, extension, launch, new_page


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--minutes", type=int, default=6)
parser.add_argument("--tiles", type=int, default=4)
parser.add_argument("--segments", type=int, choices=(3,6), default=6,
                    help="Use 3 to reproduce a short camera playlist")
parser.add_argument("--engine", choices=("chromium","webkit"), default="chromium")
args = parser.parse_args()
if urlsplit(BASE).hostname not in ("127.0.0.1", "localhost", "terminal.local"):
    parser.error("Use a local preview")
if not 4 <= args.minutes <= 720 or not 1 <= args.tiles <= 16:
    parser.error("Use 4 to 720 minutes and 1 to 16 tiles")
out = OUTPUT / ("wall-pattern-" + args.engine)
out.mkdir(exist_ok=True, parents=True)
report = {**vars(args), "started":datetime.now(timezone.utc).isoformat(),
          "source":"Local 6 fps test cards", "samples":[], "errors":[], "interruptions":[]}
requests = [dict(master=0, index=0, segments=0) for _ in range(args.tiles)]
headers = {"Access-Control-Allow-Origin":"*", "Cache-Control":"no-store"}
origin = None


def make_cards(directory):
    filters = ["drawbox=x=0:y=0:w=160:h=8:c=black:t=fill"]
    for bit in range(16):
        filters.append(f"drawbox=x={bit*10}:y=0:w=10:h=8:c=white:t=fill:"
                       f"enable='mod(floor(t/{4 << bit}),2)'")
    subprocess.run(["ffmpeg", "-v","error","-f","lavfi","-i","testsrc2=size=160x90:rate=6",
                    "-vf",",".join(filters),"-t",str(60*args.minutes + 180),"-an","-pix_fmt","yuv420p",
                    "-c:v","libx264","-threads","1","-preset","ultrafast","-g","24","-sc_threshold","0",
                    "-f","hls","-hls_time","4","-hls_list_size","0","-hls_segment_filename","s%d.ts",
                    "live.m3u8"],cwd=directory,check=True)


def serve(route):
    global origin
    url = urlsplit(route.request.url)
    if url.scheme in ("blob","data"):
        return route.continue_()
    if url.netloc == urlsplit(BASE).netloc and not url.path.startswith("/api/"):
        return route.continue_()
    if url.hostname != "pattern.invalid":
        return route.abort()
    if origin is None:
        origin = time.monotonic()
    _, source, name = url.path.split("/")
    record = requests[int(source)]
    if name == "master.m3u8":
        record["master"] += 1
        body = "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=500000,RESOLUTION=160x90\nlive.m3u8\n"
    elif name == "live.m3u8":
        record["index"] += 1
        first = int((time.monotonic() - origin)//4)
        record.setdefault("firstListed",first)
        body = f"#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:4\n#EXT-X-MEDIA-SEQUENCE:{first}\n"
        body += "".join(f"#EXTINF:4.000,\ns{i}.ts\n" for i in range(first,first+args.segments))
    else:
        assert name.startswith("s") and name.endswith(".ts") and name[1:-3].isdigit()
        record.setdefault("firstRequested",int(name[1:-3]))
        record["segments"] += 1
        return route.fulfill(body=(folder / name).read_bytes(), headers=headers, content_type="video/mp2t")
    return route.fulfill(body=body, headers=headers, content_type="application/vnd.apple.mpegurl")


setup = """(tiles => {
  const feeds = Array.from({length:tiles}, (_,i) => {
    const url = "https://pattern.invalid/"+i+"/master.m3u8";
    return {id:"camera-custom-pattern-"+i,kind:"cameras",source:"Your camera",lat:0,lon:i*.1,
      title:"Lab pattern "+(i+1),description:"Generated locally",url,details:{mode:"video",mediaType:"hls",streamUrl:url}};
  });
  localStorage.setItem('turboworld.cameras',JSON.stringify(feeds));
  localStorage.setItem('turboworld.wallIds',JSON.stringify(feeds.map(x=>x.id)));
  localStorage.setItem('turboworld.wallLayout','"grid"');
  const canvas = document.createElement("canvas");
  canvas.width=160; canvas.height=90;
  const ctx=canvas.getContext("2d",{willReadFrequently:true});
  const counters = new WeakMap();
  // A delayed main thread and a decoder stall can both age a callback.
  // Record each independently without changing the freshness requirement.
  let pulse=performance.now(), longestTick=0;
  setInterval(()=>{
    const now=performance.now();
    longestTick=Math.max(longestTick,now-pulse);
    pulse=now;
  },500);
  document.addEventListener("timeupdate",event=>{
    const trace=counters.get(event.target);
    if (trace) trace.update=performance.now();
  },true);
  document.addEventListener("playing", e => {
    const v=e.target;
    if (!(v instanceof HTMLVideoElement) || counters.has(v)) return;
    const trace={frames:0,last:performance.now(),maxGap:0,sampleGap:0};
    counters.set(v,trace);
    const frame=(now,metadata)=>{
      if (!v.isConnected) return;
      if (trace.time!==metadata.mediaTime) {
        trace.frames++;
        const gap=Math.round(now-trace.last);
        trace.maxGap=Math.max(trace.maxGap,gap);
        trace.sampleGap=Math.max(trace.sampleGap,gap);
        trace.last=now;
        trace.time=metadata.mediaTime;
        trace.presented=metadata.presentedFrames;
        trace.late=Math.round(performance.now()-now);
      }
      v.requestVideoFrameCallback(frame);
    };
    v.requestVideoFrameCallback(frame);
  },true);
  // Wait for real display callbacks without copying every tile twice per
  // animation frame. The first sample still checks every decoded picture.
  window.wallReady=n=>{
    const videos=document.querySelectorAll(".tw-camera-tile video");
    return videos.length===n && Array.from(videos).every(v=>
      counters.get(v)?.frames>10 &&
      v.closest(".tw-camera-tile").querySelector(".tw-tile-caption span")?.textContent==="Live");
  };
  // Record age both before and after the synchronous pixel reads. This
  // helps diagnose a slow renderer without relaxing the post-read limit.
  function tickInterval(start) {
    const elapsed=Math.round(Math.max(longestTick,start-pulse));
    longestTick=0;
    return elapsed;
  }
  window.readWall=(start=performance.now(),tickMs=tickInterval(start))=>Array.from(document.querySelectorAll(".tw-camera-tile video"),v=>{
    const badge=v.closest(".tw-camera-tile").querySelector(".tw-tile-caption span");
    const trace=counters.get(v), ranges=v.buffered;
    let buffered=0, segment=-1;
    for (let r=0;r<ranges.length;r++) buffered+=ranges.end(r)-ranges.start(r);
    const begin=performance.now();
    if (v.readyState>=2 && v.videoWidth) {
      // A no-op draw must never inherit the last card from another tile.
      // Distinguish unreadable video from an actual old sequence number.
      ctx.clearRect(0,0,160,90);
      // Hold the decoded surface while the compositor advances. WebKit can
      // ignore a VideoFrame source crop, so sample the full 160 × 90 card.
      const frame=typeof VideoFrame==="function" ? new VideoFrame(v) : null;
      try { ctx.drawImage(frame ?? v,0,0,160,90); }
      finally { frame?.close(); }
      const row=ctx.getImageData(0,4,160,1).data;
      segment=0;
      for (let i=0;i<16;i++) {
        const sample=4*(i*10+5);
        if (!row[sample+3]) { segment=-1; break; }
        if (row[sample]>127) segment |= 1<<i;
      }
    }
    const quality=v.getVideoPlaybackQuality?.();
    const sampleGap=trace?.sampleGap;
    if (trace) trace.sampleGap=0;
    return {state:badge?.textContent,frames:trace?.frames,paused:v.paused,segment,
      age:trace?Math.round(performance.now()-trace.last):-1,maxGap:trace?.maxGap,sampleGap,
      ageAtStart:trace?Math.round(start-trace.last):-1,readMs:Math.round(performance.now()-start),
      tileReadMs:Math.round(performance.now()-begin),mediaTime:trace?.time,
      tickMs,updateAge:trace?.update?Math.round(start-trace.update):-1,
      callbackDelay:trace?.late,presented:trace?.presented,
      total:quality?.totalVideoFrames,dropped:quality?.droppedVideoFrames,
      readyState:v.readyState,seeking:v.seeking,
      playhead:Math.round(10*v.currentTime)/10,buffered:Math.round(buffered)};
  });
})(%d);""" % args.tiles


def run(browser):
    page = new_page(browser,1152,734,"atlas",report["errors"],touch=False)
    page.add_init_script(setup)
    page.route("**/*",serve)
    page.goto(BASE,wait_until="domcontentloaded")
    dialog = extension(page,"Camera wall")
    expect(dialog.locator("video")).to_have_count(args.tiles,timeout=45000)
    dialog.locator("button").filter(has_text="Fit grid").first.click()
    page.wait_for_function("n=>wallReady(n)", arg=args.tiles, timeout=85000)
    if args.segments==3:
        assert all(r["firstRequested"]==r["firstListed"]+1 for r in requests), requests
    cdp = page.context.new_cdp_session(page) if args.engine=="chromium" else None
    video = dialog.locator("video").first
    length = 60*args.minutes
    pause, disconnect = length//4, length//2
    reconnect, resume = disconnect+30, 2*length//3
    moments = {0,pause,disconnect,reconnect,resume,length}
    interval = 10 if length<=1800 else 60
    start = time.monotonic()
    for t in sorted(set(range(0,length,interval)) | moments | {pause+15,resume+10}):
        page.wait_for_timeout(max(1,1000*(start+t-time.monotonic())))
        if t == pause:
            video.evaluate("v=>v.pause()")
        if t == disconnect:
            page.context.set_offline(True)
        if t == reconnect:
            page.context.set_offline(False)
        if t == resume:
            video.evaluate("v=>v.play()")
        phase = "offline" if disconnect<=t<reconnect else "held" if pause<=t<resume else "playing"
        if t in moments:
            page.wait_for_timeout(1000)
            page.screenshot(path=out/f"{t}-{phase}.png", scale="css")
        now = time.monotonic()
        first = int((now-origin)//4)
        players = page.evaluate("readWall()")
        sample = {"probeMs":round(1000*(time.monotonic()-now)), "time":round(now-start,1), "phase":phase, "firstSegment":first,
                  "players":players, "requests":[r.copy() for r in requests]}
        if cdp:
            if t%300==0:
                cdp.send("HeapProfiler.collectGarbage")
            sample.update(cdp.send("Memory.getDOMCounters"))
            sample["heapMiB"] = round(cdp.send("Runtime.getHeapUsage")["usedSize"]/1048576,2)
        report["samples"].append(sample)
        print(sample["time"],phase,[v["state"] for v in players],[v["segment"] for v in players],
              "window",first,first+args.segments-1,"heap",sample.get("heapMiB"),flush=True)
        assert len(players)==args.tiles
        for i,v in enumerate(players):
            if i==0 and pause<=t<resume:
                if not v["paused"]:
                    report["interruptions"].append([t,i,"manual pause lost"])
                if t==pause+15:
                    held = requests[0].copy()
                if t==reconnect and held!=requests[0]:
                    report["interruptions"].append([t,i,"paused playlist still loading"])
            elif phase!="offline" and t not in (reconnect,resume) and (
                v["state"]!="Live" or v["age"] not in range(3500) or v["paused"]
            ):
                report["interruptions"].append([t,i,"no recent picture"])
            # Allow for a segment rollover between request and sample.
            if v["state"]=="Live" and not first-1 <= v["segment"] <= first+args.segments:
                issue = "missing live pixels" if v["segment"] < 0 else "stale live picture"
                report["interruptions"].append([t,i,issue,v["segment"],first])
            if v["buffered"]>60:
                report["interruptions"].append([t,i,"buffer growth"])
        if t%300==0:
            (out/"report.json").write_text(json.dumps(report,indent=1))
    dialog.locator("button").filter(has_text="Edit wall").first.click()
    by_button(dialog,"Close extensions").click()
    expect(page.locator(".tw-camera-tile video")).to_have_count(0)
    page.wait_for_timeout(1500)
    before = [r.copy() for r in requests]
    page.wait_for_timeout(8500)
    report["closedRequests"] = [before,requests]
    assert before==requests, "Playback traffic continued after closing the wall"
    assert not report["errors"],report["errors"]
    assert not report["interruptions"],report["interruptions"][:5]
    print("PASS simultaneous decoded cards, offline, pause, live window and close")


with TemporaryDirectory() as tmp, sync_playwright() as pw:
    folder = Path(tmp)
    make_cards(folder)
    browser = launch(pw,args.engine)
    try:
        run(browser)
    finally:
        (out/"report.json").write_text(json.dumps(report,indent=1))
        browser.close()
