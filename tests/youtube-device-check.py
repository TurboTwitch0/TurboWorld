"""Check individual provider diagnostics with controlled iframe messages, without any media."""
import json
import os
import re
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from browser_helpers import BASE, OUTPUT, by_button, launch, new_page

engine = os.getenv("TW_ENGINE", "chromium")
out = OUTPUT / ("yt-device-" + engine)
out.mkdir(exist_ok=True, parents=True)
errors, frames = [], []
origin = "https://www.youtube-nocookie.com"


def check(page):
    def embed(route):
        frames.append(urlsplit(route.request.url).path)
        route.fulfill(content_type="text/html", body="<p>Controlled player events</p>")

    page.route(origin + "/embed/**", embed)
    page.add_init_script("""if(window===window.top) {
      localStorage.setItem('turboworld.wallIds', '["live-wlng-studio"]');
      localStorage.setItem('turboworld.notebook', '"Personal notes"');
    }""")
    page.goto(BASE + "/?check=device", wait_until="domcontentloaded")
    menu = page.locator(".device-network")
    menu.locator("summary").tap()
    expect(menu.locator("option")).to_have_count(16)
    assert not frames
    player = menu.locator(".tw-youtube-player")
    display = menu.locator(".device-network-summary p")
    results = page.get_by_label("Device check results")
    for i in range(16):
        if i:
            advance = by_button(menu, "Next unchecked")
            advance.scroll_into_view_if_needed()
            expect(advance).to_be_in_viewport(ratio=0.99)
            advance.tap()
            expect(player.locator("iframe")).to_have_count(0)
        expect(player.locator(".tw-youtube-start")).to_be_visible()
        assert len(frames) == i
        player.locator(".tw-youtube-start").tap()
        expect(page.locator("iframe")).to_have_count(1)
        iframe = player.locator("iframe")
        iframe.scroll_into_view_if_needed()
        target = iframe.element_handle().content_frame()
        target.wait_for_url(origin + "/embed/**")

        def emit(data):
            target.evaluate("d=>parent.postMessage(JSON.stringify(d),'*')", data)

        emit({"event": "onReady"})
        emit({"event": "infoDelivery", "info": {"currentTime": 10, "playerState": 1,
              "videoData": {"isLive": True, "author": "private-test-string"}}})
        expect(player.locator("[role=status]")).to_have_text("Connecting to YouTube")
        expect(display).to_contain_text(f"{i} of 16 checked")
        if i == 0:
            emit({"event": "onError", "info": 150})
        elif i == 1:
            emit({"event": "onStateChange", "info": 0})
        else:
            emit({"event": "infoDelivery", "info": {"currentTime": 10.4, "videoData": {"isLive": i > 2}}})
        expect(display).to_contain_text(f"{i+1} of 16 checked")
        if i in (0, 2, 15):
            for width, height in [(320, 568), (390, 844), (844, 390)]:
                page.set_viewport_size(dict(width=width, height=height))
                expect(iframe).to_be_visible()
                box = iframe.bounding_box()
                assert min(box["height"], box["width"]) >= 200
                assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")
                assert menu.locator("button:visible").evaluate_all(
                    "buttons => buttons.every(b=>b.getBoundingClientRect().height>=43)")
            page.set_viewport_size(dict(width=390, height=844))
            iframe.scroll_into_view_if_needed()
            page.screenshot(path=out / f"controlled-{i}.png", scale="css")

    assert len(frames) == len(set(frames)) == 16
    expect(display).to_have_text("16 of 16 checked · 14 advanced · 2 unavailable")
    expect(by_button(menu, "Next unchecked")).to_have_count(0)
    review = by_button(menu, "Review results")
    review.scroll_into_view_if_needed()
    expect(review).to_be_in_viewport(ratio=0.99)
    review.tap()
    expect(results).to_be_visible()
    expect(results).to_be_in_viewport()
    text = results.input_value()
    data = json.loads(text)
    report = data["youtube"]
    rows = report["results"]
    assert len(rows) == len({r["camera"] for r in rows}) == 16
    assert rows[0]["issue"] == 150 and rows[1]["issue"] == "ended"
    assert rows[2]["result"] == "video reported"
    assert all(r["result"] == "live reported" for r in rows[3:])
    assert "unverified" in report["method"] and data["checks"] == []
    assert not re.search("https?://|private-test-string|Personal notes", text)
    menu.locator("summary").tap()
    expect(page.locator("iframe")).to_have_count(0)
    menu.locator("summary").tap()
    by_button(menu, "Clear checks").tap()
    expect(results).to_have_count(0)
    assert page.evaluate("JSON.parse(localStorage.getItem('turboworld.wallIds'))") == ["live-wlng-studio"]
    assert len(frames) == 16 and not errors
    print("PASS", engine, "16 manually started fixtures, one frame at a time, private report, no media tested")


with sync_playwright() as pw:
    browser = launch(pw, engine)
    page = new_page(browser, 390, 844, errors=errors)
    try:
        check(page)
    except Exception:
        page.screenshot(path=out/"failure.png", full_page=True)
        raise
    finally:
        browser.close()
