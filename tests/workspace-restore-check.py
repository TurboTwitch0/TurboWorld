"""Test workspace integrity through the UI, using fresh browser contexts only."""
import base64
import json
import zlib
import os
import re
from playwright.sync_api import sync_playwright, expect
from browser_helpers import BASE, OUTPUT, workspace_tab, by_button, extension, launch, new_page

engine = os.getenv("TW_ENGINE", "chromium")
out = OUTPUT / ("workspace-" + engine)
out.mkdir(exist_ok=True, parents=True)
errors = []
passed = []
note = "w" * 50_000


def record(message):
    print("PASS", message, flush=True)
    passed.append(message)


def value(page, key):
    result = page.evaluate("key => JSON.parse(localStorage.getItem('turboworld.'+key))", key)
    if key == "history" and isinstance(result, dict):
        assert result["format"] == "TurboWorld positions v1"
        raw = zlib.decompress(base64.b64decode(result["deflate"], validate=True))
        assert len(raw) == result["bytes"] <= 10_000_000
        result = json.loads(raw)
    return result


def snapshot(page, name):
    page.screenshot(path=out / (name + ".png"), scale="css", timeout=45000)


def upload(locator, data):
    if not isinstance(data, bytes):
        data = json.dumps(data).encode()
    locator.set_input_files({"name":"workspace.json", "mimeType":"application/json", "buffer":data})


