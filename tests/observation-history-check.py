"""Replay four captured positions at source time. No provider calls or synthetic movement."""
import csv
import json
import os
from datetime import datetime, timedelta
from pathlib import Path

from PIL import Image
from playwright.sync_api import expect, sync_playwright
from browser_helpers import BASE, OUTPUT, launch, new_page, extension, by_button
from flight_replay import capture

engine = os.getenv("TW_ENGINE", "chromium")
out = OUTPUT / ("observations-" + engine)
out.mkdir(parents=True, exist_ok=True)
data = json.loads((Path(__file__).parent / "fixtures" / "history-track.json").read_text())
errors = []
results = {"engine": engine, "source": data["provenance"], "pins": [], "errors": errors}
# The archive deliberately contains repeated legacy rows, including a match
# older than the previous 200-row display cap. They never enter a live feed.
data["legacy"] = capture["stationary"][0]
setup = """(data => {
  const reports = data.reports;
  const times = data.received.map(t => Date.parse(t));
  const old = [0,1].map(i => ({...reports[i], recordedAt: times[i], positionStatus:"observed"}));
  for(let i=0;i<222;i++) old.push({...data.legacy, recordedAt:times[1]+i+1});
  localStorage.setItem("turboworld.history", JSON.stringify(old));
  window.reportIndex = 2;
  window.scans = [];
  const fetch = window.fetch;
  window.fetch = async function (input, init) {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    if (url.origin !== location.origin || !url.pathname.startsWith("/api/")) return fetch.apply(this,arguments);
    if (url.searchParams.get("kind") === "flights") {
      const i = window.reportIndex;
      window.scans.push(i);
      return Response.json({status:"live", source:reports[i].source, items:[reports[i]],
        center:{lat:40.7, lon:-74}, updatedAt:data.received[i]});
    }
    return Response.json({status:"available", source:"Empty in local replay", items:[],
      updatedAt: new Date().toISOString()});
  };
})(%s)""" % json.dumps(data)


def stamp(i):
    return datetime.fromisoformat(data["received"][i].replace("Z", "+00:00")) + timedelta(seconds=1)


def assert_row(card, i):
    r = data["reports"][i]
    expect(card).to_contain_text(r["title"])
    expect(card).to_contain_text(r["time"][11:19] + " UTC")
    expect(card).to_contain_text(f"{r['lat']:.4f}, {r['lon']:.4f}")


