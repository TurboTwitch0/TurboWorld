"""Expanded production integration checks. These use actual upstream observations."""
import json
import re
from datetime import datetime, timezone
from playwright.sync_api import sync_playwright, expect
from browser_helpers import AtlasTiles, BASE, OUTPUT, assert_video_advances, by_button, launch, new_page, tools

out = OUTPUT / "atlas-expanded"
out.mkdir(exist_ok=True, parents=True)
checks, errors = [], []


def passed(message):
    checks.append(message)
    print("PASS", message, flush=True)


def map_capture(page, tiles, name):
    # A visible canvas can still be blank or halfway through changing basemaps.
    tiles.wait()
    assert not tiles.failures, tiles.failures[:3]
    page.screenshot(path=out / f"{name}.png")


def open_wlng(page):
    by_button(page.get_by_role("navigation", name="TurboWorld sections"), "Cameras").click()
    items = page.locator(".activity-item")
    expect(items.first).to_be_visible()
    items.filter(has_text="WLNG studio webcam").click()
    player = page.locator(".observation-card .tw-camera-player")
    expect(player).to_have_attribute("data-camera-id", "live-wlng-studio")
    assert_video_advances(player.locator("video"))
    expect(player.get_by_role("status").first).to_have_text("Live HLS",timeout=10000)
    return player


