"""Deterministic phone checks for search, hidden ground reports, details, Follow, Route and focus return.

Uses the archived ADS-B replay so results do not depend on live traffic.
"""
import json
import os
from datetime import timedelta
from playwright.sync_api import expect, sync_playwright

from browser_helpers import BASE, OUTPUT, launch, new_page, by_button, wait_for_globe
from flight_replay import capture, flight_script, when

engine = os.getenv("TW_ENGINE", "chromium")
out = OUTPUT / ("mobile-controls-" + engine)
out.mkdir(parents=True, exist_ok=True)
results = {"engine": engine, "replay": capture["provenance"], "checks": [], "errors": []}
errors = results["errors"]

# One archived feed with both airborne and ground reports, so the hidden
# ground notice and the airborne Route flow run against the same replay.
mixed_capture = {
    **capture,
    "flights": {
        **capture["flights"],
        "items": capture["flights"]["items"] + capture["stationary"],
        "total": capture["flights"]["total"] + len(capture["stationary"]),
    },
}
mixed_replay = flight_script(mixed_capture)

ACTIVE = """() => {
  const el = document.activeElement;
  if (!el || el === document.body) return {tag: 'BODY', label: null, cls: null};
  return {
    tag: el.tagName,
    label: (el.getAttribute('aria-label') || el.innerText || el.title || '').trim().replace(/\\s+/g, ' ').slice(0, 48),
    cls: ((el.className?.baseVal || el.className || el.tagName) + '').toString().trim().split(/\\s+/)[0],
  };
}"""

GEOMETRY = """(hudSelector) => {
  const box = el => { const r = el.getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]; };
  const hud = document.querySelector(hudSelector);
  if (!hud) return null;
  const regions = {};
  for (const sel of ['.cinema-nav', '.cinema-footer', '.cinema-view-controls', '.cinema-header', '.map-bottom-controls', '.system-bar']) {
    const el = document.querySelector(sel);
    if (!el) continue;
    const r = el.getBoundingClientRect(), st = getComputedStyle(el);
    if (r.width && r.height && st.visibility !== 'hidden' && st.display !== 'none' && Number(st.opacity) > 0) regions[sel] = box(el);
  }
  const summary = hud.querySelector('.cinema-flight-details > summary');
  let summaryState = null;
  if (summary) {
    const r = summary.getBoundingClientRect(), h = hud.getBoundingClientRect();
    summaryState = {height: Math.round(r.height), insideHud: r.top >= h.top - 0.5 && r.bottom <= h.bottom + 0.5};
  }
  return {hud: box(hud), regions, summary: summaryState, viewport: [innerWidth, innerHeight]};
}"""

MARKER_3D = """() => {
  const el = document.querySelector('.immersive-globe'); const d = el.dataset;
  const p = JSON.parse(d.motionSample || 'null'); if (!p) return null;
  const canvas = el.querySelector('.cesium-widget canvas'); const r = canvas.getBoundingClientRect();
  const x = r.x + p.screenX, y = r.y + p.screenY;
  const miss = [];
  for (let dx = -18; dx <= 18; dx += 9) for (let dy = -18; dy <= 18; dy += 9) {
    const t = document.elementFromPoint(x + dx, y + dy);
    if (t !== canvas) miss.push([dx, dy, t ? t.tagName + '.' + ((t.className?.baseVal || t.className || '') + '').split(' ')[0] : null]);
  }
  for (let i = 0; i < 16; i++) {
    const a = i * Math.PI / 8;
    const t = document.elementFromPoint(x + 26 * Math.cos(a), y + 26 * Math.sin(a));
    if (t !== canvas) miss.push(['ring', Math.round(26 * Math.cos(a)), Math.round(26 * Math.sin(a)), t ? t.tagName + '.' + ((t.className?.baseVal || t.className || '') + '').split(' ')[0] : null]);
  }
  return {
    id: p.id, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, missCount: miss.length, misses: miss.slice(0, 6),
    inViewport: x >= 28 && y >= 28 && x <= innerWidth - 28 && y <= innerHeight - 28, cameraMode: d.cameraMode,
  };
}"""

