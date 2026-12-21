"""Browser regression: legacy AbortSignal support and recovery after a transient failure.

Only initial London catalogue replies are replaced by an empty unavailable test
response. The recovery must return genuine data through the application's API.
"""
import json
import os
import time
from pathlib import Path
from urllib.parse import urlparse, parse_qs
from browser_helpers import CHROMIUM
from playwright.sync_api import sync_playwright

base = os.environ.get('TURBOWORLD_TEST_URL', 'http://terminal.local:4180')
out = Path(os.environ.get('TURBOWORLD_TEST_OUTPUT', '/tmp/turboworld-feed-compatibility'))
out.mkdir(parents=True, exist_ok=True)
with sync_playwright() as p:
    browser = p.chromium.launch(
        executable_path=CHROMIUM, headless=True,
        proxy=({'server': os.environ['HTTPS_PROXY'], 'bypass': 'localhost,127.0.0.1,terminal.local'} if os.environ.get('HTTPS_PROXY') else None),
        args=['--no-sandbox', '--enable-unsafe-swiftshader', '--host-resolver-rules=MAP terminal.local 127.0.0.1'])
    page = browser.new_page(viewport={'width': 1440, 'height': 1000})
    page.add_init_script('localStorage.setItem("turboworld.viewMode", JSON.stringify("atlas")); delete AbortSignal.any; delete AbortSignal.timeout;')
    errors, london, fixtures, responses = [], [], [], []
    page.on('pageerror', lambda error: errors.append(str(error)))
    started = time.monotonic()

    def intercept(route):
        query = parse_qs(urlparse(route.request.url).query)
        if query.get('kind') == ['cameras'] and query.get('region') == ['london']:
            london.append(round((time.monotonic() - started) * 1000, 2))
            # StrictMode may repeat the initial request; fail those duplicates
            # too so they cannot accidentally satisfy the scheduled retry.
            if london[-1] - london[0] < 1000:
                fixtures.append(london[-1])
                route.fulfill(status=503, json={'status': 'unavailable', 'items': [], 'source': 'Transport for London', 'updatedAt': '2026-11-16T00:00:00Z', 'error': 'Isolated test connection failure'})
                return
        route.continue_()

    def received(response):
        parsed = urlparse(response.url)
        if parsed.path not in ['/api/feed', '/api/markets']:
            return
        try:
            data = response.json()
            responses.append({'query': parsed.query, 'status': response.status, 'feedStatus': data.get('status'), 'items': len(data.get('items', []))})
        except Exception:
            pass

    page.route('**/api/feed?**', intercept)
    page.on('response', received)
    page.goto(base, wait_until='domcontentloaded', timeout=60000)
    deadline = time.monotonic() + 35
    while time.monotonic() < deadline:
        if any('kind=cameras' in response['query'] and 'region=london' in response['query'] and response['status'] == 200 and response['items'] > 0 for response in responses):
            break
        page.wait_for_timeout(200)
    successful = [response for response in responses if response['status'] == 200 and response['feedStatus'] in ['live', 'available']]
    recovered = [response for response in successful if 'region=london' in response['query'] and response['items'] > 0]
    assert len(london) >= 2, 'A failed catalogue did not retry promptly.'
    retry_interval = london[len(fixtures)] - fixtures[-1]
    assert 8000 <= retry_interval < 14000, london
    assert recovered, 'The actual London catalogue did not recover.'
    assert len(successful) >= 4, successful
    assert not errors, errors
    report = {'base': base, 'legacyAbortSignalMethodsRemoved': True, 'injectedFailure': 'Initial London replies only, including dev StrictMode duplicates; empty unavailable fixture', 'londonRequestTimesMs': london, 'retryIntervalMs': retry_interval, 'responses': responses, 'sourceButton': page.locator('.source-button').inner_text(), 'pageErrors': errors, 'passed': True}
    (out / 'results.json').write_text(json.dumps(report, indent=2) + '\n')
    print(json.dumps(report, indent=2), flush=True)
    browser.close()
