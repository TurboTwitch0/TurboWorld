"""Exercise a public station identity using only generated, local H.264 video.

A live playlist can close with EXT-X-ENDLIST as an encoder restarts. A VOD
playlist with the very same tag at startup must instead play to its end.
A stopped media clock with fresh buffered video should need neither reload.
"""
from datetime import datetime, timedelta, timezone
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
out = OUTPUT / ("stream-restart-" + engine)
out.mkdir(parents=True, exist_ok=True)
headers = {"Cache-Control": "no-store", "Access-Control-Allow-Origin": "*"}
report = {"engine": engine, "errors": []}
setup = """(() => {
  localStorage.setItem("turboworld.wallIds", JSON.stringify(["ismar-west"]));
  localStorage.setItem("turboworld.wallLayout", '"grid"');
  window.loads = [];
  document.addEventListener("loadstart", e => {
    const v = e.target;
    if (!(v instanceof HTMLVideoElement)) return;
    const state = {start:performance.now(), frames:0};
    loads.push(state);
    v.requestVideoFrameCallback(function frame(now, meta) {
      if (!v.isConnected || loads.at(-1) !== state) return;
      if (window.rollover) {
        rollover.gap = Math.max(rollover.gap, now - rollover.last);
        rollover.last = now;
      }
      state.last = now;
      state.time = meta.mediaTime;
      state.frames++;
      if (document.querySelector(".tw-camera-playback-status")?.textContent === "Live HLS") state.live = true;
      v.requestVideoFrameCallback(frame);
    });
  },true);
})();"""


def silent_picture(page, video, label, masters, log, closing=False):
    # Keep the real media clock and HLS decoder running but withhold both
    # sources of display evidence. No waiting or media-error event tells
    # the player it has lost confirmation of a moving picture.
    probe = log["silent"] = video.evaluate("""async (v,closing) => {
      const badge = document.querySelector(".tw-camera-playback-status");
      const labels = [], frames = loads[0].frames;
      const start = performance.now(), t = v.currentTime;
      const observer = new MutationObserver(() => labels.push([badge.textContent,performance.now()-start]));
      observer.observe(badge, {childList:true,subtree:true,characterData:true});
      const deferred = [], returned = {};
      v.getVideoPlaybackQuality = () => ({totalVideoFrames:0,droppedVideoFrames:0});
      v.requestVideoFrameCallback = fn => -deferred.push(fn);
      try {
        await new Promise(resolve => setTimeout(resolve, closing ? 4500 : 3800));
        return {labels, latest:badge.textContent, deferred:deferred.length, returned,
          elapsed:v.currentTime-t, frames, advance:loads[0].frames-frames};
      } finally {
        delete v.requestVideoFrameCallback;
        delete v.getVideoPlaybackQuality;
        observer.disconnect();
        const skip = e => e.stopImmediatePropagation();
        if (!closing) {
          window.holdPoll = true;
          v.addEventListener("timeupdate", skip, true);
        }
        try {
          if (!closing) await new Promise(resolve => setTimeout(resolve, 175));
          const since = performance.now(), before = loads[0].frames;
          for (const fn of deferred) v.requestVideoFrameCallback(fn);
          if (!closing) {
            while (performance.now() - since < 1100 && badge.textContent !== "Live HLS")
              await new Promise(resolve => setTimeout(resolve, 30));
            returned.label = badge.textContent;
            returned.frames = loads[0].frames-before;
            returned.ms = Math.round(performance.now()-since);
          }
        } finally {
          v.removeEventListener("timeupdate", skip, true);
          window.holdPoll = false;
        }
      }
    }""", closing)
    assert probe["deferred"] and probe["elapsed"] > 2 and probe["advance"] <= 1, probe
    if closing:
        # A closed live window becomes a recent clip while its buffer
        # drains. Gaps in display counters must not discard these frames.
        assert len(masters) == 1 and probe["latest"] == "Recent clip", (probe, log)
    else:
        assert probe["latest"] == "Connecting", probe
        assert probe["returned"]["frames"] > 0 and probe["returned"]["label"] == "Live HLS", probe
    page.wait_for_function("frames => loads[0].frames > frames+12", arg=probe["frames"], timeout=7000)
    expect(label).to_have_text("Recent clip" if closing else "Live HLS", timeout=4000)
    assert len(masters) == 1 and page.evaluate("loads.length === 1")
    print("PASS closing video retained" if closing else "PASS silence cleared Live before recovery, no reload", probe)


