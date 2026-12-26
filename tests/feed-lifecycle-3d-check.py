"""Controlled 3D feed lifecycle test: no aircraft provider requests are made.

The browser's /api/ fetch is replaced with the labelled synthetic fixture in
feed_lifecycle_fixture.py. Times come from the browser clock in the page. This
checks the globe renderer and its HUD for:

- reduced motion that shows the measured point and hides the estimate label;
- a failed refresh that keeps the last-known report at its source time and region;
- pause and resume of automatic updates;
- a pinned live snapshot whose estimate stops at 15 seconds of source age;
- stationary on-ground reports that still show a connected feed.

The shared Atlas scenarios live in feed-lifecycle-check.py. Real provider
checks stay in visibility-polling-check, feed-compatibility-check,
startup-recovery-check and graphics-recovery-check.
"""
import json
import os
import time

from playwright.sync_api import expect, sync_playwright

from browser_helpers import BASE, OUTPUT, by_button, launch, new_page, wait_for_globe
from feed_lifecycle_fixture import expected_destination, init_script

out = OUTPUT / "feed-lifecycle-3d-chromium"
out.mkdir(parents=True, exist_ok=True)
engine = os.getenv("TW_ENGINE", "chromium")
errors = []
report = {
    "engine": engine,
    "fixture": "Controlled synthetic reports, generated in the page. No provider requests.",
    "url": BASE,
    "checks": [],
    "cases": {},
    "networkApiRequests": [],
    "pageErrors": errors,
}


def note(message):
    report["checks"].append(message)
    print("PASS", message, flush=True)


def sample(page):
    return page.evaluate("""() => {
      const d = document.querySelector('.immersive-globe')?.dataset || {};
      const hud = document.querySelector('.cinema-flight-hud');
      const clean = el => el?.innerText.replace(/\\s+/g, ' ').trim() || '';
      return {
        motion: JSON.parse(d.motionSample || 'null'),
        aircraft: Number(d.aircraft),
        cameraMode: d.cameraMode || null,
        hudText: clean(hud),
        hudSmall: [...(hud?.querySelectorAll('small') || [])].map(x => x.textContent.trim()).join(' | '),
        hudTime: hud?.querySelector('time')?.textContent?.trim() || null,
        hudHeld: !!hud?.querySelector('.cinema-report-held'),
        header: clean(document.querySelector('.cinema-header-state')) || null,
        sources: clean(document.querySelector('.cinema-panel[aria-label="Sources controls"]')) || null,
        panel: clean(document.querySelector('.cinema-panel[aria-label="Flights controls"]')) || null,
        rows: [...document.querySelectorAll('.cinema-flight-row-select strong')].map(x => x.textContent.trim()),
        log: window.feedCtl.log.map(e => ({ id: e.id, lat: e.lat, lon: e.lon, at: e.at,
          snapshotAt: e.snapshotAt ?? null, releasedAt: e.releasedAt ?? null })),
        aborted: [...window.feedCtl.aborted],
      };
    }""")


def wait_sample(page, predicate, timeout=30000, label="condition"):
    deadline = time.monotonic() + timeout / 1000
    last = None
    while time.monotonic() < deadline:
        last = sample(page)
        try:
            if last is not None and predicate(last):
                return last
        except (KeyError, TypeError):
            pass
        page.wait_for_timeout(200)
    raise AssertionError(f"Timed out waiting for {label}. Last sample: {json.dumps(last)[:1400]}")


def open_page(browser, config=None):
    page = new_page(browser, 1280, 860, "3d", errors)
    page.set_default_timeout(35000)
    page.on("request", lambda r: report["networkApiRequests"].append(r.url)
            if "/api/" in r.url or "turboworld.vercel.app" in r.url else None)
    page.add_init_script(init_script(config))
    page.goto(BASE, wait_until="domcontentloaded", timeout=60000)
    wait_for_globe(page, timeout=120000)
    return page


def open_panel(page, label):
    nav = page.get_by_role("navigation", name="3D workspace tools")
    button = by_button(nav, label)
    if button.get_attribute("aria-pressed") != "true":
        button.click()
    expect(button).to_have_attribute("aria-pressed", "true")
    return page.get_by_role("region", name=label + " controls", exact=True)


def utc_string(page, ms):
    return page.evaluate("ms => new Date(ms).toUTCString()", ms)


