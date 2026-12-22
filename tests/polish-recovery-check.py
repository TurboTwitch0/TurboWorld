"""Activity and place-search outage/recovery against real provider responses.

The only synthetic responses are empty unavailable failures. Aircraft positions,
observation timestamps, and successful place results always come from the API.
"""
import json
import os
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from browser_helpers import CHROMIUM
from playwright.sync_api import expect, sync_playwright

base = os.environ.get('TURBOWORLD_TEST_URL', 'http://terminal.local:4173')
out = Path(os.environ.get('TURBOWORLD_TEST_OUTPUT', '/tmp/tw-polish-recovery'))
out.mkdir(parents=True, exist_ok=True)
report = {'base': base, 'checks': [], 'pageErrors': [], 'injectedFailures': [], 'realResponses': [], 'passed': False}
state = {'flights': 'live', 'search': 'live', 'held': None, 'lastFlight': None, 'searchResponses': []}


def passed(label):
    report['checks'].append(label)
    print('PASS', label, flush=True)


def wait_until(page, condition, timeout=60000, message='Condition did not become true'):
    deadline = time.monotonic() + timeout / 1000
    while not condition():
        assert time.monotonic() < deadline, message
        page.wait_for_timeout(100)


with sync_playwright() as p:
    browser = p.chromium.launch(
        executable_path=CHROMIUM, headless=True,
        proxy=({'server': os.environ['HTTPS_PROXY'], 'bypass': 'localhost,127.0.0.1,terminal.local'} if os.environ.get('HTTPS_PROXY') else None),
        args=['--no-sandbox', '--enable-unsafe-swiftshader', '--host-resolver-rules=MAP terminal.local 127.0.0.1'])
    page = browser.new_page(viewport={'width': 1440, 'height': 1000})
    page.on('pageerror', lambda error: report['pageErrors'].append(str(error)))

    def intercept(route):
        query = parse_qs(urlparse(route.request.url).query)
        kind = query.get('kind', [''])[0]
        fail = kind == 'flights' and state['flights'] == 'fail'
        fail = fail or (kind == 'search' and state['search'] == 'fail')
        if fail:
            fixture = {'status': 'unavailable', 'items': [], 'source': 'Isolated browser recovery test',
                       'updatedAt': datetime.now(timezone.utc).isoformat(), 'error': 'Isolated test connection failure'}
            if kind == 'flights':
                fixture['center'] = {'lat': float(query['lat'][0]), 'lon': float(query['lon'][0])}
            report['injectedFailures'].append({'kind': kind, 'query': query, 'updatedAt': fixture['updatedAt']})
            route.fulfill(status=503, json=fixture)
        elif kind == 'search' and state['search'] == 'hold':
            state['held'] = route
        else:
            route.continue_()

    def received(response):
        parsed = urlparse(response.url)
        if parsed.path != '/api/feed':
            return
        query = parse_qs(parsed.query)
        kind = query.get('kind', [''])[0]
        if kind not in ['flights', 'search']:
            return
        try:
            data = response.json()
        except Exception:
            return
        if data.get('status') in ['live', 'available'] and data.get('items'):
            report['realResponses'].append({'kind': kind, 'query': query, 'http': response.status,
                'status': data['status'], 'items': len(data['items']), 'center': data.get('center'), 'updatedAt': data.get('updatedAt')})
            if kind == 'flights':
                state['lastFlight'] = data
            else:
                state['searchResponses'].append(data)

    page.route('**/api/feed?**', intercept)
    page.on('response', received)
    try:
        page.add_init_script('localStorage.setItem("turboworld.viewMode", JSON.stringify("atlas"))')
        page.goto(base, wait_until='domcontentloaded', timeout=60000)
        page.wait_for_function("Number(document.querySelector('.live-flight-panel')?.dataset.freshAircraft)>0", timeout=60000)
        auto_scan = page.get_by_role('checkbox', name='Auto-scan aircraft as I explore')
        if auto_scan.count() and auto_scan.is_visible():
            auto_scan.uncheck()
        expect(page.locator('.activity-item').first).to_be_visible()
        wait_until(page, lambda: state['lastFlight'] is not None)
        initial_center = state['lastFlight']['center']
        assert abs(initial_center['lat'] - 40.7) < .01 and abs(initial_center['lon'] + 74) < .01, initial_center

        # Keep a same-area empty failure armed across automatic and manual refresh.
        state['flights'] = 'fail'
        page.get_by_role('button', name='Refresh flight source', exact=True).click()
        banner = page.locator('.source-state-banner')
        expect(banner).to_contain_text('Showing last received data', timeout=25000)
        expect(banner).to_contain_text('Isolated test connection failure')
        assert page.locator('.activity-item').count() > 0
        last_good = state['lastFlight']
        title = page.locator('.activity-item h3').first.inner_text().strip()
        actual = next(item for item in last_good['items'] if item['title'] == title)
        page.locator('.activity-item').first.click()
        shown_time = page.locator('.flight-report-health time').get_attribute('datetime')
        expected_time = datetime.fromisoformat(str(actual['time']).replace('Z', '+00:00')).isoformat(timespec='milliseconds').replace('+00:00', 'Z')
        assert shown_time == expected_time, (shown_time, expected_time)
        report['retainedTimestamp'] = {'aircraftId': actual['id'], 'sourceTime': actual['time'], 'displayedDateTime': shown_time, 'lastGoodUpdatedAt': last_good['updatedAt']}
        page.wait_for_timeout(1800)
        assert page.locator('.flight-report-health time').get_attribute('datetime') == shown_time
        page.get_by_role('button', name='Close observation', exact=True).click()
        page.screenshot(path=str(out / 'same-region-last-good.png'), full_page=True)
        passed('Same-region outage visibly retains genuine last-good aircraft and their exact source timestamps')

        # A different area must not inherit the last-good New York list.
        page.get_by_role('combobox', name='Live flight region', exact=True).select_option('london')
        expect(banner).to_contain_text('Source temporarily unavailable', timeout=25000)
        expect(page.locator('.activity-item')).to_have_count(0)
        expect(page.get_by_text('Waiting for this source to recover.', exact=True)).to_be_visible()
        expect(page.locator('.live-flight-panel')).to_have_attribute('data-fresh-aircraft', '0')
        assert any(row['kind'] == 'flights' and abs(float(row['query'].get('lat', ['0'])[0]) - 51.5) < .01 for row in report['injectedFailures'])
        page.wait_for_timeout(1200)
        expect(page.locator('.activity-item')).to_have_count(0)
        page.screenshot(path=str(out / 'new-region-empty-outage.png'), full_page=True)
        passed('Changing to an unavailable London feed removes all old-area activity aircraft and live counts')

        state['flights'] = 'live'
        page.get_by_role('button', name='Retry source', exact=True).click()
        expect(banner).to_have_count(0, timeout=45000)
        expect(page.locator('.activity-item').first).to_be_visible(timeout=45000)
        wait_until(page, lambda: state['lastFlight'] is not None and abs(state['lastFlight']['center']['lat'] - 51.5) < .01, timeout=45000)
        london = state['lastFlight']
        real_titles = {item['title'] for item in london['items']}
        displayed_titles = page.locator('.activity-item h3').all_text_contents()
        assert all(title.strip() in real_titles for title in displayed_titles), displayed_titles
        report['recoveredFlightCenter'] = london['center']
        report['recoveredFlightItems'] = len(london['items'])
        page.screenshot(path=str(out / 'london-real-recovery.png'), full_page=True)
        passed('Manual Retry source recovers genuine London aircraft without stale New York rows')

        # Place failure must provide an actionable retry and recover actual results.
        search = page.get_by_role('textbox', name='Search the world', exact=True)
        state['search'] = 'fail'
        # The two providers finish independently. Hold the real local index
        # until the online error arrives, then verify both transitions.
        catalogue = []
        page.route('**/reference/lookup-v*/routes.json', lambda route: catalogue.append(route), times=1)
        search.fill('Lisbon')
        error = page.locator('.search-provider-error')
        expect(error).to_contain_text('Isolated test connection failure', timeout=25000)
        retry_place = error.get_by_role('button', name='Retry place search', exact=True)
        expect(retry_place).to_be_visible()
        wait_until(page, lambda: bool(catalogue), timeout=5000)
        expect(page.locator('.search-results')).to_contain_text('SEARCHING CATALOGUE')
        catalogue[0].continue_()
        local = page.locator('.search-results > button').first
        expect(local).to_contain_text('PT · GeoNames', timeout=6500)
        expect(local).to_contain_text('Lisbon')
        assert 'SEARCHING' not in page.locator('.search-results').inner_text()
        expect(retry_place).to_be_in_viewport(ratio=1)
        expect(local).to_be_in_viewport(ratio=1)
        page.screenshot(path=str(out / 'place-search-failure.png'), full_page=True)
        page.set_viewport_size({'width': 320, 'height': 568})
        expect(retry_place).to_be_in_viewport(ratio=1)
        expect(local).to_be_in_viewport(ratio=1)
        assert page.locator('.search-results').evaluate('el => el.scrollWidth <= el.clientWidth')
        page.screenshot(path=str(out / 'place-search-phone.png'))
        page.set_viewport_size({'width': 1440, 'height': 1000})
        passed('A late catalogue result keeps online retry and the top local match in view at desktop and phone sizes')
        state['search'] = 'live'
        retry_place.click()
        expect(error).to_have_count(0, timeout=25000)
        wait_until(page, lambda: len(state['searchResponses']) > 0, timeout=45000)
        real_places = state['searchResponses'][-1]['items']
        first_place = real_places[0]['title']
        expect(page.locator('.search-results').get_by_role('button').filter(has_text=first_place).first).to_be_visible(timeout=15000)
        assert 'SEARCHING' not in page.locator('.search-results').inner_text()
        report['recoveredPlaceTitles'] = [item['title'] for item in real_places]
        passed('Failed place search offers Retry place search and retry returns actual provider results')

        # Clearing below two characters must remove old results and cancel pending state.
        state['search'] = 'hold'
        search.fill('Reykjavik')
        wait_until(page, lambda: state['held'] is not None, timeout=10000)
        expect(page.locator('.search-results')).to_contain_text('SEARCHING ONLINE')
        assert not page.locator('.search-results').get_by_role('button').filter(has_text=first_place).count()
        search.fill('x')
        expect(page.locator('.search-results')).to_contain_text('EXPLORE THE WORLD')
        assert 'SEARCHING' not in page.locator('.search-results').inner_text()
        assert page.locator('.search-provider-error').count() == 0
        held = state['held']
        state['held'] = None
        state['search'] = 'live'
        try:
            held.continue_()
        except Exception:
            # The app's AbortController may already have canceled this request.
            pass
        page.wait_for_timeout(700)
        expect(search).to_have_value('x')
        assert 'SEARCHING' not in page.locator('.search-results').inner_text()
        assert not page.locator('.search-results').get_by_role('button').filter(has_text=first_place).count()
        page.get_by_role('button', name='Clear search', exact=True).click()
        expect(search).to_have_value('')
        expect(page.locator('.search-results')).to_contain_text('EXPLORE THE WORLD')
        page.screenshot(path=str(out / 'search-cleared.png'), full_page=True)
        passed('New place queries remove old results; clearing during a held request resets searching and ignores stale completion')

        assert not report['pageErrors'], report['pageErrors']
        report['passed'] = True
    except Exception as error:
        report['failure'] = repr(error)
        try:
            page.screenshot(path=str(out / 'failure.png'), full_page=True)
        except Exception:
            pass
        raise
    finally:
        (out / 'report.json').write_text(json.dumps(report, indent=2) + '\n')
        browser.close()