with sync_playwright() as p:
    browser = launch(p)
    page = new_page(browser, 1600, 1000, "atlas", errors)
    tiles = AtlasTiles(page)
    try:
        page.goto(BASE,wait_until="domcontentloaded",timeout=60000)
        expect(page.locator(".source-button")).to_contain_text("8 feeds connected",timeout=45000)
        expect(page.get_by_role("region",name="Analyst desk")).to_be_visible()
        tools(page, "Map layers & map style")
        page.get_by_label("Map style",exact=True).select_option("satellite")
        page.wait_for_function("JSON.parse(localStorage.getItem('turboworld.clearMapStyle'))==='satellite'")
        by_button(page,"Close layers").click()
        assert not page.evaluate("performance.getEntriesByType('resource').some(r => /assets\\/hls-.*js/.test(r.name))")
        map_capture(page, tiles, "atlas")
        passed("Eight real source connections, satellite map preference, pinned desk, no eager HLS")
        player = open_wlng(page)
        video = player.locator("video")
        await_frames = video.evaluate("v=>v.getVideoPlaybackQuality().totalVideoFrames")
        assert_video_advances(video,20)
        assert video.evaluate("v=>v.getVideoPlaybackQuality().totalVideoFrames") > await_frames
        page.screenshot(path=str(out/"traffic-video.png"))
        passed("Official WLNG studio webcam decodes advancing live HLS frames")
        page.get_by_role("button",name="Add to camera wall",exact=False).click()
        dialog = page.get_by_role("dialog", name="TurboWorld extensions")
        expect(dialog).to_be_visible()
        assert_video_advances(dialog.locator('[data-camera-id="live-wlng-studio"] video'))
        page.screenshot(path=str(out/"video-wall.png"))
        page.keyboard.press("Escape")
        expect(dialog).not_to_be_visible()
        expect(page.locator(".observation-card")).to_be_visible()
        passed("Selected source plays on the wall and remains selected after Escape")
        by_button(page,"Close observation").click()

        search = page.get_by_label("Search the world", exact=True)
        search.fill("DW English")
        page.locator(".search-results button").filter(has_text="DW English").first.click()
        video = page.locator(".observation-card video")
        assert_video_advances(video,20)
        first = video.evaluate("v=>[v.currentTime,v.getVideoPlaybackQuality().totalVideoFrames]")
        page.wait_for_timeout(3500)
        assert video.evaluate("v=>v.currentTime") > first[0]+1
        assert video.evaluate("v=>v.getVideoPlaybackQuality().totalVideoFrames") > first[1]
        expect(page.locator(".observation-card")).to_contain_text("Live HLS")
        page.screenshot(path=str(out/"live-broadcast.png"))
        passed("Official DW broadcast advances playback time and decoded frames")
        by_button(page,"Close observation").click()
        search.fill("United States")
        with page.expect_response(lambda r:"/api/country?code=USA" in r.url, timeout=25000) as response:
            page.locator(".search-results button").filter(has_text="United States of America").first.click()
        country = response.value.json()
        assert country["status"] == "available" and country["country"]["code"] == "USA"
        ids = {i["id"] for i in country["indicators"]}
        assert {"SP.POP.TOTL","NY.GDP.MKTP.CD"}.issubset(ids)
        assert all(isinstance(i["value"],(int,float)) and 2020 <= i["year"] <= datetime.now(timezone.utc).year
                   for i in country["indicators"])
        expect(page.locator(".observation-card")).to_contain_text("Washington")
        by_button(page,"Indicators").click()
        expect(page.locator(".indicator-list a")).to_have_count(len(country["indicators"]),timeout=10000)
        if country.get("warnings") or len(country["indicators"]) < 6:
            expect(page.locator(".country-partial-notice")).to_be_visible()
        map_capture(page, tiles, "country-indicators")
        passed("Real World Bank country overview, publication years, available indicators and partial warnings")
        by_button(page,"Close observation").click()
        tools(page,"Map layers & map style")
        radar = page.get_by_role("button",name="Weather radar",exact=False).filter(has=page.locator(".switch"))
        with page.expect_response(lambda r: r.url.startswith("https://tilecache.rainviewer.com/")
                                  and r.status == 200, timeout=45000):
            radar.click()
        expect(page.locator(".radar-timestamp")).to_contain_text("RADAR",timeout=20000)
        expect(page.locator(".radar-timestamp time")).to_have_attribute("datetime", re.compile(r"^\d{4}-"))
        by_button(page, "Close layers").click()
        map_capture(page, tiles, "radar")
        tools(page,"Map layers & map style")
        radar.click()
        expect(radar).to_have_attribute("aria-pressed","false")
        by_button(page,"Close layers").click()
        passed("Rain radar loads a timestamped frame and can be disabled")
        by_button(page,"Add panel").click()
        picker = page.get_by_role("dialog", name="Add analyst panel")
        picker.get_by_role("button",name=re.compile("^Markets")).click()
        page.wait_for_function("JSON.parse(localStorage.getItem('turboworld.desk')).some(p=>p.kind==='quotes')")
        passed("Markets panel added and persisted")
        by_button(page.get_by_role("navigation",name="TurboWorld sections"),"Flights").click()
        by_button(page,"Filters and sort").click()
        flight_filter = page.get_by_label("Filter activity aircraft",exact=True)
        flight_filter.select_option("military")
        expect(flight_filter).to_have_value("military")
        flight_filter.select_option("all")
        expect(flight_filter).to_have_value("all")
        passed("Both aircraft category filters are interactive")
        page.close()
        page = new_page(browser,390,844,"atlas",errors)
        tiles = AtlasTiles(page)
        page.goto(BASE,wait_until="domcontentloaded")
        expect(page.locator(".world-map canvas").first).to_be_visible()
        assert not page.evaluate("document.documentElement.scrollWidth>innerWidth")
        map_capture(page, tiles, "mobile-atlas")
        open_wlng(page)
        assert not page.evaluate("document.documentElement.scrollWidth>innerWidth")
        map_capture(page, tiles, "mobile-camera")
        passed("Mobile Atlas, camera directory and real live camera without overflow")
        assert not errors,errors
        passed("No browser runtime errors during expanded workflows")
    except Exception:
        page.screenshot(path=str(out/"failure.png"))
        (out/"failure.txt").write_text(page.locator("body").aria_snapshot())
        raise
    finally:
        (out/"results.json").write_text(json.dumps({"checks":checks,"errors":errors},indent=2))
        browser.close()
