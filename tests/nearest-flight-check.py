"""Zoom away from the only visible route, then find a captured aircraft.

Use one unchanged ADS-B report from the flight navigation fixture. No
position or timestamp is altered. The browser clock starts at capture.
"""

import json
import os
from datetime import timedelta

from playwright.sync_api import expect, sync_playwright

from browser_helpers import BASE, OUTPUT, by_button, launch, new_page
from flight_replay import capture, flight_script, when

engine = os.environ.get("TW_ENGINE", "chromium")
out = OUTPUT / ("nearest-flight-" + engine)
out.mkdir(parents=True, exist_ok=True)
flight = next(r for r in capture["flights"]["items"] if r["title"] == "THY1")
subset = {**capture, "flights": {**capture["flights"], "items": [flight], "total": 1}}
result = {"engine": engine, "errors": [], "replay": capture["provenance"], "buttons": []}


def run():
    page.clock.set_fixed_time(when)
    page.add_init_script(flight_script(subset))
    page.goto(BASE, wait_until="domcontentloaded")
    area = page.locator(".world-map")
    action = page.locator(".nearest-flight")
    expect(area).to_have_attribute("data-visible-aircraft", "1", timeout=40000)
    expect(action).to_have_count(0)
    by_button(page, "Zoom in").click(click_count=2, delay=30)
    expect(page.locator(".coordinate-readout")).to_contain_text("Z 8.5", timeout=10000)
    expect(area).to_have_attribute("data-visible-aircraft", "0")
    expect(action).to_have_attribute("data-aircraft-id", flight["id"])
    for width, height in [(1280, 860), (844, 390), (320, 568), (390, 844)]:
        page.set_viewport_size({"width": width, "height": height})
        page.wait_for_timeout(750)
        expect(action).to_be_visible()
        state = action.evaluate("""el => {
          const r=el.getBoundingClientRect(), map=el.closest('.map-area');
          const overlaps=[...map.querySelectorAll('.map-search,.map-tools,.flight-coverage-panel,.maplibregl-ctrl-attrib')]
            .filter(e=>{
              const b=e.getBoundingClientRect();
              return b.width && b.height && r.left<b.right && r.right>b.left && r.top<b.bottom && r.bottom>b.top;
            }).map(e=>e.className);
          const clear=[r.left+6,r.right-6].every(x=>[r.top+6,r.bottom-6].every(y=>el.contains(document.elementFromPoint(x,y))));
          return {width:innerWidth, height:r.height, clear, overlaps, fits:document.documentElement.scrollWidth<=innerWidth};
        }""")
        assert (
            state["height"] >= 44 and state["clear"] and state["fits"] and not state["overlaps"]
        ), state
        result["buttons"].append(state)
        page.screenshot(path=out / f"outside-{width}.png", scale="css")

    page.context.set_offline(True)
    expect(action).to_have_count(0)
    page.context.set_offline(False)
    expect(action).to_be_visible(timeout=20000)
    # Reports do not get fresher just because a button is still focused.
    action.focus()
    page.clock.set_fixed_time(when + timedelta(seconds=20))
    expect(action).to_have_count(0)
    expect(page.locator(".flight-detail")).to_have_count(0)
    print(
        "PASS fresh empty viewport only, touch layout checked, offline and expired reports withdrawn"
    )

    # Start a fresh replay. Follow remains an independent choice after focus.
    page.set_viewport_size({"width": 390, "height": 844})
    page.clock.set_fixed_time(when)
    page.reload(wait_until="domcontentloaded")
    expect(area).to_have_attribute("data-tracked-aircraft", "1", timeout=40000)
    by_button(page, "Zoom in").click(click_count=2, delay=30)
    expect(page.locator(".coordinate-readout")).to_contain_text("Z 8.0", timeout=15000)
    expect(action).to_be_visible(timeout=10000)
    action.tap()
    card = page.locator(".flight-detail")
    expect(card.locator("h2")).to_have_text(flight["title"])
    expect(action).to_have_count(0)
    expect(by_button(card, "Follow aircraft on the map")).to_have_attribute("aria-pressed", "false")
    page.wait_for_function(
        """id => {
      const m=document.querySelector('.world-map'),r=m.getBoundingClientRect();
      const s=JSON.parse(m.dataset.renderedMotionSample||'null');
      if(s?.id!==id || s.source!=='rendered')return false;
      return Array.from({length:16},(_,i)=>i*Math.PI/8).every(angle=>
        document.elementFromPoint(r.x+s.screenX+25*Math.cos(angle),r.y+s.screenY+25*Math.sin(angle))===m.querySelector('canvas'));
    }""",
        arg=flight["id"],
        timeout=20000,
    )
    page.wait_for_timeout(1800)
    result["regions"] = page.evaluate("regions")
    assert result["regions"] and all(c == [40.7, -74] for c in result["regions"])
    expect(page.locator(".coordinate-readout")).to_contain_text("Z 8.0")
    page.screenshot(path=out / "focused.png", scale="css")
    assert not result["errors"], result["errors"]
    print(
        "PASS tap centres THY1, keeping the selected scan, zoom and full marker clear of controls"
    )


with sync_playwright() as pw:
    browser = launch(pw, engine)
    page = new_page(browser, 1280, 860, "atlas", result["errors"], touch=True)
    try:
        run()
    except Exception:
        page.screenshot(path=out / "failure.png", scale="css")
        raise
    finally:
        (out / "report.json").write_text(json.dumps(result, indent=2))
        browser.close()