def moving_lifecycle(browser):
    page = open_page(browser, {})
    try:
        panel = open_panel(page, "Flights")
        row = panel.locator(".cinema-flight-row-select").filter(has_text="CTL101")
        expect(row).to_be_visible(timeout=30000)
        row.click()
        expect(page.locator(".cinema-flight-hud")).to_be_visible(timeout=25000)
        live = wait_sample(page, lambda s: s["motion"] and s["motion"]["id"] == "a101" and
                           s["motion"]["mode"] == "estimated" and
                           "Recent source report" in s["hudSmall"] and
                           "Between-report motion estimated for up to 15 seconds" in s["hudText"],
                           30000, "3D estimate for CTL101")
        snapshot_sources = [e["snapshotAt"] - 1000 for e in live["log"] if e["snapshotAt"] is not None]
        assert live["motion"]["sourceTime"] in snapshot_sources, live
        assert live["hudTime"] in [utc_string(page, ms) for ms in snapshot_sources], live
        assert abs(live["motion"]["lat"] - live["motion"]["sourceLat"]) > 1e-6 or \
            abs(live["motion"]["lon"] - live["motion"]["sourceLon"]) > 1e-6, live["motion"]
        report["cases"]["estimate"] = live
        page.screenshot(path=out / "estimated.png", scale="css")

        sources = open_panel(page, "Sources")
        connected = wait_sample(page, lambda s: s["sources"] and "Receiving reports" in s["sources"] and
                                 s["header"] == "RECEIVING ADS-B" and
                                 "40.70°, -74.00°" in s["sources"] and
                                 "Aircraft reports 2" in s["sources"] and
                                 "Controlled feed-lifecycle fixture" in s["sources"],
                                 15000, "3D connected source status")

        # Reduced motion shows the source point and hides the estimate.
        page.emulate_media(reduced_motion="reduce")
        reduced = wait_sample(page, lambda s: s["motion"] and s["motion"]["id"] == "a101" and
                              s["motion"]["mode"] == "observed" and
                              abs(s["motion"]["lat"] - s["motion"]["sourceLat"]) < 1e-9 and
                              abs(s["motion"]["lon"] - s["motion"]["sourceLon"]) < 1e-9 and
                              "Between-report motion estimated" not in s["hudText"] and
                              "Recent source report" in s["hudSmall"] and
                              s["hudTime"] == utc_string(page, s["motion"]["sourceTime"]),
                              25000, "3D reduced motion observed")
        assert reduced["sources"] and "Receiving reports" in reduced["sources"], reduced["sources"]
        report["cases"]["reducedMotion"] = reduced
        page.screenshot(path=out / "reduced-motion.png", scale="css")
        page.emulate_media(reduced_motion="no-preference")
        restored_motion = wait_sample(page, lambda s: s["motion"] and s["motion"]["id"] == "a101" and
                                      s["motion"]["mode"] == "estimated" and
                                      "Recent source report" in s["hudSmall"] and
                                      s["hudTime"] == utc_string(page, s["motion"]["sourceTime"]) and
                                      "Between-report motion estimated for up to 15 seconds" in s["hudText"] and
                                      (abs(s["motion"]["lat"] - s["motion"]["sourceLat"]) > 1e-6 or
                                       abs(s["motion"]["lon"] - s["motion"]["sourceLon"]) > 1e-6),
                                      30000, "3D estimate after clearing reduced motion")
        report["cases"]["reducedRestored"] = restored_motion
        note("Reduced motion shows the measured point in 3D with no estimate label; clearing it restores the estimate")

        # Failed refresh keeps the same-region last-known report.
        page.evaluate("() => { window.feedCtl.outage = true; }")
        by_button(sources, "Refresh flight source").click()
        failed = wait_sample(page, lambda s: s["motion"] and s["motion"]["id"] == "a101" and
                             s["motion"]["mode"] == "stale" and
                             abs(s["motion"]["lat"] - s["motion"]["sourceLat"]) < 1e-9 and
                             abs(s["motion"]["lon"] - s["motion"]["sourceLon"]) < 1e-9 and
                             s["hudHeld"] and "Last known report" in s["hudSmall"] and
                             s["sources"] and "Last known reports" in s["sources"] and
                             s["header"] == "LAST RECEIVED POSITIONS" and
                             s["hudTime"] == utc_string(page, s["motion"]["sourceTime"]),
                             25000, "3D failed refresh held report")
        success_times = [e["snapshotAt"] - 1000 for e in failed["log"] if e["snapshotAt"] is not None]
        assert failed["motion"]["sourceTime"] == max(success_times), (failed["motion"]["sourceTime"], success_times)
        assert failed["log"][-1]["snapshotAt"] is None, failed["log"][-2:]
        assert "40.70°, -74.00°" in failed["sources"], failed["sources"]
        assert "Between-report motion estimated" not in failed["hudText"], failed["hudText"]
        page.wait_for_timeout(1400)
        failed_late = sample(page)
        assert failed_late["motion"]["mode"] == "stale", failed_late["motion"]
        assert failed_late["motion"]["sourceTime"] == failed["motion"]["sourceTime"], failed_late["motion"]
        assert failed_late["motion"]["lat"] == failed["motion"]["lat"] and \
            failed_late["motion"]["lon"] == failed["motion"]["lon"], (failed_late["motion"], failed["motion"])
        assert failed_late["hudTime"] == failed["hudTime"] == utc_string(page, failed["motion"]["sourceTime"])
        assert failed_late["hudHeld"] and "Last known report" in failed_late["hudSmall"]
        assert failed_late["sources"] and "Last known reports" in failed_late["sources"] and \
            "40.70°, -74.00°" in failed_late["sources"]
        report["cases"]["failedRefresh"] = {"live": connected, "restoredMotion": restored_motion,
                                            "failed": failed, "late": failed_late}
        page.screenshot(path=out / "failed-refresh.png", scale="css")
        page.evaluate("() => { window.feedCtl.outage = false; }")
        by_button(sources, "Refresh flight source").click()
        recovered = wait_sample(page, lambda s: s["motion"] and s["motion"]["id"] == "a101" and
                                s["motion"]["mode"] == "estimated" and
                                s["motion"]["sourceTime"] > failed["motion"]["sourceTime"] and
                                "Recent source report" in s["hudSmall"] and
                                s["sources"] and "Receiving reports" in s["sources"] and
                                s["header"] == "RECEIVING ADS-B" and
                                s["hudTime"] == utc_string(page, s["motion"]["sourceTime"]) and
                                s["hudTime"] != failed["hudTime"],
                                25000, "3D refresh recovery")
        served = [e["snapshotAt"] - 1000 for e in recovered["log"] if e["snapshotAt"] is not None]
        assert recovered["motion"]["sourceTime"] in served, (recovered["motion"]["sourceTime"], recovered["log"])
        assert "40.70°, -74.00°" in recovered["sources"]
        report["cases"]["failedRefresh"]["recovered"] = recovered
        note("A failed 3D refresh keeps the last-known report at its source time, coordinates and region. Recovery restores estimates from a new source time")

        # Pause stops automatic requests and holds the report at its source point.
        checkbox = sources.get_by_role("checkbox", name="Automatic feed updates")
        checkbox.uncheck()
        paused = wait_sample(page, lambda s: s["motion"] and s["motion"]["id"] == "a101" and
                             s["motion"]["mode"] == "stale" and
                             abs(s["motion"]["lat"] - s["motion"]["sourceLat"]) < 1e-9 and
                             abs(s["motion"]["lon"] - s["motion"]["sourceLon"]) < 1e-9 and
                             "Updates paused" in s["hudSmall"] and
                             s["header"] == "FLIGHTS PAUSED" and s["sources"] and "Paused" in s["sources"] and
                             s["hudTime"] == utc_string(page, s["motion"]["sourceTime"]),
                             15000, "3D paused held report")
        page.wait_for_timeout(2600)
        paused_late = sample(page)
        assert len(paused_late["log"]) == len(paused["log"]), (paused["log"], paused_late["log"])
        assert paused_late["motion"]["mode"] == "stale", paused_late["motion"]
        assert paused_late["motion"]["lat"] == paused["motion"]["lat"] and \
            paused_late["motion"]["lon"] == paused["motion"]["lon"], (paused_late["motion"], paused["motion"])
        assert paused_late["motion"]["sourceTime"] == paused["motion"]["sourceTime"], paused_late["motion"]
        assert "Updates paused" in paused_late["hudSmall"] and paused_late["hudHeld"]
        assert paused_late["hudTime"] == paused["hudTime"], (paused_late["hudTime"], paused["hudTime"])
        assert "Between-report motion estimated" not in paused_late["hudText"]
        report["cases"]["pauseResume"] = {"before": recovered, "paused": paused, "late": paused_late}
        page.screenshot(path=out / "paused.png", scale="css")
        checkbox.check()
        paused_times = [e["snapshotAt"] - 1000 for e in paused["log"] if e["snapshotAt"] is not None]
        resumed = wait_sample(page, lambda s: len(s["log"]) > len(paused["log"]) and
                              s["motion"] and s["motion"]["id"] == "a101" and
                              s["motion"]["mode"] == "estimated" and
                              s["motion"]["sourceTime"] not in paused_times and
                              s["motion"]["sourceTime"] > paused["motion"]["sourceTime"] and
                              "Recent source report" in s["hudSmall"] and
                              s["hudTime"] == utc_string(page, s["motion"]["sourceTime"]) and
                              s["header"] == "RECEIVING ADS-B" and
                              s["sources"] and "Receiving reports" in s["sources"],
                              25000, "3D resumed estimate")
        first_resume = resumed["log"][len(paused["log"])]
        assert first_resume["lat"] == 40.7, first_resume
        resumed_times = [e["snapshotAt"] - 1000 for e in resumed["log"][len(paused["log"]):]
                         if e["snapshotAt"] is not None]
        assert resumed["motion"]["sourceTime"] in resumed_times, (resumed["motion"], resumed["log"])
        report["cases"]["pauseResume"]["resumed"] = resumed
        note("Pausing 3D updates stops automatic requests and holds both aircraft at their source points. Resuming fetches New York at once and estimates restart")

        # A pinned live London snapshot stops estimating at 15 seconds of source age.
        flights = open_panel(page, "Flights")
        page.evaluate("() => { window.feedCtl.pinLondon = true; }")
        flights.get_by_role("combobox", name="3D flight region").select_option("london")
        row = flights.locator(".cinema-flight-row-select").filter(has_text="CTL201")
        expect(row).to_be_visible(timeout=40000)
        london_at = page.evaluate("() => window.feedCtl.snapshots.london")
        row.click()
        expect(page.locator(".cinema-flight-hud")).to_be_visible(timeout=25000)
        pinned = wait_sample(page, lambda s: s["motion"] and s["motion"]["id"] == "b201" and
                             s["motion"]["mode"] == "estimated" and
                             abs(s["motion"]["sourceLat"] - 51.54) < 0.001 and
                             abs(s["motion"]["sourceLon"] + 0.10) < 0.001 and
                             s["motion"]["sourceTime"] == london_at - 1000,
                             30000, "3D London pinned estimate")
        london_hud_time = pinned["hudTime"]
        assert london_hud_time == utc_string(page, london_at - 1000), (london_hud_time, london_at)
        exp_lat, exp_lon = expected_destination(51.54, -0.10, 420, 90, 13500)
        horizon = wait_sample(page, lambda s: s["motion"] and s["motion"]["id"] == "b201" and
                              s["motion"]["mode"] == "stale" and "Position held" in s["hudSmall"] and
                              "Between-report motion estimated" not in s["hudText"],
                              30000, "3D 15 second horizon")
        assert horizon["motion"]["sourceTime"] == london_at - 1000, (horizon["motion"], london_at)
        assert abs(horizon["motion"]["lat"] - exp_lat) < 0.002 and \
            abs(horizon["motion"]["lon"] - exp_lon) < 0.002, (horizon["motion"], exp_lat, exp_lon)
        assert horizon["motion"]["lon"] - horizon["motion"]["sourceLon"] > 0.01, horizon["motion"]
        assert horizon["hudTime"] == london_hud_time, (horizon["hudTime"], london_hud_time)
        assert "estimated" not in horizon["hudText"].lower(), horizon["hudText"]
        report["cases"]["horizon"] = {"pinned": pinned, "horizon": horizon,
                                      "expectedHorizon": {"lat": exp_lat, "lon": exp_lon}}
        page.screenshot(path=out / "horizon-held.png", scale="css")
        sources = open_panel(page, "Sources")
        waiting = wait_sample(page, lambda s: s["sources"] and "Waiting for fresh reports" in s["sources"] and
                              s["header"] == "WAITING FOR FRESH REPORTS" and
                              "London · 250 nm radius" in s["sources"],
                              10000, "3D source waiting for fresh reports")
        assert "Last known reports" not in waiting["sources"], waiting["sources"]
        page.wait_for_timeout(2400)
        frozen = sample(page)
        assert frozen["motion"]["mode"] == "stale" and frozen["motion"]["sourceTime"] == london_at - 1000
        assert frozen["motion"]["lat"] == horizon["motion"]["lat"] and \
            frozen["motion"]["lon"] == horizon["motion"]["lon"], (frozen["motion"], horizon["motion"])
        assert frozen["hudTime"] == london_hud_time, frozen["hudTime"]
        assert frozen["hudHeld"] and "Position held" in frozen["hudSmall"], frozen["hudSmall"]
        assert frozen["sources"] == waiting["sources"] or "Waiting for fresh reports" in frozen["sources"]
        report["cases"]["horizon"].update({"waiting": waiting, "frozen": frozen})
        note("A pinned London snapshot keeps its source time and region, then freezes the 3D estimate at the 15-second bound and holds that point")
    finally:
        page.close()


