"""Observe each curated source in TurboWorld's real player on a local Vite dev server.

Only the empty host document is local to the test. The catalogue, player code,
operator pages, media, frame counters and playback clocks are real. No credentials
or signed URLs appear in the output. An iframe load never counts as playback.
Set TW_REGIONAL_CAMERAS=1 for a bounded operator sample from the regional index.
TW_REGIONAL_IDS accepts 1–24 unique IDs. Caltrans entries must be eligible
for preview in the current California feed. Other IDs use the local catalogue.
This mode spaces starts for each operator by a minute and stops on access limits.
"""
import json
import os
import re
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse
from browser_helpers import launch, mark_playback_runs
from playwright.sync_api import sync_playwright, Error

base = os.getenv("TURBOWORLD_TEST_URL", "http://127.0.0.1:4175").rstrip("/")
if urlparse(base).hostname not in {"127.0.0.1", "localhost", "terminal.local"}:
    raise ValueError("Use the local Vite dev server")
out = Path(os.getenv("TURBOWORLD_TEST_OUTPUT", "playwright-results/cameras"))
out.mkdir(parents=True, exist_ok=True)
engine = os.getenv("TW_CAMERA_ENGINE", "chromium")
regional = os.getenv("TW_REGIONAL_CAMERAS") == "1"
sample = ["drivebc-426", "hktd-H429F", "qld-1", "fintraffic-C0150301", "irca-hellisheidi_1",
          "lta-2701", "lta-2702", "lta-2704", "lta-4703", "lta-4712", "lta-4713", "lta-4798", "lta-4799",
          "ingv-etna", "ingv-eolie",
          "ismar-south", "ismar-west", "ismar-underwater", "ismar-riva",
          "ingv-emov", "ingv-emot", "ingv-ent", "ingv-emct", "ingv-vlvh", "ingv-vvt", "ingv-scv", "ingv-sct",
          "sdot-0230", "sdot-0261", "sdot-0302", "sdot-0303", "sdot-0389", "sdot-0432",
          "mdsha-d6015dff0075004f0060d336c4235c0a", "mdsha-000109f6004b00a6004af03676235daa",
          "mdsha-00012848007300bc004c823633235daa", "mdsha-15026b78004600330063d336c4235c0a",
          "mdsha-c1000a2d004700e700498436cf235d0a", "mdsha-30001ac501a600d60057fa36c4235c0a",
          "vegvesen-1029002_1", "vegvesen-0329007_1", "vegvesen-3001093_1",
          "vegvesen-1829016_2", "vegvesen-3000078_2", "vegvesen-3000806_1",
          "vegvesen-0629020_2", "vegvesen-0629021_2", "vegvesen-1429020_1", "vegvesen-1229034_2",
          "iowa-dqtv37", "iowa-bntv01", "iowa-dmtv028", "iowa-cbtv67", "iowa-wltv02", "iowa-crtv33",
          "nps-yell-mammoth_electric", "nps-yell-mammoth_parade", "nps-yell-washburn_sw", "nps-yell-washburn_ne",
          "nps-glac-ApgarLookout-01", "nps-glac-LakeMcDonald1", "nps-glac-lakemcdonaldptz",
          "nps-glac-MiddleForkBridge", "nps-mora-mountain", "nps-mora-east", "nps-mora-west",
          "nps-mora-tatoosh", "nps-mora-longmire", "nps-lavo-kyvc_webcam1", "nps-zion-camera2",
          "nps-grca-air", "nps-mora-air",
          "klcg-T000046", "klcg-T000002", "klcg-T000003", "klcg-T000007",
          "eso-vlt1", "eso-vlt99",
          "dwd-Hamburg-SO", "dwd-Wasserkuppe-SW", "dwd-Offenbach-W", "npolar-zeppelin",
          "moej-113", "jma-10401", "jcg-soyamisaki_lt", "moej-43", "jma-10403",
          "jcg-inubosaki_lt", "moej-51", "jma-11401", "usap-torgersen", "usap-palmer",
          "usap-obhill", "usap-pier", "usap-aro", "usap-darksector",
          "geoslope-FOXRB", "geoslope-FOXVF", "usgs-021989773", "arso-1402-n", "sct-nc85",
          "cita-3", "dgt-3", "lyon-CWL9018", "calgary-0"]
