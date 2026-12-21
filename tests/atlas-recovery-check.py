"""Induce independent source failures around real Atlas data, then recover."""
import json
import os
from playwright.sync_api import sync_playwright, expect
from browser_helpers import BASE, OUTPUT, launch, new_page, by_button

engine=os.environ.get('TW_ENGINE','chromium')
out=OUTPUT/("atlas-recovery-"+engine)
out.mkdir(parents=True,exist_ok=True)
result={"errors":[],"checks":[]}
intercept="""() => {
  const original=window.fetch.bind(window);
  const gate=window.twProbe={calls:[],fail:[]};
  window.fetch=async function(input, init){
    const url=new URL(input instanceof Request ? input.url : input, location.href);
    const kind=url.searchParams.get("kind");
    const key = url.hostname==="api.rainviewer.com" ? "radar"
      : url.pathname==="/api/markets" ? "quotes"
      : url.pathname==="/api/feed" ? kind==="cameras" ? url.searchParams.get("region") : kind : null;
    if(key){
      gate.calls.push(key);
      if(gate.fail.includes(key)){
        const body=JSON.stringify({items:[],status:"unavailable",error:"Intentional outage for "+key,source:key});
        return new Response(body,{status:503,headers:{"Content-Type":"application/json"}});
      }
    }
    return original(input,init);
  };
}"""


def fail(*names):
    page.evaluate("names=>{twProbe.fail=names;twProbe.calls=[]}",list(names))


def retry(only):
    fail()
    by_button(pulse,"Retry source").click()
    expect(banner).to_have_count(0,timeout=35000)
    calls=page.evaluate("twProbe.calls")
    # Regional flights and ISS can refresh on their own every eight seconds.
    global_requests=[key for key in calls if key not in ["flights","iss"]]
    assert global_requests==[only],calls


def passed(text):
    print("PASS",text,flush=True)
    result["checks"].append(text)


with sync_playwright() as p:
    b=launch(p,engine)
    page=new_page(b,1280,860,"atlas",result["errors"])
    page.add_init_script('('+intercept+')()')
    pulse=page.get_by_role("complementary", name="World pulse")
    nav=page.get_by_role("navigation",name="TurboWorld sections")
    banner=pulse.locator(".source-state-banner")
    reload=by_button(pulse,"Refresh live feeds")
    try:
        page.goto(BASE,wait_until="domcontentloaded",timeout=45000)
        expect(page.locator(".source-button")).to_contain_text("8 feeds",timeout=60000)
        by_button(nav,"Events").click()
        expect(pulse.locator(".activity-item").first).to_be_visible()
        fail("events")
        reload.click()
        expect(banner).to_contain_text("Intentional outage for events")
        expect(banner).to_contain_text("Showing last received data")
        expect(banner.locator("time[datetime]")).to_have_count(1)
        expect(pulse.locator(".activity-item").first).to_be_visible()
        expect(reload).to_be_enabled(timeout=35000)
        page.screenshot(path=out/"events.png")
        retry("events")
        passed("NASA failure is visible alongside live USGS reports. Retry requests NASA alone.")

        by_button(nav,"Cameras").click()
        by_button(pulse,"All").click()
        total=pulse.locator(".feed-heading > span").last.inner_text()
        assert int(total.replace(',',''))>2400
        fail("london")
        reload.click()
        expect(banner).to_contain_text("Intentional outage for london")
        expect(banner).to_contain_text("Showing last received data")
        expect(pulse.locator(".feed-heading > span").last).to_have_text(total)
        expect(reload).to_be_enabled(timeout=35000)
        by_button(pulse,"HLS").click()
        expect(banner).to_have_count(0)
        by_button(pulse,"Clips").click()
        expect(banner).to_contain_text("Intentional outage for london")
        page.screenshot(path=out/"london.png")
        retry("london")
        passed("TfL failure keeps real clips, ignores unrelated HLS filters and retries only London.")

        def toggle_radar():
            by_button(page,"Layers").click()
            layers=page.get_by_role("complementary",name="Map layers")
            layers.locator(".layer-row").filter(has_text="Weather radar").click()
            by_button(layers,"Close layers").click()

        fail("radar")
        toggle_radar()
        radar=page.locator(".radar-timestamp")
        expect(radar).to_contain_text("Radar unavailable")
        expect(radar.locator('time')).to_have_count(0)
        refresh=by_button(radar,"Refresh rain radar")
        page.screenshot(path=out/"radar-empty.png")
        fail()
        with page.expect_response(lambda r:r.url.startswith("https://tilecache.rainviewer.com/") and r.status==200,timeout=45000):
            refresh.click()
        expect(radar).to_contain_text("UTC")
        when=radar.locator("time").get_attribute("datetime")
        fail("radar")
        refresh.click()
        expect(radar).to_contain_text("Last scan")
        expect(radar.locator("time")).to_have_attribute("datetime",when)
        expect(page.locator(".map-error")).to_have_count(0)
        page.screenshot(path=out/"radar-last.png")
        fail()
        refresh.click()
        expect(radar).not_to_contain_text("Last scan", timeout=20000)
        expect(radar).to_contain_text("UTC")
        toggle_radar()
        expect(radar).to_have_count(0)
        expect(page.locator(".map-error")).to_have_count(0)
        expect(page.locator(".maplibregl-ctrl-attrib")).not_to_contain_text("RainViewer")
        passed("Radar error, live tile recovery and labeled last scan preserve UTC time. Disabling clears the warning and credits.")
        assert not result["errors"],result["errors"]
    except Exception:
        page.screenshot(path=out/"failure.png",scale="css")
        raise
    finally:
        (out/"report.json").write_text(json.dumps(result,indent=2))
        b.close()
