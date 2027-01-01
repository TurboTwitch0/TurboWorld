"""Saved camera wall, rotation, verified preset and reload. No upstream media needed."""
from pathlib import Path
import json
import os

from playwright.sync_api import expect, sync_playwright
from browser_helpers import BASE, OUTPUT, by_button, extension, launch, new_page

engine = os.getenv("TW_ENGINE", "chromium")
out = OUTPUT / ("wall-presets-" + engine)
out.mkdir(exist_ok=True, parents=True)
ids = ["fintraffic-C1453301", "fintraffic-C1453501"]
icon = (Path(__file__).resolve().parents[1] / "public/favicon.svg").read_bytes()
errors = []


def run(page):
    page.route("https://weathercam.digitraffic.fi/**", lambda route:
        route.fulfill(body=icon, content_type="image/svg+xml", headers={"Access-Control-Allow-Origin":"*"}))
    page.add_init_script("""if (top === window) {
        if (!localStorage.getItem("turboworld.wallIds"))
            localStorage.setItem("turboworld.wallIds", JSON.stringify(%s));
        if (sessionStorage.testOffline) Object.defineProperty(navigator, "onLine", { value:false });
    }""" % json.dumps(ids))

    def saved():
        return page.evaluate("JSON.parse(localStorage.getItem('turboworld.wallIds'))")

    page.goto(BASE, wait_until="domcontentloaded")
    dialog = extension(page, "Camera wall")
    tile = dialog.locator(".tw-camera-tile")
    expect(tile).to_have_count(2, timeout=25000)
    by_button(dialog, "One at a time").click()
    expect(tile).to_have_count(1)
    expect(tile.locator("img")).to_be_visible(timeout=20000)
    initial_text = dialog.locator(".tw-wall-view-controls").inner_text()
    frames = []
    for width, height in [(1440,960), (390,844), (320,568), (360,800), (430,932), (844,390),
                          (568,320), (667,375), (768,1024), (1280,860), (1920,1080)]:
        page.set_viewport_size({"width":width, "height":height})
        dialog.locator(".tw-ext-main").evaluate("host => {host.scrollTop=0;}")
        page.screenshot(path=out/f"rotate-{width}.png", scale="css")
        frame = dialog.locator(".tw-ext-main").evaluate("""panel => {
            const picture = panel.querySelector(".tw-camera-tile img").getBoundingClientRect();
            const area = panel.getBoundingClientRect();
            const bottom = panel.querySelector(".tw-camera-tile").getBoundingClientRect().bottom;
            const custom = panel.querySelector(".tw-wall-custom").getBoundingClientRect();
            const buttons = [...panel.querySelectorAll(".tw-wall-rotation button,.tw-wall-rotation select")];
            const controls = buttons.map(b => b.getBoundingClientRect());
            const hits = buttons.every((b,i) => {
              const r = controls[i];
              return b.contains(document.elementFromPoint(r.left + r.width/2, r.top + r.height/2));
            });
            return {overflow:panel.scrollWidth-panel.clientWidth, gap:Math.round(custom.top-bottom),
                controls:Math.round(Math.max(...controls.map(b=>b.bottom))-area.bottom), hits,
                edge:Math.round(picture.bottom-area.bottom), height:Math.round(picture.height),
                target:Math.min(...buttons.flatMap(b=>[b.offsetWidth,b.offsetHeight]))};
        }""")
        frames.append(frame)
        print(width, height, frame, flush=True)
    by_button(dialog, "Next wall camera").click()
    expect(dialog.locator(".tw-wall-rotation > span")).to_have_text("2 / 2")
    assert saved() == ids
    by_button(dialog, "Choose cameras").click()
    picker = dialog.locator(".tw-wall-picker")
    expect(picker).to_be_visible()
    load = by_button(picker, "Load verified live wall")
    expect(load).to_be_enabled(timeout=20000)
    assert saved() == ids
    # The preset should be usable offline from local metadata. Do not load
    # four external streams just to test persistence and ordering.
    page.evaluate("""() => {
        sessionStorage.testOffline="1";
        Object.defineProperty(navigator, "onLine", { value:false });
        dispatchEvent(new Event("offline"));
    }""")
    load.click()
    chosen = saved()
    print(engine, initial_text, ids, "->", chosen, flush=True)
    page.screenshot(path=out/"saved.png", scale="css")
    assert len(chosen) == len(set(chosen)) == 4 and not set(chosen).intersection(ids), chosen
    if by_button(dialog, "Hide chooser").count():
        by_button(dialog, "Hide chooser").click()
    by_button(dialog, "Grid").click()
    expect(tile).to_have_count(4)
    page.reload(wait_until="domcontentloaded")
    dialog = extension(page, "Camera wall")
    expect(dialog.locator(".tw-camera-tile")).to_have_count(4, timeout=25000)
    expect(dialog.locator(".tw-wall-toolbar")).to_contain_text("4 / 16")
    assert saved() == chosen
    assert "0 media sources in catalog" not in " ".join(initial_text.split())
    assert all(r["edge"] <= 1 and r["height"] >= 100 and r["overflow"] <= 1 for r in frames), frames
    assert all(r["controls"] <= 1 and r["hits"] and r["target"] >= 44 for r in frames), frames
    assert all(r["gap"] >= -1 for r in frames), frames
    assert not errors, errors


with sync_playwright() as playwright:
    browser = launch(playwright, engine)
    page = new_page(browser, 1440, 960, "atlas", errors)
    try:
        run(page)
    except Exception:
        page.screenshot(path=out/"error.png", scale="css")
        raise
    finally:
        browser.close()
