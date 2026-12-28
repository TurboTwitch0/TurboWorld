"""Production assets. A player module outage must stay inside the wall."""
import json
import os
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from browser_helpers import BASE, OUTPUT, by_button, extension, launch, new_page, workspace_tab
from wall_helpers import youtube_ids

engine = os.getenv("TW_ENGINE", "chromium")
out = OUTPUT / ("wall-loading-" + engine)
out.mkdir(exist_ok=True, parents=True)
errors, requests, unexpected = [], [], []
draft = "Unsaved notes during an interrupted camera download"
ids = youtube_ids()


def inspect(request):
    path = urlsplit(request.url).path
    if "retry-trap" in request.url:
        unexpected.append(request.url)
    if path.startswith("/assets/") and path.endswith(".js"):
        requests.append(path.split("/")[-1])


def run():
    page.on("request", inspect)
    blocked = "**/assets/WallPlayers-*.js"
    page.route(blocked, lambda route: route.fulfill(status=503, body="Controlled player outage"))
    page.goto(BASE, wait_until="domcontentloaded")
    page.evaluate("ids => localStorage.setItem('turboworld.wallIds', JSON.stringify(ids))", ids)
    dialog = extension(page, "Observed history")
    expect(dialog.get_by_label("Search history")).to_be_visible()
    workspace_tab(dialog, "My workspace")
    note = dialog.get_by_label("Research notebook")
    note.fill(draft)
    assert not any(path.startswith(("WallPlayers-", "CameraPlayer-", "webmRecording-",
                                    "YouTubePlayer-", "hls-")) for path in requests), requests
    workspace_tab(dialog, "Camera wall")
    expect(dialog.get_by_text("Camera tools could not load.", exact=False)).to_be_visible(timeout=20000)
    expect(dialog.locator("iframe,video")).to_have_count(0)
    expect(page.locator(".workspace-recovery")).to_have_count(0)
    assert any(path.startswith("WallPlayers-") for path in requests), requests
    page.screenshot(path=out/"wall-outage.png", scale="css")

    workspace_tab(dialog, "Import & export")
    with page.expect_download() as download:
        by_button(dialog, "Download backup").click()
    saved = json.loads(download.value.path().read_text())["data"]
    assert saved["note"] == draft and saved["wallIds"] == ids
    workspace_tab(dialog, "My workspace")
    expect(note).to_have_value(draft)
    by_button(dialog, "Save notebook").click()
    assert page.evaluate("localStorage.getItem('turboworld.note')") == draft
    by_button(dialog, "Close extensions").click()
    print("PASS player outage leaves the notebook, history and backup available", flush=True)

    page.unroute(blocked)
    page.reload(wait_until="domcontentloaded")
    # Even damaged session state may never turn a retry into an arbitrary fetch.
    page.evaluate("""() => {
        const key = 'turboworld.interruptedPlayers';
        const files = JSON.parse(sessionStorage.getItem(key) || '[]');
        files.push('/api/retry-trap', '/assets/WallPlayers-../retry-trap.js',
                   'https://retry-trap.invalid/assets/CameraPlayer-12345678.js', null);
        sessionStorage.setItem(key, JSON.stringify(files));
    }""")
    dialog = extension(page, "Camera wall")
    expect(dialog.locator(".tw-youtube-player")).to_have_count(16, timeout=20000)
    expect(dialog.locator("iframe")).to_have_count(0)
    assert not any(path.startswith("hls-") for path in requests), requests
    assert page.evaluate("JSON.parse(localStorage.getItem('turboworld.wallIds'))") == ids
    assert not unexpected, unexpected
    assert not page.evaluate("""() => JSON.parse(sessionStorage.getItem('turboworld.interruptedPlayers') ||
        '[]').some(value => typeof value === 'string' && /^\\/assets\\/WallPlayers-[\\w-]{8,32}\\.js$/.test(value))""")
    assert not errors, errors
    print("PASS all saved tiles return without starting any YouTube embeds or HLS engine")


with sync_playwright() as pw:
    browser = launch(pw, engine)
    page = new_page(browser, 390, 844, "atlas", errors)
    try:
        run()
    except Exception:
        page.screenshot(path=out/"failure.png", scale="css")
        raise
    finally:
        (out/"result.json").write_text(json.dumps({"requests":requests, "errors":errors},indent=2))
        browser.close()
