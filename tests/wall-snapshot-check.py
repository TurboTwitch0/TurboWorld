"""Controlled snapshot status and layout. Image bytes are the TurboWorld icon."""
from pathlib import Path
import json
import os

from playwright.sync_api import expect, sync_playwright
from browser_helpers import BASE, OUTPUT, by_button, extension, launch, new_page


engine = os.getenv("TW_ENGINE","chromium")
out = OUTPUT / ("snapshot-wall-" + engine)
out.mkdir(exist_ok=True, parents=True)
ids = ["fintraffic-C1453301","fintraffic-C1453501","fintraffic-C1452601"]
icon = (Path(__file__).resolve().parents[1]/"public"/"favicon.svg").read_bytes()
errors=[]
requests=[]


def snapshot(route):
    requests.append(route.request.url)
    failed = len(requests)==4
    route.fulfill(status=503 if failed else 200, body=b"Outage" if failed else icon,
                  content_type="text/plain" if failed else "image/svg+xml",
                  headers={"Access-Control-Allow-Origin":"*","Cache-Control":"no-store"})


def run():
    page.route("https://weathercam.digitraffic.fi/**",snapshot)
    page.add_init_script("""
      localStorage.setItem('turboworld.wallIds',JSON.stringify(%s));
      localStorage.setItem('turboworld.wallLayout','"grid"');
    """ % json.dumps(ids))
    page.goto(BASE,wait_until="domcontentloaded")
    dialog=extension(page, "Camera wall")
    by_button(dialog,"Fit grid").click()
    toolbar=dialog.locator(".tw-wall-toolbar")
    expect(toolbar.locator("small")).to_have_text("3 snapshots")
    tile=dialog.locator(".tw-camera-tile").first
    caption=tile.locator(".tw-tile-caption")
    image=tile.locator("img")
    original=image.get_attribute("src")
    assert original.startswith("blob:") and len(requests)==3, (original, requests)
    caption.click()
    refresh=tile.get_by_role("checkbox")
    refresh.uncheck()
    refresh.check()
    expect(toolbar.locator("small")).to_have_text("2 snapshots · 1 last known")
    expect(caption).to_contain_text("Last image")
    expect(tile.locator(".tw-camera-playback-message")).to_contain_text("Refresh failed")
    assert image.get_attribute("src")==original
    caption.click()
    for w,h in [(320,568),(360,800),(390,844),(430,932),(844,390),(768,1024),(1280,860),(1920,1080)]:
        page.set_viewport_size({"width":w,"height":h})
        page.wait_for_timeout(120)
        assert toolbar.evaluate("""bar=>{
            const summary = bar.querySelector('h3').getBoundingClientRect();
            const actions = bar.querySelector('.tw-wall-actions').getBoundingClientRect();
            return document.documentElement.scrollWidth<=innerWidth && bar.scrollWidth<=bar.clientWidth+1
              && summary.right<=actions.left+1 && actions.right<=innerWidth+1;
        }"""), (w,h)
        expect(caption).to_be_in_viewport()
        if w==320:
            page.screenshot(path=out/"last-image.png",scale="css")
    caption.click()
    refresh.uncheck()
    refresh.check()
    expect(toolbar.locator("small")).to_have_text("3 snapshots")
    assert image.get_attribute("src")!=original
    assert len(requests)==5,requests
    expect(caption).to_contain_text("Snapshot")
    expect(tile.locator(".tw-camera-playback-message")).to_have_count(0)
    assert not errors,errors
    print("PASS snapshot counts, retained image at 503, eight layouts and recovery",engine)


with sync_playwright() as pw:
    browser=launch(pw,engine)
    page=new_page(browser,1280,860,"atlas",errors)
    try:
        run()
    except Exception:
        page.screenshot(path=out/"failure.png",scale="css")
        raise
    finally:
        browser.close()
