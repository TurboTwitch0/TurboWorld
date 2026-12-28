"""Ambiguous local places and on-device coordinate entry on both maps.

Use the installed GeoNames shards. Disable all feed replies, including
the geocoder. No manufactured observations or catalogue entries.
"""
import json
import os
import re

from playwright.sync_api import expect, sync_playwright

from browser_helpers import BASE, OUTPUT, by_button, launch, new_page, wait_for_globe

engine = os.environ.get("TW_ENGINE", "chromium")
out = OUTPUT / ("coordinate-search-" + engine)
out.mkdir(parents=True, exist_ok=True)
result = {"errors": [], "labels": {}, "requests": {}}
probe = """() => {
  const fetch = window.fetch;
  window.lookupCount = {search:0, buckets:0};
  window.weatherPoints = [];
  window.fetch = function(input, options) {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    if (url.origin === location.origin && url.pathname.startsWith('/reference/lookup-')) lookupCount.buckets++;
    if (url.origin === location.origin && url.pathname.startsWith('/api/')) {
      if (url.searchParams.get('kind') === 'search') lookupCount.search++;
      if (url.searchParams.get('kind') === 'weather')
        weatherPoints.push([Number(url.searchParams.get("lat")), Number(url.searchParams.get("lon"))]);
      return Promise.resolve(Response.json({status:'unavailable', error:'Geocoder outage',
        source:'Disabled for test', updatedAt:new Date().toISOString(), items:[]}, {status:503}));
    }
    return fetch.apply(this,arguments);
  };
}"""


def check(mode):
    global page
    atlas = mode == "atlas"
    page = new_page(browser, 320 if atlas else 390, 568 if atlas else 844, mode, result["errors"])
    page.add_init_script("(" + probe + ")()")
    page.goto(BASE, wait_until="domcontentloaded")
    if atlas:
        field = page.get_by_role("textbox",name="Search the world")
        rows = page.locator(".search-results > button")
    else:
        page.wait_for_function("document.querySelector('.immersive-globe')?.dataset.view",timeout=60000)
        nav = page.get_by_role("navigation", name="3D workspace tools")
        by_button(nav,"Flights").tap()
        panel = page.get_by_role("region", name="Flights controls")
        by_button(panel,"Places").tap()
        field = panel.get_by_role("textbox", name="Find a place")
        rows = panel.locator(".cinema-places button")
    field.fill("Lisbon")
    expect(by_button(page,"Retry place search")).to_be_visible(timeout=25000)
    expect(rows.first).to_contain_text("PT · GeoNames")
    labels = rows.locator("small").all_inner_texts()
    result["labels"][mode] = labels
    same = [label for label in labels if "US · GeoNames" in label]
    assert len(same) >= 2 and len(same) == len(set(same)), labels
    assert all(re.search(r"°N\s*[0-9.]+°W",label) for label in same), labels
    assert rows.evaluate_all("els=>els.every(el=>el.scrollWidth<=el.clientWidth+1)")
    page.screenshot(path=out / (mode+"-cities.png"), scale="css")
    requests = page.evaluate("lookupCount")
    assert requests["buckets"] == 2 and requests["search"] >= 1, requests
    print("PASS", mode, len(same), "identically named US places distinguished with source coordinates")
    # Invalid inputs do not keep an earlier row that Enter could select.
    field.fill("73, 190")
    expect(rows).to_have_count(0)
    expect(page.get_by_text("Use latitude from",exact=False)).to_be_visible()
    field.press("Enter")
    page.wait_for_timeout(700)
    expect(field).to_be_focused()
    if atlas:
        field.fill("89, -10")
        expect(page.get_by_text("Use Places on the 3D globe",exact=False)).to_be_visible()
        expect(rows).to_have_count(0)
    field.fill("33.86882° S / 151.2093° E" if atlas else "−33.86882, +151.2093")
    expect(rows).to_have_count(1)
    expect(rows.first).to_contain_text("33.86882°S 151.2093°E")
    page.wait_for_timeout(700)
    assert page.evaluate("lookupCount") == requests
    page.context.set_offline(True)
    field.fill("−33.86882, 151.2093")
    expect(rows.first).to_contain_text("Go to coordinates")
    field.press("ArrowDown")
    expect(rows.first).to_be_focused()
    assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
    page.screenshot(path=out / (mode+"-offline.png"), scale="css")
    page.context.set_offline(False)
    expect(rows.first).to_be_focused()
    page.keyboard.press("Enter")
    if atlas:
        expect(page.locator(".observation-card")).to_contain_text("33.86882°S 151.2093°E")
        # The readout shows the centre of the whole canvas. At phone width
        # the destination must project ABOVE that centre into the gap between
        # the search field and weather sheet. Verify the actual projection.
        page.wait_for_function("weatherPoints.some(([lat,lon])=>lat===-33.869 && lon===151.209)")
        expect(page.locator(".coordinate-readout")).to_contain_text("151.209° E",timeout=15000)
        expect(page.locator(".coordinate-readout")).to_contain_text("Z 7.0")
        point = page.evaluate(r"""() => {
          const body=document.querySelector(".coordinate-readout").textContent;
          const center=-Number(body.match(/([0-9.]+)°\s*S/)[1]);
          const canvas=document.querySelector(".world-map canvas"), r=canvas.getBoundingClientRect();
          const mercator=lat=>Math.asinh(Math.tan(lat*Math.PI/180))/(2*Math.PI);
          const x=r.x+r.width/2, y=r.y+r.height/2+(mercator(center)-mercator(-33.86882))*512*2**7;
          const room=document.querySelector(".observation-card").getBoundingClientRect().top;
          const search=document.querySelector(".map-search").getBoundingClientRect().bottom;
          return {x,y,room,search,clear:document.elementFromPoint(x,y)===canvas};
        }""")
        assert point["clear"] and point["search"]+16 < point["y"] < point["room"]-16, point
        result["projected"] = point
        expect(page.locator(".weather-hero")).to_contain_text("Weather unavailable")
        retry = by_button(page,"Retry weather")
        before = page.evaluate("weatherPoints.length")
        retry.tap()
        page.wait_for_function("n=>weatherPoints.length>n",arg=before)
        assert page.evaluate("weatherPoints.at(-1)") == [-33.869,151.209]
    else:
        page.wait_for_function("""() => {
          const v=JSON.parse(document.querySelector('.immersive-globe').dataset.view);
          return Math.abs(v.lat+33.86882)<.001 && Math.abs(v.lon-151.2093)<.001 &&
            Math.abs(v.height-15000)<3;
        }""",timeout=30000)
        wait_for_globe(page,120000)
    page.wait_for_timeout(850)
    assert page.evaluate("lookupCount") == requests
    result["requests"][mode] = requests
    page.screenshot(path=out/(mode+"-target.png"),scale="css")
    print("PASS",mode,"invalid, offline and reconnected coordinate search, exact destination, no place requests")
    page.close()


with sync_playwright() as playwright:
    browser = launch(playwright,engine)
    try:
        check("atlas")
        check("3d")
        assert not result["errors"],result["errors"]
    except Exception:
        if not page.is_closed():
            page.screenshot(path=out/"failure.png",scale="css")
        raise
    finally:
        (out/"report.json").write_text(json.dumps(result,indent=2))
        browser.close()
