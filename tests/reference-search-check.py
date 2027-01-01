"""Use actual local catalogue shards and geocoding. Inject outages, never replacement place records."""
import json
import os
import re
from playwright.sync_api import expect, sync_playwright
from browser_helpers import BASE, OUTPUT, by_button, launch, new_page

engine = os.getenv("TW_ENGINE","chromium")
width = int(os.getenv("TW_WIDTH","1280"))
height = int(os.getenv("TW_HEIGHT","860"))
out = OUTPUT / f"reference-search-{engine}-{width}"
out.mkdir(parents=True,exist_ok=True)
report = {"passed":[], "errors":[]}
probe = """(()=>{
  const fetchOriginal = window.fetch.bind(window);
  const probe = window.referenceProbe = { offline:false, lookupFailure:false, delay:false, log:[] };
  window.fetch = async function(input,init) {
    const url = new URL(input instanceof Request?input.url:input,location.href);
    if(url.origin !== location.origin) return fetchOriginal(input,init);
    if(url.pathname==="/api/feed" && url.searchParams.get("kind")==="search" && probe.holdGeocoder){
      probe.holdGeocoder=false;
      await new Promise(release=>probe.release=release);
    }
    if(url.pathname==="/api/feed" && url.searchParams.get("kind")==="search" && probe.offline){
      return new Response(JSON.stringify({items:[],source:"Geocoding",status:"unavailable",error:"Injected geocoding outage"}),
        {status:503,headers:{"Content-Type":"application/json"}});
    }
    if(!url.pathname.startsWith("/reference/lookup-"))return fetchOriginal(input,init);
    const entry = {path:url.pathname, status:0, start:performance.now()};
    probe.log.push(entry);
    if (probe.cold) init?.signal?.addEventListener("abort", () => {
      entry.aborted = performance.now() - entry.start;
    }, { once: true });
    if(probe.lookupFailure) return new Response("Deliberate catalogue outage",{status:503});
    const response = await fetchOriginal(input,init);
    entry.status=response.status;
    entry.bytes=Number(response.headers.get("content-length"));
    if(probe.cold) {
      const body = await response.arrayBuffer();
      await new Promise(done => setTimeout(done, Math.max(0, 3450 - (performance.now() - entry.start))));
      entry.elapsed = performance.now() - entry.start;
      return new Response(body,{status:response.status,headers:response.headers});
    }
    if(probe.delay) {
      probe.delay=false;
      const body=await response.arrayBuffer();
      entry.held=true;
      await new Promise(done=>setTimeout(done,1700));
      entry.returned=true;
      return new Response(body,{status:response.status,headers:response.headers});
    }
    return response;
  }
})()"""


def passed(message):
    report["passed"].append(message)
    print("PASS",message,flush=True)


def photo(name):
    page.screenshot(path=out/(name+".png"),scale="css",timeout=30000)
    assert page.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
    assert page.locator(".search-results").evaluate_all(
        "els=>els.every(e=>e.scrollWidth<=e.clientWidth+2 && e.getBoundingClientRect().right<=innerWidth+1)")


def check_cold_catalogue(browser):
    """A slow local routing file must leave time for the airfield records."""
    cold = new_page(browser, width, height, "atlas", report["errors"])
    try:
        cold.add_init_script(probe)
        cold.goto(BASE, wait_until="domcontentloaded", timeout=60000)
        field = cold.get_by_role("textbox", name="Search the world")
        expect(field).to_be_visible(timeout=35000)
        cold.evaluate("Object.assign(referenceProbe, {offline:true, cold:true}); void 0")
        field.fill("BGBW")
        first = cold.locator(".search-results > button").first
        expect(first).to_contain_text("Narsarsuaq Airport", timeout=20000)
        entries = cold.evaluate("referenceProbe.log")
        assert len(entries) == 2 and entries[0]["path"].endswith("/routes.json"), entries
        assert all(e["status"] == 200 and e["elapsed"] >= 3300 for e in entries), entries
        assert not report["errors"], report["errors"]
        report["cold"] = entries
        passed("Two delayed catalogue files both finish and return the airport without geocoding")
    except Exception:
        report["cold"] = cold.evaluate("referenceProbe.log")
        print("Cold lookup at failure", report["cold"], flush=True)
        cold.screenshot(path=out/"cold-failure.png", scale="css", timeout=40000)
        raise
    finally:
        cold.close()