def run(page):
    page.goto(BASE, wait_until="domcontentloaded")
    page.wait_for_function("document.querySelector('.world-map')?.dataset.trackedAircraft>1",timeout=65000)
    page.evaluate("localStorage.setItem('independent', 'outside workspace')")
    dialog = extension(page, "My workspace")
    close = by_button(dialog, "Close extensions")
    close.focus()
    page.keyboard.press("Shift+Tab")
    assert dialog.evaluate("(node) => node.contains(document.activeElement) && document.activeElement!==node.querySelector('[aria-label=\"Close extensions\"]')")
    page.keyboard.press("Tab")
    expect(close).to_be_focused()
    notebook = dialog.get_by_label("Research notebook")
    notebook.fill(note + "Z")
    assert notebook.input_value() == note
    by_button(dialog, "Save notebook").click()
    assert page.evaluate("localStorage.getItem('turboworld.note')") == note
    notebook.fill("draft")
    page.once("dialog", lambda dlg: dlg.dismiss())
    page.keyboard.press("Escape")
    expect(dialog).to_be_visible()
    assert notebook.input_value() == "draft"
    notebook.fill(note)
    by_button(dialog, "Save notebook").click()
    record("Keyboard loop, cancelled discard, notebook saved at exactly 50,000 characters")

    workspace_tab(dialog,"Geofences")
    for field,text in [("name","Harbor"), ("lat","40.7"), ("lon","-74.0"), ("radius","800")]:
        dialog.locator(f'input[name="{field}"]').fill(text)
    kinds = dialog.locator('input[name="kinds"]')
    for i in range(kinds.count()):
        kinds.nth(i).uncheck()
    by_button(dialog,"Create zone").click()
    expect(dialog.get_by_role("alert")).to_contain_text("Select at least one")
    dialog.locator('input[name="kinds"][value="flights"]').check()
    by_button(dialog,"Create zone").click()
    expect(by_button(dialog,"Delete Harbor")).to_be_visible()
    assert value(page,"fences")[0]["kinds"] == ["flights"]
    page.wait_for_function("JSON.parse(localStorage.getItem('turboworld.alerts'))?.length>1",timeout=30000)
    first = value(page, "alerts")[0]
    assert all(a["kind"]=="flights" for a in value(page,"alerts"))
    assert first["id"] in value(page,"seenAlerts")
    snapshot(page,"zone")
    page.keyboard.press("Escape")
    expect(dialog).to_be_hidden()
    # New aircraft enter this wide zone on later scans. Pause automatic updates
    # so Clear history is checked before another batch of matches can arrive.
    by_button(page, "Layers").click()
    page.get_by_role("checkbox", name="Automatic feed updates", exact=True).uncheck()
    by_button(page, "Close layers").click()
    bell = by_button(page, "Area alerts")
    expect(bell).to_have_class(re.compile(r"has-alerts"))
    bell.click()
    pop = page.get_by_role("region", name="Area observations")
    expect(pop.locator("summary")).to_contain_text("aircraft · Harbor")
    pop.locator("summary").click()
    page.wait_for_function("JSON.parse(localStorage.getItem('turboworld.alerts')).every(a=>a.read)")
    snapshot(page,"alerts")
    delete = pop.locator("button[aria-label^='Delete alert for ']").first
    deleting = value(page, "alerts")[0]["id"]
    delete.click()
    assert deleting not in [a["id"] for a in value(page,"alerts")]
    by_button(pop, "Clear history").click()
    expect(pop).to_contain_text("No matches yet")
    assert deleting in value(page,"seenAlerts")
    page.keyboard.press("Escape")
    expect(pop).to_be_hidden()
    expect(bell).to_be_focused()
    record("Live aircraft-only zone, grouped alerts, read state, deletion, clear and persistent seen IDs")

    dialog = extension(page, "Import & export")
    geo = dialog.locator(".tw-ext-import input[type=file]")
    upload(geo, {"type":"FeatureCollection","features":[{"type":"Feature","geometry":{"type":"LineString"}}]})
    expect(dialog.get_by_role("alert")).to_contain_text("Point geometry")
    feature = {"type":"Feature", "geometry":{"type":"Point","coordinates":[13.41,52.52]},
               "properties":{"title":"Notebook pin","kind":"flights"}}
    pins = {"type":"FeatureCollection","features":[feature,feature]}
    upload(geo,pins)
    page.wait_for_function("JSON.parse(localStorage.getItem('turboworld.imported'))?.length===1")
    assert value(page,"imported")[0]["kind"] == "custom"
    assert value(page,"imported")[0]["details"]["imported"] is True
    upload(geo,pins)
    expect(dialog.get_by_role("alert")).to_have_count(0)
    assert len(value(page,"imported")) == 1
    record("GeoJSON rejects unsupported geometry, de-duplicates pins and separates imports from ADS-B")

    backup = dialog.locator(".tw-backup")
    with page.expect_download() as download:
        by_button(backup, "Download backup").click()
    data = json.loads(download.value.path().read_text())
    assert data["version"] == 1 and data["format"] == "TurboWorld workspace"
    assert data["data"]["note"] == note
    assert data["data"]["fences"][0]["name"] == "Harbor"
    assert data["data"]["imported"][0]["title"] == "Notebook pin"
    assert len(data["data"]["history"]) >= 1
    chooser = backup.get_by_label("Workspace JSON file")
    restore = by_button(backup,"Restore workspace")
    for payload,message in [
        (b"{", "not valid JSON"),
        (dict(data,version=2), "version 1"),
        (dict(data,data={"note":note+"Z"}), "note"),
        (dict(data,data={"watchIds":"bad"}), "watchIds"),
        (dict(data,data={"unknown":"not allowed"}), "Unrecognized"),
        (b"x"*10_000_001, "10 MB")]:
        upload(chooser,payload)
        expect(backup.get_by_role("status")).to_contain_text(message,timeout=15000)
        expect(restore).to_have_count(0)
    assert page.evaluate("localStorage.getItem('turboworld.note')") == note
    upload(chooser,data)
    expect(restore).to_be_visible(timeout=15000)
    expect(backup).to_contain_text("notebook characters")
    snapshot(page,"backup-preview")
    by_button(backup, "Cancel").click()
    expect(restore).to_have_count(0)
    record("Downloaded backup, invalid JSON, version, schema, 10 MB limit and cancellable restore preview")

    # Force one real failure after some writes, then check rollback and reload.
    before = page.evaluate("""() => {
      localStorage.setItem('turboworld.note', 'original');
      localStorage.setItem('turboworld.wallLayout','rotate');
      const set = Storage.prototype.setItem, remove = Storage.prototype.removeItem;
      window.restoreAudit = {changes:0,failedAt:-1};
      Storage.prototype.setItem = function(k,v) {
        if(k==='turboworld.note' && v.length===50000) {
          window.restoreAudit.failedAt=window.restoreAudit.changes;
          throw new DOMException("Forced quota error","QuotaExceededError");
        }
        window.restoreAudit.changes++;
        return set.call(this,k,v);
      };
      Storage.prototype.removeItem = function(k) {
        window.restoreAudit.changes++;
        return remove.call(this,k);
      };
      window.restoreStorage = () => {Storage.prototype.setItem=set; Storage.prototype.removeItem=remove};
      return ['independent','turboworld.wallLayout','turboworld.note','turboworld.imported','turboworld.fences']
        .map(k=>[k,localStorage.getItem(k)]);
    }""")
    upload(chooser,dict(data,data={"note":note,"viewMode":"atlas","wallLayout":"hero"}))
    restore.click()
    expect(backup.get_by_role("status")).to_contain_text("previous workspace was preserved")
    assert page.evaluate("window.restoreAudit.failedAt") >= 2
    page.evaluate("window.restoreStorage()")
    assert page.evaluate("rows=>rows.every(([k,v])=>localStorage.getItem(k)===v)",before)
    record("Quota failure rolls back multiple writes and removals, including legacy storage")

    upload(chooser,data)
    expect(restore).to_be_visible(timeout=15000)
    with page.expect_navigation(wait_until="domcontentloaded",timeout=30000):
        restore.click()
    expect(page.locator(".world-map canvas").first).to_be_visible(timeout=45000)
    assert page.evaluate("localStorage.getItem('turboworld.note')") == note
    assert page.evaluate("localStorage.getItem('independent')") == "outside workspace"
    assert page.evaluate("localStorage.getItem('turboworld.wallLayout')") is None
    assert value(page,"imported")[0]["kind"] == "custom"
    assert value(page,"fences") == data["data"]["fences"]
    assert value(page,"history")[:1] == data["data"]["history"][:1]
    dialog = extension(page,"My workspace")
    assert dialog.get_by_label("Research notebook").input_value() == note
    workspace_tab(dialog,"Geofences")
    by_button(dialog,"Delete Harbor").click()
    expect(by_button(dialog,"Delete Harbor")).not_to_be_visible()
    assert value(page,"seenAlerts") == []
    record("Restore survives pagehide and reload, removes absent preferences and isolates unrelated storage")
    page.keyboard.press("Escape")

    # Use a second page on the same origin. Its history must survive an
    # automatic flush in the older page, as after a clear in another tab.
    with page.expect_popup() as popup:
        page.evaluate("() => { window.open('/catalog-metadata.json','_blank') }")
    other = popup.value
    other.wait_for_load_state("domcontentloaded")
    assert value(other, "history")
    other.evaluate("localStorage.setItem('turboworld.history', '[]')")
    other.close()
    with page.expect_response(lambda r: "/api/feed?kind=flights" in r.url and r.status == 200, timeout=35000):
        by_button(page.get_by_role("complementary", name="World pulse"), "Refresh live feeds").click()
    page.wait_for_timeout(700)
    page.evaluate("window.dispatchEvent(new Event('tw-history-flush'))")
    expect(page.locator(".toast")).to_contain_text("changed outside this tab")
    assert value(page, "history") == []
    record("Another tab's history clear survives an automatic save from this tab")

    page.evaluate("""() => {
      localStorage.setItem('turboworld.history', '[');
      localStorage.setItem('turboworld.watchIds', 'not-JSON');
      localStorage.setItem('turboworld.layers', '{"flights":"invalid"}');
    }""")
    page.reload(wait_until="domcontentloaded")
    page.wait_for_function("document.querySelector('.world-map')?.dataset.trackedAircraft>1",timeout=45000)
    dialog = extension(page,"Import & export")
    by_button(dialog, "Download backup").click()
    expect(dialog.locator(".tw-backup [role=status]")).to_contain_text(re.compile("watchIds|history|layers"))
    assert page.evaluate("localStorage.getItem('turboworld.history')") == "["
    assert page.evaluate("localStorage.getItem('turboworld.watchIds')") == "not-JSON"
    assert page.evaluate("localStorage.getItem('turboworld.layers')") == '{"flights":"invalid"}'
    record("Corrupt storage does not break the app or silently overwrite damaged values")
    assert not errors, errors


with sync_playwright() as p:
    browser = launch(p,engine)
    page = new_page(browser,1280,860,"atlas",errors)
    try:
        run(page)
    except Exception:
        snapshot(page,"error")
        raise
    finally:
        (out / "workspace.json").write_text(json.dumps({"passed":passed,"errors":errors}, indent=2))
        browser.close()
