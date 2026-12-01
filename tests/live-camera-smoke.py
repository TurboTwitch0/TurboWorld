"""Actual-provider webcam workflows; source metadata is not playback proof."""
import json
import os
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

base = os.environ.get('TURBOWORLD_TEST_URL', 'http://terminal.local:4174')
out = Path(os.environ.get('TURBOWORLD_TEST_OUTPUT', '/tmp/turboworld-live-camera-checks'))
out.mkdir(parents=True, exist_ok=True)
checks, errors = [], []

def passed(message):
    checks.append(message)
    print('PASS', message, flush=True)

with sync_playwright() as p:
    browser = p.chromium.launch(
        executable_path='/usr/bin/chromium', headless=True,
        proxy=({'server': os.environ['HTTPS_PROXY'], 'bypass': 'localhost,127.0.0.1,terminal.local'} if os.environ.get('HTTPS_PROXY') else None),
        args=['--no-sandbox', '--enable-unsafe-swiftshader', '--host-resolver-rules=MAP terminal.local 127.0.0.1'])
    page = browser.new_page(viewport={'width': 1440, 'height': 1000})
    page.on('pageerror', lambda error: errors.append(str(error)))
    # Reproduce the actual compatibility condition that disabled every feed.
    page.add_init_script('delete AbortSignal.any; delete AbortSignal.timeout;')
    page.goto(base, wait_until='domcontentloaded', timeout=60000)
    expect(page.locator('.source-button')).to_contain_text('8 feeds connected', timeout=60000)
    passed('Actual eight public feeds connect without AbortSignal.any or timeout')
    expect(page.locator('.catalog-summary')).to_have_attribute('data-continuous-cameras', '17')
    expect(page.get_by_role('combobox', name='Camera type', exact=True)).to_have_value('live')
    expect(page.locator('.activity-item')).to_have_count(17)
    page.wait_for_function("document.querySelector('.world-map')?.dataset.catalogLoaded==='true'", timeout=30000)
    page.screenshot(path=str(out / 'global-live-world.png'), full_page=True)
    passed('Global view defaults to 17 continuous sources, separate from clips and reference tiles')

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

    page.locator('.activity-item').filter(has_text='Sydney · Harbour').click()
    yt = page.locator('.observation-card .tw-youtube-player')
    expect(yt.locator('iframe')).to_have_attribute('src', __import__('re').compile(r'https://www\.youtube-nocookie\.com/embed/'))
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
    page.get_by_role('button', name='Live webcams', exact=False).first.click()
    page.get_by_role('group', name='Camera feed types').get_by_role('button', name='Clips', exact=True).click()
    expect(page.locator('.activity-item').first).to_contain_text('RECENT CLIP')
    page.get_by_role('group', name='Camera feed types').get_by_role('button', name='Live', exact=True).click()
    expect(page.locator('.activity-item')).to_have_count(17)
    passed('Live and recent-clip filters switch independently without losing global sources')

    mobile = browser.new_page(viewport={'width': 390, 'height': 844})
    mobile.on('pageerror', lambda error: errors.append(str(error)))
    mobile.goto(base, wait_until='domcontentloaded')
    mobile.wait_for_timeout(5000)
    assert not mobile.evaluate('document.documentElement.scrollWidth>innerWidth')
    assert not mobile.locator('.live-catalog-summary').is_visible()
    mobile.screenshot(path=str(out / 'mobile-live-world.png'), full_page=True)
    mobile.get_by_role('button', name='Live webcams', exact=False).first.click()
    expect(mobile.locator('.pulse-sidebar')).to_be_visible()
    expect(mobile.locator('.activity-item')).to_have_count(17)
    passed('Mobile global view has no overflow or duplicate HUD obstruction and opens the live directory')
    assert not errors, errors
    passed('No browser runtime errors')
    report = {'base': base, 'checks': checks, 'legacyAbortSignalMethodsRemoved': True,
              'hlsPlayback': {'before': before, 'after': after},
              'youtubeRuntime': {'status': yt_status, 'liveConfirmed': live_confirmed},
              'pageErrors': errors, 'passed': True}
    (out / 'results.json').write_text(json.dumps(report, indent=2) + '\n')
    browser.close()