chosen = os.getenv("TW_REGIONAL_IDS")
if chosen is not None:
    sample = [key.strip() for key in chosen.split(",")]
    if (not regional or not 1 <= len(sample) <= 24 or len(sample) != len(set(sample))
            or any(not re.fullmatch(r"[A-Za-z0-9_-]{1,90}", key) for key in sample)
            or os.getenv("TW_CAMERA_MATCH")):
        raise ValueError("Provide 1–24 unique regional IDs without TW_CAMERA_MATCH")
kinds = os.getenv("TW_CAMERA_TYPES", "hls,clip,snapshot,embed,youtube").split(",")
harness = base + "/__camera-audit"
rows, errors = [], []

def media_sample(page):
    for frame in page.frames:
        try:
            value = frame.evaluate("""() => {
              const v = document.querySelector('video');
              const q = v?.getVideoPlaybackQuality?.();
              if (v && v.videoWidth && v.videoHeight && !v.paused && !v.seeking && v.readyState >= 2 &&
                  Number.isInteger(q?.totalVideoFrames) && Number.isInteger(q.droppedVideoFrames) &&
                  q.droppedVideoFrames >= 0 && q.totalVideoFrames > q.droppedVideoFrames) return {
                session:window.playbackRun(v),
                label:document.querySelector(".tw-camera-playback-status")?.textContent,
                seconds:v.currentTime, frames:q.totalVideoFrames - q.droppedVideoFrames,
                width:v.videoWidth, height:v.videoHeight, mse:v.currentSrc.startsWith('blob:')
              };
              const image = document.querySelector('.tw-camera-picture img');
              return image?.complete && image.naturalWidth
                ? {imageWidth:image.naturalWidth,imageHeight:image.naturalHeight} : null;
            }""")
            if value:
                return value
        except Error:
            continue
    return None

# Operator iframes may need WPE's native HLS demuxer. Set the default before
# starting Playwright. Its driver inherits the environment at startup and
# launches the browser later, even if Python's environment has since changed.
if engine == "webkit" and sys.platform.startswith("linux"):
    os.environ.setdefault("WEBKIT_GST_ENABLE_HLS_SUPPORT", "1")

