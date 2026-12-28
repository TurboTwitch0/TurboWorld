"""A failed catalogue refresh must not tear down an open camera.

The fixture contains original Caltrans metadata. This is a controlled
availability test. No real operator requests or live video claims.
"""
from datetime import datetime, timedelta
import json
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from browser_helpers import BASE, OUTPUT, by_button, extension, launch, new_page

engine = os.getenv("TW_ENGINE", "chromium")
out = OUTPUT / ("wall-catalogue-" + engine)
out.mkdir(parents=True, exist_ok=True)
errors, media = [], []
data = json.loads((Path(__file__).parent / "fixtures/caltrans-districts.json").read_text())
start = datetime.fromisoformat(data["updatedAt"])
saved = ["caltrans-3-209", "caltrans-7-1"]
script = """(data => {
  localStorage.setItem('turboworld.wallIds', JSON.stringify(%s));
  const urls = [...new Set(data.items.map(c => c.details.metadataUrl))];
  window.listMode = "full";
  window.lists = [];
  const fetch = window.fetch;
  window.fetch = function(input, options) {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    if (!url.pathname.startsWith("/api/")) return fetch.apply(this,arguments);
    if (url.searchParams.get("region")==="california") {
      lists.push(listMode);
      const partial = listMode === "partial";
      const items = data.items.filter(c => listMode==="full" || (partial ?
        c.details.district!=="3" : c.id!=="caltrans-3-209"));
      const sourceStatuses = urls.map(url => ({ url,
        status: partial && url.includes("/d3/") ? "unavailable" : "ok",
        cameras: items.filter(c=>c.details.metadataUrl===url).length }));
      return Promise.resolve(Response.json({ ...data, updatedAt:new Date().toISOString(),
        items, sourceStatuses, partial }));
    }
    return Promise.resolve(Response.json({status:"unavailable",items:[],source:"Off for test",
      updatedAt:new Date().toISOString()}, {status:503}));
  };
})(%s)""" % (json.dumps(saved), json.dumps(data))


def route_camera(route):
    url = urlsplit(route.request.url)
    # WPE also intercepts the local object URL for the decoded still.
    if url.scheme == "blob" and url.path.startswith(BASE + "/"):
        return route.continue_()
    if url.hostname == urlsplit(BASE).hostname and not url.path.startswith("/api/"):
        return route.continue_()
    if url.hostname == "cwwp2.dot.ca.gov" and url.path.endswith(".jpg"):
        media.append((route.request.method, url.path))
        if route.request.method == "HEAD":
            return route.fulfill(headers={"Access-Control-Allow-Origin":"*"},body="")
        return route.fulfill(content_type="image/svg+xml",
            headers={"Access-Control-Allow-Origin":"*","Cache-Control":"no-store",
                     "Last-Modified":"Mon, 28 Dec 2026 02:56:00 GMT"}, body=(
            '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200">'
            '<rect width="400" height="200" fill="#123042"/>'
            '<text x="110" y="100" fill="white">Controlled still image</text></svg>'))
    if url.hostname == "wzmedia.dot.ca.gov":
        errors.append("Unrequested HLS")
    return route.abort()


def refresh(mode, minute):
    page.clock.set_fixed_time(start + timedelta(minutes=minute))
    page.evaluate("""mode=>{ listMode=mode; dispatchEvent(new Event('pageshow')); }""",mode)
    page.wait_for_function("mode=>lists.at(-1)===mode", arg=mode)
    page.wait_for_timeout(650)


def stable():
    assert page.evaluate("""()=>savedPlayers.every(el=>el.isConnected &&
      el.querySelector('img')?.naturalWidth===400)"""), page.evaluate("lists")
    assert json.loads(page.evaluate("localStorage.getItem('turboworld.wallIds')")) == saved


def run():
    page.clock.set_fixed_time(start)
    page.route("**/*",route_camera)
    page.add_init_script(script)
    page.goto(BASE,wait_until="domcontentloaded")
    dialog = extension(page,"Camera wall")
    tiles = dialog.locator(".tw-camera-player")
    expect(tiles).to_have_count(2, timeout=30000)
    for player in tiles.all():
        expect(player.get_by_role("status")).to_have_text("Snapshot")
        # Jumping six minutes and opening the chooser would normally
        # trigger a due image refresh as the tile returns to view. Hold
        # both stills here to isolate requests caused by the list update.
        periodic = player.get_by_role("checkbox",name="Refresh every 1 min")
        expect(periodic).to_be_checked()
        periodic.uncheck()
    page.evaluate("window.savedPlayers=[...document.querySelectorAll('.tw-camera-player')]")
    stable()
    page.wait_for_timeout(400)
    original = list(media)
    images = [path for method,path in original if method == "GET"]
    assert len(images) == len(set(images)) == 2, original
    assert len(original)==2, original
    for tile in tiles.all():
        expect(tile).not_to_contain_text("Provider frame time unavailable")
    refresh("partial", 6)
    page.screenshot(path=out/"partial.png",scale="css")
    stable()
    expect(dialog).to_contain_text("Last known listing")
    expect(tiles.nth(0).get_by_role("status")).to_have_text("Snapshot")
    assert media == original, media
    # The picker must contain only entries from the current catalogue.
    by_button(dialog,"Choose cameras").click()
    picker = dialog.locator(".tw-wall-picker")
    picker.locator("select").first.select_option("california")
    expect(picker).not_to_contain_text("Pioneer_Trail")
    expect(picker).to_contain_text("Avenue 26 Off Ramp")
    by_button(dialog,"Hide chooser").click()
    refresh("full", 8)
    stable()
    expect(dialog).not_to_contain_text("Last known listing")
    assert media == original, media
    for player in tiles.all():
        expect(player.get_by_role("checkbox",name="Refresh every 1 min")).not_to_be_checked()
    refresh("removed", 14)
    expect(tiles).to_have_count(1)
    expect(tiles).to_have_attribute("data-camera-id",saved[1])
    expect(dialog).to_contain_text("not in the loaded catalog")
    assert json.loads(page.evaluate("localStorage.getItem('turboworld.wallIds')")) == saved
    assert page.evaluate("savedPlayers[1].isConnected && !savedPlayers[0].isConnected")
    assert not errors, errors
    print("PASS listing loss, recovery without restart, confirmed removal and unchanged preferences")


with sync_playwright() as pw:
    browser = launch(pw,engine)
    page = new_page(browser,1280,860,"atlas",errors)
    try:
        run()
    finally:
        page.screenshot(path=out/"last.png",scale="css")
        browser.close()
