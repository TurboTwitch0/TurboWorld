"""Record a real HLS stream on both maps, test navigation guards and decode both downloads."""
import json
import os
import subprocess

from playwright.sync_api import expect, sync_playwright
from browser_helpers import (BASE, OUTPUT, assert_video_advances, by_button, extension,
                             launch, new_page, tools, wait_for_globe, stop_and_check_export,
                             assert_recording_compatible, play_downloaded_clip, playback_summary)

width = int(os.getenv("TW_WIDTH","1280"))
height = int(os.getenv("TW_HEIGHT","860"))
out = OUTPUT / f"camera-recording-{width}"
out.mkdir(exist_ok=True, parents=True)
name = "Sag Harbor · WLNG studio webcam"
report = {"clips":{}, "errors":[], "passed":[]}

# Measure the actual capture window, excluding time spent encoding after
# pause. Counting frames alone missed clips that lost their final second.
capture_clock = """(() => {
  const methods = MediaRecorder.prototype;
  for (const method of ['start', 'pause', 'stop']) {
    const original = methods[method];
    methods[method] = function(...args) {
      const at = performance.now();
      const result = original.apply(this, args);
      if (method === 'start') window.captureTiming = {start:at};
      else if (window.captureTiming) window.captureTiming[method] = at;
      return result;
    };
  }
})();"""


def passed(message):
    print("PASS",message,flush=True)
    report["passed"].append(message)


def photo(name):
    page.screenshot(path=out/(name+".png"),scale="css",timeout=45000)


def start(panel):
    video = panel.locator("video")
    assert_video_advances(video,timeout=60000)
    record = by_button(panel, "Start recording " + name)
    expect(record).to_be_enabled()
    record.click()
    stop = by_button(panel, "Stop recording " + name + " and download")
    expect(stop).to_be_visible(timeout=18000)
    return stop


def finish(panel, stop, view):
    assert_video_advances(panel.locator("video"), min_frames=40)
    photo("recording-" + view)
    if width <= 900:
        visibility = panel.evaluate("""root=>{
            const zone=root.getBoundingClientRect();
            const header=root.querySelector(':scope > header');
            const upper=header && getComputedStyle(header).position==='sticky'
                ? Math.max(zone.top,header.getBoundingClientRect().bottom) : zone.top;
            function visible(selector){
                const rect=root.querySelector(selector).getBoundingClientRect();
                return Math.max(0,Math.min(rect.bottom,zone.bottom)-Math.max(upper,rect.top))/rect.height;
            }
            return {video:visible('video'),stop:visible('.tw-camera-record-stop')};
        }""")
        report[view+"Visible"]=visibility
        assert visibility["video"] > 0.9 and visibility["stop"] >= 0.99, visibility
        passed(f"{view} keeps picture and Stop action together on the phone {visibility}")
    with page.expect_download(timeout=35000) as event:
        stop_and_check_export(page, stop, globe=view == "3D")
    clip = out / (view + "-" + event.value.suggested_filename)
    event.value.save_as(clip)
    assert clip.stat().st_size > 4000
    decoded = subprocess.run(["ffprobe","-v","error","-select_streams","v:0","-count_frames",
        "-show_entries","stream=codec_name,width,height,nb_read_frames","-of","json",str(clip)],
        capture_output=True,check=True,text=True)
    info = json.loads(decoded.stdout)["streams"][0]
    assert int(info["nb_read_frames"]) > 15 and info["width"] and info["height"], info
    compat = assert_recording_compatible(clip, view + " camera recording")
    timing = page.evaluate("window.captureTiming")
    elapsed = (timing.get("pause", timing["stop"]) - timing["start"]) / 1000
    last_frame = compat["videoDuration"]
    info.update(captureSeconds=round(elapsed, 3), lastFrame=last_frame,
                finishingMs=round(timing["stop"] - timing.get("pause", timing["stop"])))
    assert elapsed * .75 <= last_frame <= elapsed + .25, (view, info, timing)
    info["alpha_mode"] = compat["alphaMode"] if compat else None
    info["playback"] = {}
    for playback_engine in ("chromium", "webkit"):
        played = play_downloaded_clip(clip, playback_engine)
        info["playback"][playback_engine] = playback_summary(played)
        passed(f"{view} clip plays start to end in {playback_engine}: {info['playback'][playback_engine]}")
    report["clips"][view] = info
    passed(f"{view} downloaded and decoded {info}")
    expect(by_button(panel,"Start recording " + name)).to_be_enabled()