MARKER_ATLAS = """() => {
  const map = document.querySelector('.world-map');
  const p = JSON.parse(map.dataset.selectedAircraft || 'null'); if (!p) return null;
  const r = map.getBoundingClientRect(); const canvas = map.querySelector('canvas.maplibregl-canvas');
  const x = r.x + p.x, y = r.y + p.y;
  const miss = [];
  for (let dx = -15; dx <= 15; dx += 5) for (let dy = -15; dy <= 15; dy += 5) {
    const t = document.elementFromPoint(x + dx, y + dy);
    if (t !== canvas) miss.push([dx, dy, t ? t.tagName + '.' + ((t.className?.baseVal || t.className || '') + '').split(' ')[0] : null]);
  }
  for (let i = 0; i < 16; i++) {
    const a = i * Math.PI / 8;
    const t = document.elementFromPoint(x + 22 * Math.cos(a), y + 22 * Math.sin(a));
    if (t !== canvas) miss.push(['ring', Math.round(22 * Math.cos(a)), Math.round(22 * Math.sin(a)), t ? t.tagName + '.' + ((t.className?.baseVal || t.className || '') + '').split(' ')[0] : null]);
  }
  return {
    id: p.id, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, missCount: miss.length, misses: miss.slice(0, 6),
    inViewport: x >= 26 && y >= 26 && x <= innerWidth - 26 && y <= innerHeight - 26,
  };
}"""


def active(page):
    return page.evaluate(ACTIVE)


def snap(page, name):
    page.screenshot(path=out / (name + ".png"), scale="css", timeout=60000)


def note(message):
    print("PASS", message, flush=True)
    results["checks"].append(message)


def overlap(a, b):
    return a[0] < b[0] + b[2] and a[0] + a[2] > b[0] and a[1] < b[1] + b[3] and a[1] + a[3] > b[1]


def check_hud_geometry(page, filename):
    geometry = page.evaluate(GEOMETRY, ".cinema-flight-hud")
    assert geometry, filename
    w, h = geometry["viewport"]
    hud = geometry["hud"]
    assert hud[0] >= 0 and hud[1] >= 0 and hud[0] + hud[2] <= w and hud[1] + hud[3] <= h, (filename, hud)
    for name, box in geometry["regions"].items():
        assert not overlap(hud, box), (filename, name, hud, box)
    if geometry["summary"]:
        assert geometry["summary"]["height"] >= 44 and geometry["summary"]["insideHud"], (filename, geometry["summary"])
    return geometry


def marker_clear_of_regions(marker, geometry, pad=28):
    if not marker:
        return []
    x, y = marker["x"], marker["y"]
    hit = []
    for name, (rx, ry, rw, rh) in geometry["regions"].items():
        if rx < x + pad and rx + rw > x - pad and ry < y + pad and ry + rh > y - pad:
            hit.append(name)
    return hit


def fresh_page(browser, width, height, mode):
    page = new_page(browser, width, height, mode, errors=errors)
    page.set_default_timeout(40000)
    # The archived reports have fixed timestamps. Exercise their ages
    # deliberately, independent of how long a software GPU takes to start.
    page.clock.set_fixed_time(when)
    page.add_init_script(mixed_replay)
    page.goto(BASE, wait_until="domcontentloaded", timeout=90000)
    return page