def buffered_freeze(page, video, label, masters, log):
    # A decoder can briefly signal "waiting" between pictures while
    # several seconds of playable data remain. Don't flash Connecting.
    probe = log["transient"] = video.evaluate("""async v => {
      const status = document.querySelector(".tw-camera-playback-status");
      const labels = [status.textContent], frames = loads[0].frames;
      const observer = new MutationObserver(() => labels.push(status.textContent));
      observer.observe(status, {childList:true,subtree:true,characterData:true});
      const remaining = v.buffered.end(v.buffered.length-1)-v.currentTime;
      v.dispatchEvent(new Event('waiting'));
      await new Promise(resolve => setTimeout(resolve, 900));
      observer.disconnect();
      return {labels, remaining, advance:loads[0].frames-frames};
    }""")
    assert probe["remaining"] >= 1 and probe["advance"] > 2, probe
    assert set(probe["labels"]) == {"Live HLS"}, probe
    # Under compositor load the waiting timer can run before the browser
    # delivers timeupdate. Suppress only that event, not the real decoder,
    # clock or frame counters. Positive picture evidence must still win.
    delayed = log["delayed"] = video.evaluate("""async v => {
      const status = document.querySelector(".tw-camera-playback-status");
      const labels = [status.textContent], frames = loads[0].frames;
      const observer = new MutationObserver(() => labels.push(status.textContent));
      observer.observe(status, {childList:true,subtree:true,characterData:true});
      let deferred = 0;
      function hold(event) {
        if (event.target === v) { deferred++; event.stopImmediatePropagation(); }
      }
      const start = v.currentTime;
      document.addEventListener("timeupdate", hold, true);
      try {
        // Offset two notifications so an intervening one-second
        // watchdog tick cannot explain both status observations.
        v.dispatchEvent(new Event("waiting"));
        await new Promise(resolve => setTimeout(resolve, 530));
        v.dispatchEvent(new Event("waiting"));
        await new Promise(resolve => setTimeout(resolve, 720));
        return {labels, deferred, elapsed:v.currentTime-start, advance:loads[0].frames-frames};
      } finally {
        document.removeEventListener("timeupdate", hold, true);
        observer.disconnect();
      }
    }""")
    assert delayed["deferred"] and delayed["elapsed"] > 0.8 and delayed["advance"] > 5, delayed
    assert set(delayed["labels"]) == {"Live HLS"}, delayed
    # Stop the real decoder clock with playbackRate=0. The player sees its
    # ordinary rate of one, as on a decoder that has stopped advancing
    # mid-buffer. Only an actual seek into newer footage can release it.
    video.evaluate("""v => {
      const rate = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'playbackRate');
      const clock = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime');
      const hold = window.hold = {start:performance.now(), time:v.currentTime, seeks:[]};
      rate.set.call(v,0);
      Object.defineProperty(v,'playbackRate',{configurable:true,get:()=>1,set:()=>{}});
      Object.defineProperty(v,'currentTime',{configurable:true,get:()=>clock.get.call(v),set:t=>{
        const a={at:performance.now()-hold.start, t, end:v.buffered.end(v.buffered.length-1)};
        hold.seeks.push(a);
        clock.set.call(v,t);
        if (t > hold.time+0.75) {
          hold.frames = loads[0].frames;
          hold.resume = a;
          delete v.playbackRate;
          delete v.currentTime;
          rate.set.call(v,1);
        }
      }});
    }""")
    try:
        page.wait_for_timeout(650)
        video.evaluate("v => v.dispatchEvent(new Event('waiting'))")
        # The same event while pictures have stopped must take effect
        # promptly, well before the five-second decoder recovery.
        expect(label).to_have_text("Connecting", timeout=1200)
        page.wait_for_timeout(2350)
        paused = page.evaluate("""() => {
          const v = document.querySelector('video');
          return [hold.time, v.currentTime, v.paused, v.buffered.end(v.buffered.length-1)];
        }""")
        assert abs(paused[0]-paused[1]) < 0.25 and not paused[2] and paused[3]-paused[1] >= 3, paused
        page.wait_for_function("hold.resume && loads[0].frames > hold.frames+15", timeout=9000)
        expect(label).to_have_text("Live HLS", timeout=3000)
    finally:
        log["stall"] = page.evaluate("hold")
    hold = log["stall"]
    step = hold["resume"]
    assert 4800 <= step["at"] < 10000 and hold["time"]+0.75 < step["t"] < step["end"]-.5, hold
    assert len(masters) == 1 and page.evaluate("loads.length === 1 && loads[0].time > hold.resume.t")
    print("PASS one buffered seek, advancing video and no reload", hold)


