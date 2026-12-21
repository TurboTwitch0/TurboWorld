"""Run Atlas workflows against the production preview and actual public feeds."""
import json
import re
from playwright.sync_api import sync_playwright, expect
from browser_helpers import AtlasTiles, BASE, OUTPUT, by_button, extension, launch, new_page, tools

out = OUTPUT / "atlas-smoke"
out.mkdir(parents=True, exist_ok=True)
results, errors = [], []


def passed(label):
    results.append(label)
    print("PASS", label, flush=True)


with sync_playwright() as p:
    b = launch(p)
    page = new_page(b, mode="atlas", errors=errors)
    tiles = AtlasTiles(page)
    try:
        page.goto(BASE, wait_until="domcontentloaded", timeout=60000)
        expect(page.locator(".source-button")).to_contain_text("8 feeds connected", timeout=45000)
        expect(page.locator(".world-map canvas").first).to_be_visible()
        passed("Eight real feeds rendered with WebGL map")
        tiles.wait()
        page.screenshot(path=str(out/"desktop-final.png"))

        tools(page, "Map layers & map style")
        layers = page.get_by_role("complementary", name="Map layers")
        aircraft = layers.get_by_role("button", name=re.compile(r"Aircraft|Live flights",re.I)).filter(has=page.locator(".switch")).first
        aircraft.click()
        page.wait_for_function("JSON.parse(localStorage.getItem('turboworld.layers')).flights === false")
        aircraft.click()
        page.wait_for_function("JSON.parse(localStorage.getItem('turboworld.layers')).flights === true")
        by_button(layers, "Close layers").click()
        passed("Aircraft layer toggles and persists both ways")
        by_button(page.get_by_role("navigation", name="TurboWorld sections"), "Events").click()
        page.locator(".activity-item").first.click()
        card = page.locator(".observation-card")
        expect(card).to_be_visible()
        by_button(page, "Save to watchlist").click()
        page.wait_for_function("JSON.parse(localStorage.getItem('turboworld.watchIds')).length === 1")
        watched = page.evaluate("Object.values(JSON.parse(localStorage.getItem('turboworld.watchRecords')))[0]")
        expect(card.locator("h2")).to_have_text(watched["title"])
        by_button(page, "Close observation").click()
        passed("Observation detail opens and saves the selected report")
        d = extension(page, "Geofences")
        for field, value in [("Zone name", "Test watch zone"), ("Latitude", watched["lat"]),
                             ("Longitude",watched["lon"]), ("Radius · km", 300)]:
            d.get_by_label(field, exact=True).fill(str(value))
        d.get_by_label("Aircraft",exact=True).uncheck()
        d.get_by_label("ISS reports",exact=True).uncheck()
        by_button(d, "Create zone").click()
        expect(by_button(d, "Delete Test watch zone")).to_be_visible()
        fences = page.evaluate("JSON.parse(localStorage.getItem('turboworld.fences'))")
        assert len(fences) == 1 and set(fences[0]["kinds"]) == {"events", "earthquakes"}
        passed("Category-specific geofence saved")
        page.screenshot(path=str(out/"geofence-extension.png"))
        page.keyboard.press("Escape")
        by_button(page, "Area alerts").click()
        expect(page.locator(".alerts-popover .zone-alert-row").first).to_be_visible(timeout=10000)
        page.wait_for_function("JSON.parse(localStorage.getItem('turboworld.alerts')).every(x=>x.read)")
        matches = page.evaluate("JSON.parse(localStorage.getItem('turboworld.alerts'))")
        assert any(a["itemId"] == watched["id"] for a in matches)
        assert len(matches) == len(set(a["id"] for a in matches))
        page.locator(".zone-alert-row button[aria-label^='Delete alert']").first.click()
        expect(page.locator(".zone-alert-row")).to_have_count(len(matches)-1)
        by_button(page, "Close alerts").click()
        passed("Geofence alerts match, deduplicate, mark seen and delete individually")
        d = extension(page, "My workspace")
        note = "Observation notes retained locally."
        d.get_by_label("Research notebook").fill(note)
        by_button(d, "Save notebook").click()
        page.keyboard.press("Escape")
        passed("Notebook saves locally")
        d = extension(page, "Observed history")
        assert int(d.locator(".tw-ext-stats strong").first.inner_text().replace(",","")) > 0
        page.keyboard.press("Escape")
        passed("Observed-only history populated")
        d = extension(page, "Import & export")
        with page.expect_download() as dl:
            d.get_by_role("button",name="GeoJSON",exact=False).first.click()
        obj = json.loads(dl.value.path().read_text())
        assert obj["type"] == "FeatureCollection" and len(obj["features"]) > 50
        assert all(f["geometry"]["type"] == "Point" for f in obj["features"])
        passed("GeoJSON contains actual geolocated observations")
        with page.expect_download() as dl:
            d.get_by_role("button",name="Spreadsheet",exact=False).click()
        text = dl.value.path().read_text()
        assert "source" in text and len(text) > 100
        passed("CSV download succeeds")
        sample = {"type":"FeatureCollection","features":[{"type":"Feature","geometry":{"type":"Point",
                  "coordinates":[12.4,41.9]},"properties":{"title":"Imported point", "kind":"flights"}}]}
        d.locator('input[accept*=".geojson"]').set_input_files({
            "name":"points.geojson","mimeType":"application/geo+json","buffer":json.dumps(sample).encode()})
        page.wait_for_function("JSON.parse(localStorage.getItem('turboworld.imported'))?.length === 1")
        imported = page.evaluate("JSON.parse(localStorage.getItem('turboworld.imported'))")[0]
        assert imported["kind"] == "custom" and imported["details"]["imported"]
        message = d.get_by_text(re.compile("1 new point.*imported"))
        expect(message).to_be_visible()
        expect(message).to_be_in_viewport(ratio=.99)
        assert message.evaluate("""node => {
            const rect = node.getBoundingClientRect();
            return node.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
        }"""), "Confirmation is covered by a panel"
        page.keyboard.press("Escape")
        passed("GeoJSON persists without pretending to be an observed aircraft")
        tools(page, "Local data assistant")
        by_button(page, "Strongest earthquake").click()
        expect(page.locator(".assistant-answer")).to_contain_text("M ")
        page.keyboard.press("Escape")
        passed("Local assistant answers using loaded feed observations")
        search = page.get_by_label("Search the world",exact=True)
        search.fill("London")
        expect(page.locator(".search-results")).to_contain_text("PLACES")
        city = page.locator(".search-results button").filter(has_text=re.compile(r"London.*United Kingdom",re.S)).first
        city.click()
        expect(card).to_be_visible()
        expect(card).to_contain_text("Open-Meteo",timeout=25000)
        expect(card).to_contain_text("Air quality",timeout=25000)
        expect(card.locator(".forecast-strip > div")).to_have_count(5,timeout=35000)
        expect(card.locator(".env-indices strong")).to_have_count(2,timeout=35000)
        tiles.wait()
        page.screenshot(path=str(out/"weather.png"))
        by_button(page, "Close observation").click()
        passed("Real city search, weather and air quality")
        by_button(page, "3D GLOBE").click()
        expect(page.locator(".world-map canvas").first).to_be_visible()
        expect(by_button(page,"3D GLOBE")).to_have_attribute("aria-pressed","true")
        tiles.wait()
        page.screenshot(path=str(out/"globe-final.png"))
        by_button(page, "2D MAP").click()
        expect(by_button(page,"2D MAP")).to_have_attribute("aria-pressed","true")
        passed("Atlas projections switch without errors")
        page.reload(wait_until="domcontentloaded")
        expect(page.locator(".source-button")).to_contain_text("feeds connected",timeout=45000)
        assert len(page.evaluate("JSON.parse(localStorage.getItem('turboworld.watchIds'))")) == 1
        assert page.evaluate("localStorage.getItem('turboworld.note')") == note
        passed("Notebook and watchlist survive reload")
        page.set_viewport_size({"width":390,"height":844})
        page.reload(wait_until="domcontentloaded")
        expect(page.locator(".world-map canvas").first).to_be_visible()
        assert not page.evaluate("document.documentElement.scrollWidth>innerWidth")
        page.wait_for_function("document.querySelector('.world-map')?.dataset.visibleAircraft>3", timeout=35000)
        tiles.wait()
        page.screenshot(path=str(out/"mobile-final.png"))
        page.locator(".mobile-layer-toggle").click()
        expect(layers).to_be_visible()
        by_button(page, "Close layers").click()
        by_button(page, "Activity").click()
        expect(page.locator(".pulse-sidebar")).to_be_visible()
        expect(page.locator(".pulse-sidebar .activity-item").first).to_be_visible(timeout=25000)
        by_button(page, "Close world pulse").click()
        passed("390px Atlas, layer and activity drawers")
        d = extension(page,"Geofences")
        expect(by_button(d,"Delete Test watch zone")).to_be_visible()
        assert not page.evaluate("document.documentElement.scrollWidth>innerWidth")
        page.screenshot(path=str(out/"mobile-geofences.png"))
        page.keyboard.press("Escape")
        expect(d).not_to_be_visible()
        passed("Mobile extensions usable with persisted zones")
        assert not tiles.failures, tiles.failures[:5]
        passed(f"{tiles.completed} basemap and label tile responses")
        assert not errors,errors
    except Exception:
        page.screenshot(path=str(out/"failure.png"))
        (out/"failure.txt").write_text(page.locator("body").aria_snapshot())
        raise
    finally:
        (out/"results.json").write_text(json.dumps({"checks":results,"errors":errors},indent=2))
        b.close()