def capture_pin(width, height):
    page.set_viewport_size({"width": width, "height": height})
    page.wait_for_timeout(900)
    name = out / f"pin-{width}.png"
    page.screenshot(path=name, scale="css")
    image = Image.open(name).convert("RGB")
    rect = page.locator(".world-map").bounding_box()
    pixels = []
    # The purple disc, excluding lighter labels, is visible above the map.
    # The map must own the hit target at its centre, not the sheet or toolbar.
    for y in range(max(0, int(rect["y"])), min(height, int(rect["y"]+rect["height"]))):
        for x in range(max(0, int(rect["x"])), min(width, int(rect["x"]+rect["width"]))):
            r,g,b = image.getpixel((x,y))
            if 49 <= r <= 91 and 33 <= g <= 72 and 107 <= b <= 151 and b-r >= 39 and r-g >= 9:
                pixels.append((x,y))
    assert len(pixels) >= 100, (width, len(pixels))
    x = sorted(p[0] for p in pixels)[len(pixels)//2]
    y = sorted(p[1] for p in pixels)[len(pixels)//2]
    assert page.evaluate("""([x,y])=>document.elementFromPoint(x,y)===document.querySelector('.world-map canvas')""",
                         [x,y]), (width, x,y)
    results["pins"].append({"width":width,"height":height,"x":x,"y":y,"pixels":len(pixels)})


def run():
    page.clock.set_fixed_time(stamp(2))
    page.add_init_script(setup)
    page.goto(BASE, wait_until="domcontentloaded")
    page.wait_for_function("document.querySelector('.world-map')?.dataset.trackedAircraft === '1'")
    dialog = extension(page, "Observed history")
    count = dialog.locator(".tw-ext-stats strong").first
    rows = dialog.locator(".tw-ext-history-table tbody tr")
    expect(count).to_have_text("225")
    expect(rows).to_have_count(40)
    page.screenshot(path=out/"desktop-list.png")
    next_page = by_button(dialog, "Next reports page")
    for _ in range(5):
        next_page.click()
    expect(rows).to_have_count(25)
    expect(rows.last).to_contain_text(data["reports"][0]["title"])
    expect(by_button(dialog, "Show latest")).to_be_visible()
    search = dialog.get_by_label("Search history")
    search.fill("aca5ff n914ev")
    expect(rows).to_have_count(3)
    with page.expect_download() as download:
        by_button(dialog, "Filtered CSV").click()
    with download.value.path().open() as f:
        exported = list(csv.DictReader(f))
    assert [r["reportUTC"] for r in exported] == [r["time"] for r in reversed(data["reports"][:3])]
    assert all(r["receivedUTC"] != r["reportUTC"] for r in exported)
    with page.expect_download() as download:
        by_button(dialog, "Export history").click()
    assert len(json.loads(download.value.path().read_text())) == 225
    page.set_viewport_size({"width":320,"height":568})
    expect(dialog.get_by_label("History source")).to_be_visible()
    assert search.evaluate("e=>parseFloat(getComputedStyle(e).fontSize)") >= 16
    search.fill("")
    expect(rows).to_have_count(40)
    next_page.click()
    pages = dialog.locator(".history-pages")
    expect(pages).to_contain_text("41–80 of 225")
    expect(pages).to_contain_text("Held at")
    prev, after = pages.get_by_role("button").evaluate_all("nodes=>nodes.map(n=>n.getBoundingClientRect().toJSON())")
    assert prev["height"] >= 44 and after["height"] >= 44
    assert abs(prev["top"] - after["top"]) < 1 and prev["right"] <= after["left"] and after["right"] <= 320
    page.screenshot(path=out/"phone-pages.png")
    by_button(dialog, "Previous reports page").click()
    expect(pages).to_contain_text("1–40 of 225")
    search.fill("aca5ff n914ev")
    expect(rows).to_have_count(3)
    expect(pages.get_by_role("button")).to_have_count(0)
    expect(pages).to_contain_text("Held at")
    dialog.get_by_label("History source").select_option("iss")
    expect(dialog).to_contain_text("No reports match")
    dialog.get_by_label("History source").select_option("flights")
    expect(rows).to_have_count(3)
    assert dialog.evaluate("e=>[e,...e.querySelectorAll('.tw-ext-main,.tw-observed,.tw-ext-history-table')].every(n=>n.scrollWidth<=n.clientWidth+1)")
    page.screenshot(path=out/"phone-list.png")
    rows.last.get_by_role("button").click()
    card = page.get_by_role("article", name="Recorded position")
    expect(card).to_be_visible()
    expect(page.locator(".world-map")).to_have_attribute("data-tracked-aircraft","0")
    expect(card).to_contain_text("00:35:47 UTC")
    page.wait_for_timeout(1600)
    for width,height in [(320,568),(390,844),(844,390),(1280,860)]:
        capture_pin(width,height)
    assert_row(card,0)
    print("PASS searchable paged history, CSV / JSON scope and visible historical pins", flush=True)
    page.evaluate("window.reportIndex=3")
    page.clock.set_fixed_time(stamp(3) + timedelta(seconds=4))
    page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
    page.wait_for_function("scans.includes(3)")
    page.wait_for_timeout(600)
    page.evaluate("window.dispatchEvent(new Event('tw-history-flush'))")
    assert page.evaluate("JSON.parse(localStorage.getItem('turboworld.history')).at(-1).time") == data["reports"][3]["time"]
    assert_row(card,0)
    slider = card.get_by_role("slider")
    expect(slider).to_have_attribute("max","3")
    by_button(card,"Later report").click()
    assert_row(card,1)
    slider.press("End")
    assert_row(card,2)
    by_button(card,"Earlier report").click()
    assert_row(card,1)
    by_button(card,"History").click()
    expect(count).to_have_text("226")
    by_button(dialog,"Clear local history").click()
    by_button(dialog,"Cancel").click()
    expect(count).to_have_text("226")
    page.evaluate("localStorage.setItem('turboworld.history', JSON.stringify(JSON.parse(localStorage.getItem('turboworld.history')).slice(-1)))")
    by_button(dialog,"Clear local history").click()
    by_button(dialog,"Delete all reports").click()
    expect(dialog.get_by_role("alert")).to_contain_text("changed in another tab")
    assert page.evaluate("JSON.parse(localStorage.getItem('turboworld.history')).length") == 1
    page.keyboard.press("Escape")
    expect(card).to_be_visible()
    page.keyboard.press("Escape")
    expect(card).to_have_count(0)
    page.get_by_label("Search the world").fill(data["reports"][3]["title"])
    page.locator(".search-results button").filter(has_text=data["reports"][3]["title"]).first.click()
    aircraft = page.locator(".flight-detail")
    by_button(aircraft,"Details").click()
    trends = aircraft.get_by_role("region", name="Recorded flight history")
    expect(trends.locator("canvas")).to_have_count(2)
    expect(trends).to_contain_text("4 reports")
    for chart in trends.locator("canvas").all():
        expect(chart).to_have_attribute("role","img")
        assert chart.evaluate("""el=>el.getContext("2d").getImageData(0,0,el.width,el.height)
            .data.some((value,index)=> index%4===3 && value>0)""")
    trends.scroll_into_view_if_needed()
    page.screenshot(path=out/"aircraft-trends.png",scale="css")
    by_button(trends,"Review recorded track").click()
    assert_row(card,3)
    by_button(card,"Earlier report").click()
    assert_row(card,2)
    by_button(card,"Return to aircraft").click()
    expect(aircraft).to_be_visible()
    expect(page.locator(".world-map")).to_have_attribute("data-tracked-aircraft","1")
    expect(aircraft).to_contain_text(data["reports"][3]["time"][11:19])
    expect(card).to_have_count(0)
    print("PASS Atlas telemetry, flight to recorded track and back to latest report", flush=True)
    dialog = extension(page, "Observed history")
    dialog.get_by_label("History time range").select_option("0.25")
    expect(count).to_have_text("226")
    by_button(dialog, "Hold list").click()
    # Time keeps moving for the live feeds, even if a viewer has stopped
    # the history list to read a row or export the current filter.
    page.clock.set_fixed_time(stamp(3) + timedelta(minutes=18))
    page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
    page.wait_for_timeout(1800)
    expect(count).to_have_text("226")
    with page.expect_download() as held_download:
        by_button(dialog, "Filtered CSV").click()
    with held_download.value.path().open() as held_file:
        assert len(list(csv.DictReader(held_file))) == 226
    by_button(dialog, "Show latest").click()
    expect(count).to_have_text("0")
    print("PASS held reports keep their time window until Show latest", flush=True)
    assert not errors, errors
    print("PASS newer reports never move a recorded pin, step controls, stale-tab clear protection and Escape", flush=True)


def verify_telemetry():
    # Catch a one-render discrepancy even if both readings have already
    # settled by the time Playwright can take the next screenshot.
    page.clock.set_fixed_time(stamp(0))
    page.add_init_script(setup + ";window.reportIndex=0")
    page.goto(BASE, wait_until="domcontentloaded")
    page.wait_for_function("document.querySelector('.world-map')?.dataset.trackedAircraft === '1'")
    row = page.locator(".flight-row").filter(has_text="SKW5327")
    row.click()
    by_button(page, "Follow aircraft on the map").click()
    expect(by_button(page, "Stop following aircraft")).to_be_visible()
    page.evaluate("""() => {
      window.telemetry = [];
      const read = () => {
        const row = document.querySelector('.flight-row[aria-pressed="true"]');
        const metrics = document.querySelectorAll('.flight-metrics dd');
        if (!row || metrics.length < 2) return;
        const pair = [row.querySelector('.flight-row-heading b'), row.querySelector('p span:last-child'),
                      metrics[0], metrics[1]].map(n => n.textContent.trim());
        if (pair.some((v,i) => v !== telemetry.at(-1)?.[i])) telemetry.push(pair);
      };
      read();
      new MutationObserver(read).observe(document, {subtree:true, childList:true, characterData:true});
    }""")
    for i in (1,2,3):
        page.evaluate("i=>window.reportIndex=i", i)
        page.clock.set_fixed_time(stamp(i)+timedelta(milliseconds=400*i))
        page.evaluate("window.dispatchEvent(new Event('pageshow'))")
        page.wait_for_function("i=>scans.includes(i)", arg=i)
        height = f"{data['reports'][i]['details']['altitude']:,} ft"
        expect(row).to_contain_text(height, timeout=15000)
        expect(page.locator(".flight-metrics")).to_contain_text(height)
    readings = page.evaluate("telemetry")
    results["atlasTelemetry"] = readings
    assert len(readings) == len(data["reports"]) and all(r[:2] == r[2:] for r in readings), readings
    assert not errors, errors
    print("PASS Atlas row and Follow card show the same altitude and speed throughout all four reports")


def verify_clock():
    # The footer used to compare the next report with the previous poll's
    # clock for an entire render, then silently switch back to connected.
    page.clock.set_fixed_time(stamp(0))
    page.add_init_script(setup + """;window.reportIndex=0;window.states=[];
      new MutationObserver(()=>{
        const footer=document.querySelector('.cinema-footer-flight-status');
        const value=footer?.textContent;
        if (value && value!==states.at(-1)?.[0]) states.push([value,performance.now()]);
      }).observe(document,{subtree:true,childList:true,characterData:true});
    """)
    page.goto(BASE,wait_until="domcontentloaded")
    by_button(page.get_by_role("navigation",name="3D workspace tools"),"Flights").tap()
    page.locator(".cinema-flight-row-select").filter(has_text="SKW5327").tap(timeout=45000)
    by_button(page,"Free view").tap()
    footer = page.locator(".cinema-footer-flight-status")
    expect(footer).to_have_text("Receiving ADS-B",timeout=20000)
    page.evaluate("states.length=0")
    for i in (1,2,3):
        page.evaluate("i=>window.reportIndex=i",i)
        page.clock.set_fixed_time(stamp(i)+timedelta(milliseconds=400*i))
        page.evaluate("window.dispatchEvent(new Event('pageshow'))")
        page.wait_for_function("i=>scans.includes(i)",arg=i)
        expect(page.locator(".cinema-flight-hud > time")).to_contain_text(data["reports"][i]["time"][11:19],timeout=15000)
        expect(footer).to_have_text("Receiving ADS-B")
    results["flightStatusChanges"] = page.evaluate("states")
    assert all(value=="Receiving ADS-B" for value,_ in results["flightStatusChanges"]),results
    # Prove the negative case with the same underlying source reports.
    page.clock.set_fixed_time(stamp(3)+timedelta(hours=1,minutes=7))
    page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
    expect(page.locator(".cinema-report-held")).to_contain_text("1h 7m ago",timeout=15000)
    expect(footer).to_have_text("Last received positions",timeout=15000)
    assert not errors, errors
    print("PASS no false waiting state between fresh polls, held age matches the report after an hour")


with sync_playwright() as pw:
    browser = launch(pw, engine)
    page = new_page(browser, 1280, 860, "atlas", errors)
    try:
        run()
        page.close()
        page = new_page(browser,1280,860,"atlas",errors)
        verify_telemetry()
        page.close()
        page = new_page(browser,390,844,"3d",errors)
        verify_clock()
    except Exception:
        page.screenshot(path=out/"failure.png", scale="css")
        raise
    finally:
        (out/"result.json").write_text(json.dumps(results, indent=2))
        browser.close()