def start_atlas():
    page.goto(BASE,wait_until="domcontentloaded",timeout=60000)
    page.wait_for_function("document.querySelector('.world-map')?.dataset.baseReady === 'true' || document.querySelector('.maplibregl-canvas')?.width > 0", timeout=45000)
    field = page.get_by_role("textbox",name="Search the world")
    field.fill("WLNG studio")
    expect(page.locator(".search-results > button").first).to_contain_text("WLNG")
    field.press("Enter")
    panel = page.locator(".observation-card")
    expect(panel).to_contain_text("WLNG")
    return panel, start(panel)


def check_atlas():
    panel, stop = start_atlas()
    nav = page.get_by_role("navigation", name="TurboWorld sections")
    by_button(nav,"3D").click()
    expect(page.locator(".toast")).to_contain_text("Stop and download")
    page.keyboard.press("Escape")
    expect(by_button(panel,"Close observation")).to_be_disabled()
    expect(stop).to_be_visible()
    for action in ["Flights","Cameras","Events"]:
        control = by_button(nav,action)
        if control.is_visible():
            control.click()
            expect(stop).to_be_visible()
    passed("Escape, close and navigation preserve the active Atlas recording")
    dialog = extension(page, "Import & export")
    backup = dialog.get_by_role("region",name="Workspace backup")
    expect(backup).to_contain_text("Stop and download")
    with page.expect_download(timeout=20000) as event:
        by_button(backup,"Download backup").click()
    file = out / "camera-workspace.json"
    event.value.save_as(file)
    backup.get_by_label("Workspace JSON file").set_input_files(file)
    expect(by_button(backup,"Restore workspace")).to_be_disabled()
    photo("restore-protection")
    by_button(dialog,"Close extensions").click()
    expect(stop).to_be_visible()
    passed("Backup remains usable, restoration waits for the recording to finish")
    finish(panel,stop,"Atlas")
    by_button(nav,"3D").click()


def check_globe():
    wait_for_globe(page, timeout=120000)
    panel = page.get_by_role("complementary", name="Geolocated live camera")
    expect(panel).to_contain_text("WLNG",timeout=60000)
    stop = start(panel)
    for button in ("Close 3D camera","Atlas & tools","TurboWorld globe overview"):
        expect(by_button(page,button)).to_be_disabled()
    for button in panel.locator(".cinema-camera-navigation button").all():
        expect(button).to_be_disabled()
    nav = page.get_by_role("navigation",name="3D workspace tools")
    expect(nav.locator("button:enabled")).to_have_count(0)
    page.keyboard.press("Escape")
    expect(stop).to_be_visible()
    passed("Selected camera survives Atlas → 3D and recording locks the map and source switches")
    finish(panel,stop,"3D")
    by_button(page,"Atlas & tools").click()
    expect(page.locator(".world-map")).to_be_visible(timeout=35000)
    assert_video_advances(page.locator(".observation-card video"),timeout=60000)
    passed("Camera is playable again on return to Atlas")


def interrupted_tools():
    # Opening an optional panel must not unmount the map, even when the
    # first request for its code fails in the middle of a real capture.
    page.route("**/assets/Extensions-*.js", lambda r: r.fulfill(status=503, body="Tools interrupted"))
    panel, stop = start_atlas()
    player = panel.locator("video").element_handle()
    tools(page, "History, geofences & exports")
    notice = page.get_by_role("dialog", name="Opening workspace tools")
    expect(notice).to_contain_text("Workspace tools could not load", timeout=25000)
    expect(page.locator(".workspace-recovery")).to_have_count(0)
    photo("interrupted-tools")
    page.keyboard.press("Escape")
    expect(notice).to_have_count(0)
    expect(stop).to_be_visible()
    assert player.evaluate("video => video.isConnected && !video.paused")
    finish(panel, stop, "Atlas-interrupted")
    passed("A tool download failure leaves the original recording intact")


with sync_playwright() as p:
    browser = launch(p)
    page = new_page(browser,width,height,"atlas",report["errors"])
    page.add_init_script(capture_clock)
    try:
        check_atlas()
        check_globe()
        page.close()
        page = new_page(browser,width,height,"atlas",report["errors"])
        page.add_init_script(capture_clock)
        interrupted_tools()
        assert not report["errors"],report["errors"]
    except Exception:
        photo("failure")
        raise
    finally:
        (out/"report.json").write_text(json.dumps(report,indent=2,allow_nan=False))
        browser.close()
