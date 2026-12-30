"""Nature camera discovery, operator-only links and loading privacy.

The intercepted iframe never reports playback. This checks navigation and
status handling only. Confirm broadcaster availability separately.
"""
import json
import os
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright
from browser_helpers import BASE, OUTPUT, by_button, launch, new_page, tools, wait_for_globe, workspace_tab

engine = os.getenv("TW_ENGINE", "chromium")
out = OUTPUT / ("nature-" + engine)
out.mkdir(exist_ok=True, parents=True)
errors = []


def setup(browser, mode):
    phone = mode == "3d"
    page = new_page(browser, 390 if phone else 1280, 844 if phone else 860, mode, errors)
    page.set_default_timeout(45_000)
    attempted = []

    def serve(route):
        url = urlsplit(route.request.url)
        if url.hostname == "www.youtube-nocookie.com":
            attempted.append(url.path)
            return route.fulfill(content_type="text/html", body="<!doctype html><p>Test player</p>")
        if url.hostname and url.hostname.endswith(("youtube.com", "africam.com", "ytimg.com", "googlevideo.com")):
            attempted.append(url.hostname)
            return route.abort()
        if url.netloc == urlsplit(BASE).netloc and url.path.startswith("/api/"):
            return route.fulfill(json={"source": "Controlled camera test", "status": "unavailable", "items": []})
        return route.continue_()

    page.route("**/*", serve)
    return page, attempted


def directory(browser):
    page, attempted = setup(browser, "3d")
    listings = traffic_requests(page)
    try:
        page.goto(BASE, wait_until="domcontentloaded", timeout=60_000)
        wait_for_globe(page)
        scene = page.locator(".immersive-globe")
        before = json.loads(scene.get_attribute("data-view"))
        by_button(page, "Cameras").tap()
        panel = page.get_by_role("region", name="Cameras controls")
        rows = panel.locator(".cinema-camera-row-select")
        media = panel.get_by_label("3D camera type")
        expect(media).to_have_value("live")
        expect(rows.first).to_be_visible(timeout=35_000)
        media.select_option("youtube")
        expect(rows.filter(has_text="Hummingbird feeders").first).to_be_visible(timeout=35_000)
        media.select_option("nature")
        search = panel.get_by_role("searchbox", name="Find a camera")
        search.fill("Washburn")
        expect(rows.filter(has_text="Washburn")).to_have_count(2, timeout=35_000)
        search.fill("H429F")
        expect(rows).to_have_count(0)
        search.fill("Mindo")
        expect(rows).to_have_count(1)
        expect(rows.first).to_contain_text("Hummingbird feeders")
        page.screenshot(path=out / "nature-search.png", scale="css", timeout=60_000)
        search.fill("")
        assert not listings, listings
        notice = panel.locator(".cinema-traffic-status")
        media.select_option("clips")
        expect(notice).to_contain_text("London · unavailable", timeout=35_000)
        expect(notice).not_to_contain_text("California")
        assert listings == ["london"], listings
        media.select_option("streams")
        expect(notice).to_contain_text("California · unavailable", timeout=35_000)
        expect(notice).not_to_contain_text("London")
        assert listings == ["london", "california"], listings
        print("PASS camera filters request only the relevant traffic sources", listings)
        media.select_option("roads")
        search.fill("H429F")
        expect(rows).to_have_count(1)
        expect(rows.first).to_contain_text("Aberdeen Praya")
        search.fill("")
        assert not attempted, attempted
        by_button(panel, "Browse all").tap()
        expect(notice).to_contain_text("London · unavailable")
        expect(notice).to_contain_text("California · unavailable")
        media.select_option("youtube")
        expect(notice).to_have_count(0)
        panel.get_by_label("3D camera area").select_option("Ecuador")
        panel.get_by_role("searchbox", name="Find a camera").fill("Mindo")
        expect(rows).to_have_count(1, timeout=35_000)
        expect(rows.first).to_contain_text("Hummingbird feeders")
        bookmark = by_button(panel, "Save camera Mindo · Hummingbird feeders")
        bookmark.tap()
        expect(bookmark).to_have_attribute("aria-pressed", "true")
        after = json.loads(scene.get_attribute("data-view"))
        assert all(abs(after[key] - before[key]) < .001 for key in ("lat", "lon", "height"))
        assert not attempted, attempted
        page.screenshot(path=out / "directory.png", scale="css", timeout=60_000)
        rows.first.tap()
        player = page.locator('.tw-youtube-player[data-camera-id="nature-sachatamia"]')
        expect(player.locator("iframe")).to_be_visible(timeout=40_000)
        expect(player.frame_locator("iframe").get_by_text("Test player")).to_be_visible(timeout=25_000)
        assert attempted == ["/embed/c3KfiiBTIvA"], attempted
        expect(player).to_have_attribute("data-live-confirmed", "false")
        expect(player.get_by_role("status")).not_to_have_text("Live YouTube")
        expect(player.get_by_role("link", name="Hummingbird Spot · Open YouTube")).to_have_attribute(
            "href", "https://www.youtube.com/watch?v=c3KfiiBTIvA")
        by_button(page, "Share camera").tap()
        assert page.get_by_label("Camera link", exact=True).input_value() == BASE + "/?camera=nature-sachatamia"
        assert not errors, errors
        print("PASS filter, bookmark, stationary view, approved privacy player only on selection and stable link")
    finally:
        page.close()


