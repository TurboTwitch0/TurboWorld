"""Real taps with controlled visualViewport dimensions, not a native iOS keyboard."""
import json
import os
from datetime import timedelta

from playwright.sync_api import expect, sync_playwright
from browser_helpers import BASE, OUTPUT, by_button, launch, new_page, extension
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
    sizes = [(320,568,272,0),(844,390,172,10),(390,844,461,31)]
    if panel == "wall":
        sizes[1:1] = [(360,800,400,28),(430,932,497,24),(768,1024,474,24)]
    for w,h,visible,offset in sizes:
        page.set_viewport_size({"width":w,"height":h})
        field.focus()
        page.evaluate("([h,y])=>keyboard(h,y)",[visible,offset])
        expect(page.locator("[data-keyboard]")).to_have_count(1)
        page.wait_for_timeout(450)
        if panel == "wall":
            # Search results shrink below the current scroll position.
            # The keyboard stays open and no new viewport event fires.
            field.fill("H429F unknown")
            expect(page.locator(".tw-wall-picker-list")).to_contain_text("Try a shorter name")
            accessible(field)
            field.fill(query)
            expect(row).to_contain_text("Aberdeen Praya Road")
            assert page.locator(".tw-wall-picker-count").evaluate("""el => {
              const {left,right}=el.getBoundingClientRect();
              return [...el.children].every(child=>{
                const rect=child.getBoundingClientRect();
                return rect.left>=left-1 && rect.right<=right+1 && child.scrollWidth<=child.clientWidth+1;
              });
            }""")
            for text in row.locator("strong, small, em").all():
                assert text.evaluate("el=>el.scrollWidth<=el.clientWidth+1 && el.scrollHeight<=el.clientHeight+1")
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
    print(f"PASS {engine} {panel} results at {[s[0] for s in sizes]}, pinch excluded")


def wall_search():
    page.evaluate("""localStorage.setItem("turboworld.wallIds", "[]")""")
    page.route("**/H429F.JPG*", lambda route: route.fulfill(
        content_type="image/svg+xml", headers={"Access-Control-Allow-Origin":"*"},
        body='<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"/>'))
    dialog = extension(page, "Camera wall")
    by_button(dialog, "Choose cameras").first.tap()
    picker = dialog.get_by_role("region", name="Choose wall cameras")
    field = picker.get_by_label("Find a camera")
    listing = picker.locator(".tw-wall-picker-list")
    buttons = listing.get_by_role("button")
    first = buttons.first
    first_query = "H429F"
    saved = "JSON.parse(localStorage.getItem('turboworld.wallIds'))"
    expect(picker.locator('option[value="finland"]')).to_have_count(1)
    expect(buttons).to_have_count(100)
    # Refining a long, scrolled list must put the highest match back in reach.
    listing.evaluate("list=>list.scrollTop=1650")
    assert listing.evaluate("list=>list.scrollTop>1000")
    field.fill("fintraffic")
    expect(first).to_contain_text("Fintraffic")
    expect(buttons).to_have_count(100)
    assert listing.evaluate("list=>list.scrollTop===0")
    listing.evaluate("list=>list.scrollTop=1320")
    picker.get_by_label("Region or subject").select_option("finland")
    assert listing.evaluate("list=>list.scrollTop===0")
    field.fill(first_query)
    expect(picker).to_contain_text("choose All regions")
    field.press("Enter")
    picker.get_by_label("Region or subject").select_option("all")
    expect(first).to_contain_text("Aberdeen Praya Road")
    field.press("ArrowDown")
    expect(first).to_be_focused()
    field.press("ArrowUp")
    expect(first).to_be_focused()
    first.press("ArrowUp")
    expect(field).to_be_focused()
    assert page.evaluate(saved) == []

    # Some keyboards dismiss on pointerdown. The pointer can remain down
    # longer than the focusout delay. Never move a target or force a click.
    page.set_viewport_size({"width":390, "height":844})
    for drag in (True, False):
        field.focus()
        page.evaluate("keyboard(461,31,1)")
        expect(picker).to_have_attribute("data-keyboard", "open")
        point = accessible(first)
        x,y = round(point["x"]),round(point["y"])
        page.mouse.move(x, y)
        page.mouse.down()
        try:
            page.evaluate("keyboard()")
            page.wait_for_timeout(420)
            page.evaluate("() => new Promise(done => requestAnimationFrame(()=>requestAnimationFrame(()=>done())))")
            assert first.evaluate("(e,p)=>e.contains(document.elementFromPoint(...p))", [x, y])
            if drag:
                page.mouse.move(4, 4)
        finally:
            page.mouse.up()
        expect(page.locator("[data-keyboard]")).to_have_count(0)
        assert page.evaluate(saved) == ([] if drag else ["hktd-H429F"])
    first.press("Enter")
    expect(first).to_have_attribute("aria-pressed", "false")
    assert page.evaluate(saved) == []
    print(f"PASS {engine} result stays in place through keyboard dismissal, drag and release")

    check("wall", field, first, first_query)
    expect(first).to_have_attribute("aria-pressed", "true")
    assert page.evaluate(saved) == ["hktd-H429F"]
    # Enter on the input only adds. A second press must not remove the source.
    field.press("Enter")
    expect(first).to_have_attribute("aria-pressed", "true")
    assert page.evaluate(saved) == ["hktd-H429F"]
    first.press("Enter")
    expect(first).to_have_attribute("aria-pressed", "false")
    assert page.evaluate(saved) == []
    field.press("Enter")
    expect(first).to_have_attribute("aria-pressed", "true")
    assert page.evaluate(saved) == ["hktd-H429F"]
    field.fill("")
    field.press("Enter")
    assert page.evaluate(saved) == ["hktd-H429F"]
    print(f"PASS {engine} wall search scroll, arrows, explicit removal and Enter protection")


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
    wall_search()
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
