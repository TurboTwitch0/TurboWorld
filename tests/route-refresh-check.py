"""Keep an open VRS reference during a short outage. Retire withdrawn routes."""
from datetime import timedelta
import os
from playwright.sync_api import expect, sync_playwright
from browser_helpers import BASE, OUTPUT, launch, new_page, by_button, wait_for_globe
from flight_replay import replay, when

engine = os.environ.get("TW_ENGINE", "chromium")
folder = OUTPUT / ("route-refresh-" + engine)
folder.mkdir(exist_ok=True, parents=True)
errors = []


def check(mode):
    globe = mode == "3d"
    page = new_page(browser, 390 if globe else 1280, 844 if globe else 860, mode, errors)
    page.clock.set_fixed_time(when)
    page.add_init_script(replay)
    page.goto(BASE, wait_until="domcontentloaded")
    name, origin = ("CPA840", "HKG") if globe else ("THY1", "IST")
    if globe:
        wait_for_globe(page)
        by_button(page.locator(".cinema-nav"), "Flights").tap()
        page.locator(".cinema-flight-row-select").filter(has_text=name).first.tap()
        card = page.locator(".cinema-flight-hud")
        card.locator("summary").tap()
    else:
        page.wait_for_function("document.querySelector('.world-map')?.dataset.trackedAircraft === '3'", timeout=45000)
        page.locator(".flight-row").filter(has_text=name).first.click()
        card = page.locator(".flight-detail")
        page.wait_for_function("document.querySelector('.coordinate-readout')?.textContent.includes('Z 9.0')")
    expect(card.locator(".route-airports")).to_contain_text(origin)
    by_button(card, "Route").click()

    def verify(count, cached):
        expect(card.locator(".route-caption")).to_have_text(
            ("Cached" if cached else "VRS reference") + " · Unconfirmed", timeout=12000)
        expect(card.locator(".route-airports")).to_contain_text(origin)
        expect(card.locator(".route-airports")).to_contain_text("JFK")
        expect(by_button(card, "Aircraft")).to_have_attribute("aria-pressed", "true")
        if not globe:
            expect(page.locator(".route-endpoint")).to_have_count(2)
        assert page.evaluate("references") == [name] * count
        assert card.evaluate("el=>el.scrollWidth <= el.clientWidth+1")

    def resume(seconds, count):
        page.clock.set_fixed_time(when + timedelta(seconds=seconds))
        page.evaluate("dispatchEvent(new Event('pageshow'))")
        page.wait_for_function("n => references.length >= n", arg=count, timeout=12000)
        page.wait_for_timeout(450)
        assert page.evaluate("references") == [name] * count

    verify(1, False)
    page.evaluate("window.failReference=true")
    resume(601, 2)
    verify(2, True)
    page.screenshot(path=folder / (mode + "-cached.png"), scale="css")
    page.evaluate("window.failReference='limited'")
    resume(632, 3)
    verify(3, True)
    page.evaluate("window.failReference=false")
    resume(710, 3)  # Do not retry inside the operator's 90-second window.
    verify(3, True)
    resume(723, 4)
    verify(4, False)
    page.screenshot(path=folder / (mode + "-restored.png"), scale="css")
    page.evaluate("window.noReference=true")
    resume(1324, 5)
    expect(card.locator(".flight-route")).to_have_count(0)
    if not globe:
        expect(page.locator(".route-endpoint")).to_have_count(0)
        page.wait_for_function("document.querySelector('.coordinate-readout')?.textContent.includes('Z 9.0')")
    expect(card).to_contain_text(name)

    # Restore the same callsign, then simulate an outage with a cached pair.
    # Repeated activation must not restart a user-requested refresh.
    if globe:
        card.locator("summary").tap()
    else:
        by_button(card.locator(".flight-actions"), "Details").click()
    page.evaluate("window.noReference=false")
    resume(1925, 6)
    expect(card.locator(".route-caption")).to_have_text("VRS reference · Unconfirmed")
    page.evaluate("window.failReference=true")
    resume(2526, 7)
    retry = by_button(card, "Retry")
    expect(retry).to_be_visible()
    page.evaluate("window.failReference=false; window.holdReference=true")
    retry.evaluate("button=>{ button.click(); button.click() }")
    page.wait_for_function("() => !!window.releaseReference", timeout=7000)
    expect(retry).to_have_count(0, timeout=2500)
    expect(card.locator(".route-message")).to_contain_text("Refreshing")
    expect(card.locator(".route-caption")).to_have_text("Cached · Unconfirmed")
    expect(card.locator(".route-airports")).to_contain_text(origin)
    expect(card.locator(".route-airports")).to_contain_text("JFK")
    page.evaluate("dispatchEvent(new Event('pageshow'))")
    page.wait_for_timeout(400)
    assert page.evaluate("!window.cancelled && references.length === 8")
    page.screenshot(path=folder / (mode + "-refreshing.png"), scale="css")
    page.evaluate("window.holdReference=false; window.releaseReference()")
    expect(card.locator(".route-caption")).to_have_text("VRS reference · Unconfirmed")
    expect(card.locator(".route-message")).to_have_count(0)
    assert page.evaluate("references") == [name] * 8
    assert not errors, errors
    print("PASS", engine, mode, "503, 429 cooldown, same-reference recovery and confirmed withdrawal, one in-flight retry")
    page.close()


with sync_playwright() as pw:
    browser = launch(pw, engine)
    try:
        for mode in ("atlas", "3d"):
            check(mode)
    except Exception:
        current = browser.contexts[-1].pages[-1]
        print(current.evaluate("window.references"), errors)
        current.screenshot(path=folder / "failure.png", scale="css")
        raise
    finally:
        browser.close()
