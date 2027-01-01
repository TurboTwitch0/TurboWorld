"""Replay actual regional and station reports on their provider clocks.

The simulated slow response deliberately ignores AbortSignal. The camera
must still ignore it after Unfollow. Unrelated API feeds are disabled.
"""
import csv
from datetime import datetime, timedelta
import json
import os
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
from browser_helpers import BASE, OUTPUT, launch, new_page, by_button, extension

data = json.loads((Path(__file__).parent / "fixtures/scan-continuity.json").read_text())
engine = os.getenv("TW_ENGINE", "chromium")
out = OUTPUT / ("continuity-" + engine)
out.mkdir(exist_ok=True, parents=True)
errors = []
results = {"engine":engine, "source":data["provenance"], "errors":errors}
replay = """(data => {
  // The replay advances by report time. Poll deadlines also use elapsed
  // time, so keep both clocks on the same timeline. Otherwise a slow GL
  // startup can spend the next scan before the first Follow click.
  const epoch = Date.parse(data[data.test][0].updatedAt);
  // Keep a fraction of real elapsed time between reports. Freezing this
  // clock completely also freezes Cesium's time-sliced imagery queue.
  const realNow = performance.now.bind(performance);
  const origin = realNow();
  Object.defineProperty(performance, "now", {
    value: () => Date.now() - epoch + (realNow() - origin) / 25
  });
  const original = window.fetch;
  window.areas = [];
  window.stationRequests = 0;
  if (data.test === 'station') {
    // A pagehide or export can occur in the same turn that paints the
    // report, before a passive React effect runs.
    const observer = new MutationObserver(() => {
      if (document.querySelector('.cinema-satellite-status')?.textContent.trim() !== 'Current position') return;
      observer.disconnect();
      dispatchEvent(new Event('tw-history-flush'));
      window.firstVisibleStation = JSON.parse(localStorage.getItem('turboworld.history') || '[]');
    });
    observer.observe(document, {childList:true, subtree:true, characterData:true});
  }
  window.fetch = async function(input, options) {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    if (!url.pathname.startsWith('/api/')) return original.apply(this, arguments);
    const kind = url.searchParams.get('kind');
    if (kind === 'flights' && data.test === 'flights') {
      const [lat,lon] = ['lat','lon'].map(k=>Number(url.searchParams.get(k)));
      const index = areas.length;
      areas.push([lat,lon]);
      const scan = data.flights[Math.min(index,2)];
      // A successful poll can contain no positions or repeat an older point.
      // Only change the poll timestamp, never a measured position or its time.
      if (window.impaired === 'empty' || window.impaired === 'repeat')
        return Response.json({...scan, updatedAt:new Date().toISOString(),
          items:window.impaired === 'empty' ? [] : scan.items});
      if (window.impaired === 'failed') return Response.json({
        status:'unavailable', source:scan.source, items:[], updatedAt:new Date().toISOString(),
        error:'Controlled regional interruption', center:scan.center
      }, {status:503});
      if (index === 1 && data.delay) await new Promise(resolve=>{window.releaseScan=resolve});
      if (scan.center.lat === lat && scan.center.lon === lon) return Response.json(scan);
    }
    if (kind === 'iss' && data.test === 'station') {
      const i = stationRequests++;
      return Response.json(data.station[i === 0 || i === 2 ? 0 : 1]);
    }
    return Response.json({status:'unavailable', source:'Disabled for replay', items:[],
      updatedAt:new Date().toISOString()}, {status:503});
  };
})(%s);"""


def open_at(test, mode, delay=False):
    global page, start
    mobile = mode == "3d"
    page = new_page(browser, 390 if mobile else 1280, 844 if mobile else 860, mode, errors)
    page.on("console", lambda m: errors.append(m.text[:400])
            if m.type == "error" and m.text.startswith(("3D globe failed", "Atlas failed")) else None)
    page.set_default_timeout(40000)
    start = datetime.fromisoformat(data[test][0]["updatedAt"]) + timedelta(seconds=1)
    page.clock.set_fixed_time(start)
    page.add_init_script(replay % json.dumps(dict(data, test=test, delay=delay)))
    page.goto(BASE, wait_until="domcontentloaded")
    if mobile:
        nav = page.get_by_role("navigation", name="3D workspace tools")
        by_button(nav, "Space" if test == "station" else "Flights").tap()
    else:
        page.wait_for_function("document.querySelector('.world-map')?.dataset.trackedAircraft === '1'")


def resume(seconds):
    page.clock.set_fixed_time(start + timedelta(seconds=seconds))
    page.evaluate("window.dispatchEvent(new Event('pageshow'))")


def history():
    return page.evaluate("""() => {
      dispatchEvent(new Event("tw-history-flush"));
      return JSON.parse(localStorage.getItem("turboworld.history") || "[]");
    }""")