def scene_3d_ground(browser):
    page = fresh_page(browser, 390, 844, "3d")
    try:
        wait_for_globe(page)
        nav = page.get_by_role("navigation", name="3D workspace tools")
        flights_tab = by_button(nav, "Flights")
        panel = page.locator(".cinema-panel[aria-label='Flights controls']")
        hud = page.locator(".cinema-flight-hud")
        search = page.get_by_label("Find aircraft", exact=True)
        clear = page.get_by_label("Clear 3D search", exact=True)
        rows = page.locator(".cinema-flight-row-select")

        # List toggle on a narrow screen: open with the tab, Escape closes and returns focus.
        expect(panel).to_be_hidden()
        flights_tab.click()
        expect(panel).to_be_visible()
        expect(flights_tab).to_have_attribute("aria-pressed", "true")
        page.keyboard.press("Escape")
        expect(panel).to_be_hidden()
        assert active(page)["label"] == "Flights", active(page)
        flights_tab.click()
        expect(panel).to_be_visible()
        expect(rows.first).to_be_visible(timeout=30000)
        expect(panel).not_to_contain_text("On ground")
        note("3D list opens with the Flights tab, closes with Escape and returns focus to the tab")

        # Hidden ground report: notice, reveal, focus in search, row shows On ground.
        search.click()
        search.fill("N978NN")
        notice = page.locator(".cinema-search-retry").filter(has_text="hidden by aircraft filters")
        expect(notice).to_be_visible(timeout=10000)
        box = notice.bounding_box()
        assert box and box["x"] >= 0 and box["x"] + box["width"] <= 390, box
        show = by_button(page, "Show matches")
        target = show.bounding_box()
        assert target and min(target["width"], target["height"]) >= 44, target
        snap(page, "3d-hidden-ground")
        show.click()
        ground = rows.filter(has_text="N978NN")
        expect(ground).to_contain_text("On ground", timeout=10000)
        expect(notice).to_have_count(0)
        assert active(page)["label"] == "Find aircraft", active(page)
        snap(page, "3d-ground-shown")
        note("Hidden ground report shows the filter notice; Show matches reveals N978NN and returns focus to search")

        # Clear search returns focus to the input.
        clear.click()
        page.wait_for_timeout(250)
        assert search.input_value() == "", search.input_value()
        assert active(page)["label"] == "Find aircraft", active(page)
        note("Clear 3D search empties the field and keeps focus in Find aircraft")

        # Ground report selection: compact details, marker visibility, then close.
        search.fill("N978NN")
        expect(ground).to_be_visible(timeout=10000)
        search.press("Enter")
        expect(hud).to_be_visible(timeout=20000)
        page.wait_for_function("""() => {
            const d = document.querySelector('.immersive-globe')?.dataset;
            const p = JSON.parse(d?.motionSample || 'null');
            return p?.id === 'ada296' && Number.isFinite(p.screenX) && d.selectedVisual === 'symbol';
        }""", timeout=25000)
        page.wait_for_timeout(1500)
        marker = page.evaluate(MARKER_3D)
        assert marker and marker["missCount"] == 0 and marker["inViewport"], marker
        assert "Ground" in hud.inner_text(), hud.inner_text()[:120]
        geometry = check_hud_geometry(page, "ground-selected")
        assert not marker_clear_of_regions(marker, geometry), (marker, geometry)
        snap(page, "3d-ground-selected")
        page.locator(".cinema-flight-details > summary").click()
        region = page.get_by_role("region", name="Aircraft information and report charts")
        expect(region).to_be_visible(timeout=15000)
        page.wait_for_timeout(500)
        check_hud_geometry(page, "ground-expanded")
        snap(page, "3d-expanded")
        page.locator(".cinema-flight-details > summary").click()
        expect(region).to_have_count(0)
        by_button(page, "Clear selected 3D aircraft").click()
        expect(hud).to_have_count(0)
        page.wait_for_timeout(250)
        assert active(page)["label"] == "Flights", active(page)
        note("Ground selection keeps the full marker visible, expands and collapses compact details, and closes back to the Flights tab")
        assert not errors, errors
    finally:
        page.close()


