"""Real-provider integration checks. Run with the development server on port4173."""
import os,json,math
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
out=Path(os.environ.get('TURBOWORLD_TEST_OUTPUT','/tmp/turboworld-expanded-checks'));out.mkdir(exist_ok=True,parents=True)
base=os.environ.get('TURBOWORLD_TEST_URL','http://terminal.local:4173')
checks=[]
def passed(message):checks.append(message);print('PASS',message,flush=True)
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path='/usr/bin/chromium',headless=True,proxy=({'server':os.environ['HTTPS_PROXY'],'bypass':'localhost,127.0.0.1,terminal.local'} if os.environ.get('HTTPS_PROXY') else None),args=['--no-sandbox','--enable-unsafe-swiftshader','--host-resolver-rules=MAP terminal.local 127.0.0.1'])
 page=browser.new_page(viewport={'width':1600,'height':1000},accept_downloads=True);errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 page.goto(base,wait_until='domcontentloaded',timeout=60000);expect(page.locator('.source-button')).to_contain_text('8 feeds connected',timeout=45000);page.wait_for_timeout(2200)
 page.screenshot(path=str(out/'atlas.png'),full_page=True)
 passed('Eight real source connections load with satellite map and pinned desk')
 page.get_by_role('button',name='Live webcams',exact=False).first.click();expect(page.locator('.activity-item').first).to_contain_text('WLNG');page.locator('.activity-item').first.click()
 video=page.locator('.observation-card video');expect(video).to_be_visible(timeout=15000);page.wait_for_function("(()=>{const v=document.querySelector('.observation-card video');return v&&v.readyState>=3&&v.getVideoPlaybackQuality().totalVideoFrames>5})()",timeout=25000)
 frames=video.evaluate('(v)=>v.getVideoPlaybackQuality().totalVideoFrames');page.wait_for_timeout(2200);assert video.evaluate('(v)=>v.getVideoPlaybackQuality().totalVideoFrames')>frames
 expect(page.locator('.observation-card')).to_contain_text('Live HLS');page.screenshot(path=str(out/'traffic-video.png'),full_page=True);passed('Official continuous WLNG webcam decodes advancing live HLS frames')
 page.get_by_role('button',name='Add to camera wall',exact=False).click();dialog=page.get_by_role('dialog');expect(dialog).to_be_visible();expect(dialog.locator('video').first).to_be_visible(timeout=15000);page.screenshot(path=str(out/'video-wall.png'),full_page=True);page.keyboard.press('Escape');passed('Camera detail adds the selected real source to video wall')
 if page.get_by_role('button',name='Close observation',exact=True).count():page.get_by_role('button',name='Close observation',exact=True).click()
 page.get_by_role('button',name='Live TV',exact=True).click();video=page.locator('.observation-card video');expect(video).to_be_visible(timeout=15000);page.wait_for_function("(()=>{const v=document.querySelector('.observation-card video');return v&&v.readyState>=3&&v.getVideoPlaybackQuality().totalVideoFrames>10})()",timeout=30000)
 f=video.evaluate('(v)=>v.getVideoPlaybackQuality().totalVideoFrames');t=video.evaluate('(v)=>v.currentTime');page.wait_for_timeout(3500);assert video.evaluate('(v)=>v.currentTime')>t+1 and video.evaluate('(v)=>v.getVideoPlaybackQuality().totalVideoFrames')>f
 expect(page.locator('.observation-card')).to_contain_text('Live HLS');page.screenshot(path=str(out/'live-broadcast.png'),full_page=True);passed('Continuous official DW stream advances playback time and decoded video frames')
 page.get_by_role('button',name='Close observation',exact=True).click()
 search=page.get_by_role('textbox',name='Search the world');search.fill('United States')
 with page.expect_response(lambda r:'/api/country?code=USA' in r.url,timeout=25000) as response:
  page.get_by_role('button',name='United States of America',exact=False).first.click()
 country=response.value.json();assert country['status']=='available' and country['country']['code']=='USA'
 ids={i['id'] for i in country['indicators']};assert {'SP.POP.TOTL','NY.GDP.MKTP.CD'}.issubset(ids)
 assert all(isinstance(i['value'],(int,float)) and 2020<=i['year']<=2026 for i in country['indicators'])
 expect(page.locator('.observation-card')).to_contain_text('Washington');page.get_by_role('button',name='Indicators',exact=True).click();expect(page.locator('.indicator-list a')).to_have_count(len(country['indicators']),timeout=10000)
 if country.get('warnings') or len(country['indicators'])<6:expect(page.locator('.country-partial-notice')).to_be_visible()
 page.screenshot(path=str(out/'country-indicators.png'),full_page=True);passed('Country profile renders real dated indicators and visibly discloses partial provider data')
 page.get_by_role('button',name='Close observation',exact=True).click()
 radar=page.get_by_role('button',name='Weather radar',exact=False).filter(has=page.locator('.switch'));radar.click();expect(page.locator('.radar-timestamp')).to_contain_text('RADAR',timeout=15000);page.wait_for_timeout(1500);page.screenshot(path=str(out/'radar.png'),full_page=True);radar.click();passed('Weather radar fetches an observed frame and renders timestamped overlay')
 page.get_by_role('button',name='Add panel',exact=True).click();page.get_by_role('button',name='Markets',exact=False).filter(has=page.locator('svg')).last.click();page.wait_for_timeout(500)
 config=page.evaluate("JSON.parse(localStorage.getItem('turboworld.desk'))");assert any(c.get('kind')=='quotes' for c in config['panels'] if isinstance(c,dict)) if isinstance(config,dict) else any(c.get('kind')=='quotes' for c in config)
 passed('Live market panel can be added and its configuration persists')
 page.get_by_role('combobox',name='Aircraft filter',exact=True).select_option('military');assert page.get_by_role('combobox',name='Aircraft filter').input_value()=='military';page.get_by_role('combobox',name='Aircraft filter').select_option('all');passed('Aircraft category filters are interactive')
 mobile=browser.new_page(viewport={'width':390,'height':844});mobile.on('pageerror',lambda e:errors.append(str(e)));mobile.goto(base,wait_until='domcontentloaded');mobile.wait_for_timeout(5500);assert not mobile.evaluate('document.documentElement.scrollWidth>innerWidth');mobile.screenshot(path=str(out/'mobile-atlas.png'),full_page=True);mobile.get_by_role('button',name='Live webcams',exact=False).first.click();expect(mobile.locator('.activity-item').first).to_be_visible();mobile.locator('.activity-item').first.click();expect(mobile.locator('.observation-card')).to_be_visible();mobile.wait_for_function("(()=>{const v=document.querySelector('.observation-card video');return v&&v.readyState>=3&&v.getVideoPlaybackQuality().totalVideoFrames>5})()",timeout=25000);mobile.screenshot(path=str(out/'mobile-camera.png'),full_page=True);passed('Mobile global map, live shortcut, pulse drawer and real live camera work without overflow')
 assert not errors,errors;passed('No browser runtime errors during expanded workflows');(out/'results.json').write_text(json.dumps({'checks':checks,'errors':errors},indent=2));browser.close()