def traffic_requests(page):
    listings = []

    def observe(request):
        query = parse_qs(urlsplit(request.url).query)
        if query.get("kind") == ["cameras"]:
            listings.append(query.get("region", [""])[0])

    page.on("request", observe)
    return listings


def shared(browser):
    page, attempted = setup(browser, "3d")
    listings = traffic_requests(page)
    try:
        # The missing local link must not wake any road service. An absent
        # traffic result has exactly one operator to consult.
        for camera, expected in [("nature-unlisted", []), ("caltrans-3-209", ["california"])]:
            page.goto(BASE + "/?camera=" + camera, wait_until="domcontentloaded", timeout=60_000)
            panel = page.get_by_role("region", name="Cameras controls")
            expect(panel).to_contain_text("This shared camera isn’t in the available listings", timeout=65_000)
            expect(panel.locator(".cinema-camera-row-select").first).to_be_visible(timeout=35_000)
            assert listings == expected, listings
            assert not attempted and not errors, (attempted, errors)
        print("PASS missing shared links request only their own operator and return to the directory")
    finally:
        page.close()


def legacy(browser):
    page, attempted = setup(browser, "3d")
    listings = traffic_requests(page)
    try:
        page.goto(BASE + "/?camera=live-naledi-dam", wait_until="domcontentloaded", timeout=60_000)
        panel = page.get_by_role("complementary", name="Geolocated camera", exact=True)
        expect(panel).to_contain_text("Naledi Dam", timeout=65_000)
        expect(panel.get_by_role("link", name="View source")).to_have_attribute(
            "href", "https://africam.com/our-locations/", timeout=45_000)
        expect(panel.locator("iframe,video")).to_have_count(0)
        expect(panel.locator(".tw-camera-playback-heading")).to_contain_text("LINK")
        expect(panel).not_to_contain_text("Provider frame time")
        page.screenshot(path=out / "operator.png", scale="css", timeout=60_000)
        assert not attempted and not errors and not listings, (attempted, errors, listings)
        print("PASS legacy link opens the same camera with operator directory access, no embed")
    finally:
        page.close()


def wall(browser):
    page, attempted = setup(browser, "atlas")
    try:
        ids = ["live-ol-donyo-waterhole", "nature-sachatamia", "live-alma-sky", "nature-canopy-lodge"]
        page.goto(BASE, wait_until="domcontentloaded", timeout=60_000)
        page.evaluate("ids => localStorage.setItem('turboworld.wallIds',JSON.stringify(ids))", ids)
        tools(page, "History, geofences & exports")
        dialog = page.get_by_role("dialog", name="TurboWorld extensions")
        expect(dialog).to_be_visible(timeout=35_000)
        workspace_tab(dialog, "Camera wall")
        tiles = dialog.locator(".tw-camera-tile")
        expect(tiles).to_have_count(4, timeout=60_000)
        expect(tiles.first).to_contain_text("Ol Donyo")
        expect(dialog).to_contain_text("1 external source")
        expect(tiles.first.locator(".tw-camera-playback-heading")).not_to_contain_text("IMAGE")
        expect(tiles.first.get_by_role("link", name="View source")).to_have_attribute(
            "href", "https://africam.com/our-locations/")
        expect(dialog.locator(".tw-youtube-start")).to_have_count(3, timeout=25_000)
        expect(dialog.locator("video,iframe")).to_have_count(0)
        assert not attempted, attempted
        page.screenshot(path=out / "wall.png", scale="css", timeout=60_000)
        by_button(dialog, "Choose cameras").first.click()
        chooser = dialog.get_by_role("region", name="Choose wall cameras")
        region = chooser.get_by_label("Region or subject")
        query = chooser.get_by_label("Find a camera")
        region.select_option("@nature")
        query.fill("Washburn")
        expect(chooser).to_contain_text("2 matching", timeout=35_000)
        region.select_option("@roads")
        expect(chooser).to_contain_text("0 matching")
        query.fill("H429F")
        expect(chooser).to_contain_text("1 matching")
        expect(chooser).to_contain_text("Aberdeen Praya")
        by_button(dialog, "Hide chooser").click()
        assert not attempted, attempted
        by_button(tiles.nth(2), "Play stream").click()
        expect(tiles.nth(2).locator("iframe")).to_have_count(1, timeout=20_000)
        expect(dialog.locator("iframe")).to_have_count(1)
        expect(tiles.nth(2).frame_locator("iframe").get_by_text("Test player")).to_be_visible(timeout=25_000)
        assert attempted == ["/embed/BVKRAzTSnB0"], attempted
        assert page.evaluate("JSON.parse(localStorage.getItem('turboworld.wallIds'))") == ids
        assert not errors, errors
        print("PASS mixed saved wall preserves IDs and opens only the requested source")
    finally:
        page.close()


with sync_playwright() as pw:
    browser = launch(pw, engine)
    try:
        directory(browser)
        legacy(browser)
        shared(browser)
        wall(browser)
    finally:
        browser.close()