def check(mode):
    # A small 1x viewport can select 360p even without the wall fix. Give
    # the player enough screen pixels to request the 720p level by default.
    width, height, dpr = (1200, 820, 2) if mode == "rendition" else (800, 640, 1)
    page = new_page(browser, width, height, "atlas", report["errors"], touch=False, dpr=dpr)
    masters, lists, segments = [], [], []
    log = report[mode] = {"masters": masters, "lists": lists, "segments": segments}
    missing = log["missing"] = []
    lose_segment = mode in ("missing", "missing-tail")
    quality = []
    if mode == "rendition":
        log["quality"] = quality
    close = False
    second_end = False
    restored = False
    restart_at = None
    epoch = datetime.now(timezone.utc) - timedelta(minutes=4)

    def intercept(route):
        u = urlsplit(route.request.url)
        if u.scheme == "blob" or (u.hostname == urlsplit(BASE).hostname and not u.path.startswith("/api/")):
            return route.continue_()
        if u.hostname != "garr.tv":
            return route.abort()
        name = u.path.rsplit("/", 1)[-1]
        now = time.monotonic()
        t = now - masters[0] if masters else 0
        if name == "master.m3u8":
            masters.append(now)
            body = "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=320x180\n0.m3u8\n"
            if mode in ("rendition", "reserve"):
                body = ("#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=911900,RESOLUTION=640x360\n0.m3u8\n"
                        "#EXT-X-STREAM-INF:BANDWIDTH=2676300,RESOLUTION=1280x720\n1.m3u8\n")
        elif name == "0.m3u8" or mode == "rendition" and name == "1.m3u8":
            end = mode == "clip" or (close and len(masters) == 1) or (second_end and len(masters) == 2)
            # Separate every post-restart segment from the earlier recording.
            first = (30 if len(masters) > 1 else 0) + int(t//2)
            if lose_segment and end:
                first += 1  # the lost segment wasn't present before the playlist closed
            if mode == "repeated" and len(masters) > 2:
                first += 30
            if mode == "outage":
                first = 40 + int(t//2) if restored else min(3, int(t//2))
            if mode == "reset":
                # A live encoder replaces the playlist in place without
                # closing it. Lower sequence numbers, newer programme times.
                assert not close
                first = 40 + int(t//2) if restart_at is None else int((now - restart_at)//2)
            duration = 4 if mode == "reserve" else 2
            if mode == "reserve":
                # Model a 15-segment live window. Delay its first update
                # until the ordinary three-segment buffer would run dry.
                first = 0 if t < 15.25 else int(t // duration)
            lists.append([round(t, 3), first, end])
            body = f"#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:{duration}\n#EXT-X-MEDIA-SEQUENCE:{first}\n"
            # A short playlist could expire under the playhead and trigger
            # ordinary drift recovery instead of the frozen-clock path.
            window = 20 if mode in ("buffered", "silent") else 5
            if mode == "closing" and end:
                window = 8  # new segments remain playable after the counter gap
            if mode == "missing-tail" and end:
                # A closing playlist can advertise several files that
                # disappeared together. The first missing file is not last.
                window += 2
            prefix = "s"
            if mode == "reserve":
                window, prefix = 15, "r"
            if mode == "rendition":
                prefix = "a" if name == "0.m3u8" else "b"
            for i in range(first, first+window):
                body += f"#EXTINF:{duration}.000,\n"
                if mode == "reset":
                    published = epoch + timedelta(seconds=2*i + (160 if restart_at else 0))
                    body += f"#EXT-X-PROGRAM-DATE-TIME:{published.isoformat()}\n"
                body += f"{prefix}{i}.ts\n"
            if end:
                body += "#EXT-X-ENDLIST\n"
        else:
            prefixes = ("a", "b") if mode == "rendition" else ("s",)
            if mode == "reserve":
                prefixes = ("r",)
            assert name.startswith(prefixes) and name.endswith(".ts") and name[1:-3].isdigit()
            if lose_segment and lists[-1][2] and int(name[1:-3]) >= lists[-1][1] + 4:
                # A browser can see a network error instead of an HTTP status.
                missing.append(round(t, 2))
                return route.abort("failed")
            if mode == "rendition":
                quality.append(name[0])
            segments.append(int(name[1:-3]))
            return route.fulfill(path=str(pattern/name), content_type="video/mp2t", headers=headers)
        route.fulfill(body=body, content_type="application/vnd.apple.mpegurl", headers=headers)

    try:
        page.add_init_script(setup)
        if mode == "silent":
            # Simulate coalesced timers and media events just as the decoder
            # resumes. Neither the compositor nor the media clock is mocked.
            page.add_init_script("""(() => {
              const interval = window.setInterval.bind(window);
              window.setInterval = (fn, ms, ...args) => interval(
                ms === 1000 && typeof fn === "function"
                ? (...a) => { if (!window.holdPoll) fn(...a); } : fn, ms, ...args);
            })();""")
        page.route("**/*", intercept)
        page.goto(BASE, wait_until="domcontentloaded")
        wall = extension(page, "Camera wall")
        tile = wall.locator(".tw-camera-player")
        label = tile.get_by_role("status")
        video = tile.locator("video")
        expect(label).to_have_text("Recent clip" if mode == "clip" else "Live HLS", timeout=35000)
        page.wait_for_function("loads.length === 1 && loads[0].frames > 15")
        if mode == "outage":
            # The encoder now serves the same playlist indefinitely. The
            # first immediate restart can decode those segments a second
            # time. That still cannot establish a fresh live window.
            cancel = tile.get_by_role("button", name="Cancel retry")
            expect(cancel).to_be_visible(timeout=52000)
            expect(tile).to_contain_text("Stream interrupted")
            assert len(masters) == 2 and lists[-1][1] == 3, log
            before = (len(lists), len(segments))
            page.wait_for_timeout(5000)
            expect(label).not_to_have_text("Live HLS")
            assert before == (len(lists), len(segments)), log
            restored = True
            page.wait_for_function("loads.length === 3 && loads[2].frames > 15", timeout=21000)
            expect(label).to_have_text("Live HLS", timeout=8000)
            loads = page.evaluate("loads")
            assert len(masters) == 3 and lists[-1][1] >= 40 and len(loads) == 3, log
            assert not loads[1].get("live"), ("Replayed footage was labelled live", loads)
            quiet = masters[-1] - (masters[0] + max(t for t, first, _ in lists if first <= 3))
            assert quiet >= 14 and loads[2]["time"] > 0 and not video.evaluate("v => v.paused"), (quiet, loads)
            print("PASS a frozen stream observed backoff and returned to new video", round(quiet, 1))
        elif mode == "reserve":
            page.evaluate("window.rollover={last:performance.now(),gap:0}")
            start = video.evaluate("v => v.currentTime")
            page.wait_for_timeout(20000)
            log["rollover"] = page.evaluate("rollover")
            assert segments[0] == 10 and max(segments) >= 15 and len(masters) == 1, log
            assert video.evaluate("v => v.currentTime") > start + 17, log
            assert log["rollover"]["gap"] < 2000, log
            expect(label).to_have_text("Live HLS")
            print("PASS delayed ISMAR playlist update with no visible stall", log["rollover"])
        elif mode == "reset":
            assert min(segments) >= 40, log
            # A browser can either accept the reset in place or need one
            # reload. Require actual pictures from beyond the first window
            # and measure the longest gap across both cases.
            end = (max(segments) - 40 + 1) * 2
            page.evaluate("window.rollover = {last:loads[0].last, gap:0}")
            restart_at = time.monotonic()
            page.wait_for_function("""end => {
              const latest = loads.at(-1);
              return latest.live && latest.frames > 15 &&
                (loads.length > 1 ? latest.time > 0 : latest.time > end + 3);
            }""", arg=end, timeout=22000)
            expect(label).to_have_text("Live HLS", timeout=8000)
            gap = log["gap"] = page.evaluate("rollover.gap")
            assert len(masters) in (1, 2) and 0 <= segments[-1] < 40, log
            assert page.evaluate("loads.length") == len(masters) and gap < 5000, log
            print("PASS a newer dated sequence resumed without a long stall", gap, "loads", len(masters))
        elif mode == "rendition":
            page.wait_for_function("loads[0].frames >= 66", timeout=16000)
            expect(label).to_have_text("Live HLS")
            assert len(masters) == 1 and len(segments) >= 3, log
            if engine == "webkit" and page.evaluate("navigator.platform.startsWith('Linux')"):
                assert set(quality) == {"a"} and video.evaluate("v => v.videoWidth") == 640, log
            print("PASS HLS wall renditions", quality)
        elif mode == "silent":
            silent_picture(page, video, label, masters, log)
        elif mode == "buffered":
            buffered_freeze(page, video, label, masters, log)
        elif mode == "clip":
            page.wait_for_function("document.querySelector('video').ended", timeout=20000)
            expect(tile).to_contain_text("Video ended.")
            expect(label).to_have_text("Paused")
            page.wait_for_timeout(4500)
            assert len(masters) == len(lists) == 1 and lists[0][2], log
        else:
            if mode == "pause":
                video.evaluate("v => v.pause()")
                expect(label).to_have_text("Paused")
            close = True
            until = time.monotonic() + 7
            while not lists[-1][2] and time.monotonic() < until:
                page.wait_for_timeout(100)
            assert lists[-1][2], log
            if mode == "closing":
                expect(label).to_have_text("Recent clip")
                silent_picture(page, video, label, masters, log, closing=True)
            if mode == "pause":
                page.wait_for_timeout(12500)
                expect(label).to_have_text("Paused")
                assert len(masters) == 1 and video.evaluate("v => v.paused"), log
                video.evaluate("v => v.play()")
            page.wait_for_function("loads.length === 2 && loads[1].frames > 15", timeout=18500)
            expect(label).to_have_text("Live HLS", timeout=8000)
            a, b = page.evaluate("loads")
            assert len(masters) == 2 and min(segments) < 30 <= max(segments), log
            assert b["time"] > 0 and b["last"] > b["start"] and b["frames"] > 15
            if mode == "closing":
                tail = next((first + 8) * 2 for _, first, closed in lists if closed)
                assert a["time"] >= tail - .5, (a, log)
            if lose_segment:
                assert len(missing) == 1 and len(masters) == 2, log
                lost = next(first + 4 for _, first, closed in lists if closed)
                assert lost - 1 in segments and a["time"] >= lost * 2 - .5, (a, log)
                assert b["start"] - a["last"] < 5200, (a, b)
            if mode == "restart":
                # Trigger before the ordinary stalled-playback watchdog fires.
                assert b["start"] - a["last"] < 6500, (a, b)
            print("PASS", mode, "reopened once with new video", a, b)
            if mode == "repeated":
                # The replacement playlist also ends before playback
                # stabilises. Wait instead of immediately swapping decoder.
                second_end = True
                cancel = tile.get_by_role("button", name="Cancel retry")
                expect(cancel).to_be_visible(timeout=23500)
                expect(tile).to_contain_text("Stream interrupted")
                assert len(masters) == 2 and lists[-1][2], log
                quiet_start = time.monotonic()
                counts = len(lists), len(segments)
                page.wait_for_timeout(4500)
                expect(label).not_to_have_text("Live HLS")
                assert counts == (len(lists), len(segments)), log
                page.wait_for_function("loads.length === 3 && loads[2].frames > 15", timeout=21000)
                expect(label).to_have_text("Live HLS")
                assert len(masters) == 3 and masters[2] - quiet_start >= 13.5, log
                assert max(segments) >= 60 and 60 <= lists[-1][1], log
                print("PASS backoff after a second playlist closure and new footage")
        by_button(wall, "Close extensions").click()
        expect(video).to_have_count(0)
        counts = len(masters), len(lists), len(segments)
        page.wait_for_timeout(3000)
        assert counts == (len(masters), len(lists), len(segments)), log
        assert not report["errors"], report["errors"]
    finally:
        log["frames"] = page.evaluate("window.loads")
        page.close()


with TemporaryDirectory() as temp, sync_playwright() as pw:
    pattern = Path(temp)
    # Keep every advertised segment available through the startup, frame and
    # close deadlines plus the five-segment window. On slower software GL,
    # WebKit was reaching a16.ts before the rendition assertion completed.
    patterns = [("320x180", "s", 240), ("640x360", "a", 120), ("1280x720", "b", 120)]
    if engine == "webkit":
        patterns.append(("640x360", "r", 120))
    for size, prefix, seconds in patterns:
        duration = 4 if prefix == "r" else 2
        subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", f"testsrc2=size={size}:rate=12",
                        "-t", str(seconds), "-an", "-pix_fmt", "yuv420p", "-c:v", "libx264", "-threads", "1",
                        "-preset", "ultrafast", "-g", str(12 * duration), "-sc_threshold", "0", "-f", "hls", "-hls_time", str(duration),
                        "-hls_list_size", "0", "-hls_segment_filename", prefix+"%d.ts", prefix+".m3u8"],
                       cwd=temp, check=True)
    browser = launch(pw, engine)
    try:
        for case in ("restart", "pause", "clip", "buffered", "silent", "closing", "outage", "rendition", "reset", "repeated", "missing", "missing-tail"):
            check(case)
        if engine == "webkit":
            check("reserve")
        print("PASS live recovery, pause, finite video, buffered stall, frozen playlist and wall quality")
    finally:
        (out/"report.json").write_text(json.dumps(report, indent=2))
        browser.close()
