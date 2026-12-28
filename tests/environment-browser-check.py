"""Exercise environmental UI with real API data, then hold and fail selected requests.
No observations are synthesized. Test failures deliberately contain no records.
"""
import csv
import io
import json
import os
import re
from playwright.sync_api import sync_playwright, expect
from browser_helpers import BASE, OUTPUT, by_button, launch, new_page

engine = os.environ.get("TW_ENGINE", "chromium")
out = OUTPUT / ("environment-" + engine)
out.mkdir(exist_ok=True, parents=True)
errors, passed = [], []
intercept = """() => {
  const real=window.fetch.bind(window);
  const state = window.reportProbe = {mode:'hold', calls:[], releases:[], real:{}};
  window.fetch = async (input,init={}) => {
    const u = new URL(input instanceof Request ? input.url : input, location.href);
    const kind = u.pathname==='/api/country' ? 'country' : u.searchParams.get('kind');
    if(u.origin!==location.origin || !['weather','spaceWeather','airQuality','country'].includes(kind))
      return real(input,init);
    const mode = state.mode;
    const entry={kind,lat:u.searchParams.get('lat'),mode,aborted:false};
    state.calls.push(entry);
    if(init.signal) init.signal.addEventListener('abort',()=>entry.aborted=true);
    if(mode==='older' || mode==='stale'){
      const result = structuredClone(state.real[kind]);
      if(mode==='older') result.updatedAt = new Date(Date.parse(result.updatedAt)-1800000).toISOString();
      else result.stale=true;
      result.items[0].details = {};
      return Response.json(result);
    }
    if(mode==='offline'){
      const error = {status:'unavailable', error:'Test outage', items:[], indicators:[]};
      return new Response(JSON.stringify(error),{status:503,headers:{'Content-Type':'application/json'}});
    }
    // Deliberately ignore cancellation in the transport of the older request.
    const result = await real(input,mode==='hold'?{...init,signal:undefined}:init);
    const body = await result.clone().json();
    if(mode==='hold'){
      await new Promise(resolve=>state.releases.push(resolve));
      entry.released = true;
    }else state.real[kind]=body;
    return result;
  };
}"""


def record(message):
    passed.append(message)
    print("PASS",message,flush=True)


def snap(key):
    page.screenshot(path=out/(key+".png"),scale="css",timeout=45000)


def switch(mode):
    page.evaluate("mode=>reportProbe.mode=mode",mode)


def assert_forecast(place):
    expect(card.locator('h2').first).to_have_text(place)
    expect(card.locator(".local-report")).to_contain_text("Open-Meteo model",timeout=35000)
    expect(air.locator(".env-indices strong")).to_have_count(2,timeout=35000)
    values = page.evaluate("reportProbe.real.airQuality.items[0].details")
    assert values["modelBased"] and len(values["hourlyForecast"])==24
    assert air.locator('.env-indices strong').all_text_contents() == [str(values["us_aqi"]),str(values["european_aqi"])]
    expect(air).to_contain_text("CAMS")
    expect(card.locator(".forecast-strip > div")).to_have_count(5)
    return values


def add_panel(label):
    by_button(page,"Add panel").click()
    picker = page.get_by_role("dialog",name="Add analyst panel")
    find = picker.get_by_label("Find an analyst panel")
    find.fill(label)
    expect(picker.locator(".tw-desk-picker-list button")).to_have_count(1)
    find.press("Enter")
    result = page.get_by_role("article",name=label+" analyst panel").last
    expect(result).to_be_visible()
    result.scroll_into_view_if_needed()
    return result


