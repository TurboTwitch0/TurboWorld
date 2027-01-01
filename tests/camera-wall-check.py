"""Exercise the camera wall using real streams, browser playback and saved settings."""
import json
import os
import re
import shutil
import subprocess
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect
from browser_helpers import (BASE, OUTPUT, by_button, extension, launch, new_page, assert_video_advances,
                             assert_recording_compatible, play_downloaded_clip, playback_summary)

# Run an independent polar pair when requested. Never silently swap a failed
# feed or reduce the 13 real images required in a successful 16-tile run.
stills = os.getenv("TW_WALL_STILLS", "noaa")
assert stills in ("noaa", "polar")
if stills == "polar":
    custom_name, lat, lon = "My Yellowstone view", "45.0297", "-110.7054"
    custom_url = "https://www.nps.gov/webcams-yell/mammoth_electric.jpg"
    south, north = "usap-aro", "npolar-zeppelin"
    south_name, north_query = "Elevated station from ARO", "Zeppelin"
else:
    custom_name, lat, lon = "My NOAA view", "71.323", "-156.611"
    custom_url = "https://gml.noaa.gov/webdata/brw/webcam/town.jpg"
    south, north = "noaa-spo", "noaa-brw"
    south_name, north_query = "Amundsen–Scott Station", "Utqia"
image_errors = []
source = Path(__file__).resolve().parent.parent / "src"
snapshots = ["geonet-"+slug for slug in re.findall(r'slug: "([^"]+)"',(source/"geonetCameras.ts").read_text())] + [north, south]
engine = os.getenv("TW_ENGINE","chromium")
out = OUTPUT / ("camera-wall-" + engine + ("-polar" if stills == "polar" else ""))
out.mkdir(parents=True,exist_ok=True)
checks = []
errors = []
wall_playback = {}
capabilities = {}
simultaneous = []
assert len(snapshots)>=13
stream = "live-wlng-studio"
name = "Sag Harbor · WLNG studio webcam"


def record(message):
    checks.append(message)
    print("PASS",message,flush=True)


def snap(label):
    page.screenshot(path=out/(label+".png"), scale="css", timeout=40000)


def saved(key="wallIds"):
    return page.evaluate("key => JSON.parse(localStorage.getItem('turboworld.'+key))",key)


def check_one_camera(dialog, tile, video):
    """The picture and playback actions stay reachable through phone rotation."""
    before=video.element_handle()
    dims=[]
    for width,height in [(320,568), (390,844), (844,390), (568,320), (932,430), (1280,860), (1440,960)]:
        page.set_viewport_size({"width":width, "height":height})
        page.wait_for_function("size=>innerWidth===size[0] && innerHeight===size[1]", arg=[width,height])
        expect(video).to_be_in_viewport(ratio=0.99)
        buttons=tile.locator(".tw-camera-record-actions button")
        expect(buttons.first).to_be_in_viewport(ratio=0.99)
        assert before.evaluate("v => v===document.querySelector('.tw-camera-tile video')")
        assert dialog.evaluate("d=>d.scrollWidth<=d.clientWidth+1")
        assert buttons.evaluate_all("""nodes => nodes.every(btn => {
            const r=btn.getBoundingClientRect();
            return r.width>=44 && r.height>=44 && btn.scrollWidth<=btn.clientWidth+1 &&
                btn.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
        })"""), (width, height)
        size=video.bounding_box()
        assert size["height"]>=100 and (width<1280 or size["width"]>=500), (width,height,size)
        dims.append((width,round(size["width"]),round(size["height"])))
    assert_video_advances(video,timeout=30000)
    record(f"One camera stays mounted with its picture and usable playback buttons {dims}")