def assert_saved(key, n, rows=None):
    if rows is None:
        rows = history()
    expected = [feed["items"][0] for feed in data[key][:n]]
    def coordinates(row):
        return row["id"], row["time"], row["lat"], row["lon"]
    assert list(map(coordinates, rows)) == list(map(coordinates, expected)), [coordinates(r) for r in rows]
    assert all(r["positionStatus"] == "observed" for r in rows)


def wait_for_flight(mode, n):
    # Receiving a request is not the same as presenting its report. Wait
    # for the map to consume the exact fix before checking persisted data.
    page.wait_for_function("""([selector,t]) => JSON.parse(document.querySelector(selector)
        ?.dataset.motionSample || '{}')?.sourceTime === Date.parse(t)""",
        arg=[".immersive-globe" if mode == "3d" else ".world-map", data["flights"][n-1]["items"][0]["time"]])
    assert_saved("flights", n)


def flight(mode, delay=False):
    open_at("flights", mode, delay)
    globe = page.locator(".immersive-globe")
    if mode == "3d":
        page.locator(".cinema-flight-row-select").filter(has_text="RPA4537").tap()
        expect(globe).to_have_attribute("data-camera-mode", "follow", timeout=45000)
        by_button(page,"Cockpit").tap()
        expect(globe).to_have_attribute("data-camera-mode", "cockpit", timeout=45000)
    else:
        page.locator(".flight-row").filter(has_text="RPA4537").first.click()
        by_button(page, "Follow aircraft on the map").click()
        expect(by_button(page, "Stop following aircraft")).to_be_visible()
    resume(6)
    page.wait_for_timeout(350)
    assert page.evaluate("areas") == [[40.7,-74]], "Selecting an aircraft added an early poll"
    resume(9)
    page.wait_for_function("areas.length >= 2", timeout=10000)
    assert page.evaluate("areas") == [[40.7,-74], [40.8,-79.2]]
    if delay:
        page.wait_for_function("typeof releaseScan==='function'")
        by_button(page, "Stop following aircraft").click()
        page.evaluate("releaseScan()")
        page.wait_for_timeout(900)
        expect(page.get_by_label("Live flight region")).to_have_value("new-york")
        assert_saved("flights", 1)
        print("PASS delayed scan discarded after Unfollow")
    else:
        wait_for_flight(mode, 2)
        if mode == "3d":
            expect(globe).to_have_attribute("data-camera-mode", "cockpit")
            by_button(page,"Follow").tap()
        else:
            expect(page.get_by_label("Live flight region")).to_have_value("custom")
            expect(by_button(page,"Stop following aircraft")).to_be_visible()
        resume(18)
        page.wait_for_function("areas.length >= 3", timeout=10000)
        wait_for_flight(mode, 3)
        areas = page.evaluate("areas")
        assert areas == [[40.7,-74], [40.8,-79.2], [40.8,-79.2]], areas
        if mode == "3d":
            expect(globe).to_have_attribute("data-camera-mode", "follow")
        else:
            expect(by_button(page,"Stop following aircraft")).to_be_visible()
        results[mode] = areas
        page.screenshot(path=out/(mode+"-follow.png"), scale="css")
        print("PASS",mode,"three genuine reports across the scan boundary",areas)
    page.close()


