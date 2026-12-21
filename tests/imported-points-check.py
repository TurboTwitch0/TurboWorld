"""Import personal pins into a fresh context and exercise storage, export and removal."""
import json
import os
from playwright.sync_api import sync_playwright, expect
from browser_helpers import BASE, OUTPUT, by_button, extension, launch, new_page

engine = os.getenv("TW_ENGINE", "chromium")
width = int(os.getenv("TW_WIDTH", "320"))
height = int(os.getenv("TW_HEIGHT", "568"))
out = OUTPUT / f"imports-{engine}-{width}"
out.mkdir(parents=True, exist_ok=True)
errors = []


def upload(field, data):
    field.set_input_files({"name": "personal.geojson", "mimeType": "application/geo+json",
                           "buffer": json.dumps(data).encode()})


def value(page, key):
    return page.evaluate("key => JSON.parse(localStorage.getItem('turboworld.'+key))", key)


def run(page):
    page.goto(BASE, wait_until="domcontentloaded")
    page.wait_for_function("document.querySelector('.world-map')?.dataset.renderCount>2", timeout=60000)
    dialog = extension(page, "Import & export")
    field = dialog.get_by_label("GeoJSON point file")
    points = dialog.get_by_role("region", name="Imported points")
    expect(points).to_have_count(0)
    pins = {"type":"FeatureCollection", "features":[
        {"type":"Feature", "geometry":{"type":"Point", "coordinates":[-73.9 + i/1000, 40.7]},
         "properties":{"title":f"My location {i}", "id":f"pin{i}", "kind":"flights"}}
        for i in range(24)]}
    upload(field, pins)
    expect(points.locator("article")).to_have_count(20)
    data = value(page, "imported")
    assert len(data) == 24 and all(p["kind"] == "custom" and p["details"]["imported"] for p in data)
    assert not any(p["id"].startswith("import-") for p in value(page, "history") or [])
    by_button(points, "Show more · 20 of 24").click()
    expect(points.locator("article")).to_have_count(24)
    with page.expect_download() as download:
        by_button(points, "Download points").click()
    copy = json.loads(download.value.path().read_text())
    assert len(copy["features"]) == 24
    assert copy["features"][0]["geometry"]["coordinates"] == [-73.9,40.7]
    assert copy["features"][0]["properties"]["kind"] == "custom"
    upload(field, copy)
    expect(field).to_have_value("")
    assert value(page,"imported") == data
    print("PASS Imported points page, GeoJSON round trip, duplicate suppression and custom labels")
    search = points.get_by_label("Search imported points")
    search.fill("no matches here")
    expect(points).to_contain_text("No matching points.")
    search.press("Escape")
    expect(dialog).to_be_visible()
    expect(search).to_have_value("")
    search.fill("location 23")
    expect(points.locator("article")).to_have_count(1)
    search.scroll_into_view_if_needed()
    page.screenshot(path=out/"points.png", scale="css")
    assert points.evaluate("p=>p.scrollWidth<=p.clientWidth && document.documentElement.scrollWidth<=innerWidth")
    search.press("Enter")
    expect(dialog).not_to_be_visible()
    expect(page.locator(".observation-card")).to_contain_text("My location 23")
    by_button(page, "Save to watchlist").click()
    by_button(page, "Close observation").click()
    extension(page, "Import & export")
    search.fill("location 23")
    remove = by_button(points, "Remove imported point My location 23")
    page.once("dialog",lambda d: d.dismiss())
    remove.click()
    assert value(page,"imported") == data
    page.once("dialog",lambda d: d.accept())
    remove.click()
    expect(search).to_be_focused()
    assert value(page,"imported") == data[:-1]
    assert "import-pin23" in value(page,"watchIds")
    print("PASS Search, keyboard selection, cancel, individual deletion and independent saved pin")
    page.reload(wait_until="domcontentloaded")
    extension(page,"Import & export")
    expect(points).to_contain_text("23 / 5,000")
    page.once("dialog",lambda d:d.accept())
    by_button(points,"Remove all").click()
    expect(points).to_have_count(0)
    expect(by_button(dialog,"Choose GeoJSON file")).to_be_focused()
    assert value(page,"imported")==[]
    assert value(page,"watchRecords")["import-pin23"]["title"]=="My location 23"
    # Another tab writes a new import after this page has been loaded.
    page.evaluate("rows=>localStorage.setItem('turboworld.imported',JSON.stringify(rows))",data)
    upload(field,pins)
    expect(dialog.get_by_role("alert")).to_contain_text("another tab")
    assert value(page,"imported") == data
    print("PASS Removal survives reload, clear keeps saved copies, concurrent edits protected")
    assert not errors,errors


with sync_playwright() as pw:
    browser=launch(pw,engine)
    page=new_page(browser,width,height,"atlas",errors)
    try:
        run(page)
    except Exception:
        page.screenshot(path=out/"failure.png",scale="css")
        (out/"failure.txt").write_text(page.locator("body").aria_snapshot())
        raise
    finally:
        browser.close()