with sync_playwright() as p:
    browser = launch(p, engine)
    page = browser.new_page(viewport={"width": 720, "height": 720})
    mark_playback_runs(page)
    page.on("pageerror", lambda e: errors.append(str(e).splitlines()[0][:200]))
    failures, restricted, recent = set(), set(), {}
    def observe(response):
        if chosen and (response.status in (401, 403, 429) or
                       (response.status >= 400 and response.headers.get("retry-after"))):
            restricted.add(urlparse(response.url).hostname)
        if response.status >= 400:
            failures.add(f"{urlparse(response.url).hostname} HTTP {response.status}")
    page.on("response", observe)
    page.on("requestfailed", lambda req: failures.add(f"{urlparse(req.url).hostname} {req.failure}"))
    page.route(harness, lambda route: route.fulfill(
        content_type="text/html", body="<!doctype html><style>body{background:#07151f;color:white}main{width:680px}</style><main></main>"))
    page.goto(harness)
    native_hls = page.evaluate("document.createElement('video').canPlayType('application/vnd.apple.mpegurl')")
    entries = page.evaluate("""async sample => {
      const {default: Refresh} = await import('/@react-refresh');
      Refresh.injectIntoGlobalHook(window);
      window.$RefreshReg$ = () => {};
      window.$RefreshSig$ = () => type => type;
      window.__vite_plugin_react_preamble_installed__ = true;
      const [{default:React}, dom, {default:CameraPlayer}, {featuredCameras,featuredStreams,natureCameras}] =
        await Promise.all([import('/node_modules/.vite/deps/react.js'),
        import('/node_modules/.vite/deps/react-dom_client.js'),import('/src/CameraPlayer.tsx'),
        import('/src/featuredCameras.ts')]);
      const root = (dom.createRoot || dom.default.createRoot)(document.querySelector('main'));
      const items = sample ? [] : [...featuredCameras,...featuredStreams,...natureCameras];
      if (sample) {
        const {publicCameras} = await import('/src/publicCameraDirectory.js');
        let roads = [];
        if (sample.some(key => key.startsWith('caltrans-'))) {
          // Camera numbers can move or disappear. Use only entries from
          // the current public catalogue that the wall itself would offer.
          const {isPreviewRoad} = await import('/src/previewRoads.js');
          const reply = await fetch('/api/feed?kind=cameras&region=california');
          if (!reply.ok) throw new Error("California camera directory failed " + reply.status);
          roads = (await reply.json()).items.filter(isPreviewRoad);
        }
        for (const id of sample) {
          const directory = id.startsWith('caltrans-') ? roads : publicCameras;
          const camera = directory.find(c => c.id === id);
          if (!camera) throw new Error("Missing regional sample " + id);
          items.push(camera);
        }
      }
      for (const region of sample ? [] : ['london','california']) {
        const reply = await fetch('/api/feed?kind=cameras&region='+region);
        const camera = (await reply.json()).items.find(c=>c.details.status==='available');
        if (camera) items.push(camera);
      }
      window.render = (i) => {
        if (i < 0) return root.render(null);
        const camera = items[i];
        const playbackOnly = Boolean(sample && camera.id.startsWith('caltrans-'));
        root.render(React.createElement(CameraPlayer, {key:camera.id,camera,playbackOnly}));
      };
      return items.map((c,i)=>({
        index:i, id:c.id, type:c.details.mediaType, title:c.title,
        // Record only canonical public HLS paths from approved catalogues.
        // Never export a redirected URL, a query token or a custom camera.
        ...(sample && c.details.mediaType==='hls' && /^https:[/][/][^?#@]+[.]m3u8$/.test(c.details.streamUrl)
          ? {published:c.details.streamUrl} : {}),
      }));
    }""", sample if regional else None)
    expected = [e for e in entries if e["type"] in kinds and os.getenv("TW_CAMERA_MATCH", "") in e["id"]]
    try:
        if chosen:
            assert [e["id"] for e in expected] == sample, "Selection excluded by TW_CAMERA_TYPES"
        for entry in expected:
            page.evaluate("() => render(-1)")
            page.wait_for_timeout(150)
            if chosen:
                # Take the previous source off screen before the quiet period.
                # Both Italian networks publish through the same GARR service.
                network = entry["id"].split("-", 1)[0]
                if network in ("ingv", "ismar"):
                    network = "garr"
                if network in recent:
                    page.wait_for_timeout(max(0, recent[network]+60-time.monotonic())*1000)
                assert not restricted, f"Operator access restricted on {sorted(restricted)}"
                recent[network] = time.monotonic()
            failures.clear()
            opened = datetime.now(timezone.utc).isoformat()
            page.evaluate("i => render(i)", entry["index"])
            page.locator(".tw-camera-player").wait_for()
            status = page.locator(".tw-camera-playback-status").first
            first = last = None
            result = "unverified"
            started = time.monotonic()
            while time.monotonic() - started < 26:
                page.wait_for_timeout(600)
                last = media_sample(page)
                if last and "imageWidth" in last:
                    result = "snapshot" if entry["type"] == "snapshot" else "snapshot fallback"
                    break
                # Compare clocks and decoded frames on a single transport.
                # A fallback between MediaSource and native video starts over.
                if last and (not first or first["session"] != last["session"] or first["mse"] != last["mse"] or
                             last["seconds"] < first["seconds"] or last["frames"] < first["frames"]):
                    first = last
                seconds, frames = (2.5, 12) if regional and entry["type"] == "hls" else (1, 4)
                if first and last and last["seconds"] > first["seconds"] + seconds and last["frames"] > first["frames"] + frames:
                    if regional and entry["type"] == "hls" and last.get("label") != "Live HLS":
                        continue
                    result = "advancing frames"
                    break
                if status.count() and "unavailable" in status.inner_text().lower():
                    break
            label = status.inner_text() if status.count() else ""
            if regional and entry["type"] == "hls" and result == "advancing frames" and label != "Live HLS":
                result = "unverified"
            # An animated CHART outage slate also has a moving clock and
            # frame counter. Independently check the same advancing video
            # before including a Maryland view in the playback evidence.
            verification = {}
            if entry["id"].startswith("mdsha-") and result == "advancing frames":
                signal = page.evaluate("""async session => {
                  const {chartSignal} = await import("/src/chartSignal.js");
                  const video = document.querySelector("video");
                  if (!video || !video.videoWidth) return "unchecked";
                  const time = video.currentTime;
                  const picture = chartSignal(video);
                  picture();
                  await new Promise(resolve => setTimeout(resolve, 750));
                  if (!video.isConnected || video.paused || video.seeking || video.currentTime <= time ||
                      window.playbackRun(video) !== session) return "unchecked";
                  return picture();
                }""", last["session"])
                verification["trafficPicture"] = signal
                label = status.inner_text() if status.count() else ""
                if signal != "clear" or label != "Live HLS":
                    result = "unverified"
            row = {**entry, **verification, "result": result, "label": label, "first": first, "last": last,
                   "opened": opened, "checked": datetime.now(timezone.utc).isoformat(),
                   "failures": sorted(failures)[:10], "elapsed": round(time.monotonic()-started, 2)}
            rows.append(row)
            print(entry["id"], result, label, row["failures"][:2], flush=True)
            if regional:
                # Test playback without keeping copies of municipal traffic images.
                if entry["type"] == "hls":
                    assert not page.locator(".tw-camera-record-start").count()
                    if entry["id"].startswith("ismar-"):
                        player = page.locator(".tw-camera-player")
                        assert "CNR-ISMAR via GARR TV" in player.inner_text()
                        assert player.get_by_role("link",name="CC BY 4.0").get_attribute("href") == (
                            "https://creativecommons.org/licenses/by/4.0/")
                    if entry["id"].startswith("ingv-"):
                        player = page.locator(".tw-camera-player")
                        assert "INGV" in player.inner_text() and "Pin at" in player.inner_text()
                        assert player.get_by_role("link", name="CC BY 4.0").get_attribute("href") == (
                            "https://creativecommons.org/licenses/by/4.0/")
                        player.locator("summary").filter(has_text="Source and authors").click()
                        assert ("Lodato L." in player.inner_text()) == (entry["id"] == "ingv-eolie")
                        doi = "etna" if entry["id"] == "ingv-etna" else "aeolian"
                        assert player.locator("details a").get_attribute("href") == (
                            f"https://doi.org/10.13127/{doi}/tvchn")
                elif result == "snapshot":
                    assert label == "Snapshot", label
                    if entry["id"].startswith("fweu-"):
                        player = page.locator(".tw-camera-player")
                        url = "https://www.foto-webcam.eu/webcam/" + entry["id"][5:] + "/"
                        photo = player.locator(".tw-camera-picture a.tw-photo-page")
                        assert (last["imageWidth"], last["imageHeight"]) == (720, 405), last
                        assert "www.foto-webcam.eu" in player.inner_text()
                        assert photo.get_attribute("href") == url
                        assert photo.locator("img").evaluate("img => getComputedStyle(img).objectFit") == "contain"
                    if entry["id"].startswith("galicia-"):
                        player = page.locator(".tw-camera-player")
                        assert "Snapshot file updated" in player.inner_text()
                        assert player.locator(".tw-camera-picture img").get_attribute("src").startswith("blob:")
                        assert player.locator('a[href$="/aviso-legal"]').count() == 1
                    if re.fullmatch(r"nps-[a-z]{4}-air", entry["id"]):
                        assert "NPS observation time" in page.locator(".tw-camera-player").inner_text()
                    if entry["id"].startswith(("moej-", "jma-")):
                        assert "Operator time" in page.locator(".tw-camera-player").inner_text()
                    if entry["id"].startswith("sct-"):
                        panel = page.locator(".tw-camera-player")
                        assert "Generalitat de Catalunya" in panel.inner_text()
                        assert "704 × 480" in panel.inner_text()
                        assert panel.locator(".tw-camera-picture img").get_attribute("src").startswith("blob:")
                        assert panel.get_by_role("link", name="View the photo sequence at SCT").get_attribute(
                            "href") == "https://mct.gencat.cat/mct2bo/RenderService?sctidcam=" + entry["id"][4:] + ".gif"
                    if entry["id"].startswith("usgs-"):
                        panel = page.locator(".tw-camera-player")
                        assert "U.S. Geological Survey" in panel.inner_text()
                        assert "Snapshot file updated" in panel.inner_text()
                        assert panel.locator(".tw-camera-picture img").get_attribute("src").startswith("blob:")
                    if entry["id"].startswith("arso-"):
                        panel = page.locator(".tw-camera-player").inner_text()
                        assert "Operator time" in panel and "Vir: ARSO" in panel
                        assert page.get_by_role("link", name="Slovenian Environment Agency · Terms").get_attribute(
                            "href") == "https://vreme.arso.gov.si/pogoji-ponovne-uporabe"
                    if entry["id"].startswith("lta-"):
                        panel = page.locator(".tw-camera-player").inner_text()
                        assert "Operator time" in panel and "25 minutes" in panel
                        assert page.get_by_role("link", name=re.compile("LTA Traffic Images")).get_attribute(
                            "href") == "https://data.gov.sg/open-data-licence"
                    if entry["id"].startswith("geoslope-"):
                        panel = page.locator(".tw-camera-player").inner_text()
                        assert "Captured" in panel and "Archive may lag" in panel
                    if entry["id"].startswith(("usap-", "ingv-", "eso-")):
                        assert "Snapshot file updated" in page.locator(".tw-camera-player").inner_text()
                    if entry["id"].startswith(("dwd-", "npolar-", "ingv-", "eso-")):
                        assert page.get_by_role("link", name="CC BY 4.0").get_attribute("href") == (
                            "https://creativecommons.org/licenses/by/4.0/")
                continue
            if result in {"advancing frames", "snapshot", "snapshot fallback"} or entry["type"] == "youtube" and not any(r["type"] == "youtube" for r in rows[:-1]):
                page.screenshot(path=out / f"{engine}-{entry['id']}.png")
    finally:
        # Preserve unfinished work in the evidence when a browser exits
        # during playback. An empty report must never look like a clean run.
        pending = [e["id"] for e in expected[len(rows):]]
        unverified = [r["id"] for r in rows if r["result"] !=
                      ("snapshot" if r["type"] == "snapshot" else "advancing frames")] + pending
        (out / f"{engine}-providers.json").write_text(json.dumps({
            "checkedAt": datetime.now(timezone.utc).isoformat(), "browser": engine,
            "version": browser.version, "nativeHls": native_hls, "entries": rows,
            "pending": pending, "unverified": unverified, "pageErrors": errors,
        }, indent=2) + "\n")
        browser.close()
    assert [r["id"] for r in rows] == [e["id"] for e in expected]
    assert rows
    assert not errors, errors
    assert not restricted, f"Operator access restricted on {sorted(restricted)}"
    if "hls" in kinds and not os.getenv("TW_CAMERA_MATCH") and (not chosen or any(e["type"] == "hls" for e in expected)):
        assert any(r["type"] == "hls" and r["result"] == "advancing frames" for r in rows)
    assert not unverified, f"Playback or snapshot unavailable for {len(unverified)} source(s): {unverified}"