def run():
    # A JPEG can fail with an opaque browser error. Record status without
    # copying the custom URL or query parameters into the report.
    print("Wall snapshot set", stills, north, south, flush=True)
    def observe(response):
        host = urlsplit(response.url).hostname
        if response.status >= 400 and host in {"gml.noaa.gov", "www.nps.gov", "app.npolar.no", "www.usap.gov"}:
            image_errors.append({"host":host, "status":response.status})
            print("Snapshot host", host, response.status, flush=True)
    page.on("response", observe)
    custom_methods = []
    page.on("request", lambda request: custom_methods.append(request.method)
            if request.url.split("?")[0] == custom_url else None)
    if os.environ.get("TW_CANVAS_RECORD"):
        page.add_init_script("""for (const name of ["captureStream","mozCaptureStream"])
          Object.defineProperty(HTMLVideoElement.prototype,name,{value:undefined,configurable:true})""")
    page.add_init_script("""if (window === window.top && !localStorage.getItem('turboworld.wallIds'))
      localStorage.setItem('turboworld.wallIds',JSON.stringify(['live-wlng-studio']));""")
    page.goto(BASE, wait_until="domcontentloaded")
    page.wait_for_function("document.querySelector('.world-map')?.dataset.trackedAircraft>1",timeout=65000)
    assert not page.evaluate("performance.getEntriesByType('resource').some(r=>r.name.includes('/assets/hls-'))")
    dialog = extension(page,"Camera wall")
    tile = dialog.locator(".tw-camera-tile")
    expect(tile).to_have_count(1)
    expect(tile.locator("strong").first).to_have_text(name)
    video = tile.locator("video")
    assert_video_advances(video,timeout=60000)
    expect(dialog.locator(".tw-wall-toolbar")).to_contain_text("1 playing · 1 live")
    native = video.evaluate("v=>!!v.canPlayType('application/vnd.apple.mpegurl')")
    hls = page.evaluate("performance.getEntriesByType('resource').some(r=>r.name.includes('/assets/hls-'))")
    capabilities["initialTransport"] = video.evaluate("v=>v.currentSrc.startsWith('blob:')?'MSE':'native'")
    if not native:
        assert hls
    check_one_camera(dialog, tile, video)
    snap("playing")
    record(f"Real WLNG frame and time progression, native HLS capability {native}, HLS.js fetched {hls}")
    start = by_button(tile, "Start recording "+name)
    capabilities.update(page.evaluate("""() => ({
        recorder: typeof MediaRecorder === 'function',
        videoCapture: typeof HTMLVideoElement.prototype.captureStream === 'function' ||
                      typeof HTMLVideoElement.prototype.mozCaptureStream === 'function',
        canvasCapture: typeof HTMLCanvasElement.prototype.captureStream === 'function'
    })"""), nativeHls=native, hlsJsLoaded=hls)
    supported = capabilities["recorder"] and (capabilities["videoCapture"] or capabilities["canvasCapture"])
    if supported:
        if os.environ.get("TW_CANVAS_RECORD"):
            expect(tile).to_contain_text("without sound")
        expect(start).to_be_enabled()
        start.click()
        stop = by_button(tile, "Stop recording "+name+" and download")
        expect(stop).to_be_visible(timeout=10000)
        expect(by_button(dialog, "One at a time")).to_be_disabled()
        page.keyboard.press("Escape")
        expect(dialog).to_be_visible()
        expect(dialog.get_by_role("alert")).to_contain_text("Stop and download")
        page.wait_for_timeout(3200)
        assert_video_advances(video, min_frames=40)
        snap("recording")
        with page.expect_download(timeout=35000) as event:
            stop.click()
        clip = out/event.value.suggested_filename
        event.value.save_as(clip)
        assert clip.stat().st_size > 4000
        expect(dialog.get_by_role("alert").filter(has_text="Stop and download")).to_have_count(0)
        if shutil.which("ffprobe"):
            check = subprocess.run(["ffprobe","-v","error","-select_streams","v:0","-count_frames",
                "-show_entries","stream=codec_name,width,height,nb_read_frames","-of","json",str(clip)],
                capture_output=True,check=True,text=True)
            data = json.loads(check.stdout)["streams"][0]
            assert int(data["nb_read_frames"]) >= 6 and data["width"] and data["height"], data
            record("Protected in-progress recording and decoded downloaded clip "+str(data))
        else:
            record("Protected in-progress recording and downloaded a nonempty clip, no ffprobe")
        compat = assert_recording_compatible(clip, "Camera wall recording")
        # Surface a truncated download at its source. A recording warning
        # must never be mistaken for an unrelated custom form validation error.
        expect(tile.locator(".tw-camera-save-warning")).to_have_count(0)
        if compat:
            assert compat["video"]["codec_name"] not in ("vp8", "vp9") or compat["alphaMode"] in (None, "0")
        for playback_engine in ("chromium", "webkit"):
            played = play_downloaded_clip(clip, playback_engine)
            wall_playback[playback_engine] = playback_summary(played)
            record(f"Wall clip plays start to end in {playback_engine}: {wall_playback[playback_engine]}")
    else:
        expect(start).to_be_disabled()
        expect(tile).to_contain_text("This browser doesn’t support camera recording.")
        missing = [name for name, present in [
            ("MediaRecorder", capabilities["recorder"]),
            ("captureStream", capabilities["videoCapture"] or capabilities["canvasCapture"]),
        ] if not present]
        record("Recording disabled with explanation. Missing " + " and ".join(missing))

    # Exercise a permitted public image URL and deletion, without using an invented camera.
    custom = dialog.locator(".tw-wall-custom")
    custom.locator("summary").click()
    for field,text in [("name",custom_name), ("url",custom_url.replace("https:", "http:")),
                       ("lat",lat), ("lon",lon)]:
        custom.locator(f'input[name="{field}"]').fill(text)
    by_button(custom,"Add to wall").click()
    form_error = dialog.locator(".tw-ext-error[role=alert]")
    expect(form_error).to_contain_text("HTTPS")
    custom.locator('input[name=url]').fill(custom_url)
    before = [saved("cameras"),saved()]
    page.evaluate("""() => {
      const original=Storage.prototype.setItem;
      window.releaseQuota=()=>{Storage.prototype.setItem=original;};
      Storage.prototype.setItem=function(k,v) {
        if(k==='turboworld.cameras') throw new DOMException('full','QuotaExceededError');
        return original.apply(this,arguments);
      };
    }""")
    by_button(custom,"Add to wall").click()
    expect(form_error).to_contain_text("Your previous workspace was preserved")
    assert before==[saved("cameras"),saved()]
    expect(tile).to_have_count(1)
    expect(custom.locator('input[name=name]')).to_have_value(custom_name)
    page.evaluate("releaseQuota()")
    record("A failed custom-camera write rolls back the new wall slot and preserves the form")
    by_button(custom,"Add to wall").click()
    expect(tile).to_have_count(2)
    custom_id = saved("cameras")[0]["id"]
    assert custom_id in saved()
    page.wait_for_function("document.querySelector('.tw-camera-tile img')?.naturalWidth>0",timeout=25000)
    by_button(dialog,"1 + rest").click()
    expect(dialog.locator(".wall-hero")).to_be_visible()
    by_button(dialog,"One at a time").click()
    expect(tile).to_have_count(1)
    by_button(dialog,"Next wall camera").click()
    expect(tile).to_contain_text(custom_name)
    by_button(dialog,"Previous wall camera").click()
    expect(tile).to_contain_text(name)
    dialog.get_by_label("Camera rotation interval").select_option("10")
    if by_button(dialog,"Start rotation").count():
        by_button(dialog,"Start rotation").click()
    expect(tile).to_contain_text(custom_name,timeout=15500)
    by_button(dialog,"Pause rotation").click()
    assert saved("wallSeconds")==10 and saved("wallLayout")=="rotate"
    snap("rotation")
    page.reload(wait_until="domcontentloaded")
    dialog = extension(page,"Camera wall")
    expect(by_button(dialog,"One at a time")).to_have_attribute("aria-pressed","true")
    expect(dialog.get_by_label("Camera rotation interval")).to_have_value("10")
    expect(tile).to_have_count(1)
    assert custom_methods and set(custom_methods) == {"GET"}, custom_methods
    by_button(dialog,"Delete custom camera " + custom_name).click()
    expect(by_button(dialog,"Delete custom camera " + custom_name)).to_have_count(0)
    assert saved("cameras")==[] and saved()==[stream]
    record("Custom HTTPS source, snapshot load, hero and rotating layouts, timer, persistence and deletion")

    by_button(dialog,"Choose cameras").click()
    picker=dialog.get_by_role("region",name="Choose wall cameras")
    query=picker.get_by_label("Find a camera")
    query.fill("South Pole")
    # NOAA and the US Antarctic Program publish different views of the pole.
    # Require all three entries even when exercising the second pair.
    for view in ("Amundsen–Scott Station", "Elevated station from ARO", "Radio telescopes"):
        expect(by_button(picker, "Add South Pole · " + view + " to wall")).to_have_count(1)
    by_button(picker, "Add South Pole · " + south_name + " to wall").click()
    assert saved()==[stream,south]
    query.fill(north_query)
    if stills == "polar":
        by_button(picker, "Add Ny-Ålesund · Zeppelin Observatory to wall").click()
    else:
        picker.get_by_role("button",name=re.compile("^Add Utqia")).click()
    assert saved()==[stream,south,north]
    by_button(dialog,"Hide chooser").click()
    by_button(dialog,"Grid").click()
    expect(tile).to_have_count(3)
    assert_video_advances(tile.first.locator("video"),timeout=50000)
    page.wait_for_function("""() => Array.from(document.querySelectorAll(".tw-camera-tile img"))
        .filter(i=>i.naturalWidth>0).length===2""",timeout=30000)
    snap("grid")
    record("Wall chooser, real polar snapshots, video and Grid presentation")
    page.keyboard.press("Escape")
    expect(dialog).not_to_be_visible()
    ids = [stream,"live-jeju-eoseungsaengak","live-jeju-wanggwalleung",*snapshots[:13]]
    assert len(ids)==16 and len(set(ids))==16
    page.evaluate("ids=>localStorage.setItem('turboworld.wallIds', JSON.stringify(ids))",ids)
    page.reload(wait_until="domcontentloaded")
    dialog = extension(page,"Camera wall")
    expect(tile).to_have_count(16,timeout=20000)
    expect(dialog.locator(".tw-wall-toolbar")).to_contain_text("16 / 16 sources")
    by_button(dialog,"Choose cameras").click()
    query.fill("1100 Road")
    seventeenth = picker.get_by_role("button",name=re.compile("^Add Jeju"))
    seventeenth.click()
    expect(dialog.locator(".toast")).to_contain_text("16 sources")
    expect(dialog.locator(".toast")).to_be_in_viewport(ratio=.99)
    assert saved()==ids
    by_button(dialog,"Hide chooser").click()
    # Scroll all tiles into view so native lazy-loaded images can fetch.
    for i in range(16):
        tile.nth(i).scroll_into_view_if_needed()
    page.wait_for_function("""() => document.querySelectorAll('.tw-camera-tile img').length===13 &&
        Array.from(document.querySelectorAll('.tw-camera-tile img')).every(i=>i.naturalWidth>0)""",timeout=30000)
    by_button(dialog,"Grid").scroll_into_view_if_needed()
    for i in range(3):
        video = tile.nth(i).locator("video")
        video.scroll_into_view_if_needed()
        print("Checking video",i+1,video.get_attribute("aria-label"),flush=True)
        assert_video_advances(video, timeout=45000)
    # Native WebKit may suspend video as soon as scrolling takes it off
    # screen. Centre both rows, then require all three to advance together.
    panel = dialog.locator(".tw-ext-main")
    panel.evaluate("""el => {
        const videos = el.querySelectorAll('.tw-camera-tile video');
        const first = videos[0].getBoundingClientRect();
        const last = videos[2].getBoundingClientRect();
        const box = el.getBoundingClientRect();
        el.scrollTop += (first.top + last.bottom - box.top - box.bottom) / 2;
    }""")
    for index in range(3):
        expect(tile.nth(index).locator("video")).to_be_in_viewport(ratio=0.6)
    # A native live window can require two complete playlist observations.
    # Confirm all three first, then demand simultaneous frame and time
    # growth while all three labels remain live.
    expect(dialog.locator(".tw-wall-toolbar")).to_contain_text("3 playing · 3 live",timeout=35000)
    stats = page.wait_for_function("""() => {
        const videos = [...document.querySelectorAll('.tw-camera-tile video')];
        if (videos.length !== 3 || videos.some(v => v.paused || !v.videoWidth) ||
            document.querySelectorAll('.tw-camera-tile .tw-camera-playback-status.live').length !== 3) {
            window.wallStart = undefined;
            return false;
        }
        const current = videos.map(v => {
            const q = v.getVideoPlaybackQuality();
            return {time:v.currentTime, frames:q.totalVideoFrames - (q.droppedVideoFrames || 0)};
        });
        const first = window.wallStart ??= current;
        if (current.every((v,i) => v.frames > first[i].frames + 12 && v.time > first[i].time + .4))
            return current.map((after,i) => ({before:first[i], after}));
        return false;
    }""", polling=150, timeout=45000)
    simultaneous.extend(stats.json_value())
    stats.dispose()
    expect(dialog.locator(".tw-wall-toolbar")).to_contain_text("3 playing · 3 live")
    snap("sixteen")
    record("16 sources, 13 actual images, 3 independent advancing HLS videos, 17th source refused")
    tile.nth(15).get_by_role("button",name=re.compile("^Remove .* from wall")).click()
    expect(tile).to_have_count(15)
    assert saved()==ids[:-1]
    by_button(dialog,"Choose cameras").click()
    query.fill("1100 Road")
    seventeenth.click()
    expect(tile).to_have_count(16)
    assert saved()==ids[:-1]+["live-jeju-road1100"]
    page.keyboard.press("Escape")
    expect(dialog).to_be_hidden()
    expect(page.locator(".tw-camera-player video")).to_have_count(0)
    record("Freed wall slot reused without replacing other cameras, unmounted players")
    assert not errors,errors


with sync_playwright() as p:
    browser=launch(p,engine)
    page=new_page(browser,1440,960,"atlas",errors)
    try:
        run()
    except Exception:
        try:
            snap("error")
        except Exception as error:
            print(f"Could not capture failed wall: {error}",flush=True)
        raise
    finally:
        (out/"wall.json").write_text(json.dumps({
            "engine":engine, "version":browser.version, "capabilities":capabilities,
            "simultaneous":simultaneous, "stills":stills, "imageErrors":image_errors,
            "checks":checks, "errors":errors, "playback":wall_playback,
        },indent=2,allow_nan=False))
        browser.close()
