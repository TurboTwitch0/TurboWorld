"""WebKit static-preview transport check, requiring the real public API.

Only the local preview's API routes are replaced by HTML. The hosted API,
network security, CORS responses and observation payloads remain untouched.
Run after the public API deployment has enabled its read-only CORS headers.
"""
import json
import os
from pathlib import Path
from urllib.parse import urlparse, parse_qs
from playwright.sync_api import sync_playwright, expect

base = os.environ.get('TURBOWORLD_TEST_URL', 'http://127.0.0.1:4173').rstrip('/')
target = urlparse(base)
if target.scheme not in ['http', 'https'] or target.username or target.password:
    raise ValueError('Use a local Vite application URL without credentials.')
if target.netloc == 'turboworld.vercel.app':
    raise ValueError('This fixture must run from a separate local preview origin.')
out = Path(os.environ.get('TURBOWORLD_TEST_OUTPUT', '/tmp/turboworld-safari-fallback'))
out.mkdir(parents=True, exist_ok=True)

with sync_playwright() as p:
    launch = {'headless': True}
    if os.environ.get('TURBOWORLD_WEBKIT_EXECUTABLE'):
        launch['executable_path'] = os.environ['TURBOWORLD_WEBKIT_EXECUTABLE']
    if os.environ.get('HTTPS_PROXY'):
        launch['proxy'] = {'server': os.environ['HTTPS_PROXY'], 'bypass': 'localhost,127.0.0.1,terminal.local'}
    browser = p.webkit.launch(**launch)
    page = browser.new_page(viewport={'width': 1440, 'height': 1000})
    page.add_init_script('localStorage.setItem("turboworld.viewMode", JSON.stringify("atlas"));')
    local_html, hosted, errors = [], [], []
    page.on('pageerror', lambda error: errors.append(str(error)))

    def local_route(route):
        parsed = urlparse(route.request.url)
        if parsed.path in ['/api/feed', '/api/markets']:
            local_html.append(parsed.path)
            route.fulfill(status=200, content_type='text/html', body='<!doctype html><title>Isolated static frontend fixture</title>Local API functions are absent.')
        else:
            route.continue_()

    def received(response):
        parsed = urlparse(response.url)
        if parsed.netloc != 'turboworld.vercel.app' or parsed.path not in ['/api/feed', '/api/markets']:
            return
        data = response.json()
        query = parse_qs(parsed.query)
        key = query.get('kind', ['markets'])[0] + (':' + query['region'][0] if 'region' in query else '')
        hosted.append({'feed': key, 'http': response.status, 'status': data.get('status'),
                       'items': len(data.get('items', [])), 'source': data.get('source'),
                       'cors': response.headers.get('access-control-allow-origin')})

    page.route(base + '/api/**', local_route)
    page.on('response', received)
    page.goto(base, wait_until='domcontentloaded', timeout=60000)
    expect(page.locator('.source-button')).to_contain_text('8 feeds connected', timeout=60000)
    successful = {row['feed'] for row in hosted if row['http'] == 200 and row['status'] in ['live', 'available'] and row['cors'] == '*'}
    assert local_html, 'The local missing-API fixture did not run.'
    assert len(successful) >= 8, successful
    assert any(row['feed'] == 'flights' and row['items'] > 0 for row in hosted)
    assert not errors, errors
    result = {'base': base, 'engine': 'Playwright WebKit', 'localHtmlReplies': len(local_html),
              'hostedResponses': hosted, 'sourceButton': page.locator('.source-button').inner_text(),
              'pageErrors': errors, 'passed': True,
              'fixture': 'Only local API functions are replaced by HTML. Public observation payloads and cross-origin responses are genuine.'}
    (out / 'report.json').write_text(json.dumps(result, indent=2) + '\n')
    print(json.dumps(result, indent=2), flush=True)
    browser.close()
