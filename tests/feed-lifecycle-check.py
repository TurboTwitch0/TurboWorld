"""Controlled feed lifecycle test: no aircraft provider requests are made.

The browser's /api/ fetch is replaced with a labelled fixture that never
leaves the page. Sources are synthesized for the test only and are not real
traffic. This checks:

- a slow prior-region reply that arrives after a newer region selection;
- a failed manual refresh that keeps same-region last-known reports;
- pause and resume of automatic updates;
- a hidden tab and resume after reports age past 15 seconds;
- reduced motion with and without an estimate;
- stationary reports that still show a connected feed.

Real provider checks stay in visibility-polling-check, feed-compatibility-check,
startup-recovery-check and graphics-recovery-check.
"""
import json
import os
import time

from playwright.sync_api import sync_playwright

from browser_helpers import BASE, OUTPUT, by_button, launch, new_page
from feed_lifecycle_fixture import PLANE, expected_destination, init_script, iso

out = OUTPUT / "feed-lifecycle-chromium"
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
      const map = document.querySelector('.world-map');
      if (!map) return null;
      const d = map.dataset;
      const panel = document.querySelector('.live-flight-panel');
      const region = panel?.querySelector('select[aria-label="Live flight region"]');
      const card = document.querySelector('.flight-detail');
      return {
        tracked: Number(d.trackedAircraft), estimated: Number(d.estimatedAircraft),
        stale: Number(d.staleAircraft), reduced: d.reducedMotion === 'true',
        motion: JSON.parse(d.motionSample || 'null'),
        rendered: JSON.parse(d.renderedMotionSample || 'null'),
        rows: [...document.querySelectorAll('.activity-list .activity-item h3')].map(x => x.textContent.trim()),
        panel: panel?.innerText.replace(/\\s+/g, ' ').trim() || '',
        panelFresh: panel?.dataset.freshAircraft,
        region: region ? region.value : null,
        banner: document.querySelector('.source-state-banner')?.innerText.replace(/\\s+/g, ' ').trim() || null,
        source: document.querySelector('.source-button')?.textContent?.trim() || null,
        cardHealth: card?.querySelector('.flight-report-health')?.innerText.replace(/\\s+/g, ' ').trim() || null,
        cardTime: card?.querySelector('.flight-report-health time')?.getAttribute('datetime') || null,
        cardText: card?.innerText || '',
        cardMetrics: card?.querySelector('.flight-metrics')?.innerText.replace(/\\s+/g, ' ').trim() || null,
        log: window.feedCtl.log.map(e => ({ id: e.id, lat: e.lat, lon: e.lon, at: e.at,
          snapshotAt: e.snapshotAt ?? null, releasedAt: e.releasedAt ?? null })),
        aborted: [...window.feedCtl.aborted],
      };
    }""")


def wait_sample(page, predicate, timeout=25000, label="condition"):
    deadline = time.monotonic() + timeout / 1000
    last = None
    while time.monotonic() < deadline:
        last = sample(page)
        try:
            if last is not None and predicate(last):
                return last
        except (KeyError, TypeError):
            pass
        page.wait_for_timeout(150)
    raise AssertionError(f"Timed out waiting for {label}. Last sample: {json.dumps(last)[:1400]}")


def open_page(browser, config=None):
    page = new_page(browser, 1280, 860, "atlas", errors)
    page.set_default_timeout(20000)
    page.on("request", lambda r: report["networkApiRequests"].append(r.url)
            if "/api/" in r.url or "turboworld.vercel.app" in r.url else None)
    page.add_init_script(init_script(config))
    return page


def enter_flights(page):
    page.goto(BASE, wait_until="domcontentloaded", timeout=60000)
    page.locator(".activity-tabs").get_by_role("button", name="Aircraft", exact=True).click()
    page.wait_for_selector(".live-flight-panel", timeout=20000)


def enter_london(page, pin=False):
    enter_flights(page)
    if pin:
        page.evaluate("() => { window.feedCtl.pinLondon = true; }")
    page.get_by_role("combobox", name="Live flight region", exact=True).select_option("london")


def estimated_at_london(page, timeout=25000):
    return wait_sample(page, lambda s: s["motion"] and s["motion"]["id"] == "b201" and
                       s["motion"]["mode"] == "estimated" and abs(s["motion"]["sourceLat"] - 51.54) < 0.001 and
                       abs(s["motion"]["sourceLon"] + 0.10) < 0.001 and s["tracked"] == 2,
                       timeout, "London estimate b201 on the map")


def check_network_isolated():
    assert not report["networkApiRequests"], report["networkApiRequests"]


with sync_playwright() as pw:
    browser = launch(pw, engine)
    try:
        # ---------- A. Slow prior region answers after a newer selection ----------
        # A second scheduled poll may occur while the software map paints.
        # Keep London on its first report until the slow New York reply.
        page = open_page(browser, {"slowNY": True, "pinLondon": True})
        enter_flights(page)
        wait_sample(page, lambda s: len(s["log"]) >= 1 and s["log"][0]["lat"] == 40.7, 10000, "held New York request")
        held = sample(page)
        assert held["panel"].startswith("Connecting") or "Connecting" in held["panel"], held["panel"]
        page.get_by_role("combobox", name="Live flight region", exact=True).select_option("london")
        live = wait_sample(page, lambda s: s["rows"] == ["CTL201", "CTL202"] and
                           s["motion"] and s["motion"]["id"] == "b201" and
                           abs(s["motion"]["lat"] - 51.54) < 0.2 and abs(s["motion"]["lon"] + 0.10) < 0.2 and
                           len(s["log"]) >= 2, 25000, "London rows and map sample")
        london_request, london_served = live["log"][1], live["log"][1]["snapshotAt"]
        assert london_request["lat"] == 51.5 and london_served, live["log"]
        page.evaluate("() => window.feedCtl.releaseNY()")
        page.wait_for_timeout(1300)
        late = sample(page)
        assert late["log"][0]["releasedAt"] is not None and late["log"][0]["releasedAt"] > london_request["at"], late["log"]
        assert 1 in late["aborted"], late["aborted"]
        assert late["log"][0]["snapshotAt"] > london_served
        assert late["log"][1]["snapshotAt"] == london_served
        assert late["tracked"] == 2 and late["rows"] == ["CTL201", "CTL202"], late
        assert late["region"] == "london" and "London" in late["panel"], late["panel"]
        assert late["motion"]["id"] == "b201" and abs(late["motion"]["lat"] - 51.54) < 0.2, late["motion"]
        assert late["motion"]["sourceTime"] == london_served - 1000, (late["motion"]["sourceTime"], london_served)
        assert abs(late["motion"]["sourceLat"] - 51.54) < 0.001 and abs(late["motion"]["sourceLon"] + 0.10) < 0.001
        assert not late["banner"], late["banner"]
        report["cases"]["slowPriorRegion"] = {"heldRequest": held["log"], "live": live, "afterLateReply": late}
        page.screenshot(path=out / "slow-prior-region.png", scale="css")
        note("A slow New York reply that arrives after London was selected is aborted and ignored. London reports, source time and region stay in place")
        page.close()

        # ---------- B. Failed refresh retains same-region last known data ----------
        page = open_page(browser)
        # Selecting the row can span another legitimate eight-second poll.
        # Hold the publisher timestamp until the controlled outage ends so
        # the map, card and failed refresh refer to one specific report.
        enter_london(page, pin=True)
        live = estimated_at_london(page)
        served = live["log"][-1]["snapshotAt"]
        assert live["motion"]["sourceTime"] == served - 1000, (live["motion"]["sourceTime"], served)
        page.locator(".activity-list .activity-item").filter(has_text="CTL201").click()
        page.wait_for_function("() => document.querySelector('.world-map')?.dataset.motionSample && "
                               "JSON.parse(document.querySelector('.world-map').dataset.motionSample).id === 'b201'", timeout=15000)
        card_live = sample(page)
        original_card_time = card_live["cardTime"]
        assert original_card_time == iso(served - 1000), (original_card_time, iso(served - 1000))
        assert "Recent report" in card_live["cardHealth"] and "Motion estimated" in card_live["cardText"]
        page.evaluate("() => { window.feedCtl.outage = true; }")
        by_button(page, "Refresh flight source").click()
        failed = wait_sample(page, lambda s: "Last known" in s["panel"] and s["motion"] and
                             s["motion"]["mode"] == "stale" and "Last known" in (s["cardHealth"] or ""),
                             15000, "failed refresh last-known state")
        assert failed["rows"] == ["CTL201", "CTL202"], failed["rows"]
        assert failed["tracked"] == 2 and failed["estimated"] == 0 and failed["stale"] >= 1
        assert failed["region"] == "london" and "London" in failed["panel"]
        assert failed["motion"]["sourceTime"] == served - 1000, (failed["motion"]["sourceTime"], served)
        assert failed["motion"]["lat"] == failed["motion"]["sourceLat"] and failed["motion"]["lon"] == failed["motion"]["sourceLon"]
        assert failed["cardTime"] == original_card_time, (failed["cardTime"], original_card_time)
        assert "Refresh failed" in failed["cardHealth"] or "Refresh failed" in failed["cardText"], failed["cardHealth"]
        assert "Motion estimated" not in failed["cardText"], failed["cardText"]
        assert "Controlled refresh failure" in (failed["banner"] or ""), failed["banner"]
        attempted = failed["log"][-1]
        assert attempted["snapshotAt"] is None and attempted["id"] > live["log"][-1]["id"], failed["log"]
        report["cases"]["failedRefresh"] = {"live": live, "failed": failed, "originalCardTime": original_card_time}
        page.screenshot(path=out / "failed-refresh.png", scale="css")
        page.evaluate("() => { window.feedCtl.pinLondon = false; window.feedCtl.outage = false; }")
        by_button(page, "Refresh flight source").click()
        restored = wait_sample(page, lambda s: "live ads-b" in s["panel"].lower() and s["motion"] and
                               s["motion"]["mode"] == "estimated" and s["motion"]["sourceTime"] != served - 1000 and
                               "Recent report" in (s["cardHealth"] or ""), 15000, "refresh recovery")
        new_served = restored["log"][-1]["snapshotAt"]
        assert restored["motion"]["sourceTime"] == new_served - 1000, (restored["motion"]["sourceTime"], new_served)
        assert restored["cardTime"] == iso(new_served - 1000), (restored["cardTime"], iso(new_served - 1000))
        assert restored["cardTime"] != original_card_time
        assert "live ads-b" in restored["panel"].lower(), restored["panel"]
        assert restored["rows"] == ["CTL201", "CTL202"] and restored["region"] == "london"
        assert not restored["banner"], restored["banner"]
        report["cases"]["failedRefresh"]["restored"] = restored
        note("A failed refresh keeps London last-known reports at their original source time and region with motion held. A later refresh restores estimates from the new source time")
        page.close()

        # ---------- C. Pause and resume ----------
        page = open_page(browser)
        enter_london(page)
        live = estimated_at_london(page)
        before_count = len(live["log"])
        source_time = live["motion"]["sourceTime"]
        by_button(page, "Layers").click()
        check = page.get_by_role("checkbox", name="Automatic feed updates", exact=True)
        check.uncheck()
        by_button(page, "Close layers").click()
        paused = wait_sample(page, lambda s: "Paused" in s["panel"] and s["motion"]["mode"] == "stale" and
                             s["motion"]["lat"] == s["motion"]["sourceLat"] and s["motion"]["lon"] == s["motion"]["sourceLon"] and
                             s["estimated"] == 0, 10000, "paused held state")
        page.wait_for_timeout(9000)
        paused_late = sample(page)
        assert len(paused_late["log"]) == before_count, (before_count, paused_late["log"])
        assert paused_late["motion"]["mode"] == "stale" and paused_late["motion"]["lat"] == paused_late["motion"]["sourceLat"]
        assert len(paused_late["rows"]) == 2 and paused_late["rows"] == ["CTL201", "CTL202"]
        assert paused_late["tracked"] == 2 and paused_late["estimated"] == 0
        assert paused_late["panel"].startswith("Paused") or "Paused" in paused_late["panel"], paused_late["panel"]
        assert paused_late["source"] and "Paused" in paused_late["source"], paused_late["source"]
        report["cases"]["pauseResume"] = {"live": live, "paused": paused, "pausedAfter9s": paused_late}
        page.screenshot(path=out / "paused.png", scale="css")
        by_button(page, "Layers").click()
        check.check()
        by_button(page, "Close layers").click()
        resumed = wait_sample(page, lambda s: len(s["log"]) > before_count and "live ads-b" in s["panel"].lower() and
                              s["motion"]["mode"] == "estimated" and s["motion"]["sourceTime"] != source_time and
                              s["motion"]["ageMs"] is not None and s["motion"]["ageMs"] < 8000, 15000, "resume estimate")
        first_resume = resumed["log"][before_count]
        assert first_resume["lat"] == 51.5 and resumed["motion"]["sourceTime"] == first_resume["snapshotAt"] - 1000
        assert resumed["rows"] == ["CTL201", "CTL202"] and resumed["tracked"] == 2 and resumed["estimated"] >= 1
        report["cases"]["pauseResume"]["resumed"] = resumed
        note("Pausing stops polls for 9 seconds and holds both aircraft at their source points. Resuming fetches London at once and estimates restart from the new source time")
        page.close()

        # ---------- D. Hidden tab and 15-second estimate bound ----------
        page = open_page(browser)
        enter_london(page, pin=True)
        live = estimated_at_london(page)
        pinned = live["log"][-1]["snapshotAt"]
        assert live["motion"]["sourceTime"] == pinned - 1000
        before_count = len(live["log"])
        report["cases"]["hiddenTab"] = {"live": live, "pinnedSnapshot": pinned}
        page.evaluate("() => window.feedCtl.change(true)")
        page.wait_for_timeout(600)
        hidden_one = sample(page)
        page.wait_for_timeout(1200)
        hidden_two = sample(page)
        assert len(hidden_one["log"]) == before_count == len(hidden_two["log"]), (before_count, hidden_one["log"], hidden_two["log"])
        assert hidden_one["motion"]["lat"] == hidden_two["motion"]["lat"], (hidden_one["motion"], hidden_two["motion"])
        remaining = (pinned - 1000 + 16200 - time.time() * 1000) / 1000
        if remaining > 0:
            page.wait_for_timeout(int(remaining * 1000))
        still_hidden = sample(page)
        assert len(still_hidden["log"]) == before_count, still_hidden["log"]
        page.evaluate("() => window.feedCtl.change(false)")
        stale = wait_sample(page, lambda s: len(s["log"]) > before_count and s["motion"] and
                            s["motion"]["mode"] == "stale" and s["motion"]["id"] == "b201" and s["estimated"] == 0,
                            15000, "stale estimate after hidden resume")
        estimated_plane = PLANE[stale["motion"]["id"]]
        exp_lat, exp_lon = expected_destination(
            stale["motion"]["sourceLat"], stale["motion"]["sourceLon"],
            estimated_plane["details"]["speed"], estimated_plane["details"]["track"], 13500)
        assert stale["motion"]["sourceTime"] == pinned - 1000, (stale["motion"]["sourceTime"], pinned)
        assert stale["motion"]["ageMs"] >= 15000, stale["motion"]["ageMs"]
        assert abs(stale["motion"]["lat"] - exp_lat) < 0.002 and abs(stale["motion"]["lon"] - exp_lon) < 0.002, (stale["motion"], exp_lat, exp_lon)
        moved = abs(stale["motion"]["lon"] - stale["motion"]["sourceLon"]) + abs(stale["motion"]["lat"] - stale["motion"]["sourceLat"])
        assert moved > 0.01, (stale["motion"], "horizon estimate should differ from the source point")
        painted = wait_sample(page, lambda s: s["rendered"] and s["rendered"]["id"] == "b201" and
                             s["rendered"]["mode"] == "stale" and
                             abs(s["rendered"]["lon"] - exp_lon) < 0.01 and abs(s["rendered"]["lat"] - exp_lat) < 0.01,
                             8000, "painted stale feature")
        frozen = painted
        page.wait_for_timeout(2400)
        frozen = sample(page)
        assert frozen["motion"]["mode"] == "stale" and frozen["estimated"] == 0
        assert frozen["motion"]["lat"] == stale["motion"]["lat"] and frozen["motion"]["lon"] == stale["motion"]["lon"], (frozen["motion"], stale["motion"])
        assert frozen["rows"] == ["CTL201", "CTL202"] and frozen["tracked"] == 2 and frozen["region"] == "london"
        assert frozen["rendered"] and frozen["rendered"]["mode"] == "stale" and frozen["rendered"]["id"] == "b201", frozen["rendered"]
        assert abs(frozen["rendered"]["lon"] - exp_lon) < 0.01 and abs(frozen["rendered"]["lat"] - exp_lat) < 0.01, frozen["rendered"]
        report["cases"]["hiddenTab"].update({"hidden": hidden_one, "duringHidden": still_hidden, "stale": stale, "frozen": frozen,
                                            "expectedFrozen": {"lat": exp_lat, "lon": exp_lon}})
        page.screenshot(path=out / "hidden-stale.png", scale="css")
        note("A hidden tab polls nothing. After reports age past 15 seconds the estimate freezes at the 15-second bound (13.5-second display clock) and stays tied to the original London source time")
        page.close()

        # ---------- E. Reduced motion ----------
        page = open_page(browser)
        enter_london(page, pin=True)
        live = estimated_at_london(page)
        pinned = live["log"][-1]["snapshotAt"]
        page.locator(".activity-list .activity-item").filter(has_text="CTL201").click()
        page.wait_for_function("() => JSON.parse(document.querySelector('.world-map')?.dataset.motionSample || 'null')?.id === 'b201'", timeout=15000)
        moving = sample(page)
        assert "Motion estimated" in moving["cardText"], moving["cardText"]
        page.emulate_media(reduced_motion="reduce")
        reduced = wait_sample(page, lambda s: s["reduced"] and s["motion"]["mode"] == "observed" and
                              s["motion"]["lat"] == s["motion"]["sourceLat"] and s["motion"]["lon"] == s["motion"]["sourceLon"] and
                              s["estimated"] == 0, 10000, "reduced motion observed point")
        assert "Motion estimated" not in reduced["cardText"], reduced["cardText"]
        assert "Recent report" in reduced["cardHealth"], reduced["cardHealth"]
        assert reduced["stale"] == 0, reduced
        remaining = (pinned - 1000 + 16200 - time.time() * 1000) / 1000
        if remaining > 0:
            page.wait_for_timeout(int(remaining * 1000))
        reduced_stale = wait_sample(page, lambda s: s["reduced"] and s["motion"]["mode"] == "stale" and
                                    s["motion"]["lat"] == s["motion"]["sourceLat"] and s["motion"]["lon"] == s["motion"]["sourceLon"] and
                                    s["estimated"] == 0, 12000, "reduced motion stale at source")
        assert reduced_stale["motion"]["ageMs"] >= 15000, reduced_stale["motion"]["ageMs"]
        assert "Motion estimated" not in reduced_stale["cardText"], reduced_stale["cardText"]
        assert "Between-report" not in reduced_stale["cardText"]
        assert reduced_stale["cardTime"] == iso(pinned - 1000), (reduced_stale["cardTime"], iso(pinned - 1000))
        report["cases"]["reducedMotion"] = {"moving": moving, "reduced": reduced, "reducedStale": reduced_stale}
        page.screenshot(path=out / "reduced-motion.png", scale="css")
        page.evaluate("() => { window.feedCtl.pinLondon = false; }")
        page.emulate_media(reduced_motion="no-preference")
        by_button(page, "Refresh flight source").click()
        restored = wait_sample(page, lambda s: not s["reduced"] and s["motion"]["mode"] == "estimated" and
                               s["motion"]["sourceTime"] != pinned - 1000 and "Motion estimated" in s["cardText"], 15000,
                               "estimate after leaving reduced motion")
        assert restored["motion"]["ageMs"] is not None and restored["motion"]["ageMs"] < 8000
        assert restored["motion"]["sourceTime"] == restored["log"][-1]["snapshotAt"] - 1000
        report["cases"]["reducedMotion"]["restored"] = restored
        note("Reduced motion shows the measured point with no estimate label, holds that point past 15 seconds, then resumes estimates from a new source time when the preference is cleared")
        page.close()

        # ---------- F. Stationary reports still show a connected feed ----------
        page = open_page(browser, {"groundMode": True})
        enter_flights(page)
        # The default Moving aircraft filter hides 0 kt on-ground reports. The
        # source panel must still show the connected feed before they are shown.
        hidden = wait_sample(page, lambda s: "Live ADS-B" in s["panel"] and s["panelFresh"] == "0" and
                              s["rows"] == [] and s["tracked"] == 0 and len(s["log"]) >= 1, 15000,
                              "connected stationary feed with moving filter")
        assert "Waiting for reports" not in hidden["panel"], hidden["panel"]
        assert hidden["source"] and "feeds connected" in hidden["source"], hidden["source"]
        by_button(page, "Layers").click()
        page.get_by_role("combobox", name="Aircraft filter", exact=True).select_option("all")
        by_button(page, "Close layers").click()
        stationary = wait_sample(page, lambda s: set(s["rows"]) == {"CTL301", "CTL302"} and
                                 s["motion"] and s["motion"]["id"] in ("c301", "c302") and s["tracked"] == 2,
                                 25000, "stationary reports")
        assert "Live ADS-B" in stationary["panel"], stationary["panel"]
        assert "Waiting for reports" not in stationary["panel"], stationary["panel"]
        assert stationary["panelFresh"] == "0", stationary["panelFresh"]
        assert stationary["estimated"] == 0 and stationary["motion"]["mode"] == "observed", stationary
        assert stationary["motion"]["lat"] == stationary["motion"]["sourceLat"] and stationary["motion"]["lon"] == stationary["motion"]["sourceLon"]
        assert stationary["source"] and "feeds connected" in stationary["source"], stationary["source"]
        rows = page.locator(".activity-list .activity-item")
        page.locator(".activity-list .activity-item").filter(has_text="CTL301").click()
        page.wait_for_function("() => JSON.parse(document.querySelector('.world-map')?.dataset.motionSample || 'null')?.id === 'c301'", timeout=15000)
        first = sample(page)
        assert "Recent report" in first["cardHealth"], first["cardHealth"]
        assert "Motion estimated" not in first["cardText"], first["cardText"]
        assert "On ground" in (first["cardMetrics"] or "") and "0 kt" in (first["cardMetrics"] or ""), first["cardMetrics"]
        assert first["motion"]["mode"] == "observed" and first["motion"]["lat"] == first["motion"]["sourceLat"]
        page.locator(".activity-list .activity-item").filter(has_text="CTL302").click()
        page.wait_for_function("() => JSON.parse(document.querySelector('.world-map')?.dataset.motionSample || 'null')?.id === 'c302'", timeout=15000)
        second = sample(page)
        assert "Recent report" in second["cardHealth"], second["cardHealth"]
        assert "Motion estimated" not in second["cardText"], second["cardText"]
        assert second["motion"]["mode"] == "observed" and second["motion"]["heading"] is None
        assert second["estimated"] == 0
        report["cases"]["stationaryFeed"] = {"hiddenByMovingFilter": hidden, "feed": stationary, "first": first, "second": second}
        page.screenshot(path=out / "stationary-connected.png", scale="css")
        note("Fresh 0 kt on-ground reports show Live ADS-B and a connected feed with zero moving aircraft, and invent no motion, heading or estimate label")
        page.close()

        check_network_isolated()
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
