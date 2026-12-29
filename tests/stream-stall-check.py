"""Decode a local H.264 pattern through a frozen playlist and an advancing live window."""
import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import time
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from browser_helpers import BASE, OUTPUT, by_button, extension, launch, new_page

engine = os.getenv("TW_ENGINE", "chromium")
out = OUTPUT / ("stream-stall-" + engine)
out.mkdir(parents=True, exist_ok=True)
errors, masters, playlists, segments = [], [], [], []
drift_at = None
window_size = 6
drift_samples = []
headers = {"Access-Control-Allow-Origin":"*", "Cache-Control":"no-store"}
setup = """(() => {
  const url = "https://camera.invalid/master.m3u8";
  const camera = {id:"camera-custom-pattern",kind:"cameras",source:"Your camera",
    title:"Local HLS test pattern",description:"Controlled playback only",lat:0,lon:0,url,
    details:{mode:"video",mediaType:"hls",streamUrl:url}};
  localStorage.setItem("turboworld.cameras",JSON.stringify([camera]));
  localStorage.setItem("turboworld.wallIds",JSON.stringify([camera.id]));
  localStorage.setItem("turboworld.wallLayout",'"grid"');
  window.probe = {loads:[],labels:[],live:[],frames:0};
  document.addEventListener("loadstart", e => {
    if (e.target instanceof HTMLVideoElement)
      probe.loads.push({at:performance.now(),last:probe.last});
  }, true);
  document.addEventListener("playing", e => {
    if (!(e.target instanceof HTMLVideoElement) || e.target.traced) return;
    const v=e.target;
    v.traced=true;
    const frame = (now,meta) => {
      if (!v.isConnected) return;
      probe.last = now;
      probe.frames++;
      probe.time = meta.mediaTime;
      v.requestVideoFrameCallback(frame);
    };
    v.requestVideoFrameCallback(frame);
  }, true);
  new MutationObserver(() => {
    const label = document.querySelector(".tw-camera-player [role=status]")?.textContent;
    if (label && label !== probe.labels.at(-1)?.[1]) {
      probe.labels.push([performance.now(),label,probe.loads.length,probe.frames]);
      if (label === "Live HLS") probe.live.push(document.querySelector("video").currentTime);
    }
  }).observe(document,{subtree:true,characterData:true,childList:true});
})();"""


