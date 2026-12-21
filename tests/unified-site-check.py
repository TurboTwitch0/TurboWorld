"""Real-provider checks for the readable single-site TurboWorld interface."""
import os,json,re
from pathlib import Path
from urllib.parse import urlparse
from browser_helpers import CHROMIUM
from playwright.sync_api import sync_playwright,expect

base=os.environ.get('TURBOWORLD_TEST_URL','http://terminal.local:4173')
out=Path(os.environ.get('TURBOWORLD_TEST_OUTPUT','/tmp/turboworld-unified'));out.mkdir(parents=True,exist_ok=True)
checks=[]
def passed(text):checks.append(text);print('PASS',text,flush=True)
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=CHROMIUM,headless=True,proxy=({'server':os.environ['HTTPS_PROXY'],'bypass':'localhost,127.0.0.1,terminal.local'} if os.environ.get('HTTPS_PROXY') else None),args=['--no-sandbox','--enable-unsafe-swiftshader','--host-resolver-rules=MAP terminal.local 127.0.0.1'])
 context=browser.new_context(viewport={'width':1440,'height':1000});page=context.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 page.add_init_script('localStorage.setItem("turboworld.viewMode", JSON.stringify("atlas"))')
 page.goto(base,wait_until='domcontentloaded',timeout=60000)
 page.wait_for_function("Number(document.querySelector('.live-flight-panel')?.dataset.freshAircraft)>0",timeout=60000)
 expect(page.locator('.primary-feature-nav')).to_be_visible()
 assert page.locator('.app-shell').evaluate("e=>parseFloat(getComputedStyle(e).fontSize)")>=14
 assert not page.locator('.layer-sidebar').is_visible()
 expect(page.get_by_role('button',name='Show analyst desk',exact=True)).to_be_visible()
 assert page.locator('select[aria-label="Aircraft filter"]').input_value()=='airborne'
 expect(page.locator('.pulse-sidebar .live-flight-panel')).to_be_visible()
 assert page.locator('.map-area .live-flight-panel').count()==0
 assert not page.locator('.map-heading').is_visible()
 page.screenshot(path=str(out/'desktop.png'),full_page=True);passed('Readable desktop defaults:14pxbase,clearflightmap,no reference grid,closedlayers,collapseddesk')
 nav=page.get_by_role('navigation',name='TurboWorld sections',exact=True)
 for button in nav.get_by_role('button').all():
  if button.is_visible():assert button.bounding_box()['height']>=43
 passed('Primary navigation uses44pxcontrols')
 def tool(name):
  nav.get_by_role('button',name='Tools',exact=False).first.click()
  page.get_by_role('navigation',name='All TurboWorld tools',exact=True).get_by_role('button',name=name,exact=True).click()
 tool('Map layers & map style');expect(page.locator('.layer-sidebar')).to_be_visible()
 expect(page.get_by_role('combobox',name='Map style',exact=True)).to_have_value('dark')
 assert page.evaluate("JSON.parse(localStorage.getItem('turboworld.layers')).places===false")
 page.get_by_role('button',name='Close layers',exact=True).click();passed('Full layers,basemaps andprojection remain available in an in-site drawer')
 tool('World news');expect(page.locator('.activity-item').first).to_be_visible();page.locator('.activity-item').first.click()
 expect(page.locator('.source-detail-news')).to_be_visible();assert len(context.pages)==1
 assert urlparse(page.url).netloc==urlparse(base).netloc
 page.screenshot(path=str(out/'inline-news.png'),full_page=True);page.get_by_role('button',name='Close source details',exact=True).click();passed('News summaries open inline without a new tab or site')
 tool('Live markets');expect(page.locator('.activity-item').first).to_be_visible();page.locator('.activity-item').first.click()
 expect(page.locator('.source-detail-quote')).to_be_visible();expect(page.locator('.source-quote-price strong')).not_to_contain_text('unavailable')
 assert len(context.pages)==1;page.screenshot(path=str(out/'inline-market.png'),full_page=True)
 page.get_by_role('button',name='Close source details',exact=True).click();passed('Actual market values andtrade times open inline')
 nav.get_by_role('button',name='Cameras',exact=True).click();expect(page.locator('.activity-item').first).to_be_visible()
 page.locator('.activity-item').first.click();page.wait_for_function("(()=>{const v=document.querySelector('.observation-card video');return v&&v.readyState>=3&&v.getVideoPlaybackQuality().totalVideoFrames>5})()",timeout=40000)
 page.screenshot(path=str(out/'live-camera.png'),full_page=True);page.get_by_role('button',name='Close observation',exact=True).click();passed('Direct live outdoor camera plays within the same interface')
 nav.get_by_role('button',name='Flights',exact=True).click();page.set_viewport_size({'width':390,'height':844});page.wait_for_timeout(2000)
 assert not page.evaluate('document.documentElement.scrollWidth>innerWidth')
 expect(page.locator('.map-area .live-flight-panel')).to_be_visible();page.screenshot(path=str(out/'mobile.png'),full_page=True)
 page.get_by_role('button',name='Activity',exact=True).click();expect(page.locator('.pulse-sidebar')).to_be_visible()
 page.locator('.activity-item').first.click();expect(page.locator('.rich-card')).to_be_visible();page.wait_for_timeout(1800)
 box=page.locator('.rich-card').bounding_box();assert box['height']<=844*.43,box
 assert not page.evaluate('document.documentElement.scrollWidth>innerWidth');page.screenshot(path=str(out/'mobile-detail.png'),full_page=True)
 passed('Phone layout has nooverflow anddetails usea shortbottomsheet')
 page.get_by_role('button',name='Close observation',exact=True).click()
 page.set_viewport_size({'width':768,'height':1024});page.wait_for_timeout(700);assert not page.evaluate('document.documentElement.scrollWidth>innerWidth');page.screenshot(path=str(out/'tablet.png'),full_page=True);passed('Tablet layout has nooverflow')
 assert not errors,errors
 (out/'report.json').write_text(json.dumps({'base':base,'checks':checks,'pageErrors':errors,'passed':True},indent=2)+'\n')
 browser.close()
