"""Controlled network, visibility and Retry-After sequences on captured ADS-B data.
No provider calls. The test deliberately lets a cancelled response finish late.
"""
import json
import os
from datetime import timedelta

from playwright.sync_api import expect, sync_playwright
from browser_helpers import BASE, OUTPUT, by_button, launch, new_page
from flight_replay import replay, when

engine = os.getenv("TW_ENGINE","chromium")
out = OUTPUT / ("network-" + engine)
out.mkdir(parents=True, exist_ok=True)
errors = []
script = replay + """;(() => {
  const p = window.netProbe = { online:true, hidden:false, log:[], lag:false, block:false, pending:[], throttle:false };
  // set_fixed_time controls the replay's Date but leaves the elapsed clock
  // running. Advance the latter by the same two intervals during the outage.
  const elapsed = performance.now.bind(performance);
  p.skipped = 0;
  Object.defineProperty(performance, "now", {value: () => elapsed() + p.skipped});
  Object.defineProperty(navigator,"onLine",{get:()=>p.online, configurable:true});
  Object.defineProperty(document,"hidden",{get:()=>p.hidden, configurable:true});
  Object.defineProperty(document,"visibilityState",{get:()=>p.hidden?"hidden":"visible",configurable:true});
  p.connect = value => {
    p.online=value;
    window.dispatchEvent(new Event(value?"online":"offline"));
  };
  p.background = value => {
    p.hidden=value;
    document.dispatchEvent(new Event("visibilitychange"));
  };
  const fetch = window.fetch;
  window.fetch = async function(input,options) {
    const url = new URL(input instanceof Request ? input.url : input,location.href);
    if (!url.pathname.startsWith("/api/")) return fetch.apply(this,arguments);
    const kind = url.searchParams.get('kind') || url.pathname;
    const entry = { kind, at:Date.now(), elapsed:performance.now(), offline:!p.online, hidden:p.hidden };
    p.log.push(entry);
    if (kind==="iss" && !p.missingStation) {
      // Historical Where the ISS at? positions for this ADS-B replay.
      // /v1/satellites/25544/positions?timestamps=1798241290,1798241353&units=kilometers
      const [epoch,lat,lon] = entry.at >= 1798241353000
        ? [1798241353,50.388404264438,91.986990934708]
        : [1798241290,51.205608212809,85.951977075775];
      const time = new Date(epoch*1000).toISOString();
      return Response.json({status:"live",source:"Where the ISS at? replay",updatedAt:time,
        items:[{id:"iss-25544",kind:"iss",title:"International Space Station",lat,lon,time,
          source:"Where the ISS at? replay",description:"Historical position",details:{}}]});
    }
    if (kind==="flights" || kind==="flightRoute") {
      options?.signal?.addEventListener("abort",()=>{entry.aborted=true;},{once:true});
      if (kind==="flights" && p.lag) {
        entry.delayed = true;
        await new Promise(resolve=>p.pending.push(resolve));
        if (p.block) return Response.json({status:"live",updatedAt:new Date().toISOString(),
          items:[], source:"Stale empty reply",center:{lat:40.7,lon:-74}});
      }
      if (kind==="flights" && p.throttle) return Response.json(
        {status:"unavailable",items:[],updatedAt:new Date().toISOString(),source:"Test",error:"Provider is busy."},
        {status:429,headers:{"Retry-After":"60"}});
      return fetch.apply(this,arguments);
    }
    return Response.json({status:"available", source:"Empty in local replay",items:[],updatedAt:new Date().toISOString()});
  };
})()"""


