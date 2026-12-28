"""Run an uninterrupted wall of real periodic images on a local production preview.

Only the camera requests go to the operators. Other application feeds return
empty unavailable results for this test. The clock and polling periods are
unaltered. No downloaded image or access token goes in the JSON diagnostics.
"""
import argparse
from datetime import datetime, timezone
import json
import re
import time
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from browser_helpers import BASE, OUTPUT, by_button, extension, launch, new_page


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--minutes", type=int, default=65)
minutes = parser.parse_args().minutes
if not 1 <= minutes <= 360 or urlsplit(BASE).hostname not in ("localhost","127.0.0.1","terminal.local"):
    parser.error("Use a local TurboWorld build and a duration between 1 and 360 minutes")
out = OUTPUT / "wall-endurance"
out.mkdir(exist_ok=True,parents=True)
source = (Path(__file__).resolve().parents[1] / "src" / "observationCameras.ts").read_text()
ids = ["fintraffic-" + preset for preset in re.findall(r'preset: "(C[0-9]+)"',source)]
assert 3 <= len(ids) <= 16
report = {"started": datetime.now(timezone.utc).isoformat(), "minutes":minutes,
          "samples":[], "errors":[], "http":[], "unrelatedFeeds":"disabled in test"}

observe = """(ids => {
  localStorage.setItem('turboworld.wallIds', JSON.stringify(ids));
  localStorage.setItem('turboworld.wallLayout', '"grid"');
  const fetch = window.fetch;
  window.fetch = function(input,options) {
    const url = new URL(input instanceof Request ? input.url : input,location.href);
    if (url.origin===location.origin && url.pathname.startsWith('/api/'))
      return Promise.resolve(Response.json({status:'unavailable',items:[],source:'Wall endurance check',
        error:'Other feeds disabled for this check',updatedAt:new Date().toISOString()}));
    return fetch.apply(this,arguments);
  };
  const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL);
  const p = window.imageProbe = {created:0,released:0,refs:new Set()};
  URL.createObjectURL = value => {
    const url = create(value);
    if (value.type?.startsWith('image/')) {p.refs.add(url);p.created++}
    return url;
  };
  URL.revokeObjectURL = url => {
    if(p.refs.delete(url)) p.released++;
    return revoke(url);
  };
})(%s)""" % json.dumps(ids)

# Compare real image bytes already held by this page. An HTTP 200 alone
# does not prove a snapshot changed. Never fetch the operator twice.
read_wall = """async () => {
  const {created,released,refs} = imageProbe;
  const pictures = await Promise.all([...document.querySelectorAll('.tw-camera-player')].map(async el => {
    const img = el.querySelector('img');
    const record = {id:el.dataset.cameraId, label:el.querySelector('[role=status]')?.textContent,
                    width:img?.naturalWidth || 0};
    if(!img?.complete || !refs.has(img.src)) return record;
    const bytes = await (await fetch(img.src)).arrayBuffer();
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
    record.image = [...digest].map(x=>x.toString(16).padStart(2,'0')).join('').slice(0,20);
    return record;
  }));
  return {pictures,created,released,held:refs.size};
}"""


def run(browser):
    page = new_page(browser,1440,960,"atlas",report["errors"])
    cdp = page.context.new_cdp_session(page)
    page.add_init_script(observe)
    start=time.monotonic()

    def response(event):
        url=urlsplit(event.url)
        if url.hostname=="weathercam.digitraffic.fi":
            report["http"].append([round(time.monotonic()-start,1),url.path,event.status])

    page.on("response",response)
    page.goto(BASE,wait_until="domcontentloaded")
    dialog = extension(page,"Camera wall")
    by_button(dialog,"Fit grid").click()
    expect(dialog.locator(".tw-camera-tile")).to_have_count(len(ids))
    page.wait_for_function("""n=>[...document.querySelectorAll('.tw-camera-player img')].filter(
      img=>img.complete && img.naturalWidth>0).length===n""",arg=len(ids),timeout=55000)
    assert dialog.locator("video,iframe").count()==0
    changes={key:set() for key in ids}
    start_samples=time.monotonic()
    before_outage=None
    for minute in range(minutes+1):
        page.wait_for_timeout(max(1,(start_samples + 60*minute-time.monotonic())*1000))
        # Skip one due refresh when running for at least 25 minutes. Check
        # that existing images survive and one new batch loads on return.
        if minutes>=25 and minute==19:
            before_outage=len(report["http"])
            page.context.set_offline(True)
            page.wait_for_function("!navigator.onLine")
        if minutes>=25 and minute==21:
            assert len(report["http"])==before_outage
            old_count = page.evaluate("imageProbe.created")
            page.context.set_offline(False)
            page.wait_for_function("navigator.onLine")
            page.wait_for_function("n=>imageProbe.created>=n",arg=old_count+len(ids),timeout=50000)
        offline = minutes>=25 and 19<=minute<21
        label = "Offline" if offline else "Snapshot"
        # An image can be decoding while the previous object URL is still
        # painted. Wait until every tile has settled before reading bytes.
        page.wait_for_function("""([n,label])=>imageProbe.refs.size===n &&
            [...document.querySelectorAll('.tw-camera-player')].every(el=>{
              const img=el.querySelector('img');
              return img?.complete && img.naturalWidth>0 && imageProbe.refs.has(img.src)
                  && el.querySelector('[role=status]')?.textContent.trim()===label
            })""",arg=[len(ids),label],timeout=40000)
        state=page.evaluate(read_wall)
        assert {pic["id"] for pic in state["pictures"]}==set(ids)
        assert state["created"]-state["released"]==state["held"]==len(ids)
        for picture in state["pictures"]:
            assert picture["image"] and picture["width"]>0
            changes[picture["id"]].add(picture["image"])
        cdp.send("HeapProfiler.collectGarbage")
        state.update(elapsed=round(time.monotonic()-start_samples,1),offline=offline,
                     heapMiB=round(cdp.send("Runtime.getHeapUsage")["usedSize"]/1048576,1),
                     **cdp.send("Memory.getDOMCounters"))
        report["samples"].append(state)
        report["distinctImages"]={key:len(values) for key,values in changes.items()}
        print(minute, label, "images",state["created"],"released",state["released"],
              "retained",state["held"],"heap",state["heapMiB"],"MiB",flush=True)
        assert not report["errors"],report["errors"]
        if minute in (0,20,minutes):
            page.screenshot(path=out/f"wall-{minute}.png",scale="css")
        (out/"report.json").write_text(json.dumps(report,indent=2))
    by_button(dialog,"Edit wall").click()
    by_button(dialog,"Close extensions").click()
    page.wait_for_function("imageProbe.refs.size===0")
    report["afterClose"]=page.evaluate("({created:imageProbe.created,released:imageProbe.released})")
    assert report["afterClose"]["created"]==report["afterClose"]["released"]
    if minutes>=12:
        assert state["created"]>=2*len(ids)
        assert any(count>1 for count in report["distinctImages"].values())
    assert state["heapMiB"]<report["samples"][0]["heapMiB"]+25
    assert not report["errors"],report["errors"]


with sync_playwright() as pw:
    browser=launch(pw)
    try:
        run(browser)
    except Exception:
        for context in browser.contexts:
            for page in context.pages:
                page.screenshot(path=out/"failure.png",scale="css")
        raise
    finally:
        (out/"report.json").write_text(json.dumps(report,indent=2))
        browser.close()
