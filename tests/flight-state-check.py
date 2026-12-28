"""Verify a retained aircraft on both engines, plus a real Chromium touch sequence.

Replay the same captured ADS-B reports at their original time. Only a failed
request is injected. Restoring the feed must not invent a later report.
"""
import json
import os
from datetime import timedelta
from playwright.sync_api import expect, sync_playwright

from browser_helpers import BASE, OUTPUT, by_button, launch, new_page
from flight_replay import capture, replay, when

engine = os.environ.get("TW_ENGINE", "chromium")
folder = OUTPUT / ("flight-state-" + engine)
folder.mkdir(parents=True, exist_ok=True)
errors = []
results = {"engine": engine, "errors": errors, "replay": capture["provenance"]}


def capture_state(name):
    state = page.evaluate("""() => {
      const map = document.querySelector('.world-map'), area = map.getBoundingClientRect();
      const p = JSON.parse(map.dataset.selectedAircraft || 'null');
      if (!p) return null;
      const x = p.x + area.x, y = p.y + area.y;
      return {x,y,id:p.id,scale:visualViewport.scale,
        clear:document.elementFromPoint(x,y) === map.querySelector('canvas'),
        zoom:Number(document.querySelector('.coordinate-readout').textContent.split('Z ')[1]),
        regions:regions.slice(), motion:JSON.parse(map.dataset.motionSample)};
    }""")
    assert state and state["clear"] and state["scale"] == 1 and state["id"] == "4ba947", state
    assert state["regions"] and all(c == [40.7, -74] for c in state["regions"]), state
    results[name] = state
    page.screenshot(path=folder / (name + ".png"), scale="css")
    return state


def pinches():
    cdp = page.context.new_cdp_session(page)
    before = capture_state("following")
    last = before
    for direction in ["in", "out"]:
        for n in range(17):
            fraction = n/16
            d = 40 + 76 * (fraction if direction == "in" else 1-fraction)
            cdp.send("Input.dispatchTouchEvent", {
                "type": "touchMove" if n else "touchStart",
                "touchPoints": [{"x": round(last["x"]+sign*d), "y": round(last["y"]),
                                 "id": i+1, "radiusX": 4, "radiusY": 4}
                                for i, sign in enumerate([-1,1])]
            })
            page.wait_for_timeout(32)
        cdp.send("Input.dispatchTouchEvent", {"type":"touchEnd", "touchPoints":[]})
        page.wait_for_timeout(1900)
        after = capture_state(direction)
        delta = after["zoom"] - last["zoom"]
        assert delta > .8 if direction == "in" else delta < -.8, (last, after)
        assert max(abs(after[k]-before[k]) for k in ("x", "y")) < 4, (after, before)
        expect(by_button(card, "Stop following aircraft")).to_have_attribute("aria-pressed","true")
        last = after
    cdp.detach()
    print("PASS Pinch zoom keeps Follow, the screen anchor, scan and transponder", flush=True)


