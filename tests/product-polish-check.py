import os,json,re
from pathlib import Path
from browser_helpers import CHROMIUM
from playwright.sync_api import sync_playwright,expect
base=os.environ.get('TURBOWORLD_TEST_URL','http://terminal.local:4173')
out=Path(os.environ.get('TURBOWORLD_TEST_OUTPUT','/tmp/tw-polish-browser'));out.mkdir(parents=True,exist_ok=True)
checks=[]
def passed(t):checks.append(t);print('PASS',t,flush=True)
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=CHROMIUM,headless=True,proxy=({'server':os.environ['HTTPS_PROXY'],'bypass':'localhost,127.0.0.1,terminal.local'} if os.environ.get('HTTPS_PROXY') else None),args=['--no-sandbox','--enable-unsafe-swiftshader','--host-resolver-rules=MAP terminal.local 127.0.0.1'])
 context=browser.new_context(viewport={'width':1366,'height':768});page=context.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 page.add_init_script('localStorage.setItem("turboworld.viewMode", JSON.stringify("atlas"))')
 page.goto(base,wait_until='domcontentloaded',timeout=60000)
 page.wait_for_function("Number(document.querySelector('.live-flight-panel')?.dataset.freshAircraft)>0",timeout=60000)
 expect(page.locator('.activity-item').first).to_be_visible()
 auto=page.get_by_role('checkbox',name='Auto-scan aircraft as I explore')
 if auto.count() and auto.is_visible():auto.uncheck()
 nav=page.get_by_role('navigation',name='TurboWorld sections',exact=True)
 query=page.get_by_role('searchbox',name='Search this feed',exact=True)
 first=page.locator('.activity-item h3').first.inner_text().strip()
 query.fill(first)
 expect(page.locator('.activity-item').first).to_contain_text(first)
 for text in page.locator('.activity-item h3').all_text_contents():assert first.lower() in text.lower(),(first,text)
 query.fill('NO_SUCH_AIRCRAFT_837247')
 expect(page.get_by_text('No observations match these filters.',exact=True)).to_be_visible()
 page.get_by_role('button',name='Clear filters',exact=True).click()
 expect(query).to_have_value('');page.wait_for_function("document.querySelectorAll('.activity-item').length>0")
 passed('Callsign search,clearable empty state,and reset work with real aircraft')
 page.get_by_role('button',name='Filters and sort',exact=True).click()
 aircraft=page.get_by_role('combobox',name='Filter activity aircraft',exact=True)
 aircraft.select_option('emergency')
 assert page.locator('select[aria-label="Aircraft filter"]').input_value()=='emergency'
 aircraft.select_option('airborne')
 # Night-time scans can legitimately have fewer than 51 airborne aircraft.
 # Check the short list first, then find a dense live region for pagination.
 more=page.get_by_role('button',name=re.compile('^Show 50 more'))
 matches=page.locator('.explorer-result-count span[aria-live]')
 picker=page.get_by_role('combobox',name='Live flight region',exact=True)
 for region in ('london','los-angeles','tokyo'):
  total=int(re.search(r'of ([\d,]+) matches',matches.inner_text()).group(1).replace(',',''))
  if total>50:break
  expect(page.locator('.activity-item')).to_have_count(total)
  expect(more).to_have_count(0)
  passed(f'{picker.input_value()} shows all {total} airborne matches without a redundant next page')
  picker.select_option(region)
  expect(picker).to_have_value(region)
  expect(page.locator('.activity-item').first).to_be_visible(timeout=45000)
  expect(aircraft).to_have_value('airborne')
 sort=page.locator('.explorer-selects select').last;sort.select_option('speed')
 descriptions=page.locator('.activity-item .activity-text p').all_text_contents()
 speeds=[]
 for text in descriptions:
  m=re.search(r'([\d,.]+)\s*(?:kn|kt)',text)
  if m:speeds.append(float(m.group(1).replace(',','')))
 assert len(speeds)>10,(descriptions,speeds)
 assert speeds==sorted(speeds,reverse=True),speeds
 passed('Activity and map share aircraft classification; Fastest sorts actual reported speeds')
 before=page.locator('.activity-item').count()
 assert before==50,(picker.input_value(),matches.inner_text())
 expect(more).to_be_visible();more.click()
 assert page.locator('.activity-item').count()>before
 page.get_by_role('button',name='Reset',exact=True).click()
 passed('Load more exposes additional actual loaded records beyond the first50')
 # Select real flight and exercise prominent follow control.
 page.locator('.activity-item').first.click();card=page.locator('.flight-detail');expect(card).to_be_visible()
 expect(card.locator('.flight-metrics')).to_be_visible();expect(card.locator('.flight-report-health')).to_be_visible()
 card.get_by_role('button',name='Follow aircraft on the map',exact=True).click()
 expect(card.get_by_role('button',name='Stop following aircraft',exact=True)).to_have_attribute('aria-pressed','true')
 card.get_by_role('button',name='Stop following aircraft',exact=True).click()
 page.screenshot(path=str(out/'desktop-flight.png'),full_page=True)
 page.get_by_role('button',name='Close observation',exact=True).click()
 passed('Actual flight telemetry,source age,and one-click Follow are visible above tabs')
 # Primary live camera source and next-camera lifecycle.
 nav.get_by_role('button',name='Cameras',exact=True).click();expect(page.locator('.activity-item').first).to_be_visible()
 page.locator('.activity-item').first.click()
 page.wait_for_function("(()=>{const v=document.querySelector('.observation-card video');return v&&v.readyState>=3&&v.getVideoPlaybackQuality().totalVideoFrames>5})()",timeout=45000)
 firstid=page.locator('.tw-camera-player').get_attribute('data-camera-id')
 firstframes=page.locator('video').evaluate('v=>v.getVideoPlaybackQuality().totalVideoFrames')
 page.wait_for_timeout(1100)
 assert page.locator('video').evaluate('v=>v.getVideoPlaybackQuality().totalVideoFrames')>firstframes
 page.get_by_role('button',name='Next camera',exact=True).click()
 expect(page.locator('.tw-camera-player')).not_to_have_attribute('data-camera-id',firstid)
 page.wait_for_function("(()=>{const v=document.querySelector('.observation-card video');return v&&v.readyState>=3&&v.getVideoPlaybackQuality().totalVideoFrames>5})()",timeout=45000)
 assert page.locator('video').count()==1
 page.screenshot(path=str(out/'live-camera-next.png'),full_page=True)
 page.get_by_role('button',name='Previous camera',exact=True).click()
 expect(page.locator('.tw-camera-player')).to_have_attribute('data-camera-id',firstid)
 passed('Real HLS video decodes and advances; Previous/Next switches source with one active video')
 page.get_by_role('button',name='Close observation',exact=True).click()
 # Phone feed switching stays in its Activity drawer.
 page.set_viewport_size({'width':390,'height':844});page.wait_for_timeout(700)
 nav.get_by_role('button',name='Flights',exact=True).click()
 page.get_by_role('button',name='Activity',exact=True).click()
 page.locator('.activity-tabs').get_by_role('button',name='Aircraft',exact=True).click()
 expect(page.locator('.pulse-sidebar')).to_be_visible();expect(page.locator('.activity-item').first).to_be_visible()
 assert not page.evaluate('document.documentElement.scrollWidth>innerWidth')
 page.screenshot(path=str(out/'mobile-activity.png'),full_page=True)
 page.locator('.activity-item').first.click();expect(page.locator('.flight-detail')).to_be_visible()
 box=page.locator('.flight-detail').bounding_box();assert box['height']<=844*.43,box
 assert not page.evaluate('document.documentElement.scrollWidth>innerWidth')
 page.screenshot(path=str(out/'mobile-flight.png'),full_page=True)
 passed('Phone Activity→Aircraft stays open; readable details fit a42dvh sheet without overflow')
 assert not errors,errors
 (out/'report.json').write_text(json.dumps({'base':base,'checks':checks,'pageErrors':errors,'passed':True},indent=2)+'\n')
 browser.close()
