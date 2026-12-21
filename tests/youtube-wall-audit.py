"""Optional live-provider check. Record actual frame deltas, separate from mocked API tests."""
import json
import re
import time
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright, expect, Error
from browser_helpers import BASE, OUTPUT, launch, new_page, extension

camera_source = (Path(__file__).resolve().parents[1]/"src/featuredCameras.ts").read_text()
ids = re.findall(r'id: "(live-[^"]+)"',camera_source.split('const youtubeLiveSources')[1].split('function publicYouTubeCamera')[0])
assert len(ids)==len(set(ids))==16
out = OUTPUT / "youtube-wall"
out.mkdir(parents=True,exist_ok=True)
errors, failures, samples = [], set(), {}
report = {"verified":[],"errors":errors,"count":len(ids)}


def check():
    page.add_init_script(f"""if(window===window.top) {{
      localStorage.setItem('turboworld.wallIds', JSON.stringify({json.dumps(ids)}));
      localStorage.setItem('turboworld.wallLayout', JSON.stringify('grid'));
    }}""")
    page.on("requestfailed",lambda req: failures.add(((urlparse(req.url).hostname or ""),req.failure)))
    page.on("response",lambda res: failures.add(((urlparse(res.url).hostname or ""),str(res.status))) if res.status>=400 else None)
    page.goto(BASE, wait_until="domcontentloaded")
    dialog=extension(page,"Camera wall")
    tiles=dialog.locator(".tw-youtube-player")
    expect(tiles).to_have_count(16)
    expect(tiles.locator("iframe")).to_have_count(16)
    expect(dialog.locator(".tw-wall-toolbar")).to_contain_text("16 / 16 sources")
    start = time.monotonic()
    while time.monotonic()-start < 45:
        page.wait_for_timeout(1500)
        for index, frame in enumerate(page.main_frame.child_frames):
            try:
                if not (urlparse(frame.url).hostname or "").endswith("youtube-nocookie.com"):
                    continue
                value = frame.evaluate("""() => {
                  const v = document.querySelector('video');
                  if(!v || !v.videoWidth || v.paused) return null;
                  const q=v.getVideoPlaybackQuality();
                  return {time:v.currentTime,frames:q.totalVideoFrames-q.droppedVideoFrames,width:v.videoWidth};
                }""")
                if not value: continue
                index = int(frame.frame_element().evaluate("el=>Array.from(document.querySelectorAll('.tw-youtube-player iframe')).indexOf(el)"))
                if not 0 <= index < len(ids): continue
                key = ids[index]
                first = samples.setdefault(key,{"first":value})["first"]
                samples[key]["last"] = value
                if value["time"] > first["time"]+1 and value["frames"]>first["frames"]+5 and key not in report["verified"]:
                    report["verified"].append(key)
            except Error:
                continue
        if len(report["verified"])==16: break
        if time.monotonic()-start > 23 and tiles.locator("[role=status]").filter(has_text="unavailable").count()==16:
            break
    report["elapsed"] = round(time.monotonic()-start,1)
    report["frames"] = samples
    report["labels"] = dict(zip(ids,tiles.locator("[role=status]").all_inner_texts(),strict=True))
    report["failures"] = sorted(failures)
    report["claimedLive"] = dialog.locator('.tw-youtube-player[data-live-confirmed=true]').count()
    report["summary"] = dialog.locator(".tw-wall-toolbar h3").inner_text()
    page.screenshot(path=out/"youtube-wall.png")
    print("16 external players,",len(report["verified"]),"with verified advancing video",report["summary"],flush=True)
    if not samples:
        expect(dialog.locator(".tw-wall-toolbar")).to_contain_text("0 playing · 0 live")
    page.keyboard.press("Escape")
    expect(tiles).to_have_count(0)
    assert not errors, sorted(set(errors))
    if len(report["verified"])!=16:
        raise SystemExit("External YouTube playback incomplete, see youtube-wall.json for provider and transport results")


with sync_playwright() as p:
    browser=launch(p)
    page=new_page(browser,1440,960,"atlas",errors)
    try:
        check()
    finally:
        (out/"youtube-wall.json").write_text(json.dumps(report,indent=2))
        browser.close()