def run():
    page.clock.set_fixed_time(when + timedelta(seconds=3))
    page.add_init_script(replay)
    page.goto(BASE, wait_until="domcontentloaded")
    page.wait_for_function("document.querySelector('.world-map')?.dataset.trackedAircraft === '3'")
    by_button(page, "Activity").tap()
    page.locator(".flight-row").filter(has_text="THY1").tap()
    expect(card.locator(".route-airports")).to_contain_text("IST", timeout=15000)
    health = card.locator(".flight-report-health")
    expect(health).to_contain_text("Recent report")
    expect(health).to_contain_text("Motion estimated")
    page.wait_for_timeout(1400)
    by_button(card,"Follow aircraft on the map").tap()
    expect(by_button(card,"Stop following aircraft")).to_be_visible()
    page.wait_for_timeout(1300)
    if engine == "chromium":
        pinches()
    by_button(card,"Stop following aircraft").tap()
    page.emulate_media(reduced_motion="reduce")
    expect(health).not_to_contain_text("Motion estimated")
    page.clock.set_fixed_time(when + timedelta(seconds=5))
    page.wait_for_function("""() => {
      const map = document.querySelector('.world-map');
      const p = JSON.parse(map.dataset.motionSample || 'null');
      return map.dataset.reducedMotion === 'true' && p?.id === '4ba947' &&
        p.mode === 'observed' && p.lat === p.sourceLat && p.lon === p.sourceLon;
    }""")
    capture_state("reduced")
    page.emulate_media(reduced_motion="no-preference")
    expect(health).to_contain_text("Motion estimated")
    page.clock.set_fixed_time(when + timedelta(seconds=7))
    page.wait_for_function("""() => {
      const p = JSON.parse(document.querySelector('.world-map').dataset.motionSample || 'null');
      return p?.id === '4ba947' && p.mode === 'estimated' && p.lat !== p.sourceLat;
    }""")
    print("PASS Reduced motion displays the measured point and hides the estimate label", flush=True)
    before = capture_state("moving")
    page.set_viewport_size({"width":1280,"height":860})
    refresh = by_button(page, "Refresh flight source")
    page.evaluate("window.flightOutage=true")
    refresh.click()
    expect(health).to_contain_text("Last known", timeout=20000)
    expect(health).to_contain_text("Refresh failed")
    expect(health).to_have_class("flight-report-health held")
    expect(card).not_to_contain_text("Motion estimated")
    expect(by_button(card,"Follow aircraft on the map")).to_be_disabled()
    page.wait_for_function("""() => {
      const map = document.querySelector('.world-map');
      const p = JSON.parse(map.dataset.motionSample || 'null');
      return map.dataset.estimatedAircraft === '0' && p?.id === '4ba947' &&
        p.mode === 'stale' && p.lat === p.sourceLat && p.lon === p.sourceLon && map.dataset.selectedAircraft;
    }""")
    retained = capture_state("outage")
    for width, height in [(320,568),(390,844)]:
        page.set_viewport_size({"width":width,"height":height})
        page.wait_for_timeout(1200)
        expect(health).to_contain_text("Refresh failed")
        action = by_button(card, "Find aircraft")
        expect(action).to_be_visible()
        assert action.evaluate("""el=>{
          const r=el.getBoundingClientRect();
          return r.height>=43.5 && el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
        }""")
        assert card.evaluate("e=>e.scrollHeight-e.clientHeight <= 1")
        capture_state(f"retained-{width}")
    page.set_viewport_size({"width":1280,"height":860})
    page.evaluate("window.flightOutage=false")
    refresh.click()
    expect(health).to_contain_text("Recent report", timeout=20000)
    expect(card).to_contain_text("Motion estimated")
    expect(by_button(card,"Follow aircraft on the map")).to_be_enabled()
    page.clock.set_fixed_time(when + timedelta(seconds=9))
    page.wait_for_function("""() => {
      const map = document.querySelector('.world-map'), p = JSON.parse(map.dataset.motionSample || 'null');
      return p?.id === '4ba947' && p.mode === 'estimated' && map.dataset.selectedAircraft;
    }""")
    after = capture_state("restored")
    assert len({r["motion"]["sourceTime"] for r in (before, retained, after)}) == 1
    print("PASS Failed refresh retains the source point and timestamp. A successful refresh enables Follow", flush=True)


def stationary_reports():
    ground = new_page(browser,1280,860,mode="atlas",errors=errors)
    ground.clock.set_fixed_time(when)
    ground.add_init_script("window.onlyGround=true;" + replay)
    ground.goto(BASE, wait_until="domcontentloaded")
    card = ground.locator(".flight-detail")
    health = card.locator(".flight-report-health")
    expect(by_button(ground, "Show all aircraft")).to_be_visible(timeout=15000)
    query = ground.get_by_role("searchbox", name="Search this feed", exact=True)
    query.fill("N978NN")
    by_button(ground, "Show matching aircraft").click()
    expect(query).to_have_value("N978NN")
    expect(ground.locator(".flight-row")).to_have_count(1)
    query.fill("")
    # Two real on-ground reports from this scan, both 0 kt. One provides
    # a true heading, the other reports no direction at all.
    rows = ground.locator(".flight-row")
    expect(rows).to_have_count(2)
    panel = ground.locator(".live-flight-panel")
    expect(panel).to_have_attribute("data-fresh-aircraft", "0")
    expect(panel).to_contain_text("Live ADS-B")
    expect(panel).not_to_contain_text("Waiting for reports")
    for aircraft in capture["stationary"]:
        row = rows.filter(has_text=aircraft["title"])
        if aircraft["details"]["heading"] is None:
            expect(row.locator(".flight-glyph circle")).to_have_count(2)
        row.click()
        expect(card.locator("h2")).to_have_text(aircraft["title"])
        expect(health).to_contain_text("Recent report")
        expect(card.locator(".flight-metrics")).to_contain_text("On ground")
        expect(card.locator(".flight-metrics")).to_contain_text("0 kt")
        expect(card).not_to_contain_text("Motion estimated")
        expect(card.locator(".route-action")).to_have_count(0)
        ground.wait_for_timeout(1200)
        ground.screenshot(path=folder / ("ground-" + aircraft["id"] + ".png"), scale="css")
    assert not ground.evaluate("references")
    assert not errors, errors
    print("PASS A quiet airfield shows current reports with no invented motion, direction or route", flush=True)


with sync_playwright() as playwright:
    browser = launch(playwright, engine)
    page = new_page(browser,390,844,mode="atlas",errors=errors,dpr=2)
    card = page.locator(".flight-detail")
    try:
        run()
        stationary_reports()
        results["passed"] = True
    finally:
        if not results.get("passed"):
            browser.contexts[-1].pages[-1].screenshot(path=folder/"failure.png", scale="css")
        (folder/"results.json").write_text(json.dumps(results,indent=2)+"\n")
        browser.close()
