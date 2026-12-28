"""Real taps with controlled visualViewport dimensions, not a native iOS keyboard."""
import json
import os
from datetime import timedelta

from playwright.sync_api import expect, sync_playwright
from browser_helpers import BASE, OUTPUT, by_button, launch, new_page
from flight_replay import replay, when

engine = os.getenv("TW_ENGINE", "chromium")
out = OUTPUT / ("viewport-" + engine)
out.mkdir(parents=True, exist_ok=True)
errors, checks = [], []
script = replay + """;(() => {
  // The captured ADS-B response only covers its recorded New York centre.
  // Keep that region pinned when switching to Atlas from the WLNG camera.
  if (window === window.top) localStorage.setItem("turboworld.atlasOptions", JSON.stringify({autoScan:false}));
  let state;
  const vv = window.visualViewport;
  for (const key of ['offsetTop','scale','height'])
    Object.defineProperty(vv,key,{configurable:true,get:()=>state?.[key] ?? (
      key==='offsetTop' ? 0 : key==='scale' ? 1 : innerHeight)});
  window.keyboard = (height, offsetTop=0, scale=1) => {
    state = height ? {height,offsetTop,scale} : undefined;
    vv.dispatchEvent(new Event('resize'));
    vv.dispatchEvent(new Event('scroll'));
  };
})()"""


def accessible(control):
    rect = control.evaluate("""el=>{
      const {left,right,top,bottom,width,height} = el.getBoundingClientRect();
      const {offsetTop:origin,height:visible} = visualViewport;
      const x=(left+right)/2,y=(top+bottom)/2;
      const exposed=[top+3, y, bottom-3].every(yy=>el.contains(document.elementFromPoint(x,yy)));
      return {x,y,width,height,top,bottom,origin,end:origin+visible,exposed,
        clipped:left<0 || right>innerWidth || top<origin || bottom>origin+visible};
    }""")
    assert rect["height"] >= 43 and not rect["clipped"] and rect["exposed"], rect
    return rect


def check(panel, field, row, query):
    field.tap()
    field.fill(query)
    expect(row).to_be_visible(timeout=30000)
    page.evaluate("keyboard(270,15,1.6)")
    page.wait_for_timeout(250)
    expect(page.locator("[data-keyboard]")).to_have_count(0)
    for w,h,visible,offset in [(320,568,272,0),(844,390,172,10),(390,844,461,31)]:
        page.set_viewport_size({"width":w,"height":h})
        field.focus()
        page.evaluate("([h,y])=>keyboard(h,y)",[visible,offset])
        expect(page.locator("[data-keyboard]")).to_have_count(1)
        page.wait_for_timeout(450)
        page.screenshot(path=out/f"{panel}-{w}.png",scale="css",
                        clip={"x":0,"y":offset,"width":w,"height":visible})
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
        input_box = accessible(field)
        result = accessible(row)
        if panel == "flight" and w == 320:
            # The message can wrap onto a second line without a viewport event.
            # A tap already aimed at the first result must still hit it.
            status = page.locator(".cinema-flight-source")
            expect(status).to_contain_text("Receiving ADS-B")
            page.clock.set_fixed_time(when + timedelta(seconds=19))
            expect(status).to_contain_text("Waiting for fresh reports")
            moved = accessible(row)
            assert abs(moved["y"] - result["y"]) < 1, (result, moved)
            accessible(field)
            page.screenshot(path=out/"flight-waiting-320.png",scale="css",
                            clip={"x":0,"y":offset,"width":w,"height":visible})
        checks.append({"panel":panel,"width":w,"input":input_box,"first":result})
        assert input_box["bottom"] <= result["top"]
        assert field.evaluate("e=>parseFloat(getComputedStyle(e).fontSize)") >= 16
    page.touchscreen.tap(round(result["x"]),round(result["y"]))
    page.evaluate("keyboard()")
    expect(page.locator("[data-keyboard]")).to_have_count(0)
    print(f"PASS {engine} {panel} results at 320, landscape 844 and offset 390, pinch excluded")


def run():
    page.add_init_script(script)
    page.clock.set_fixed_time(when + timedelta(seconds=2))
    page.goto(BASE, wait_until="domcontentloaded")
    page.wait_for_function("document.querySelector('.immersive-globe')?.dataset.renderCount>2")
    nav = page.get_by_role("navigation", name="3D workspace tools")
    field = page.get_by_label("Find aircraft")
    if not field.is_visible():
        by_button(nav,"Flights").tap()
    row = page.locator(".cinema-flight-row-select").filter(has_text="CPA840").first
    expect(row).to_be_visible(timeout=30000)
    page.screenshot(path=out/"before-keyboard.png",scale="css")
    check("flight", field, row, "CPA840")
    expect(page.locator(".cinema-flight-hud")).to_contain_text("CPA840")
    expect(page.locator(".immersive-globe")).to_have_attribute("data-camera-mode","follow")
    by_button(page,"Clear selected 3D aircraft").tap()
    by_button(nav,"Cameras").tap()
    check("camera",page.get_by_role("searchbox",name="Find a camera"),
          page.locator(".cinema-camera-row-select").filter(has_text="WLNG").first,"WLNG")
    expect(page.get_by_role("complementary",name="Geolocated live camera")).to_contain_text("WLNG")
    by_button(page,"Close 3D camera").tap()
    by_button(page,"Atlas & tools").tap()
    page.wait_for_function("document.querySelector('.world-map')?.dataset.trackedAircraft==='3'")
    check("atlas",page.get_by_label("Search the world"),
          page.locator(".search-results > button").filter(has_text="CPA840").first,"CPA840")
    expect(page.locator(".flight-detail")).to_contain_text("CPA840")
    assert not errors, errors


with sync_playwright() as pw:
    browser = launch(pw, engine)
    page = new_page(browser,320,568,"3d",errors)
    try:
        run()
    except Exception:
        print(page.evaluate("({regions, height:visualViewport.height, keyboard:document.querySelector('[data-keyboard]')?.dataset.keyboard})"),errors)
        page.screenshot(path=out/"failure.png",scale="css")
        raise
    finally:
        (out/"report.json").write_text(json.dumps({"checks":checks,"errors":errors},indent=2))
        browser.close()
