"""Resume a tab with twelve-hour-old weather and AQI still in the cache.

The first and last replies use the real endpoints. Hold the exact first
responses across a controlled clock jump, without replacing their fields.
"""
from datetime import datetime, timedelta, timezone
import os
from playwright.sync_api import expect, sync_playwright
from browser_helpers import BASE, OUTPUT, launch, new_page, by_button

engine = os.getenv("TW_ENGINE", "chromium")
out = OUTPUT / ("report-resume-" + engine)
out.mkdir(exist_ok=True, parents=True)
errors = []
probe = """(() => {
  const real = window.fetch;
  const p = window.wakeTest = { pending:[], reports:{}, calls:[], hidden:false, cache:false };
  // Use the browser's frame scheduler even when the wall clock changes.
  p.frame = window.requestAnimationFrame.bind(window);
  Object.defineProperty(document,'hidden',{configurable:true,get:()=>p.hidden});
  Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>p.hidden?'hidden':'visible'});
  p.rest = v => {
    p.hidden=v;
    document.dispatchEvent(new Event("visibilitychange"));
  };
  window.fetch = async function(input,init) {
    const u = new URL(input instanceof Request ? input.url : input, location.href);
    if (!u.pathname.startsWith("/api/")) return real.apply(this,arguments);
    const kind = u.searchParams.get("kind");
    if (!["weather","airQuality"].includes(kind))
      return Response.json({status:"unavailable", items:[]}, {status:503});
    p.calls.push([kind,p.hidden]);
    if (p.cache) {
      await new Promise(resolve=>p.pending.push(resolve));
      return Response.json(p.reports[kind]);
    }
    const response = await real.apply(this,arguments);
    p.reports[kind] = await response.clone().json();
    return response;
  };
})();"""


def run():
    page.add_init_script(probe)
    page.goto(BASE,wait_until="domcontentloaded")
    search = page.get_by_label("Search the world",exact=True)
    search.click()
    search.press("Enter")
    card = page.locator(".observation-card")
    weather = card.locator(".weather-hero")
    air = card.locator(".env-air")
    indices = air.locator(".env-indices strong")
    expect(weather.locator("strong")).to_contain_text("°C",timeout=35000)
    expect(indices).to_have_count(2,timeout=35000)
    temp = weather.locator("strong").inner_text()
    original = indices.all_inner_texts()
    expect(weather).not_to_contain_text("Last known")
    page.evaluate("wakeTest.cache=true; wakeTest.rest(true)")
    page.clock.set_fixed_time(datetime.now(timezone.utc)+timedelta(hours=12))
    # A busy map can defer normal React updates. The previous readings must
    # already be marked as held when the browser paints the resumed tab.
    first_frame = page.evaluate("""() => new Promise(resolve => {
        // Queue both callbacks for the same paint. Waiting another frame
        // here would allow a stale report to flash as current.
        let started;
        wakeTest.frame(t => {
            started = t;
            wakeTest.rest(false);
            window.dispatchEvent(new Event('pageshow'));
        });
        wakeTest.frame(t => resolve({
            sameFrame: t === started,
            weather: document.querySelector('.observation-card .weather-hero')?.textContent.includes('Last known'),
            air: document.querySelector('.observation-card .env-air')?.textContent.includes('Last known data.'),
        }));
    })""")
    assert first_frame == {"sameFrame": True, "weather": True, "air": True}, first_frame
    page.wait_for_function("wakeTest.pending.length===2")
    for phase in ("pending", "cached"):
        if phase == "cached":
            page.evaluate("wakeTest.pending.forEach(resolve=>resolve())")
            expect(card).not_to_contain_text("Refreshing")
        expect(weather).to_contain_text("Last known")
        expect(air).to_contain_text("Last known data.")
        assert weather.locator("strong").inner_text()==temp and indices.all_inner_texts()==original
        page.screenshot(path=out/(phase+".png"), scale="css")
    page.clock.set_fixed_time(datetime.now(timezone.utc))
    page.evaluate("wakeTest.cache=false")
    by_button(card,"Refresh local weather").click()
    expect(weather).not_to_contain_text("Last known",timeout=35000)
    expect(air).to_contain_text("Last known data.")
    by_button(card,"Refresh air quality").click()
    expect(air).not_to_contain_text("Last known data.",timeout=35000)
    calls = page.evaluate("wakeTest.calls")
    assert sorted(calls)==sorted([["weather",False],["airQuality",False]]*3), calls
    assert not errors, errors
    print("PASS overdue reports are labelled from first paint until each source responds, no hidden or duplicate requests")


with sync_playwright() as pw:
    browser = launch(pw,engine)
    page = new_page(browser,1440,960,"atlas",errors)
    try:
        run()
    except Exception:
        page.screenshot(path=out/"failure.png",scale="css")
        raise
    finally:
        browser.close()