def stationary_lifecycle(browser):
    page = open_page(browser, {"groundMode": True})
    try:
        panel = open_panel(page, "Flights")
        show_all = panel.get_by_role("button", name="Show all aircraft", exact=True)
        expect(show_all).to_be_visible(timeout=30000)
        initial = wait_sample(page, lambda s: len(s["log"]) >= 1 and "No airborne reports in this area." in s["panel"],
                              20000, "3D stationary reports hidden by the moving filter")
        assert initial["rows"] == [], initial
        assert "Waiting for the first aircraft reports" not in initial["panel"], initial["panel"]
        sources = open_panel(page, "Sources")
        connected = wait_sample(page, lambda s: s["sources"] and "Receiving reports" in s["sources"] and
                                 s["header"] == "RECEIVING ADS-B" and
                                 "40.70°, -74.00°" in s["sources"] and
                                 "Controlled feed-lifecycle fixture" in s["sources"] and
                                 "Aircraft reports 2" in s["sources"], 15000, "3D stationary connected feed")
        assert "Last known reports" not in connected["sources"], connected["sources"]
        panel = open_panel(page, "Flights")
        panel.get_by_role("button", name="Show all aircraft", exact=True).click()
        first_row = panel.locator(".cinema-flight-row-select").filter(has_text="CTL301")
        expect(first_row).to_be_visible(timeout=15000)
        expect(panel.locator(".cinema-flight-row-select").filter(has_text="CTL302")).to_be_visible(timeout=10000)
        first_row.click()
        expect(page.locator(".cinema-flight-hud")).to_be_visible(timeout=25000)
        first = wait_sample(page, lambda s: s["motion"] and s["motion"]["id"] == "c301" and
                            s["motion"]["mode"] == "observed" and
                            "Recent source report" in s["hudSmall"] and
                            s["hudTime"] == utc_string(page, s["motion"]["sourceTime"]) and
                            "Ground" in s["hudText"] and "0 kt" in s["hudText"] and
                            "Between-report" not in s["hudText"], 30000, "3D stationary report CTL301")
        assert first["motion"]["lat"] == first["motion"]["sourceLat"] and \
            first["motion"]["lon"] == first["motion"]["sourceLon"], first["motion"]
        assert "estimated" not in first["hudText"].lower(), first["hudText"]
        assert "Last known report" not in first["hudSmall"], first["hudSmall"]
        assert first["hudTime"] == utc_string(page, first["motion"]["sourceTime"]), first
        page.screenshot(path=out / "stationary-connected.png", scale="css")
        second_row = panel.locator(".cinema-flight-row-select").filter(has_text="CTL302")
        expect(second_row).to_be_visible(timeout=10000)
        second_row.click()
        second = wait_sample(page, lambda s: s["motion"] and s["motion"]["id"] == "c302" and
                             s["motion"]["mode"] == "observed" and
                             "Recent source report" in s["hudSmall"] and
                             s["hudTime"] == utc_string(page, s["motion"]["sourceTime"]) and
                             "Ground" in s["hudText"] and "0 kt" in s["hudText"] and
                             "Unreported" in s["hudText"] and "Between-report" not in s["hudText"],
                             25000, "3D stationary report CTL302 without heading")
        assert second["motion"]["lat"] == second["motion"]["sourceLat"] and \
            second["motion"]["lon"] == second["motion"]["sourceLon"], second["motion"]
        assert "estimated" not in second["hudText"].lower(), second["hudText"]
        assert "Last known report" not in second["hudSmall"], second["hudSmall"]
        report["cases"]["stationary"] = {"hiddenByMovingFilter": initial, "connected": connected,
                                         "first": first, "second": second}
        note("Stationary 0 kt on-ground reports in 3D show a connected ADS-B source, no invented motion or direction, and no estimate label")
    finally:
        page.close()


with sync_playwright() as pw:
    browser = launch(pw, engine)
    try:
        moving_lifecycle(browser)
        stationary_lifecycle(browser)
        assert not report["networkApiRequests"], report["networkApiRequests"]
        assert not errors, errors
        report["passed"] = True
    except Exception:
        try:
            report["failurePage"] = sample(browser.contexts[-1].pages[-1])
        except Exception:
            pass
        raise
    finally:
        report["passed"] = report.get("passed", False)
        (out / "results.json").write_text(json.dumps(report, indent=2) + "\n")
        browser.close()
