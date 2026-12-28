"""Check the optional screen wake lock and exercise asynchronous device releases."""
import json
import os
import re

from playwright.sync_api import expect, sync_playwright
from browser_helpers import BASE, OUTPUT, by_button, extension, launch, new_page, wait_for_globe

engine = os.getenv("TW_ENGINE", "chromium")
out = OUTPUT / ("awake-" + engine)
out.mkdir(exist_ok=True, parents=True)
errors = []
result = {"errors": errors, "engine": engine}
label = "Keep screen awake"

# Controlled hardware responses. Native permission is checked independently
# in a fresh context below. No page should request a lock on its own.
device = """(() => {
  const p = window.deviceTest = {requests: [], releases: [], pending: [], mode: 'grant'};
  Object.defineProperty(navigator, 'wakeLock', {value: {
    async request(kind) {
      const id = p.requests.push(kind);
      if (p.mode === 'deny') throw new DOMException('Power saving', 'NotAllowedError');
      if (p.mode === 'defer') await new Promise(resolve => p.pending.push(resolve));
      const lock = new EventTarget();
      lock.released = false;
      lock.release = async () => {
        if (lock.released) throw new Error('Duplicate release');
        p.releases.push(id);
        lock.released = true;
        lock.dispatchEvent(new Event('release'));
      };
      p.last = lock;
      return lock;
    }
  }});
  p.hide = value => {
    Object.defineProperty(document, 'hidden', {configurable:true, value});
    document.dispatchEvent(new Event('visibilitychange'));
  };
})();"""


def control(page):
    button = by_button(page, label)
    expect(button).to_have_accessible_name(label)
    button.scroll_into_view_if_needed()
    box = button.bounding_box()
    assert box["height"] >= 44 and box["x"] >= 0 and box["x"]+box["width"] <= page.viewport_size["width"]+1
    assert button.evaluate("n => n.scrollWidth <= n.clientWidth + 1")
    return button


def state_text(button):
    return button.locator("..").get_by_role("status").locator("strong")


def expect_state(button, state):
    expect(button).to_have_accessible_description(re.compile(rf"^{state}\b"))
    expect(state_text(button)).to_have_text(re.compile(rf"^{state}\b"))


def simulated(browser):
    page = new_page(browser, 320, 568, "3d", errors)
    page.add_init_script(device)
    page.goto(BASE, wait_until="domcontentloaded")
    wait_for_globe(page)
    nav = page.get_by_role("navigation", name="3D workspace tools")
    by_button(nav, "Sources").click()
    button = control(page)
    expect_state(button, "Off")
    assert page.evaluate("deviceTest.requests") == []
    button.tap()
    expect(button).to_have_attribute("aria-pressed", "true")
    page.screenshot(path=out/"globe.png",scale="css")
    by_button(page, "Atlas & tools").click()
    dialog = extension(page, "Preferences")
    button = control(page)
    expect_state(button, "On")
    assert page.evaluate("deviceTest.requests") == ["screen"]
    page.evaluate("deviceTest.hide(true)")
    expect_state(button, "Paused")
    assert page.evaluate("deviceTest.releases") == [1]
    page.evaluate("deviceTest.hide(false); window.dispatchEvent(new Event('pageshow'))")
    expect_state(button, "On")
    assert page.evaluate("deviceTest.requests.length") == 2
    page.evaluate("deviceTest.last.release()")
    expect_state(button, "Released")
    page.evaluate("deviceTest.hide(true); deviceTest.hide(false)")
    assert page.evaluate("deviceTest.requests.length") == 2
    page.evaluate("deviceTest.mode = 'deny'")
    button.tap()
    expect_state(button, "Blocked")
    expect(button).to_have_attribute("aria-pressed", "false")
    page.screenshot(path=out/"power-saving.png",scale="css")
    page.evaluate("deviceTest.mode = 'defer'")
    button.tap()
    expect_state(button, "Requesting")
    button.tap()
    expect_state(button, "Off")
    page.evaluate("deviceTest.pending.shift()()")
    page.wait_for_function("deviceTest.releases.includes(4)")
    # A delayed grant cannot replace a newer lock after a visibility change.
    button.tap()
    expect_state(button, "Requesting")
    page.evaluate("""deviceTest.mode='grant'; deviceTest.hide(true); deviceTest.hide(false);
        deviceTest.pending.shift()()""")
    page.wait_for_function("deviceTest.releases.includes(5)")
    expect_state(button, "On")
    button.tap()
    expect_state(button, "Off")
    assert page.evaluate("deviceTest.releases") == [1, 2, 4, 5, 6]
    button.tap()
    page.evaluate("window.dispatchEvent(new Event('pagehide'))")
    expect_state(button, "Paused")
    page.evaluate("window.dispatchEvent(new Event('pageshow'))")
    expect_state(button, "On")
    by_button(dialog,"Close extensions").click()
    page.reload(wait_until="domcontentloaded")
    extension(page,"Preferences")
    expect_state(control(page), "Off")
    assert page.evaluate("deviceTest.requests.length") == 0
    page.close()
    print("PASS opt-in, cross-view continuity, power saving, async cancellation and reload")


def native(browser):
    page = new_page(browser, 1280, 860, "atlas", errors)
    page.goto(BASE,wait_until="domcontentloaded")
    extension(page, "Preferences")
    button = control(page)
    if page.evaluate("typeof navigator.wakeLock?.request === 'function'"):
        expect_state(button, "Off")
        button.click()
        expect(button).not_to_have_accessible_description(re.compile("^Requesting"),timeout=15000)
        status = state_text(button).inner_text().rstrip(".")
        expect_state(button, status)
        assert status in ("On", "Blocked", "Released"), status
        if status == "On":
            button.click()
            expect_state(button, "Off")
    else:
        expect(button).to_be_disabled()
        status = state_text(button).inner_text().rstrip(".")
        expect_state(button, status)
        assert status == "Unavailable"
    result["nativeResponse"] = status
    print("Native screen wake lock response", status)
    page.close()


with sync_playwright() as pw:
    browser = launch(pw, engine)
    try:
        native(browser)
        simulated(browser)
        assert not errors, errors
    except Exception:
        for context in browser.contexts:
            for page in context.pages:
                page.screenshot(path=out/"failure.png",scale="css")
        raise
    finally:
        (out/"result.json").write_text(json.dumps(result,indent=2))
        browser.close()
