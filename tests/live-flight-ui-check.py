"""Real-provider flight UI: default focus, fresh positions, region change and live camera."""
import os, json, re, math
from pathlib import Path
from browser_helpers import CHROMIUM
from playwright.sync_api import sync_playwright, expect

base = os.environ.get('TURBOWORLD_TEST_URL', 'http://terminal.local:4174')
out = Path(os.environ.get('TURBOWORLD_TEST_OUTPUT', '/tmp/turboworld-flight-ui'))
out.mkdir(parents=True, exist_ok=True)
checks, errors, rows = [], [], []
def passed(message):
    checks.append(message)
    print('PASS', message, flush=True)

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=CHROMIUM, headless=True,
        proxy=({'server':os.environ['HTTPS_PROXY'], 'bypass':'localhost,127.0.0.1,terminal.local'} if os.environ.get('HTTPS_PROXY') else None),
        args=['--no-sandbox','--enable-unsafe-swiftshader','--host-resolver-rules=MAP terminal.local 127.0.0.1'])
    page = browser.new_page(viewport={'width':1440,'height':1000})
    page.on('pageerror',lambda error:errors.append(str(error)))
    def received(response):
        if '/api/feed?' not in response.url or 'kind=flights' not in response.url:return
        try:
            data=response.json()
            if data.get('status')=='live':rows.append({'center':data.get('center'),'source':data.get('source'),'points':{i['id']:(i['lon'],i['lat'],i.get('time')) for i in data['items']}})
        except Exception:pass
    page.on('response',received)
    page.add_init_script('localStorage.setItem("turboworld.viewMode", JSON.stringify("atlas"))')
    page.goto(base,wait_until='domcontentloaded',timeout=60000)
    expect(page.get_by_role('region',name='Live flight feed')).to_be_visible(timeout=30000)
    page.wait_for_function("Number(document.querySelector('.live-flight-panel')?.dataset.freshAircraft)>0",timeout=60000)
    def wait_for_zoom(view, zoom):
        view.wait_for_function("""z => {
          const value = document.querySelector('.coordinate-readout')?.textContent.match(/Z ([0-9.]+)/)?.[1];
          return Number(value)===z && Number(document.querySelector('.world-map')?.dataset.visibleAircraft)>0;
        }""",arg=zoom,timeout=30000)
    def close_zoom(view, initial):
        wait_for_zoom(view,initial)
        for target in (initial+1,initial+2):
            view.get_by_role("button",name="Zoom in",exact=True).click()
            wait_for_zoom(view,target)
        view.wait_for_function("""() => {
          const map = document.querySelector('.world-map');
          const spot = JSON.parse(map.dataset.renderedMotionSample || "null");
          return spot?.source==="rendered" && spot.screenX>0 && spot.screenY>0 &&
            spot.screenX < map.clientWidth && spot.screenY < map.clientHeight;
        }""",timeout=30000)
    wait_for_zoom(page,6.5)
    assert page.locator('.observation-card').count()==0
    page.screenshot(path=str(out/'default-moving-flights.png'),full_page=True)
    close_zoom(page,6.5)
    page.screenshot(path=str(out/'close-moving-flights.png'),full_page=True)
    passed('Fresh aircraft open in a clear regional overview, real public controls reach zoom 8.5 with rendered aircraft')
    page.wait_for_timeout(9000)
    same=[r for r in rows if r['center'] and abs(r['center']['lat']-40.7)<.01 and abs(r['center']['lon']+74)<.01]
    assert len(same)>1, len(same)
    common=set(same[0]['points'])&set(same[-1]['points'])
    changed=sum(same[0]['points'][k][:2]!=same[-1]['points'][k][:2] for k in common)
    assert changed>0
    passed('Repeated real regional responses change actual aircraft coordinates')
    page.get_by_role('combobox',name='Live flight region').select_option('london')
    page.wait_for_function("document.querySelector('.live-flight-panel')?.dataset.freshAircraft>0 && document.querySelector('.coordinate-readout')?.textContent.includes('51.500')",timeout=40000)
    close_zoom(page,6.5)
    page.wait_for_timeout(2500)
    assert any(r['center'] and abs(r['center']['lat']-51.5)<.01 and abs(r['center']['lon']+.12)<.01 for r in rows)
    assert '51.' in page.locator('.coordinate-readout').inner_text()
    page.screenshot(path=str(out/'london-live-flights.png'),full_page=True)
    passed('Region switching waits for real new-region reports and focuses its actual flights')
    page.get_by_role("navigation",name="TurboWorld sections").get_by_role("button",name="Cameras",exact=True).click()
    count=int(page.locator(".catalog-summary").get_attribute("data-continuous-cameras"))
    assert count >= 14
    expect(page.locator('.activity-item')).to_have_count(count)
    assert not page.locator('.activity-list').get_by_text('YOUTUBE',exact=True).count()
    page.locator('.activity-item').filter(has_text='Witseoreum').click()
    page.wait_for_function("(()=>{const v=document.querySelector('.observation-card video');return v&&v.readyState>=3&&v.getVideoPlaybackQuality().totalVideoFrames>8})()",timeout=40000)
    video=page.locator('.observation-card video')
    before=video.evaluate('(v)=>({time:v.currentTime,frames:v.getVideoPlaybackQuality().totalVideoFrames})')
    page.wait_for_timeout(3200)
    after=video.evaluate('(v)=>({time:v.currentTime,frames:v.getVideoPlaybackQuality().totalVideoFrames})')
    assert after['time']>before['time']+1 and after['frames']>before['frames']
    expect(page.locator('.observation-card [role=status]')).to_have_text('Live HLS')
    page.screenshot(path=str(out/'actual-outdoor-camera.png'),full_page=True)
    passed(f'Primary live camera list matches the {count} playback-verified sources and outdoor HLS advances')
    page.close()
    mobile=browser.new_page(viewport={'width':390,'height':844},is_mobile=True,has_touch=True)
    mobile.on('pageerror',lambda error:errors.append(str(error)))
    mobile.add_init_script('localStorage.setItem("turboworld.viewMode", JSON.stringify("atlas"))')
    mobile.goto(base,wait_until='domcontentloaded')
    mobile.wait_for_function("Number(document.querySelector('.live-flight-panel')?.dataset.freshAircraft)>0",timeout=60000)
    close_zoom(mobile,6)
    assert not mobile.evaluate('document.documentElement.scrollWidth>innerWidth')
    mobile.screenshot(path=str(out/'mobile-live-flights.png'),full_page=True)
    passed('Mobile overview and zoom 8 show fresh real aircraft without document overflow')
    assert not errors,errors
    (out/'report.json').write_text(json.dumps({'checks':checks,'actualChangedAircraft':changed,'sharedAircraft':len(common),'source':same[-1]['source'],'outdoorPlayback':{'before':before,'after':after},'pageErrors':errors,'passed':True},indent=2)+'\n')
    browser.close()