def scene_3d_airborne(browser):
    # The report stays eligible for Follow for 60 seconds.
    page = fresh_page(browser, 390, 844, "3d")
    try:
        wait_for_globe(page)
        nav = page.get_by_role("navigation", name="3D workspace tools")
        flights_tab = by_button(nav, "Flights")
        panel = page.locator(".cinema-panel[aria-label='Flights controls']")
        hud = page.locator(".cinema-flight-hud")
        search = page.get_by_label("Find aircraft", exact=True)
        region = page.get_by_role("region", name="Aircraft information and report charts")
        rows = page.locator(".cinema-flight-row-select")
        flights_tab.click()
        expect(panel).to_be_visible()
        expect(rows.first).to_be_visible(timeout=30000)
        search.fill("THY1")
        row = rows.filter(has_text="THY1")
        expect(row).to_be_visible(timeout=10000)
        search.press("Enter")
        expect(hud).to_be_visible(timeout=20000)
        expect(page.locator(".immersive-globe")).to_have_attribute("data-camera-mode", "follow", timeout=25000)
        page.wait_for_function("""() => {
            const d = document.querySelector('.immersive-globe')?.dataset;
            const p = JSON.parse(d?.motionSample || 'null');
            return p?.id === '4ba947' && Number.isFinite(p.screenX) && Number.isFinite(p.screenY);
        }""", timeout=25000)
        page.wait_for_timeout(1500)
        follow = by_button(page.locator(".cinema-view-controls"), "Follow")
        expect(follow).to_have_attribute("aria-pressed", "true")
        marker = page.evaluate(MARKER_3D)
        assert marker and marker["missCount"] == 0 and marker["inViewport"], marker
        geometry = check_hud_geometry(page, "follow")
        assert not marker_clear_of_regions(marker, geometry), (marker, geometry)
        snap(page, "3d-follow")

        # Follow and Free view switch the camera while the report is fresh.
        by_button(page.locator(".cinema-view-controls"), "Free view").click()
        expect(page.locator(".immersive-globe")).to_have_attribute("data-camera-mode", "orbit", timeout=15000)
        expect(follow).to_have_attribute("aria-pressed", "false")
        follow.click()
        expect(page.locator(".immersive-globe")).to_have_attribute("data-camera-mode", "follow", timeout=15000)
        expect(follow).to_have_attribute("aria-pressed", "true")
        note("Follow and Free view switch the camera")

        summary = page.locator(".cinema-flight-details > summary")
        summary.click()
        expect(region).to_be_visible(timeout=15000)
        route = hud.locator(".flight-route .route-action")
        expect(route).to_be_visible(timeout=15000)
        assert route.inner_text().strip() == "Route", route.inner_text()
        route.focus()
        route.press("Enter")
        expect(hud).to_have_attribute("data-route-view", "true", timeout=15000)
        page.wait_for_timeout(700)
        assert active(page)["cls"] == "route-action" and active(page)["label"] == "Aircraft", active(page)
        route_geometry = check_hud_geometry(page, "route")
        assert route_geometry["viewport"][0] == 390, route_geometry
        snap(page, "3d-route")
        page.keyboard.press("Escape")
        expect(hud).not_to_have_attribute("data-route-view", "true", timeout=15000)
        page.wait_for_timeout(500)
        after_return = active(page)
        assert after_return["tag"] == "SUMMARY" and "Reports" in (after_return["label"] or ""), after_return
        snap(page, "3d-route-return")
        note("Route takes focus on entry, and Escape returns focus to the Reports & aircraft info summary")

        # Two missed polls expose Find aircraft. The new button must leave
        # the full Reports target inside the card, without a manual scroll.
        page.clock.set_fixed_time(when + timedelta(seconds=35))
        page.evaluate("window.dispatchEvent(new Event('pageshow'))")
        expect(hud).to_contain_text("Last known report")
        expect(by_button(hud, "Find aircraft")).to_be_visible()
        for width, height in [(320, 568), (360, 800), (430, 932), (844, 390), (390, 844)]:
            page.set_viewport_size({"width": width, "height": height})
            check_hud_geometry(page, f"held-{width}")
            targets = hud.evaluate("""card => {
                const r = card.getBoundingClientRect();
                return ['.find-aircraft button', '.cinema-flight-details > summary'].map(selector => {
                    const el = card.querySelector(selector), b = el.getBoundingClientRect();
                    const hit = document.elementFromPoint(b.x + b.width/2, b.y + b.height/2);
                    return b.width >= 44 && b.height >= 44 && b.top >= r.top && b.bottom <= r.bottom &&
                      b.left >= r.left && b.right <= r.right && el.contains(hit);
                });
            }""")
            assert targets == [True, True], (width, height, targets)
            if width in (320, 844):
                snap(page, f"held-{width}")
        note("Find aircraft and Reports remain fully tappable across five phone sizes after missed polls")

        page.keyboard.press("Escape")
        expect(hud).to_have_count(0, timeout=10000)
        page.wait_for_timeout(250)
        assert active(page)["label"] == "Flights", active(page)
        note("Escape closes the flight and returns focus to the Flights tab")
        assert not errors, errors
    finally:
        page.close()