def run():
    page.clock.set_fixed_time(when + timedelta(seconds=2))
    page.add_init_script(script)
    page.goto(BASE, wait_until="domcontentloaded")
    page.wait_for_function("document.querySelector('.world-map')?.dataset.trackedAircraft==='3'")
    source = page.locator(".source-button")
    refresh = by_button(page, "Refresh flight source")
    expect(source).to_contain_text("8 feeds connected")
    page.locator(".flight-row").filter(has_text="THY1").first.click()
    card = page.locator(".flight-detail")
    expect(card.locator(".route-airports")).to_contain_text("IST")
    page.evaluate("netProbe.lag=true")
    refresh.click()
    page.wait_for_function("netProbe.pending.length===1")
    page.evaluate("netProbe.connect(false)")
    expect(source).to_have_text("Offline")
    expect(refresh).to_be_disabled()
    expect(page.locator(".flight-feed-status").first).to_contain_text("Last known")
    expect(card).to_contain_text("Last known")
    expect(card).not_to_contain_text("Motion estimated")
    expect(by_button(card,"Follow aircraft on the map")).to_be_disabled()
    expect(card).to_contain_text("THY1")
    page.wait_for_function("netProbe.log.some(r=>r.kind==='flights'&&r.aborted)")
    page.screenshot(path=out/"offline.png")
    count = page.evaluate("netProbe.log.length")
    page.evaluate("netProbe.block=true; netProbe.pending.shift()()")
    page.wait_for_timeout(200)
    expect(card).to_contain_text("THY1")
    expect(page.locator(".world-map")).to_have_attribute("data-tracked-aircraft","3")
    page.evaluate("netProbe.block=false; netProbe.background(true); netProbe.connect(true)")
    page.wait_for_timeout(300)
    assert page.evaluate("netProbe.log.length") == count
    page.evaluate("netProbe.background(false); window.dispatchEvent(new Event('pageshow')); netProbe.background(false)")
    page.wait_for_function("netProbe.pending.length===1")
    expect(card).to_contain_text("Last known")
    page.evaluate("netProbe.lag=false; netProbe.pending.shift()()")
    expect(source).to_contain_text("8 feeds connected")
    expect(card).not_to_contain_text("Last known")
    flights = page.evaluate("netProbe.log.filter(r=>r.kind==='flights')")
    # On slow software rendering a real eight-second interval can pass
    # before the first click. Check every regular interval, then exactly
    # one cancelled request and one replacement after the three wake events.
    first_delay = next(i for i, request in enumerate(flights) if request.get("delayed"))
    assert first_delay >= 1, flights
    assert all(b["elapsed"] - a["elapsed"] >= 7998
               for a, b in zip(flights, flights[1:first_delay])), flights
    assert len(flights[first_delay - 1:]) == 3, flights
    assert flights[-2].get("aborted") and flights[-1].get("delayed") and not flights[-1].get("aborted"), flights
    print("PASS retained selection, cancelled requests, stale completion, hidden reconnection and no duplicate pulls",flush=True)
    page.evaluate("netProbe.throttle=true")
    refresh.click()
    expect(card).to_contain_text("Last known")
    before = page.evaluate("netProbe.log.filter(r=>r.kind==='flights').length")
    page.evaluate("netProbe.connect(false)")
    expect(source).to_have_text("Offline")
    page.evaluate("netProbe.throttle=false;netProbe.missingStation=true;netProbe.connect(true)")
    expect(refresh).to_be_enabled()
    refresh.click()
    # A rate-limited aircraft feed and an empty station response are both held.
    expect(source).to_have_text("6 feeds connected · 2 retrying")
    page.clock.set_fixed_time(when + timedelta(seconds=48))
    page.evaluate("netProbe.skipped += 46000; netProbe.background(false)")
    page.wait_for_timeout(300)
    assert page.evaluate("netProbe.log.filter(r=>r.kind==='flights').length") == before
    page.evaluate("netProbe.missingStation=false")
    page.clock.set_fixed_time(when + timedelta(seconds=65))
    page.evaluate("netProbe.skipped += 17000; netProbe.background(false)")
    page.wait_for_function("n=>netProbe.log.filter(r=>r.kind==='flights').length===n+1",arg=before)
    throttled, retried = page.evaluate("netProbe.log.filter(r=>r.kind==='flights').slice(-2)")
    assert retried["elapsed"] - throttled["elapsed"] >= 60000, (throttled, retried)
    expect(page.locator(".flight-feed-status").first).not_to_contain_text("moving")
    # The station recovered, but the ADS-B replay is now over a minute old.
    expect(source).to_have_text("7 feeds connected · 1 retrying")
    print("PASS manual refresh, reconnect and visibility all respect the provider cooldown",flush=True)
    page.evaluate("netProbe.connect(false)")
    expect(source).to_have_text("Offline")
    region = page.get_by_role("combobox", name="Live flight region")
    region.select_option("london")
    expect(page.locator(".world-map")).to_have_attribute("data-tracked-aircraft","0")
    expect(page.locator(".live-flight-panel")).not_to_contain_text("THY1")
    entries = page.evaluate("netProbe.log")
    assert all(not item["offline"] and not item["hidden"] for item in entries), entries
    assert not errors, errors
    print("PASS offline scan change clears reports from the previous region",flush=True)
    # The departing document can still be visible when pagehide fires.
    # A reconnect and a late visibility event must not restart requests
    # until pageshow, even when the regular polling deadline has passed.
    leaving = page.evaluate("""() => {
      dispatchEvent(new PageTransitionEvent('pagehide', {persisted:true}));
      netProbe.skipped += 9000;
      const count = netProbe.log.length;
      netProbe.connect(true);
      netProbe.background(false);
      return count;
    }""")
    page.wait_for_timeout(1250)
    early = page.evaluate("n => netProbe.log.slice(n)",leaving)
    assert not early, early
    page.evaluate("""dispatchEvent(new PageTransitionEvent('pageshow', {persisted:true}));
                     netProbe.background(false)""")
    page.wait_for_function("n => netProbe.log.slice(n).some(r=>r.kind==='iss')",arg=leaving)
    resumed = page.evaluate("n => netProbe.log.slice(n)",leaving)
    for kind in ("flights", "iss"):
        assert sum(r["kind"] == kind for r in resumed) == 1, resumed
    assert not errors, errors
    print("PASS pagehide holds foreground reconnects until a single restore poll",flush=True)


with sync_playwright() as pw:
    browser = launch(pw,engine)
    page = new_page(browser,1280,860,"atlas",errors)
    try:
        run()
    except Exception:
        page.screenshot(path=out/"failure.png")
        raise
    finally:
        (out/"network.json").write_text(json.dumps({"engine":engine,"log":page.evaluate("window.netProbe?.log"),"errors":errors},indent=2))
        browser.close()