def run():
    page.add_init_script("("+intercept+")()")
    page.goto(BASE,wait_until="domcontentloaded")
    page.wait_for_function("document.querySelector('.world-map')?.dataset.trackedAircraft>1",timeout=65000)
    search=page.get_by_label("Search the world",exact=True)
    page.keyboard.press("Control+k")
    expect(search).to_be_focused()
    search.press("Enter")
    expect(card.locator("h2").first).to_have_text("New York")
    page.wait_for_function("reportProbe.releases.length===2",timeout=15000)
    switch("pass")
    search.click()
    search.press("ArrowDown")
    expect(by_button(page.locator(".search-results"), "New York")).to_be_focused()
    page.keyboard.press("ArrowDown")
    expect(by_button(page.locator(".search-results"), "London")).to_be_focused()
    page.keyboard.press("Enter")
    values = assert_forecast("London")
    conditions = page.evaluate("reportProbe.real.weather.items[0].details")
    expect(card.locator(".forecast-strip > div svg[role=img]")).to_have_count(5)
    expect(card.locator(".weather-hero strong")).to_contain_text("°C")
    by_button(card,"°F").click()
    temp=page.evaluate("v=>Math.round(v*1.8+32)",conditions["temperature_2m"])
    expect(card.locator(".weather-hero strong")).to_have_text(f"{temp}°F")
    assert page.evaluate("localStorage.getItem('turboworld.weatherFahrenheit')")=="true"
    by_button(card,"°C").click()
    expect(card.locator(".weather-hero strong")).to_contain_text("°C")
    snap("london-weather")
    assert page.evaluate("reportProbe.calls.filter(e=>e.mode==='hold').every(e=>e.aborted)")
    city = page.evaluate("reportProbe.real.weather.center")
    assert city == {"lat":51.51,"lon":-0.12}
    fingerprint = [air.locator(".env-indices").inner_text(),card.locator(".local-report b").inner_text()]
    page.evaluate("()=>reportProbe.releases.forEach(release=>release())")
    page.wait_for_function("reportProbe.calls.filter(e=>e.mode==='hold').every(e=>e.released)")
    page.wait_for_timeout(400)
    assert fingerprint == [air.locator(".env-indices").inner_text(),card.locator(".local-report b").inner_text()]
    record("Ctrl+K, arrows and Enter select locations. Late New York responses cannot replace London")
    air.locator("summary").click()
    for field in ("pm2_5","pm10","ozone","nitrogen_dioxide","sulphur_dioxide","carbon_monoxide","uv_index"):
        assert values.get(field) is not None
    assert air.locator(".env-metrics dd").count()==7
    for i,field in enumerate(("pm2_5","pm10","ozone","nitrogen_dioxide","sulphur_dioxide","carbon_monoxide","uv_index")):
        assert air.locator(".env-metrics dd").nth(i).inner_text().split()[0]==str(values[field])
    chart=air.get_by_role("slider",name="US AQI forecast")
    chart.press("End")
    expect(chart).to_have_value("23")
    expect(air.locator("output")).to_contain_text(str(values["hourlyForecast"][-1]["us_aqi"]))
    air.get_by_role("button",name=re.compile("European AQI")).click()
    eu=air.get_by_role("slider",name="European AQI forecast")
    eu.press("Home")
    expect(eu).to_have_value("0")
    expect(air.locator("output")).to_contain_text(str(values["hourlyForecast"][0]["european_aqi"]))
    air.scroll_into_view_if_needed()
    snap("weather-air")
    record("Both AQI scales, pollutant and UV values, local forecast, 24 hourly samples and keyboard scrubbing match the API")
    switch("older")
    by_button(card,"Refresh air quality").click()
    expect(air).to_contain_text("older report")
    by_button(card,"Refresh local weather").click()
    expect(card.locator(".local-report")).to_contain_text("older report")
    assert fingerprint == [air.locator(".env-indices").inner_text(),card.locator(".local-report b").inner_text()]
    record("A response carrying an older fetch time cannot roll back London weather or air quality")
    switch("stale")
    by_button(card,"Refresh air quality").click()
    expect(air).to_contain_text("stale report")
    by_button(card,"Refresh local weather").click()
    expect(card.locator(".local-report")).to_contain_text("stale report")
    assert fingerprint == [air.locator(".env-indices").inner_text(),card.locator(".local-report b").inner_text()]
    record("A successful HTTP status cannot relabel cached data as current")
    switch("offline")
    by_button(card,"Refresh air quality").click()
    expect(air).to_contain_text("Last known data.")
    by_button(card,"Refresh local weather").click()
    expect(card.locator(".local-report")).to_contain_text("Last known weather.")
    assert fingerprint == [air.locator(".env-indices").inner_text(),card.locator(".local-report b").inner_text()]
    search.click()
    by_button(page.locator(".search-results"),"Tokyo").click()
    expect(card.locator("h2").first).to_have_text("Tokyo")
    expect(air).to_contain_text("Test outage")
    expect(card.locator(".local-report")).to_contain_text("Test outage")
    expect(air.locator(".env-indices")).to_have_count(0)
    expect(card.locator(".forecast-strip")).to_have_count(0)
    expect(card).not_to_contain_text("Last known")
    switch("pass")
    by_button(card,"Refresh local weather").click()
    by_button(card,"Refresh air quality").click()
    assert_forecast("Tokyo")
    snap("forecast-recovered")
    record("One-place outage shows last known values, changing cities clears them, retry gets Tokyo data")
    by_button(page,"Add panel").click()
    expect(page.get_by_label("Find an analyst panel")).to_be_focused()
    page.keyboard.press("Escape")
    expect(by_button(page,"Add panel")).to_be_focused()
    expect(card).to_be_visible()
    by_button(card,"Close observation").click()

    search.fill("United States of America")
    expect(page.locator(".search-results > button").first).to_contain_text("United States of America")
    switch("offline")
    search.press("Enter")
    expect(card).to_contain_text("Dated reference estimates only.")
    expect(card.locator(".country-stats")).to_contain_text("EST.")
    switch("pass")
    by_button(card,"Retry profile").click()
    expect(card).to_contain_text("Washington",timeout=35000)
    profile=page.evaluate("reportProbe.real.country")
    assert profile["country"]["code"]=="USA" and len(profile["indicators"])==6
    expect(card).to_contain_text(profile["country"]["incomeLevel"])
    expect(card).to_contain_text(profile["country"]["region"])
    snap("country")
    by_button(card,"Indicators").click()
    for indicator in profile["indicators"]:
        line=card.locator(f'.indicator-list a[href="{indicator["url"]}"]')
        expect(line.locator("span")).to_have_text(indicator["label"])
        expect(line).to_contain_text(str(indicator["year"]))
        assert line.get_attribute("href").startswith("https://")
    snap("country-indicators")
    record("Ranked exact country search, failure estimates, retry, capital, region, income and six dated indicators")
    by_button(card,"Close observation").click()
    by_button(page,"Expand analyst desk").click()
    before=page.evaluate("reportProbe.calls.length")
    air_panel=add_panel("Air quality")
    expect(air_panel).to_contain_text("Tokyo")
    expect(air_panel.locator(".env-indices")).to_be_visible()
    assert page.evaluate("reportProbe.calls.length")==before
    space=add_panel("Space weather")
    expect(space).to_contain_text("Upcoming peak",timeout=35000)
    kp=page.evaluate("reportProbe.real.spaceWeather.items[0].details")
    assert kp["current"] and kp["peak"] and kp["forecast"]
    expect(space).to_contain_text("Kp "+str(kp["current"]["kp"]))
    assert kp["peak"]["kp"]==max(p["kp"] for p in kp["forecast"])
    space.get_by_role("slider",name="3-hour Kp forecast").press("End")
    expect(space.locator("output")).to_contain_text(str(kp["forecast"][-1]["kp"]))
    snap("analyst-environment")
    switch("offline")
    by_button(space,"Refresh space weather").click()
    expect(space).to_contain_text("Last known data.")
    expect(space).to_contain_text("Upcoming peak")
    switch("pass")
    by_button(space,"Refresh space weather").click()
    expect(space).not_to_contain_text("Last known data.",timeout=35000)
    expect(space).to_contain_text("Upcoming peak")
    record("Shared location without duplicate requests, NOAA observed Kp, 3-hour forecast, peak and outage recovery")

    earthquakes=add_panel("Earthquakes")
    by_button(earthquakes,"Configure Earthquakes panel").click()
    earthquakes.get_by_label("Filter Earthquakes panel").fill("M ")
    earthquakes.get_by_label("Sort Earthquakes panel").select_option("magnitude")
    with page.expect_download() as export:
        by_button(earthquakes,"Export filtered CSV").click()
    rows=list(csv.DictReader(io.StringIO(export.value.path().read_text(encoding="utf-8-sig"))))
    assert rows and all(row["kind"]=="earthquakes" for row in rows)
    magnitudes=[float(re.search(r"M (-?[\d.]+)",row["title"]).group(1)) for row in rows]
    assert magnitudes==sorted(magnitudes,reverse=True)
    by_button(earthquakes,"Move left · Earthquakes panel").click()
    page.keyboard.press("Escape")
    expect(by_button(earthquakes,"Configure Earthquakes panel")).to_be_focused()
    prefs=page.evaluate("JSON.parse(localStorage.getItem('turboworld.desk'))")
    assert prefs[-2]["kind"]=="earthquakes" and prefs[-2]["sort"]=="magnitude"
    page.reload(wait_until="domcontentloaded")
    by_button(page,"Show analyst desk").click()
    by_button(earthquakes,"Configure Earthquakes panel").click()
    expect(earthquakes.get_by_label("Sort Earthquakes panel")).to_have_value("magnitude")
    by_button(earthquakes,"Remove Earthquakes panel").click()
    assert len(page.evaluate("JSON.parse(localStorage.getItem('turboworld.desk'))"))==len(prefs)-1
    record("Analyst Desk filtered CSV actually sorted, panel move, Escape focus, persistence and deletion")
    assert not errors,errors

with sync_playwright() as p:
    browser=launch(p,engine)
    page=new_page(browser,1440,960,"atlas",errors)
    page.set_default_timeout(25000)
    card=page.locator(".observation-card")
    air=card.locator(".env-air")
    try:
        run()
    except Exception:
        snap("failure")
        raise
    finally:
        (out/"report.json").write_text(json.dumps({"checks":passed,"errors":errors},indent=2))
        browser.close()