def scene_atlas(browser):
    page = fresh_page(browser, 320, 568, "atlas")
    try:
        page.wait_for_function("Number(document.querySelector('.world-map')?.dataset.trackedAircraft || 0) > 0", timeout=65000)
        page.wait_for_timeout(1800)
        assert page.evaluate("document.documentElement.scrollWidth === innerWidth")

        # Compact list disclosure toggles the live flight controls.
        disclosure = page.locator(".flight-coverage-disclosure")
        expect(disclosure).to_be_visible(timeout=30000)
        panel = page.locator(".live-flight-panel")
        before = panel.bounding_box()["height"]
        expect(disclosure).to_have_attribute("aria-expanded", "false")
        disclosure.click()
        expect(disclosure).to_have_attribute("aria-expanded", "true", timeout=10000)
        page.wait_for_timeout(500)
        opened = panel.bounding_box()["height"]
        assert opened > before + 20, (before, opened)
        snap(page, "atlas-list-open")
        disclosure.click()
        expect(disclosure).to_have_attribute("aria-expanded", "false", timeout=10000)
        page.wait_for_timeout(300)
        note("Atlas compact flight list opens and closes from its disclosure button")

        # Select THY1 from the list.
        if not page.locator(".activity-item").filter(has_text="THY1").first.is_visible():
            by_button(page, "Activity").click()
            page.wait_for_timeout(600)
        row = page.locator(".activity-item").filter(has_text="THY1").first
        expect(row).to_be_visible(timeout=30000)
        row.click()
        detail = page.locator(".flight-detail")
        expect(detail).to_be_visible(timeout=30000)
        expect(detail).to_contain_text("THY1")
        page.wait_for_function("""() => {
            const p = JSON.parse(document.querySelector('.world-map')?.dataset.selectedAircraft || 'null');
            return p?.id === '4ba947' && Number.isFinite(p.x) && Number.isFinite(p.y);
        }""", timeout=20000)
        page.wait_for_timeout(1400)
        marker = page.evaluate(MARKER_ATLAS)
        assert marker and marker["missCount"] == 0 and marker["inViewport"], marker
        card = detail.bounding_box()
        assert card["x"] >= 0 and card["y"] >= 0 and card["x"] + card["width"] <= 320.5 and card["y"] + card["height"] <= 568.5, card
        near = (card["x"] < marker["x"] + 24 and card["x"] + card["width"] > marker["x"] - 24
                and card["y"] < marker["y"] + 24 and card["y"] + card["height"] > marker["y"] - 24)
        assert not near, (marker, card)
        snap(page, "atlas-selected")

        # Compact and expanded details.
        fold = detail.get_by_role("button", name="Collapse observation", exact=True)
        expand = detail.get_by_role("button", name="Expand observation", exact=True)
        height_open = detail.bounding_box()["height"]
        fold.click()
        expect(detail).to_have_attribute("data-folded", "true", timeout=10000)
        page.wait_for_timeout(400)
        height_folded = detail.bounding_box()["height"]
        assert height_open - height_folded >= 40, (height_open, height_folded)
        snap(page, "atlas-folded")
        expand.click()
        expect(detail).not_to_have_attribute("data-folded", "true", timeout=10000)
        page.wait_for_timeout(400)
        assert detail.bounding_box()["height"] >= height_folded + 40
        note("Compact Atlas details fold and expand again without hiding the selected aircraft")

        # Route with keyboard, return with focus kept inside the card.
        route = detail.locator(".route-action")
        expect(route).to_be_visible(timeout=15000)
        assert route.inner_text().strip() == "Route", route.inner_text()
        route.focus()
        route.press("Enter")
        expect(detail).to_have_attribute("data-route-view", "true", timeout=15000)
        page.wait_for_timeout(700)
        assert page.evaluate("!!document.activeElement?.closest('.flight-detail')")
        snap(page, "atlas-route")
        back = detail.locator(".route-action").first
        expect(back).to_be_visible(timeout=10000)
        back.press("Enter")
        expect(detail).not_to_have_attribute("data-route-view", "true", timeout=15000)
        page.wait_for_timeout(500)
        assert page.evaluate("!!document.activeElement?.closest('.flight-detail')"), active(page)
        by_button(detail, "Close observation").click()
        expect(detail).to_have_count(0, timeout=10000)
        page.wait_for_timeout(400)
        closed = active(page)
        assert closed["tag"] != "BODY", closed
        note("Atlas Route keeps keyboard focus inside the card on entry and return; closing restores focus")
        assert not errors, errors
    finally:
        page.close()


with sync_playwright() as p:
    browser = launch(p, engine)
    try:
        scene_3d_ground(browser)
        scene_3d_airborne(browser)
        scene_atlas(browser)
    finally:
        browser.close()

(out / "results.json").write_text(json.dumps(results, indent=2) + "\n")
print("PASS mobile controls", len(results["checks"]), "checks", flush=True)
