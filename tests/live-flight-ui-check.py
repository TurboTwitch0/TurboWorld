"""Real-provider flight UI: default focus, fresh positions, region change and live camera."""
import os, json, re, math
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from browser_helpers import AtlasTiles, CHROMIUM
from playwright.sync_api import sync_playwright, expect

base = os.environ.get('TURBOWORLD_TEST_URL', 'http://terminal.local:4174')
out = Path(os.environ.get('TURBOWORLD_TEST_OUTPUT', '/tmp/turboworld-flight-ui'))
out.mkdir(parents=True, exist_ok=True)
checks, errors, rows, recentered = [], [], [], []
def passed(message):
    checks.append(message)
    print('PASS', message, flush=True)

def check_focus_scan(page, reports, centers):
    # Pick a genuine regional report far beyond the 100 km auto-scan threshold.
    # Recentring on it must not clear the source that enables the Follow button.
    page.get_by_role("button", name="Activity", exact=True).tap()
    expect(page.locator(".activity-item h3").first).to_be_visible()
    origin = centers[-1]
    def distance(item):
        return math.hypot((item["lat"]-origin[0])*111, (item["lon"]-origin[1])*84)
    # Only the nearest 50 matching reports are listed initially. In a busy
    # scan all of them can be well inside the automatic scan threshold.
    titles = page.locator(".activity-item h3")
    more = page.get_by_role("button", name=re.compile("^Show 50 more"))
    for _ in range(1 + len(reports)//50):
        visible = set(titles.all_text_contents())
        candidates = [i for i in reports if i["title"] in visible and distance(i) > 180]
        if candidates or not more.is_visible():
            break
        size = titles.count()
        more.tap()
        expect(titles.nth(size)).to_be_attached()
    assert candidates, f"No distant aircraft among {titles.count()} listed and {len(reports)} scanned reports"
    flight = min(candidates, key=distance)
    print(f'Checking {flight["title"]} at {distance(flight):.1f} km with {titles.count()} listed', flush=True)
    heading = page.get_by_role("heading", name=flight["title"], exact=True)
    page.locator(".activity-item").filter(has=heading).first.tap()
    follow = page.get_by_role("button", name="Follow aircraft on the map")
    expect(follow).to_be_enabled()
    page.wait_for_function("document.querySelector('.coordinate-readout').textContent.includes('Z 9.0')")
    page.wait_for_timeout(2200)  # Cover the 1.4 s auto-scan debounce.
    assert all(c == origin for c in centers), centers
    follow.tap()
    stop = page.get_by_role("button", name="Stop following aircraft")
    expect(stop).to_have_attribute("aria-pressed", "true")
    stop.tap()
    # A deliberate pan with the card still open must resume auto-scan.
    box = page.locator(".world-map").bounding_box()
    x, y = box["x"]+80, box["y"]+100
    with page.expect_request(lambda r: bool((c := flight_center(r)) and c != origin), timeout=15000):
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x+70, y, steps=10)
        page.mouse.up()
    passed("Focusing an aircraft retains the active scan and Follow. A manual pan starts a new regional scan")

