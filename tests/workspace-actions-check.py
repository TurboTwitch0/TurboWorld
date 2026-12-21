"""Observation card shortcuts must be as safe as the full workspace forms."""
import json
import os
from playwright.sync_api import sync_playwright, expect
from browser_helpers import BASE, OUTPUT, launch, new_page, by_button, extension, workspace_tab

engine = os.getenv("TW_ENGINE","chromium")
out = OUTPUT/("workspace-actions-"+engine)
out.mkdir(parents=True,exist_ok=True)
report = {"errors":[], "checks":[], "prompts":[]}


def passed(text):
    report["checks"].append(text)
    print("PASS", text,flush=True)


def val(key):
    return page.evaluate("k=>JSON.parse(localStorage.getItem('turboworld.'+k))", key)


def prompt(dialog):
    report["prompts"].append(dialog.message)
    dialog.dismiss()


def open_event():
    by_button(page.get_by_role("navigation",name="TurboWorld sections"),"Events").click()
    page.locator(".activity-item").first.click()
    expect(card).to_be_visible()
    expect(by_button(card,"Watch area")).to_be_visible()


def zone():
    # The shortcut must commit synchronously before displaying a success
    # message or evaluating the corresponding match.
    by_button(card,"Watch area").click()
    zones = val("fences")
    assert zones and len(zones)==1, ("Quick zone created without storing it", zones)
    saved = zones[0]
    assert saved["radiusKm"]==100 and saved["name"].startswith("Around ")
    latest = next(iter(val("watchRecords").values()))
    assert (saved["lat"],saved["lon"]) == (latest["lat"],latest["lon"])
    page.wait_for_function("JSON.parse(localStorage.getItem('turboworld.seenAlerts') || '[]').length>0")
    persisted = val("seenAlerts")
    page.reload(wait_until="domcontentloaded")
    dialog = extension(page,"Geofences")
    expect(by_button(dialog,"Delete "+saved["name"])).to_be_visible()
    page.keyboard.press("Escape")
    assert set(persisted).issubset(set(val("seenAlerts")))
    passed("Watch area persists the actual location and seen IDs on reload")
    open_event()
    page.evaluate("""() => {
      const original = Storage.prototype.setItem;
      window.undoQuota=()=>{Storage.prototype.setItem=original;};
      Storage.prototype.setItem=function(k,v) {
        if (k==='turboworld.fences') throw new DOMException('full','QuotaExceededError');
        return original.apply(this,arguments);
      };
    }""")
    by_button(card,"Watch area").click()
    expect(page.locator(".toast")).to_contain_text("Could not save watch zones")
    assert val("fences")==zones
    page.evaluate("undoQuota()")
    by_button(page,"Close observation").click()
    dialog = extension(page,"Geofences")
    expect(dialog.locator('button[aria-label^="Delete Around "]')).to_have_count(1)
    by_button(dialog,"Delete "+saved["name"]).click()
    assert val("fences")==[] and val("seenAlerts")==[]
    page.keyboard.press("Escape")
    passed("Blocked shortcut save leaves the displayed and stored zones unchanged. Deleting cleans seen IDs.")


def notebook():
    if card.count():
        by_button(page,"Close observation").click()
    dialog = extension(page,"My workspace")
    note = dialog.get_by_role("textbox",name="Research notebook")
    note.fill("Unsaved field notes")
    dialog.locator(".tw-ext-observation").first.click()
    expect(dialog).to_be_visible()
    expect(note).to_have_value("Unsaved field notes")
    assert len(report["prompts"]) == 1, report["prompts"]
    workspace_tab(dialog,"Observed history")
    dialog.locator("button[aria-label^='Locate ']").first.click()
    assert len(report["prompts"]) == 2, report["prompts"]
    workspace_tab(dialog,"My workspace")
    expect(note).to_have_value("Unsaved field notes")
    passed("Cancel protects notebook drafts when locating saved or historical records")
    # Make the other page share the storage origin without bringing up a
    # second WebGL scene, then actually change the persisted notebook there.
    with page.expect_popup() as popup:
        page.evaluate("() => { window.open('/catalog-metadata.json','_blank') }")
    other = popup.value
    other.wait_for_load_state("domcontentloaded")
    other.evaluate("localStorage.setItem('turboworld.note','Saved in second tab')")
    page.bring_to_front()
    by_button(dialog,"Save notebook").click()
    expect(dialog.get_by_role("alert")).to_contain_text("another tab")
    expect(note).to_have_value("Unsaved field notes")
    assert other.evaluate("localStorage.getItem('turboworld.note')") == "Saved in second tab"
    workspace_tab(dialog,"Import & export")
    with page.expect_download() as download:
        by_button(dialog,"Download backup").click()
    assert json.loads(download.value.path().read_text())["data"]["note"] == "Unsaved field notes"
    other.close()
    passed("A second tab's saved copy survives and the draft remains exportable")


with sync_playwright() as p:
    b = launch(p,engine)
    page = new_page(b,1280,860,"atlas",report["errors"])
    page.on("dialog",prompt)
    card = page.locator(".observation-card")
    try:
        page.goto(BASE,wait_until="domcontentloaded")
        page.wait_for_function("document.querySelector('.world-map')?.dataset.trackedAircraft>1",timeout=45000)
        open_event()
        by_button(card,"Save to watchlist").click()
        page.wait_for_function("JSON.parse(localStorage.getItem('turboworld.watchIds'))?.length===1")
        for action in os.getenv("TW_WORKSPACE_ACTIONS", "zone notebook").split():
            {"zone":zone,"notebook":notebook}[action]()
        assert not report["errors"],report["errors"]
    except Exception:
        page.screenshot(path=out/"failure.png")
        raise
    finally:
        (out/"results.json").write_text(json.dumps(report,indent=2))
        b.close()
