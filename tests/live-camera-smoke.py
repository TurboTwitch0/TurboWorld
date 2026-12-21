"""Actual-provider webcam workflows; source metadata is not playback proof."""
import json
import os
import re
from pathlib import Path
from browser_helpers import CHROMIUM
from playwright.sync_api import sync_playwright, expect

base = os.environ.get('TURBOWORLD_TEST_URL', 'http://terminal.local:4174')
out = Path(os.environ.get('TURBOWORLD_TEST_OUTPUT', '/tmp/turboworld-live-camera-checks'))
out.mkdir(parents=True, exist_ok=True)
checks, errors = [], []
atlas_preference = 'if (window === window.top) localStorage.setItem("turboworld.viewMode", JSON.stringify("atlas"));'

def open_camera_directory(page):
    nav = page.get_by_role("navigation", name="TurboWorld sections", exact=True)
    nav.get_by_role("button", name="Cameras", exact=True).click()
    return nav

def camera_types(page):
    return page.get_by_role("group", name="Camera feed types")

def passed(message):
    checks.append(message)
    print('PASS', message, flush=True)

with sync_playwright() as p:
    browser = p.chromium.launch(
        executable_path=CHROMIUM, headless=True,
        proxy=({'server': os.environ['HTTPS_PROXY'], 'bypass': 'localhost,127.0.0.1,terminal.local'} if os.environ.get('HTTPS_PROXY') else None),
        args=['--no-sandbox', '--enable-unsafe-swiftshader', '--host-resolver-rules=MAP terminal.local 127.0.0.1'])
    page = browser.new_page(viewport={'width': 1440, 'height': 1000})
    page.on('pageerror', lambda error: errors.append(str(error)))
    # Reproduce the actual compatibility condition that disabled every feed.
    page.add_init_script(atlas_preference + " delete AbortSignal.any; delete AbortSignal.timeout;")
    page.goto(base, wait_until='domcontentloaded', timeout=60000)
    page.wait_for_function("Number(document.querySelector('.live-flight-panel')?.dataset.freshAircraft) > 0", timeout=60000)
    passed('Actual ADS-B positions arrive without AbortSignal.any or timeout')
    nav = open_camera_directory(page)
    expect(camera_types(page).get_by_role('button', name='Live', exact=True)).to_have_attribute('aria-pressed', 'true')
    live_count = int(page.locator('.catalog-summary').get_attribute('data-continuous-cameras'))
    assert live_count >= 10, live_count
    expect(page.locator('.activity-item')).to_have_count(live_count)
    nav.get_by_role('button', name='Tools', exact=False).click()
    page.get_by_role('navigation', name='All TurboWorld tools').get_by_role('button', name='Map layers & map style').click()
    places = page.get_by_role('button', name=re.compile(r'^Populated places'))
    places.click()
    page.wait_for_function("document.querySelector('.world-map')?.dataset.catalogLoaded==='true'", timeout=30000)
    places.click()
    page.get_by_role('button', name='Close layers', exact=True).click()
    page.screenshot(path=str(out / 'global-live-world.png'), full_page=True)
    passed(f'Atlas opens {live_count} continuous camera listings, with independent reference tiles')

    page.locator('.activity-item').filter(has_text='WLNG studio webcam').click()
    player = page.locator('.observation-card .tw-camera-player')
    expect(player).to_have_attribute('data-camera-id', 'live-wlng-studio')
    video = player.locator('video')
    page.wait_for_function("(()=>{const v=document.querySelector('.observation-card video');return v&&v.readyState>=3&&v.getVideoPlaybackQuality().totalVideoFrames>10})()", timeout=45000)
    before = video.evaluate('(v)=>({time:v.currentTime,frames:v.getVideoPlaybackQuality().totalVideoFrames})')
    page.wait_for_timeout(3500)
    after = video.evaluate('(v)=>({time:v.currentTime,frames:v.getVideoPlaybackQuality().totalVideoFrames})')
    assert after['time'] > before['time'] + 1 and after['frames'] > before['frames'], (before, after)
    expect(player.locator('[role=status]')).to_have_text('Live HLS')
    page.screenshot(path=str(out / 'actual-live-camera.png'), full_page=True)
    passed('Official WLNG indoor studio webcam decodes advancing continuous live HLS frames')
    page.get_by_role('button', name='Close observation', exact=True).click()

    camera_types(page).get_by_role('button', name='YouTube', exact=True).click()
    page.locator('.activity-item').filter(has_text='Sydney · Harbour').click()
    yt = page.locator('.observation-card .tw-youtube-player')
    expect(yt.locator('iframe')).to_have_attribute('src', re.compile(r'https://www\.youtube-nocookie\.com/embed/'))
    page.wait_for_timeout(22000)
    yt_status = yt.locator('[role=status]').inner_text()
    live_confirmed = yt.get_attribute('data-live-confirmed') == 'true'
    if live_confirmed:
        assert yt_status == 'Live YouTube'
        assert yt.get_attribute('data-youtube-state') == '1'
    else:
        assert yt_status != 'Live YouTube', yt_status
        expect(yt.get_by_role('link', name='Open YouTube', exact=False)).to_be_visible()
    page.screenshot(path=str(out / 'youtube-camera-status.png'), full_page=True)
    passed('YouTube webcam uses official embed and reports actual playback or an honest connection failure')
    page.get_by_role('button', name='Close observation', exact=True).click()
    open_camera_directory(page)
    camera_types(page).get_by_role('button', name='Clips', exact=True).click()
    expect(page.locator('.activity-item').first).to_contain_text('RECENT CLIP')
    camera_types(page).get_by_role('button', name='Live', exact=True).click()
    expect(page.locator('.activity-item')).to_have_count(live_count)
    passed('Live and recent-clip filters switch independently without losing global sources')

    mobile = browser.new_page(viewport={'width': 390, 'height': 844})
    mobile.on('pageerror', lambda error: errors.append(str(error)))
    mobile.add_init_script(atlas_preference)
    mobile.goto(base, wait_until='domcontentloaded')
    mobile.wait_for_timeout(5000)
    assert not mobile.evaluate('document.documentElement.scrollWidth>innerWidth')
    assert not mobile.locator('.live-catalog-summary').is_visible()
    mobile.screenshot(path=str(out / 'mobile-live-world.png'), full_page=True)
    open_camera_directory(mobile)
    expect(mobile.locator('.pulse-sidebar')).to_be_visible()
    expect(mobile.locator('.activity-item')).to_have_count(live_count)
    passed('Mobile global view has no overflow or duplicate HUD obstruction and opens the live directory')
    assert not errors, errors
    passed('No browser runtime errors')
    report = {'base': base, 'checks': checks, 'legacyAbortSignalMethodsRemoved': True,
              'liveCameraCount': live_count,
              'hlsPlayback': {'before': before, 'after': after},
              'youtubeRuntime': {'status': yt_status, 'liveConfirmed': live_confirmed},
              'pageErrors': errors, 'passed': True}
    (out / 'results.json').write_text(json.dumps(report, indent=2) + '\n')
    browser.close()