def flight_center(request):
    if "kind=flights" not in request.url:
        return None
    query = parse_qs(urlsplit(request.url).query)
    if query.get("kind") == ["flights"]:
        return tuple(float(query[axis][0]) for axis in ("lat", "lon"))

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=CHROMIUM, headless=True,
        proxy=({'server':os.environ['HTTPS_PROXY'], 'bypass':'localhost,127.0.0.1,terminal.local'} if os.environ.get('HTTPS_PROXY') else None),
        args=['--no-sandbox','--enable-unsafe-swiftshader','--host-resolver-rules=MAP terminal.local 127.0.0.1'])
    page = browser.new_page(viewport={'width':1440,'height':1000})
    desktop_tiles = AtlasTiles(page)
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
    def close_zoom(view, initial, reports=None):
        wait_for_zoom(view,initial)
        for target in (initial+1,initial+2):
            view.get_by_role("button",name="Zoom in",exact=True).click()
            # A night scan can have real regional traffic and no plane over
            # the centre of London at 8.5. Retain the exact zoom and the
            # rendered-pixel check. Exercise the explicit recovery action
            # only if this particular viewport is actually empty.
            view.wait_for_function("""z => {
              const d=document.querySelector('.world-map')?.dataset;
              const level=document.querySelector('.coordinate-readout')?.textContent.match(/Z ([0-9.]+)/)?.[1];
              return Number(level)===z && (+d.visibleAircraft>0 || document.querySelector('.nearest-flight')?.offsetWidth>0);
            }""",arg=target,timeout=30000)
            nearest = view.locator(".nearest-flight")
            if nearest.is_visible() and view.locator(".world-map").get_attribute("data-visible-aircraft")=="0":
                key = nearest.get_attribute("data-aircraft-id")
                points = ({r["id"]:(r["lon"],r["lat"]) for r in reports} if reports is not None
                          else rows[-1]["points"])
                assert key in points, "Nearest aircraft missing from the real regional feed"
                before = view.locator(".coordinate-readout").inner_text()
                nearest.click()
                view.wait_for_function("""id=>{
                  const d=document.querySelector('.world-map').dataset;
                  const selected=JSON.parse(d.selectedAircraft||"null");
                  const rendered=JSON.parse(d.renderedMotionSample||"null");
                  return selected?.id===id && rendered?.id===id && rendered.source==="rendered";
                }""",arg=key,timeout=30000)
                spot=json.loads(view.locator(".world-map").get_attribute("data-rendered-motion-sample"))
                lon,lat=points[key][:2]
                assert math.hypot(spot["lat"]-lat,spot["lon"]-lon)<.15, (spot,points[key])
                recentered.append({"before":before,"aircraft":key,"zoom":target,"rendered":spot})
                expect(nearest).to_have_count(0)
                expect(view.get_by_role("button", name="Follow aircraft on the map")).to_be_enabled()
            wait_for_zoom(view,target)
        view.wait_for_function("""() => {
          const map = document.querySelector('.world-map');
          const spot = JSON.parse(map.dataset.renderedMotionSample || "null");
          return spot?.source==="rendered" && spot.screenX>0 && spot.screenY>0 &&
            spot.screenX < map.clientWidth && spot.screenY < map.clientHeight;
        }""",timeout=30000)
    wait_for_zoom(page,6.5)
    assert page.locator('.observation-card').count()==0
    # The flight symbols can be ready before any raster imagery has arrived.
    desktop_tiles.wait()
    page.screenshot(path=str(out/'default-moving-flights.png'),full_page=True)
    close_zoom(page,6.5)
    desktop_tiles.wait()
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
    assert '51.500' in page.locator('.coordinate-readout').inner_text()
    prior_actions = len(recentered)
    close_zoom(page,6.5)
    page.wait_for_timeout(2500)
    assert any(r['center'] and abs(r['center']['lat']-51.5)<.01 and abs(r['center']['lon']+.12)<.01 for r in rows)
    if len(recentered) == prior_actions:
        assert '51.' in page.locator('.coordinate-readout').inner_text()
    else:
        assert '51.500' in recentered[prior_actions]["before"]
    expect(page.get_by_role('combobox',name='Live flight region')).to_have_value('london')
    desktop_tiles.wait()
    page.screenshot(path=str(out/'london-live-flights.png'),full_page=True)
    passed('Region switching waits for real new-region reports and focuses its actual flights')
    page.get_by_role("navigation",name="TurboWorld sections").get_by_role("button",name="Cameras",exact=True).click()
    count=int(page.locator(".catalog-summary").get_attribute("data-continuous-cameras"))
    assert count >= 14
    expect(page.locator('.activity-item')).to_have_count(count)
    assert not page.locator('.activity-list').get_by_text('YOUTUBE',exact=True).count()
    page.locator('.activity-item').filter(has_text='Witseoreum').click()
    # Retain buffering events and actually presented frames. A decoder can
    # advance currentTime while dropping every video frame.
    video = page.locator('.observation-card video').element_handle()
    video.evaluate("""video => {
      video.playbackLog = [];
      video.readPlayback = (event) => {
        const quality = video.getVideoPlaybackQuality();
        const row = {event, at:Math.round(performance.now()), time:video.currentTime,
          frames:quality.totalVideoFrames, dropped:quality.droppedVideoFrames,
          presented:quality.totalVideoFrames-quality.droppedVideoFrames, ready:video.readyState,
          label:document.querySelector('.observation-card [role=status]')?.textContent};
        video.playbackLog.push(row);
        return row;
      };
      for (const event of ['playing','waiting','stalled','pause','error','ended'])
        video.addEventListener(event, () => video.readPlayback(event));
    }""")
    try:
        page.wait_for_function("v=>v.readyState>=3&&v.getVideoPlaybackQuality().totalVideoFrames>8",
                               arg=video, timeout=40000)
        before = video.evaluate("v => v.readPlayback('before')")
        page.wait_for_timeout(3200)
        after = video.evaluate("v => v.readPlayback('after')")
        assert video.evaluate("v=>v.isConnected"), "The video was replaced during playback"
        assert after['time']>before['time']+1 and after['frames']>before['frames'], (before,after)
        assert after['presented'] > before['presented'], (before,after)
        expect(page.locator('.observation-card [role=status]')).to_have_text('Live HLS')
    finally:
        frames = video.evaluate("v => {v.readPlayback('end'); return v.playbackLog;}")
        (out/'outdoor-playback.json').write_text(json.dumps(frames,indent=2))
    desktop_tiles.wait()
    page.screenshot(path=str(out/'actual-outdoor-camera.png'),full_page=True)
    assert not desktop_tiles.failures, desktop_tiles.failures[:3]
    passed(f'Primary live camera list matches the {count} playback-verified sources and outdoor HLS advances')
    page.close()
    mobile=browser.new_page(viewport={'width':390,'height':844},is_mobile=True,has_touch=True)
    mobile_tiles = AtlasTiles(mobile)
    mobile.on('pageerror',lambda error:errors.append(str(error)))
    mobile_reports, centers = [], []
    def mobile_response(response):
        if flight_center(response.request) and response.ok:
            mobile_reports[:] = response.json()["items"]
    def mobile_request(request):
        center = flight_center(request)
        if center:
            centers.append(center)
    mobile.on("response", mobile_response)
    mobile.on("request", mobile_request)
    mobile.add_init_script('localStorage.setItem("turboworld.viewMode", JSON.stringify("atlas"))')
    mobile.goto(base,wait_until='domcontentloaded')
    mobile.wait_for_function("Number(document.querySelector('.live-flight-panel')?.dataset.freshAircraft)>0",timeout=60000)
    close_zoom(mobile,6,mobile_reports)
    assert not mobile.evaluate('document.documentElement.scrollWidth>innerWidth')
    mobile_tiles.wait()
    mobile.screenshot(path=str(out/'mobile-live-flights.png'),full_page=True)
    assert not mobile_tiles.failures, mobile_tiles.failures[:3]
    passed(f"Desktop and phone captures waited for imagery ({desktop_tiles.completed} and {mobile_tiles.completed} tile responses)")
    passed('Mobile overview and zoom 8 show fresh real aircraft without document overflow')
    check_focus_scan(mobile, mobile_reports, centers)
    mobile.remove_listener("response", mobile_response)
    assert not errors,errors
    (out/'report.json').write_text(json.dumps({'checks':checks,'nearestActions':recentered,'actualChangedAircraft':changed,'sharedAircraft':len(common),'source':same[-1]['source'],'outdoorPlayback':{'before':before,'after':after},'pageErrors':errors,'passed':True},indent=2)+'\n')
    browser.close()
