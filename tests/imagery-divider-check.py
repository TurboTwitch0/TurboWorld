"""Compare imagery without a sheet covering the map, using a real Cesium split.

By default two solid diagnostic tiles let us check the rendered pixels on each
side of the split. TW_REAL_GIBS=1 also exercises the public NASA archive in a
separate run. No archived imagery or test tiles enter the application bundle.
"""
from io import BytesIO
import json
import os
from PIL import Image
from playwright.sync_api import expect, sync_playwright
from browser_helpers import BASE, OUTPUT, by_button, launch, new_page, wait_for_globe

engine = os.getenv("TW_ENGINE", "chromium")
real = os.getenv("TW_REAL_GIBS") == "1"
out = OUTPUT / ("imagery-divider-" + engine)
out.mkdir(parents=True, exist_ok=True)
days = ("2025-10-30", "2025-10-29")
failed_day = "2025-10-28"
report = {"engine":engine, "source":"NASA GIBS" if real else "Local colour tiles",
          "tiles":dict.fromkeys(days, 0), "errors":[], "controls":{}, "captures":{}}


def swatch(rgb):
    buf = BytesIO()
    Image.new("RGB", (256,256), rgb).save(buf, "PNG")
    return buf.getvalue()


def photo(label, colour=None):
    data = page.screenshot(path=out/(label+".png"), scale="css")
    im = Image.open(BytesIO(data)).convert("RGB")
    w,h = im.size
    centre = im.crop((round(w*.32), round(h*.41), round(w*.68), round(h*.61)))
    samples = centre.get_flattened_data() if hasattr(centre, "get_flattened_data") else centre.getdata()
    shares = {
        "red":round(sum(r > b*1.5 and r > 45 for r, _, b in samples)/len(samples),3),
        "blue":round(sum(b > r*1.5 and b > 45 for r, _, b in samples)/len(samples),3),
        "dark":round(sum(max(pixel)<65 for pixel in samples)/len(samples),3),
    }
    report["captures"][label] = shares
    if colour and not real:
        assert shares[colour] > .90, (label, shares)


def grip():
    x,y,value,top,other = slider.evaluate("""input => {
      const rect=input.getBoundingClientRect();
      const x=rect.left+22+(rect.width-44)*(input.value-5)/90, y=rect.top+22;
      return [x,y,+input.value,document.elementFromPoint(x,y)===input,
        document.elementFromPoint(innerWidth/2,y)?.tagName];
    }""")
    assert top and 22 <= x <= page.viewport_size["width"]-22, (x,y,value,top)
    if value in (5,95):
        assert other == "CANVAS", (value,other)
    return x,y


def move(right, touch=False):
    x,y = grip()
    end = (page.viewport_size["width"]-4) if right else 4
    if touch:
        for typ,points in (("touchStart",[{"x":x,"y":y}]), ("touchMove",[{"x":(x+end)/2,"y":y}]),
                           ("touchMove",[{"x":end,"y":y}]), ("touchEnd",[])):
            cdp.send("Input.dispatchTouchEvent",{"type":typ, "touchPoints":points})
    else:
        page.mouse.move(x,y)
        page.mouse.down()
        page.mouse.move(end,y+3,steps=6)
        page.mouse.up()
    value = "95" if right else "5"
    expect(slider).to_have_value(value)
    expect(line).to_have_attribute("style","left: "+value+"%;")
    grip()