def station():
    open_at("station","3d")
    panel = page.get_by_role("region", name="Space controls")
    status = panel.locator(".cinema-satellite-status")
    expect(status).to_have_text("Current position", timeout=30000)
    assert_saved("station",1,page.evaluate("firstVisibleStation"))
    assert_saved("station",1)
    resume(12)
    page.wait_for_function("stationRequests === 2")
    expect(panel.locator(".cinema-satellite-time time").first).to_have_attribute(
        "datetime", data["station"][1]["items"][0]["time"])
    assert_saved("station",2)
    by_button(panel,"Refresh").tap()
    page.wait_for_function("stationRequests === 3")
    expect(status).to_have_text("Last position")
    assert_saved("station",2)
    by_button(panel,"Refresh").tap()
    page.wait_for_function("stationRequests === 4")
    expect(status).to_have_text("Current position")
    assert_saved("station",2)
    check = panel.get_by_role("checkbox", name="Show ISS on globe")
    check.uncheck()
    check.check()
    page.get_by_role("button", name="Atlas & tools").click()
    expect(page.locator(".world-map")).to_be_visible(timeout=50000)
    dialog = extension(page, "Observed history")
    dialog.get_by_label("History source").select_option("iss")
    rows = dialog.locator("tbody tr")
    expect(rows).to_have_count(2)
    results["stationRequests"] = page.evaluate("stationRequests")
    assert results["stationRequests"] == 4, "Toggling or switching maps restarted the polling clock"
    with page.expect_download() as download:
        by_button(dialog,"Filtered CSV").click()
    with download.value.path().open(encoding="utf-8-sig",newline="") as f:
        exported = list(csv.DictReader(f))
    assert len(exported)==2
    for feed,r in zip(reversed(data["station"]),exported):
        details = feed["items"][0]["details"]
        assert not r["altitudeFt"] and not r["speedKt"]
        assert float(r["altitudeKm"])==details["altitude"] and float(r["speedKmh"])==details["velocity"]
    # One real tap should suffice. WebKit sends focus between mousedown
    # and mouseup. Holding the list must not move the Locate button.
    locate = rows.first.get_by_role("button")
    locate.evaluate("""button => {
      const top = () => button.getBoundingClientRect().top;
      const movement = window.locateTops = [];
      for (const event of ['pointerdown','mouseup'])
        document.addEventListener(event, () => movement.push(top()), {once:true,capture:true});
    }""")
    locate.tap()
    card = page.get_by_role("article",name="Recorded position")
    expect(card).to_contain_text("km/h")
    positions = page.evaluate("locateTops")
    assert len(positions) == 2 and abs(positions[1] - positions[0]) < 1, positions
    by_button(card,"Earlier report").tap()
    expect(card).to_contain_text("01:56:13 UTC")
    expect(card).to_contain_text("430 km")
    assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
    page.screenshot(path=out/"station.png",scale="css")
    print("PASS shared ISS polling, old response held, same-time confirmation, metric export and earlier position")
    by_button(card,"History").click()
    by_button(dialog,"Clear local history").click()
    by_button(dialog,"Delete all reports").click()
    expect(dialog.locator(".tw-ext-stats strong").first).to_have_text("0")
    page.keyboard.press("Escape")
    resume(21)
    page.wait_for_function("stationRequests === 5")
    page.wait_for_timeout(800)
    assert history() == [], "A cached station report repopulated cleared history"
    print("PASS next poll cannot reinsert a deleted station report with the same timestamp")
    page.close()


def follow_gap():
    open_at("flights", "atlas")
    page.locator(".flight-row").filter(has_text="RPA4537").first.click()
    by_button(page,"Follow aircraft on the map").click()
    stop = by_button(page,"Stop following aircraft")
    expect(stop).to_be_visible()
    resume(9)
    expect(page.get_by_label("Live flight region")).to_have_value("custom")
    health = page.locator(".flight-report-health")
    chip = page.locator(".following-chip")
    page.evaluate("window.impaired='failed'")
    resume(18)
    expect(health).to_contain_text("Refresh failed.")
    expect(stop).to_have_attribute("aria-pressed","true")
    expect(chip).to_contain_text("Waiting")
    expect(health).not_to_contain_text("Motion estimated")
    assert_saved("flights", 2)
    page.screenshot(path=out/"follow-interrupted.png",scale="css")
    page.evaluate("window.impaired=null")
    resume(29)
    expect(chip).to_contain_text("Following")
    expect(stop).to_have_attribute("aria-pressed","true")
    wait_for_flight("atlas", 3)
    assert page.evaluate("areas") == [[40.7,-74]] + [[40.8,-79.2]] * 3
    page.screenshot(path=out/"follow-returned.png",scale="css")
    page.evaluate("window.impaired='empty'")
    resume(38)
    expect(health).to_contain_text("Not in this scan.")
    expect(chip).to_contain_text("Waiting")
    # A successful but empty scan is not permission to recenter forever.
    notice = page.locator(".toast").filter(has_text="Stopped following RPA4537")
    expect(notice).to_have_count(0)
    resume(74)
    expect(chip).to_have_count(0)
    expect(notice).to_contain_text("Position updates stopped for over a minute.")
    by_button(notice, "Dismiss notification").click()
    expect(notice).to_have_count(0)
    expect(by_button(page,"Find aircraft")).to_be_visible()
    page.evaluate("window.impaired='repeat'")
    resume(84)
    page.wait_for_function("areas.length>=7")
    expect(health).to_contain_text("Stale report")
    expect(by_button(page,"Follow aircraft on the map")).to_be_disabled()
    expect(chip).to_have_count(0)
    assert_saved("flights", 3)
    page.close()
    print("PASS brief failures keep Follow without a synthetic fix, a long gap releases it",flush=True)


with sync_playwright() as pw:
    browser = launch(pw, engine)
    try:
        flight("atlas")
        flight("atlas", True)
        follow_gap()
        flight("3d")
        station()
        assert not errors, errors
    except Exception:
        if not page.is_closed():
            page.screenshot(path=out/"failure.png", scale="css")
        raise
    finally:
        (out/"report.json").write_text(json.dumps(results,indent=2))
        browser.close()
