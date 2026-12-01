"""Real WebKit feed and rendered-motion check, using only public app controls.

Install Playwright WebKit and its documented OS libraries first. An optional
TURBOWORLD_WEBKIT_EXECUTABLE can select a user-level runtime wrapper when the
managed machine does not permit system package installation.
"""
import json
import math
import os
import re
import time
from pathlib import Path
from urllib.parse import parse_qs, urlparse
from playwright.sync_api import sync_playwright

base = os.environ.get('TURBOWORLD_TEST_URL', 'http://127.0.0.1:4173')
out = Path(os.environ.get('TURBOWORLD_TEST_OUTPUT', '/tmp/turboworld-safari-flight'))
out.mkdir(parents=True, exist_ok=True)
if urlparse(base).scheme not in ['http', 'https'] or urlparse(base).username or urlparse(base).password:
    raise ValueError('Use a public HTTP(S) application URL without credentials.')

with sync_playwright() as p:
    launch = {'headless': True}
    if os.environ.get('TURBOWORLD_WEBKIT_EXECUTABLE'):
        launch['executable_path'] = os.environ['TURBOWORLD_WEBKIT_EXECUTABLE']
    if os.environ.get('HTTPS_PROXY'):
        launch['proxy'] = {'server': os.environ['HTTPS_PROXY'], 'bypass': 'localhost,127.0.0.1,terminal.local'}
    browser = p.webkit.launch(**launch)
    page = browser.new_page(viewport={'width': 1440, 'height': 1000})
    errors, requests, responses, flight_rows, samples = [], [], [], [], []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('request', lambda request: requests.append({'path': urlparse(request.url).path, 'query': urlparse(request.url).query}) if '/api/' in request.url else None)

    def received(response):
        parsed = urlparse(response.url)
        if parsed.path not in ['/api/feed', '/api/markets']:
            return
        try:
            data = response.json()
        except Exception:
            responses.append({'path': parsed.path, 'http': response.status, 'json': False})
            return
        row = {'path': parsed.path, 'query': parsed.query, 'http': response.status,
               'status': data.get('status'), 'items': len(data.get('items', [])),
               'source': data.get('source'), 'updatedAt': data.get('updatedAt')}
        responses.append(row)
        if parse_qs(parsed.query).get('kind') == ['flights'] and data.get('status') == 'live':
            flight_rows.append({**row, 'points': {item['id']: (item.get('lon'), item.get('lat'), item.get('time')) for item in data.get('items', [])}})

    page.on('response', received)
    page.add_init_script('localStorage.setItem("turboworld.viewMode", JSON.stringify("atlas"))')
    page.goto(base, wait_until='domcontentloaded', timeout=60000)
    page.wait_for_function("Number(document.querySelector('.world-map')?.dataset.trackedAircraft)>0", timeout=60000)
    live = page.get_by_role('button', name=re.compile(r'^Live flights'))
    if live.count():
        live.first.click()
    auto_scan = page.get_by_role('checkbox', name='Auto-scan aircraft as I explore')
    if auto_scan.count() and auto_scan.is_visible():
        auto_scan.uncheck()
    page.locator('.activity-tabs').get_by_role('button', name='Aircraft', exact=True).click()
    page.wait_for_function("document.querySelectorAll('.activity-list .activity-item').length>0", timeout=30000)

    def sample():
        return page.evaluate("""()=>{const d={...document.querySelector('.world-map').dataset};return {at:Date.now(),diagnostics:d,motion:d.motionSample?JSON.parse(d.motionSample):null,rendered:d.renderedMotionSample?JSON.parse(d.renderedMotionSample):null}}""")

    for index in range(min(10, page.locator('.activity-list .activity-item').count())):
        page.locator('.activity-list .activity-item').nth(index).click()
        page.wait_for_timeout(1500)
        current = sample()
        motion, rendered = current.get('motion') or {}, current.get('rendered') or {}
        if (motion.get('speedKnots') or 0) > 100 and (motion.get('ageMs') or 0) < 14000 and rendered.get('source') == 'rendered':
            break
    # Public selection focuses the real aircraft. Small extra zoom makes
    # ordinary travel visible; no fabricated minimum screen speed is applied.
    page.get_by_role('button', name='Zoom in', exact=True).click()
    page.wait_for_timeout(1600)
    page.screenshot(path=str(out / 'before.png'), full_page=True)
    for _ in range(55):
        samples.append(sample())
        page.wait_for_timeout(400)
    page.screenshot(path=str(out / 'after.png'), full_page=True)

    moving_pair = None
    for i, first in enumerate(samples):
        for second in samples[i + 1:]:
            a, b = first.get('motion') or {}, second.get('motion') or {}
            ra, rb = first.get('rendered') or {}, second.get('rendered') or {}
            if not a.get('id') or a.get('id') != b.get('id') or a.get('id') != ra.get('id') or a.get('id') != rb.get('id'):
                continue
            if ra.get('source') != 'rendered' or rb.get('source') != 'rendered':
                continue
            if any(a.get(key) != b.get(key) for key in ['sourceLon', 'sourceLat', 'sourceTime']):
                continue
            distance = math.hypot(ra.get('screenX', 0) - rb.get('screenX', 0), ra.get('screenY', 0) - rb.get('screenY', 0))
            if distance > 0.5 and (ra.get('lon'), ra.get('lat')) != (rb.get('lon'), rb.get('lat')):
                moving_pair = {'first': first, 'second': second, 'screenDistancePixels': distance}
                break
        if moving_pair:
            break
    changed, shared = 0, 0
    if len(flight_rows) > 1:
        first, last = flight_rows[0]['points'], flight_rows[-1]['points']
        common = set(first) & set(last)
        shared = len(common)
        changed = sum(first[key][:2] != last[key][:2] for key in common)
    region_switch = None
    regions = page.get_by_role('combobox', name='Live flight region', exact=True)
    if regions.count():
        close = page.get_by_role('button', name='Close observation', exact=True)
        if close.count():
            close.click()
        with page.expect_response(lambda response: '/api/feed?' in response.url and parse_qs(urlparse(response.url).query).get('kind') == ['flights'] and parse_qs(urlparse(response.url).query).get('lat') == ['51.5'], timeout=30000) as incoming:
            regions.select_option('london')
        data = incoming.value.json()
        region_switch = {'region': 'London', 'http': incoming.value.status,
                         'status': data.get('status'), 'items': len(data.get('items', [])),
                         'source': data.get('source')}
        assert region_switch['status'] == 'live' and region_switch['items'] > 0, region_switch
    report = {'base': base, 'engine': 'Playwright WebKit', 'userAgent': page.evaluate('navigator.userAgent'),
              'sourceButton': page.locator('.source-button').inner_text(), 'responses': responses,
              'realAircraftCoordinateChanges': changed, 'sharedAircraft': shared,
              'renderedBetweenReportMotion': moving_pair, 'regionSwitch': region_switch, 'pageErrors': errors,
              'limitations': ['Linux WebKit is the Safari engine, not a physical iPhone or macOS Safari installation.',
                              'Between-report display positions are estimates from received reports, not extra measured ADS-B observations.',
                              'Diagnostic timestamps publish about once per second and must not be treated as measured aircraft velocity.']}
    report['passed'] = bool(changed and moving_pair and not errors)
    (out / 'report.json').write_text(json.dumps(report, indent=2) + '\n')
    print(json.dumps({key: value for key, value in report.items() if key != 'renderedBetweenReportMotion'}, indent=2), flush=True)
    browser.close()
    if not report['passed']:
        raise SystemExit(1)
