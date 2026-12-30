"""Exercise recording with a local HD test card and a real Chromium encoder.

The second clip deliberately stops producing frames before the download.
Canvas mode also delays compositor callbacks while real frames keep playing.
Run with TW_CANVAS_RECORD=1 to exercise the video-only fallback instead
of the browser's original audio and video tracks.
"""
import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from browser_helpers import (BASE, OUTPUT, assert_recording_compatible, assert_video_advances,
                             by_button, extension, launch, new_page)

out = OUTPUT / "recording-pressure"
out.mkdir(exist_ok=True, parents=True)
report = {"errors":[], "clips":{}}
canvas = os.getenv("TW_CANVAS_RECORD") == "1"
name = "Local HD test card"
setup = """(() => {
  const url="https://pressure.invalid/card.m3u8";
  const camera={id:"camera-custom-card",kind:"cameras",lat:0,lon:0,url,
    title:"Local HD test card",source:"Your camera",description:"Generated locally",
    details:{mode:"video",mediaType:"hls",streamUrl:url}};
  localStorage.setItem("turboworld.cameras",JSON.stringify([camera]));
  localStorage.setItem("turboworld.wallIds",JSON.stringify([camera.id]));
  localStorage.setItem("turboworld.wallLayout",'"grid"');
  Object.defineProperty(navigator,"hardwareConcurrency",{value:2});
  const methods=MediaRecorder.prototype;
  for (const key of ["start","pause","stop"]) {
    const original=methods[key];
    methods[key]=function(...args) {
      if (key==="start") {
        window.rec=this;
        window.clock={};
      }
      clock[key]=performance.now();
      return original.apply(this,args);
    };
  }
})();"""


def serve(route):
    u = urlsplit(route.request.url)
    if u.scheme in ("blob","data") or (u.netloc==urlsplit(BASE).netloc and not u.path.startswith("/api/")):
        return route.continue_()
    if u.hostname!="pressure.invalid":
        return route.abort()
    file = Path(u.path).name
    manifest = file=="card.m3u8"
    assert manifest or (file.startswith("s") and file.endswith(".ts") and file[1:-3].isdigit())
    return route.fulfill(body=(folder/file).read_bytes(),headers={"Access-Control-Allow-Origin":"*"},
                         content_type="application/vnd.apple.mpegurl" if manifest else "video/mp2t")


def check(tile, label, interrupted=False):
    video = tile.locator("video")
    start = by_button(tile,"Start recording "+name)
    assert_video_advances(video, timeout=45000)
    if canvas and not interrupted:
        expect(tile).to_contain_text("without sound")
    start.click()
    stop = by_button(tile,"Stop recording "+name+" and download")
    expect(stop).to_be_visible()
    if canvas:
        assert page.evaluate("rec.stream.getAudioTracks().length") == 0
    else:
        page.wait_for_function("()=>rec.stream.getVideoTracks()[0].getSettings().frameRate<=20")
    assert_video_advances(video, min_frames=45)
    if canvas and label == "slow-compositor":
        copies = page.evaluate("() => { window.holdFrames = true; return clock.copies; }")
        displayed = """v => {
          const q = v.getVideoPlaybackQuality();
          return q.totalVideoFrames - q.droppedVideoFrames;
        }"""
        initial_frames = video.evaluate(displayed)
        page.wait_for_timeout(2900)
        assert video.evaluate(displayed) > initial_frames
        assert page.evaluate("clock.copies") > copies
        assert page.evaluate("heldCallbacks > 0")
    else:
        page.wait_for_timeout(1800)
    if interrupted:
        # A device which ends capture unexpectedly must not be reported as
        # a full download. Pause the actual encoder, leaving the app alone.
        page.evaluate("rec.pause()")
        page.wait_for_timeout(3400)
    with page.expect_download(timeout=25000) as event:
        if interrupted:
            page.evaluate("rec.stop()")
        else:
            stop.click()
    path = out / (label+".webm")
    event.value.save_as(path)
    info = assert_recording_compatible(path, label)
    assert info and len(info["videoPts"])>15
    if canvas:
        assert info["audio"] is None and not info["audioPts"]
    else:
        assert info["audioPts"]
    assert (info["video"]["width"],info["video"]["height"])==(1280,720)
    clock = page.evaluate("clock")
    # A video-only canvas stops drawing at the user's click and lets
    # already copied pictures reach the encoder. Direct tracks must pause.
    ended = clock["clicked"] if canvas and not interrupted else clock["pause"]
    elapsed = (ended-clock["start"])/1000
    preparation = (clock["stop"]-ended)/1000
    last = info["videoDuration"]
    report["clips"][label] = {"elapsed":elapsed, "preparation":preparation, "video":last,
                              "frames":len(info["videoPts"]), "audio":len(info["audioPts"])}
    assert elapsed*.75<=last<=elapsed+.25, report["clips"]
    if interrupted:
        message = "Partial clip downloaded. The video covers"
        alert = tile.get_by_role("alert")
        expect(alert).to_be_in_viewport(ratio=0.99)
        seconds = float(alert.inner_text().split("covers ")[1].split(" ")[0])
        assert abs(seconds-info["duration"])<.06
    else:
        assert 0<preparation<4.5
        if canvas:
            assert "pause" not in clock, clock
            assert clock["copies"] > 0 and clock["afterStop"] == 0, clock
            assert elapsed-.75 <= last, report["clips"]
        message = "Clip downloaded."
    expect(tile).to_contain_text(message)
    expect(start).to_be_enabled()
    page.screenshot(path=out/(label+".png"),scale="css")
    print("PASS",label,report["clips"][label],flush=True)