def stream(route):
    u = urlsplit(route.request.url)
    if u.scheme == "blob" or (u.hostname == urlsplit(BASE).hostname and not u.path.startswith("/api/")):
        return route.continue_()
    if u.hostname != "camera.invalid":
        return route.abort()
    file = u.path[1:]
    now = time.monotonic()
    if file == "master.m3u8":
        masters.append(now)
        body = "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000000\nlive.m3u8\n"
    elif file == "live.m3u8":
        # First variant stops moving. On reconnect, briefly return the very
        # same segments, then allow a genuinely newer window through.
        elapsed = now - masters[0]
        first = min(int(elapsed//2), 2)
        if len(masters) >= 2 and now - masters[1] >= 4:
            first = int(elapsed//2)
        if drift_at is not None:
            # Release one extra fragment per four seconds for 24 seconds.
            # The player can keep decoding even after its footage expires.
            first += min(int((now - drift_at)//4), 6)
        # Keep the same live edge when the operator shortens the history.
        first += 6 - window_size
        playlists.append([round(elapsed,2),first])
        body = f"#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:2\n#EXT-X-MEDIA-SEQUENCE:{first}\n"
        body += "".join(f"#EXTINF:2.000,\ns{i}.ts\n" for i in range(first,first+window_size))
    else:
        assert file.startswith("s") and file.endswith(".ts") and file[1:-3].isdigit()
        segments.append(int(file[1:-3]))
        return route.fulfill(path=str(pattern/file), content_type="video/mp2t", headers=headers)
    route.fulfill(body=body, content_type="application/vnd.apple.mpegurl", headers=headers)


def check_moving_window(dialog, video, label):
    global drift_at, window_size
    drift_at = time.monotonic()
    consecutive = 0
    while time.monotonic() - drift_at < 45:
        page.wait_for_timeout(1400)
        age = time.monotonic() - drift_at
        frames, picture = page.evaluate("[probe.frames, probe.time]")
        start = (playlists[-1][1] - 2) * 2
        status = label.inner_text()
        advancing = bool(drift_samples) and frames > drift_samples[-1]["frames"] and picture > drift_samples[-1]["time"]
        drift_samples.append(dict(age=round(age, 2), start=start, time=picture, frames=frames, status=status))
        current = status == "Live HLS" and picture >= start - .25
        consecutive = consecutive + 1 if age >= 26 and current and advancing else 0
        if consecutive >= 3:
            break
    assert consecutive == 3 and len(masters) == 2, drift_samples[-6:]
    check_replay(dialog, video, label, start)

    # The normal short-window sync limit must not undo a manual seek.
    window_size = 3
    count = len(playlists)
    page.wait_for_timeout(7000)
    assert len(playlists) >= count + 2
    expect(label).to_have_text("Live HLS", timeout=10000)
    check_replay(dialog, video, label, (playlists[-1][1] - 2) * 2)


def check_replay(dialog, video, label, start):
    # Deliberately replay part of the old buffer. Let at least two new
    # playlists arrive. Only the viewer's Go live action should catch up.
    before = video.evaluate("""(v, start) => {
        const target = Math.max(v.buffered.start(v.buffered.length - 1) + .5, start - 4);
        v.currentTime = target;
        return target;
    }""", start)
    assert before < start - .5, (before, start)
    expect(label).to_have_text("Video playback", timeout=8000)
    expect(dialog.locator(".tw-camera-playback-message")).to_contain_text("Go live")
    page.wait_for_timeout(6500)
    expect(label).to_have_text("Video playback")
    latest = (playlists[-1][1] - 2) * 2
    picture = page.evaluate("probe.time")
    assert latest >= start + 4 and before + 1 < picture < latest, (start, latest, before, picture)
    by_button(dialog, "Go live").click()
    expect(label).to_have_text("Live HLS", timeout=10000)
    page.wait_for_function("start => probe.time >= start", arg=latest)
    assert len(masters) == 2
    print("PASS manual replay waits for Go live with", window_size, "segments", flush=True)


def run():
    page.add_init_script(setup)
    page.route("**/*", stream)
    page.goto(BASE, wait_until="domcontentloaded")
    dialog = extension(page,"Camera wall")
    video = dialog.locator("video")
    label = dialog.locator(".tw-camera-player [role=status]")
    expect(label).to_have_text("Live HLS", timeout=30000)
    page.wait_for_function("probe.frames > 15")
    page.wait_for_function("probe.loads.length === 2",timeout=48000)
    page.wait_for_timeout(2800)
    page.screenshot(path=out/"checking.png", scale="css")
    page.wait_for_function("probe.loads.length === 2 && probe.time > 19 && performance.now()-probe.last < 1500",
                           timeout=35000)
    expect(label).to_have_text("Live HLS",timeout=10000)
    page.screenshot(path=out/"restored.png",scale="css")
    trace = page.evaluate("probe")
    reload = trace["loads"][1]
    delay = round(reload["at"]-reload["last"])
    repeated = [e for e in trace["labels"] if e[1]=="Live HLS" and e[2]==2 and e[0]-reload["at"] < 3200]
    print("Stall until reload",delay,"ms. Premature live labels",repeated,"frames",trace["frames"],flush=True)
    assert not repeated, trace
    assert 6500 <= delay < 14000, trace
    assert any(e[1]=="Connecting" and e[2]==1 and e[3]>15 for e in trace["labels"]), trace
    assert len(masters)==2 and max(segments)>7
    video.evaluate("v => v.pause()")
    expect(label).to_have_text("Paused")
    page.wait_for_timeout(10500)
    held = (len(playlists),len(segments))
    page.wait_for_timeout(5000)
    assert held == (len(playlists),len(segments)), "Still polling a paused camera"
    assert len(masters)==2 and video.evaluate("v => v.paused"), "Restarted a user pause"
    before = page.evaluate("probe.frames")
    labels_before = page.evaluate("probe.live.length")
    video.evaluate("v => v.play()")
    page.wait_for_function("n=>probe.frames>n+10",arg=before)
    expect(label).to_have_text("Live HLS", timeout=20000)
    assert len(masters)==2 and len(playlists)>held[0], "The same stream must resume on play"
    # The second MSE timeline begins on sequence 2. Each fixture fragment
    # lasts exactly two seconds. A moving picture from the old buffer alone
    # must not satisfy the first Live HLS state after the long manual pause.
    first_live = page.evaluate("probe.live")[labels_before]
    earliest = (playlists[held[0]][1] - 2) * 2
    assert first_live >= earliest - .25, (first_live, earliest, playlists[-4:])
    print("PASS resumed first live picture", first_live, "window starts at", earliest, flush=True)
    check_moving_window(dialog, video, label)
    # Simulate a browser returning the same statistics forever. Count the
    # real pictures independently and make sure a decoder isn't restarted.
    before, position = page.evaluate("[probe.frames,probe.time]")
    video.evaluate("""v => {
        const frozen = v.getVideoPlaybackQuality();
        v.getVideoPlaybackQuality = () => frozen;
    }""")
    page.wait_for_timeout(8600)
    after, latest = page.evaluate("[probe.frames,probe.time]")
    assert after > before + 20 and latest > position + 3, (before, position, after, latest)
    expect(label).to_have_text("Live HLS")
    assert len(masters) == 2
    print("PASS camera keeps moving with frozen statistics", after - before, "new frames", flush=True)
    by_button(dialog,"Close extensions").click()
    expect(video).to_have_count(0)
    assert not errors, errors
    print("PASS one reconnect, old window held, new frames verified and user pause respected")


with TemporaryDirectory() as temp, sync_playwright() as pw:
    pattern = Path(temp)
    subprocess.run(["ffmpeg","-v","error","-f","lavfi","-i","testsrc2=size=320x180:rate=12",
                    "-t","240","-an","-pix_fmt","yuv420p","-c:v","libx264","-threads","1",
                    "-preset","ultrafast","-g","24","-sc_threshold","0","-f","hls","-hls_time","2",
                    "-hls_list_size","0","-hls_segment_filename","s%d.ts","live.m3u8"], cwd=pattern,check=True)
    browser = launch(pw,engine)
    page = new_page(browser,800,640,"atlas",errors,touch=False)
    try:
        run()
    finally:
        (out/"report.json").write_text(json.dumps({"engine":engine,"errors":errors,"playlists":playlists,
            "segments":segments,"loads":[round(t-masters[0],2) for t in masters],
            "drift":drift_samples,"probe":page.evaluate("window.probe")},indent=2))
        browser.close()
