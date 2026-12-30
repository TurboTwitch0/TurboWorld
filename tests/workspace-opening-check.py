"""Exercise a first tab change before React replays development mount effects."""
import os
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from browser_helpers import BASE, OUTPUT, by_button, launch, new_page, tools


engine = os.getenv("TW_ENGINE", "chromium")
out = OUTPUT / ("workspace-opening-" + engine)
out.mkdir(exist_ok=True, parents=True)
errors = []


def run(page):
    # Read the same MapLibre module instance loaded by Vite. Inspecting
    # the public queue limit leaves both network and rendering untouched.
    modules = []
    page.on("request", lambda request: modules.append(request.url)
            if urlsplit(request.url).path.endswith("/maplibre-gl.js") else None)
    # Select once, just after the dialog is first committed. Waiting for the
    # next animation frame can miss the development Strict Mode race.
    page.add_init_script("""if (window === window.top) {
      const observer = new MutationObserver(()=>{
        const select=document.querySelector('.tw-ext-switcher');
        if (!select) return;
        observer.disconnect();
        window.initialTab=select.value;
        select.value='workspace';
        select.dispatchEvent(new Event('change',{bubbles:true}));
      });
      observer.observe(document,{childList:true,subtree:true});
    }""")
    page.goto(BASE, wait_until="domcontentloaded")
    tools(page, "History, geofences & exports")
    dialog = page.get_by_role("dialog", name="TurboWorld extensions")
    expect(dialog).to_be_visible(timeout=30000)
    menu = dialog.get_by_role("combobox", name="Workspace tools")
    note = dialog.get_by_label("Research notebook")
    expect(note).to_be_visible()
    assert page.evaluate("window.initialTab") == "extensions"
    expect(menu).to_have_value("workspace")
    expect(page.locator(".world-map canvas.maplibregl-canvas")).to_be_attached(timeout=30000)
    assert modules
    during = page.evaluate("""async url => {
      const lib = (await import(url)).default;
      window.imageLimit = () => lib.getMaxParallelImageRequests();
      return imageLimit();
    }""", modules[0])
    assert during == 1, during
    note.fill("A fresh draft")
    menu.select_option(label="Camera wall")
    expect(dialog.locator(".tw-wall-toolbar")).to_be_visible()
    menu.select_option(label="My workspace")
    expect(note).to_have_value("A fresh draft")
    by_button(dialog, "Save notebook").tap()
    page.keyboard.press("Escape")
    expect(dialog).to_have_count(0)
    page.wait_for_function("imageLimit() > 1")
    by_button(page, "Zoom in").click()
    page.wait_for_function("imageLimit() === 16")
    page.get_by_role("navigation", name="TurboWorld sections").get_by_role(
        "button", name="Tools", exact=True).click()
    page.wait_for_function("imageLimit() === 1")
    page.keyboard.press("Escape")
    page.wait_for_function("imageLimit() === 16")
    print("PASS Atlas restores full tile loading after the dialog, zoom and tools menu", engine)
    assert not errors, errors
    print("PASS first workspace selection and notebook survive the first tab changes", engine)


with sync_playwright() as pw:
    browser = launch(pw, engine)
    page = new_page(browser, 390, 844, "atlas", errors)
    try:
        run(page)
    except Exception:
        page.screenshot(path=out/"failure.png", scale="css")
        raise
    finally:
        browser.close()