with TemporaryDirectory() as tmp, sync_playwright() as pw:
    folder = Path(tmp)
    subprocess.run(["ffmpeg","-v","error","-f","lavfi","-i","testsrc2=size=1280x720:rate=30",
                    "-f","lavfi","-i","sine=frequency=440:sample_rate=48000","-t","55","-c:v","libx264",
                    "-threads","1","-preset","ultrafast","-g","60","-sc_threshold","0","-c:a","aac",
                    "-f","hls","-hls_time","2","-hls_list_size","0","-hls_segment_filename","s%d.ts",
                    "card.m3u8"],cwd=folder,check=True)
    browser = launch(pw,"chromium")
    try:
        page = new_page(browser,390,844,"atlas",report["errors"])
        page.route("**/*",serve)
        page.add_init_script(setup)
        if canvas:
            page.add_init_script("""(() => {
              for (const key of ["captureStream","mozCaptureStream"])
                Object.defineProperty(HTMLVideoElement.prototype,key,{value:undefined,configurable:true});
              window.addEventListener("click",event=>{
                if (event.target.closest(".tw-camera-record-stop")) clock.clicked=performance.now();
              },true);
              // The decoder and clock continue to run. Only the presentation
              // callbacks become late. Never feed the player synthetic frames.
              const callback = HTMLVideoElement.prototype.requestVideoFrameCallback;
              window.heldCallbacks=0;
              HTMLVideoElement.prototype.requestVideoFrameCallback = function(fn) {
                return callback.call(this,(t,m)=>{
                  if (window.holdFrames) { heldCallbacks++; setTimeout(()=>fn(t,m),4500); }
                  else fn(t,m);
                });
              };
              const draw = CanvasRenderingContext2D.prototype.drawImage;
              CanvasRenderingContext2D.prototype.drawImage = function(source,...args) {
                if (source instanceof HTMLVideoElement && window.clock && (rec.state !== "inactive" || window.holdFrames)) {
                  clock.copies = (clock.copies || 0) + 1;
                  clock.afterStop = (clock.afterStop || 0) + Number(!!clock.clicked);
                }
                return draw.call(this,source,...args);
              };
            })()""")
        page.goto(BASE,wait_until="domcontentloaded")
        dialog = extension(page,"Camera wall")
        tile = dialog.locator(".tw-camera-tile")
        check(tile,"normal")
        check(tile,"ended-early",True)
        if canvas:
            page.reload(wait_until="domcontentloaded")
            dialog = extension(page,"Camera wall")
            tile = dialog.locator(".tw-camera-tile")
            check(tile, "slow-compositor")
            page.wait_for_timeout(1700)
            assert page.evaluate("clock.afterStop") == 0
        assert not report["errors"], report["errors"]
    finally:
        (out/"report.json").write_text(json.dumps(report,indent=2))
        browser.close()