def check_location_focus(field, first, view):
    # GeoNames spells the same city differently in the catalogue and online.
    # Release the real online request with the first result already focused.
    page.evaluate("Object.assign(referenceProbe,{offline:false,holdGeocoder:true,release:null});void 0")
    field.fill("New York")
    expect(first).to_contain_text("New York City")
    page.wait_for_function("!!referenceProbe.release")
    field.press("ArrowDown")
    expect(first).to_be_focused()
    top = first.evaluate("b=>{window.cityButton=b; return b.getBoundingClientRect().top}")
    page.evaluate("referenceProbe.release()")
    expect(first).to_contain_text("United States",timeout=25000)
    stable = first.evaluate("b=>({same:b===cityButton, focused:b===document.activeElement, top:b.getBoundingClientRect().top})")
    assert stable["same"] and stable["focused"] and abs(stable["top"]-top)<2, (view,top,stable)
    passed(view+" keeps the same focused city button in place as the online result arrives")


def run():
    page.add_init_script(probe)
    page.goto(BASE,wait_until="domcontentloaded",timeout=60000)
    page.wait_for_function("document.querySelector('.world-map')?.dataset.trackedAircraft > 0", timeout=50000)
    field=page.get_by_role("textbox",name="Search the world")
    results=page.locator(".search-results")
    rows=results.locator(":scope > button")
    card=page.locator(".observation-card")
    querylog=lambda:page.evaluate("referenceProbe.log")
    field.focus()
    field.fill("B")
    page.wait_for_timeout(600)
    assert not querylog()
    page.evaluate("referenceProbe.offline=true")
    field.fill("BGBW")
    expect(rows.first).to_contain_text("Narsarsuaq Airport")
    expect(rows.first).to_contain_text("BGBW")
    expect(by_button(results,"Retry place search")).to_be_visible(timeout=25000)
    assert len(querylog())==2 and all(x["status"]==200 and x["bytes"]<=130000 for x in querylog()), querylog()
    photo("geocoder-failure")
    passed("Startup and single-letter search skip the lookup. Online outage leaves the local airport and code available")
    field.press("ArrowDown")
    expect(rows.first).to_be_focused()
    page.keyboard.press("Enter")
    expect(card).to_contain_text("Narsarsuaq Airport")
    expect(card).to_contain_text("OurAirports")
    expect(card).to_contain_text("BGBW")
    expect(card).to_contain_text("UAK")
    expect(card.locator(".local-report b").first).to_be_visible(timeout=40000)
    expect(card.locator(".nearby-flights-action")).to_be_visible()
    by_button(card,"Save to watchlist").click()
    page.wait_for_function("JSON.parse(localStorage.getItem('turboworld.watchIds')||'[]').includes('ourairports-113')")
    record=page.evaluate("JSON.parse(localStorage.getItem('turboworld.watchRecords'))['ourairports-113']")
    assert record["details"]["ident"]=="BGBW" and record["kind"]=="airports"
    assert abs(record["lat"]-61.16)<.12 and abs(record["lon"]+45.43)<.12,record
    assert not page.evaluate("performance.getEntriesByType('resource').some(r=>r.name.endsWith('catalog.pmtiles'))")
    photo("airfield")
    passed("Enter selects original airfield coordinates with IATA, identifier and real weather. Save preserves reference identity")
    by_button(card,"Close observation").click()
    field.fill("BGBW")
    expect(rows.first).to_contain_text("BGBW")
    expect(results).not_to_contain_text("SEARCHING",timeout=25000)
    expect(rows.filter(has_text="Narsarsuaq Airport")).to_have_count(1)
    assert len(querylog())==2,querylog()
    field.fill("Lo")
    expect(rows.filter(has_text="London").first).to_be_visible()
    field.fill("UAK")
    expect(rows.first).to_contain_text("Narsarsuaq Airport")
    expect(results).not_to_contain_text("SEARCHING",timeout=25000)
    expect(rows.first).to_contain_text("UAK")
    field.fill("Sao Paulo")
    expect(rows.first).to_contain_text("São Paulo")
    expect(rows.first).to_contain_text("BR")
    expect(results).not_to_contain_text("SEARCHING",timeout=25000)
    photo("accent-ranking")
    field.press("Enter")
    expect(card).to_contain_text("São Paulo")
    expect(card).to_contain_text("GeoNames")
    by_button(card,"Close observation").click()
    passed("Cached selection is unique. IATA and unaccented names reach the expected original records")
    page.evaluate("referenceProbe.offline=false; referenceProbe.lookupFailure=true")
    field.fill("Dublin")
    retry=by_button(results,"Retry catalogue")
    expect(retry).to_be_visible()
    expect(rows.filter(has_text="Ireland").first).to_be_visible(timeout=35000)
    page.evaluate("referenceProbe.lookupFailure=false")
    retry.click()
    expect(retry).to_have_count(0)
    expect(results).not_to_contain_text("SEARCHING",timeout=25000)
    assert querylog()[-1]["status"]==200
    photo("online-and-local")
    passed("A catalogue outage leaves genuine online results available. Retry recovers that source")
    page.evaluate("referenceProbe.delay=true; referenceProbe.offline=true")
    field.fill("KJFK")
    page.wait_for_function("referenceProbe.log.some(x=>x.held)")
    field.fill("San Francisco")
    expect(rows.first).to_contain_text("San Francisco")
    expect(rows.first).to_contain_text("US")
    page.wait_for_function("referenceProbe.log.some(x=>x.returned)")
    expect(rows.first).to_contain_text("San Francisco")
    expect(results).not_to_contain_text("John F. Kennedy")
    page.keyboard.press("Escape")
    expect(results).to_be_hidden()
    passed("A late airport lookup cannot replace a later city selection. Escape closes the results")
    check_location_focus(field, rows.first, "Atlas")
    page.keyboard.press("Escape")

    by_button(page.get_by_role("navigation",name="TurboWorld sections"),"3D").click()
    nav=page.get_by_role("navigation",name="3D workspace tools")
    page.wait_for_function("document.querySelector('.immersive-globe')?.dataset.view",timeout=60000)
    controls=page.get_by_role("region",name="Flights controls")
    if not controls.is_visible():
        by_button(nav,"Flights").click()
    by_button(controls,"Places").click()
    place=controls.get_by_role("textbox",name="Find a place")
    first=controls.locator(".cinema-places button").first
    check_location_focus(place, first, "Globe")
    page.evaluate("referenceProbe.offline=true")
    place.fill("BGBW")
    expect(first).to_contain_text("Narsarsuaq Airport")
    expect(first).to_contain_text("BGBW")
    expect(by_button(controls,"Retry place search")).to_be_visible(timeout=20000)
    place.press("ArrowDown")
    expect(first).to_be_focused()
    photo("globe-airfield")
    page.keyboard.press("Enter")
    page.wait_for_function("""() => {
        const view = JSON.parse(document.querySelector('.immersive-globe').dataset.view);
        return Math.abs(view.lat-61.15958)<0.001 && Math.abs(view.lon+45.42469)<0.001 &&
          Math.abs(view.height-15000)<3 && view.pitch < -89;
    }""",timeout=30000)
    photo("globe-target")
    report["lookups"]=querylog()
    assert all(e["bytes"] <=130000 for e in report["lookups"] if e.get("bytes"))
    passed("3D Places keeps the local airfield when geocoding fails. Keyboard selection frames its exact position")
    assert not report["errors"],report["errors"]


with sync_playwright() as p:
    browser=launch(p,engine)
    page=new_page(browser,width,height,"atlas",report["errors"])
    try:
        run()
        page.close()
        check_cold_catalogue(browser)
    except Exception:
        if not page.is_closed():
            page.screenshot(path=out/"failure.png",scale="css",timeout=40000)
        raise
    finally:
        (out/"report.json").write_text(json.dumps(report,indent=2))
        browser.close()