def run():
    if not real:
        red,blue=swatch((230,25,20)),swatch((15,30,240))
        interrupted = True
        def archive(route):
            headers={"Access-Control-Allow-Origin":"*","Cache-Control":"no-store"}
            if interrupted and failed_day in route.request.url:
                route.fulfill(status=503, headers=headers, body="No archive tile")
                return
            route.fulfill(headers=headers, content_type="image/png",
                          body=red if days[0] in route.request.url else blue)
        page.route("https://gibs.earthdata.nasa.gov/**",archive)
    def response(res):
        if res.url.startswith("https://gibs.earthdata.nasa.gov/") and res.status == 200:
            for date in (*days,failed_day):
                if "/"+date+"/" in res.url:
                    report["tiles"][date]=report["tiles"].get(date,0)+1
    page.on("response",response)
    # Avoid aircraft or external feed labels over the pixel test.
    page.route("**/api/*",lambda r:r.fulfill(status=503, json={"status":"unavailable","items":[]}))
    page.goto(BASE+"/?view=3d&lon=-74&lat=40.7&height=2400000&pitch=-90&heading=0",
              wait_until="domcontentloaded", timeout=60000)
    wait_for_globe(page)
    nav = page.get_by_role("navigation",name="3D workspace tools")
    imagery = by_button(nav, "Imagery")
    imagery.click()
    by_button(page,"NASA archive").click()
    page.get_by_label("Satellite image date",exact=True).fill(days[0])
    by_button(page,"Compare satellite dates").click()
    page.get_by_label("Comparison image date",exact=True).fill(days[1])
    slider.fill("50")
    expand=by_button(page,"View on map")
    expand.scroll_into_view_if_needed()
    photo("panel")
    expand.click()
    expect(slider).to_be_focused()
    expect(imagery).to_have_attribute("aria-pressed","false")
    expect(slider).to_have_attribute("aria-valuetext",f"{days[0]} on the left, 50%, {days[1]} on the right")
    slider.press("ArrowRight")
    expect(slider).to_have_value("51")
    slider.press("Home")
    expect(slider).to_have_value("5")
    wait_for_globe(page)
    assert min(report["tiles"].values()) > 0, report["tiles"]
    photo("right", "blue")
    move(True, engine=="chromium")
    wait_for_globe(page)
    photo("left", "red")
    sizes = ((320,568),(360,800),(390,844),(430,932),(844,390),(768,1024),
             (1024,600),(1280,860),(1920,1080))
    # The controlled run tests all sizes. Avoid fetching a new imagery
    # pyramid for each resize when checking the public archive.
    for w,h in ([(390,844),(844,390)] if real else sizes):
        page.set_viewport_size({"width":w,"height":h})
        move(False)
        minimum=grip()
        move(True)
        maximum=grip()
        assert not page.evaluate("document.documentElement.scrollWidth>innerWidth")
        report["controls"][str(w)]={"min":minimum,"max":maximum}
        print(w,minimum,maximum,flush=True)
        if w in (320,844,1280):
            slider.fill("50")
            wait_for_globe(page)
            photo("compare-"+str(w))
    page.set_viewport_size({"width":390,"height":844})
    # A landscape screenshot intentionally centres the handle. Put it
    # back at the edge before starting a pan through the centre.
    slider.fill("95")
    wait_for_globe(page)
    globe=page.locator(".immersive-globe")
    before=json.loads(globe.get_attribute("data-view"))
    _,y=grip()
    page.mouse.move(195,y)
    page.mouse.down()
    page.mouse.move(95,y-30,steps=8)
    page.mouse.up()
    page.wait_for_function("""lon=>Math.abs(JSON.parse(document.querySelector('.immersive-globe')
      .dataset.view).lon-lon)>.1""", arg=before["lon"])
    expect(slider).to_have_value("95")
    wait_for_globe(page)
    before_swap=dict(report["tiles"])
    slider.focus()
    slider.press("Escape")
    expect(imagery).to_be_focused()
    imagery.click()
    expect(slider).to_have_value("95")
    by_button(page,"Swap dates").click()
    expand.click()
    expect(slider).to_have_attribute("aria-valuetext",f"{days[1]} on the left, 95%, {days[0]} on the right")
    wait_for_globe(page)
    photo("swapped", "blue")
    report["requestsOnSwap"]=sum(report["tiles"].values())-sum(before_swap.values())
    assert not report["requestsOnSwap"], report
    if not real:
        imagery.click()
        page.get_by_label("Comparison image date",exact=True).fill(failed_day)
        slider.fill("5")
        expand.click()
        expect(page.locator(".cinema-footer")).to_contain_text("Archive gaps")
        wait_for_globe(page)
        photo("unavailable", "dark")
        imagery.click()
        warning=page.get_by_role("status").filter(has_text="Missing areas stay dark")
        expect(warning).to_contain_text(failed_day)
        retry=by_button(warning,"Retry archive")
        retry.scroll_into_view_if_needed()
        photo("notice")
        interrupted=False
        retry.click()
        expect(warning).to_have_count(0)
        expand.click()
        expect(slider).to_have_value("5")
        wait_for_globe(page)
        photo("recovered","blue")
        assert report["tiles"][failed_day]>0
        assert report["tiles"][days[1]]==before_swap[days[1]], "Working side reloaded"
    imagery.click()
    by_button(page,"Basemap").click()
    expect(line).to_have_count(0)
    expect(slider).to_have_count(0)
    assert not report["errors"], report["errors"]
    print("PASS imagery split, pan, keyboard, recovery and swap",report["tiles"],flush=True)


with sync_playwright() as pw:
    browser=launch(pw,engine)
    page=new_page(browser,390,844,"3d",report["errors"])
    slider=page.get_by_role("slider",name="Satellite comparison divider",exact=True)
    line=page.locator(".cinema-compare-divider")
    if engine=="chromium":
        cdp=page.context.new_cdp_session(page)
    try:
        run()
    except Exception:
        page.screenshot(path=out/"failure.png",scale="css")
        raise
    finally:
        (out/"report.json").write_text(json.dumps(report,indent=2)+"\n")
        browser.close()
