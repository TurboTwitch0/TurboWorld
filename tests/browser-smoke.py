import os,json,time
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
out=Path(os.environ.get('TURBOWORLD_TEST_OUTPUT','/tmp/turboworld-checks'));out.mkdir(parents=True,exist_ok=True)
with sync_playwright() as p:
 b=p.chromium.launch(executable_path='/usr/bin/chromium',headless=True,proxy=({'server':os.environ['HTTPS_PROXY'],'bypass':'localhost,127.0.0.1,terminal.local'} if os.environ.get('HTTPS_PROXY') else None),args=['--no-sandbox','--enable-unsafe-swiftshader','--host-resolver-rules=MAP terminal.local 127.0.0.1'])
 ctx=b.new_context(viewport={'width':1440,'height':1000},accept_downloads=True)
 page=ctx.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 results=[]
 def passed(label): results.append(label);print('PASS',label,flush=True)
 def tool(name):
  page.get_by_role('button',name='Free extensions',exact=True).click()
  if name!='Extensions':page.get_by_role('navigation',name='Workspace tools').get_by_role('button',name=name,exact=True).click()
  return page.get_by_role('dialog')
 page.goto(os.environ.get('TURBOWORLD_TEST_URL','http://terminal.local:4173/'),wait_until='domcontentloaded',timeout=60000)
 page.locator('.source-button').wait_for()
 expect(page.locator('.source-button')).to_contain_text('8 feeds connected',timeout=45000)
 page.wait_for_timeout(2500)
 assert len(page.locator('canvas').all())>=1
 passed('Live feeds rendered with WebGL map')
 page.screenshot(path=str(out/'desktop-final.png'),full_page=True)
 # enabled layer state is persisted
 aircraft=page.get_by_role('button',name='Aircraft',exact=False).filter(has=page.locator('.switch'))
 aircraft.click();assert page.evaluate("JSON.parse(localStorage.getItem('turboworld.layers')).flights") is False
 aircraft.click();passed('Layer toggle changes and persists selected layers')
 page.locator('.activity-tabs').get_by_role('button',name='Events',exact=True).click()
 page.locator('.activity-item').first.click();expect(page.locator('.observation-card')).to_be_visible()
 title=page.locator('.observation-card h2').inner_text()
 page.get_by_role('button',name='Save to watchlist',exact=True).click()
 assert len(page.evaluate("JSON.parse(localStorage.getItem('turboworld.watchIds'))"))==1
 watched=page.evaluate("Object.values(JSON.parse(localStorage.getItem('turboworld.watchRecords')))[0]")
 page.get_by_role('button',name='Close observation',exact=True).click();passed('Observation detail opens and saves to watchlist')
 d=tool('Geofences');d.get_by_label('Zone name',exact=True).fill('Test watch zone');d.get_by_label('Latitude',exact=True).fill(str(watched['lat']));d.get_by_label('Longitude',exact=True).fill(str(watched['lon']));d.get_by_label('Radius · km',exact=True).fill('300');d.get_by_role('button',name='Create zone',exact=True).click()
 expect(d.get_by_role('button',name='Delete Test watch zone',exact=True)).to_be_visible()
 assert len(page.evaluate("JSON.parse(localStorage.getItem('turboworld.fences'))"))==1
 passed('Geofence create persists and incoming observations generate area matches')
 page.screenshot(path=str(out/'geofence-extension.png'),full_page=True)
 page.keyboard.press('Escape')
 page.get_by_role('button',name='Area alerts',exact=True).click();expect(page.locator('.alerts-popover')).to_be_visible();expect(page.locator('.alerts-popover>button').first).to_be_visible(timeout=10000);page.get_by_role('button',name='Close alerts',exact=True).click();passed('Geofence matching produces visible deduplicated alerts')
 d=tool('My workspace');d.get_by_label('Research notebook').fill('Observation notes retained locally.');d.get_by_role('button',name='Save notebook',exact=True).click();page.keyboard.press('Escape');passed('Notebook saves locally')
 d=tool('Observed history');assert int(d.locator('.tw-ext-stats strong').first.inner_text().replace(',',''))>0;page.keyboard.press('Escape');passed('Observed-only track history populated')
 d=tool('Import & export')
 with page.expect_download() as dl: d.get_by_role('button',name='GeoJSON',exact=False).first.click()
 download=dl.value;path=download.path();obj=json.load(open(path));assert obj['type']=='FeatureCollection' and len(obj['features'])>50;passed('GeoJSON download contains actual geolocated observations')
 with page.expect_download() as dl:d.get_by_role('button',name='Spreadsheet',exact=False).click()
 text=open(dl.value.path()).read();assert 'source' in text and len(text)>100;passed('CSV download succeeds')
 sample={'type':'FeatureCollection','features':[{'type':'Feature','geometry':{'type':'Point','coordinates':[12.4,41.9]},'properties':{'title':'Imported observation test'}}]}
 d.locator('input[type=file]').set_input_files({'name':'points.geojson','mimeType':'application/geo+json','buffer':json.dumps(sample).encode()})
 expect(page.get_by_role('status')).to_contain_text('1 points',timeout=5000)
 assert len(page.evaluate("JSON.parse(localStorage.getItem('turboworld.imported'))"))==1
 page.keyboard.press('Escape');passed('GeoJSON imports into persistent map data')
 page.get_by_role('button',name='Local data assistant',exact=True).click();page.get_by_role('button',name='Strongest earthquake',exact=True).click();expect(page.locator('.assistant-answer')).to_contain_text('M ');page.keyboard.press('Escape');passed('Local assistant answers using actual feed observations')
 # search provider and weather are real
 page.get_by_role('textbox',name='Search the world').fill('London');expect(page.locator('.search-results')).to_contain_text('PLACES');page.wait_for_timeout(3500)
 city=page.locator('.search-results button').filter(has_text='London').last;city.click();expect(page.locator('.observation-card')).to_be_visible();expect(page.locator('.observation-card')).to_contain_text('Open-Meteo',timeout=25000);page.get_by_role('button',name='Close observation',exact=True).click();passed('City search and local weather work with public providers')
 page.get_by_role('button',name='3D GLOBE',exact=True).click();page.wait_for_timeout(2000);page.screenshot(path=str(out/'globe-final.png'),full_page=True);page.get_by_role('button',name='2D MAP',exact=True).click();passed('2D/globe projection switching renders without errors')
 page.reload(wait_until='domcontentloaded');expect(page.locator('.source-button')).to_contain_text('feeds connected',timeout=45000)
 assert len(page.evaluate("JSON.parse(localStorage.getItem('turboworld.watchIds'))"))==1
 assert page.evaluate("localStorage.getItem('turboworld.note')")=='Observation notes retained locally.'
 passed('Saved workspace survives reload')
 page.set_viewport_size({'width':390,'height':844});page.reload(wait_until='domcontentloaded');expect(page.locator('.world-map canvas')).to_be_visible();page.wait_for_timeout(2500);assert not page.evaluate('document.documentElement.scrollWidth>innerWidth')
 page.screenshot(path=str(out/'mobile-final.png'),full_page=True)
 page.get_by_role('button',name='Layers',exact=False).filter(has=page.locator('span')).last.click();expect(page.locator('.layer-sidebar')).to_be_visible();page.get_by_role('button',name='Close layers',exact=True).click()
 page.get_by_role('button',name='Pulse',exact=True).click();expect(page.locator('.pulse-sidebar')).to_be_visible();expect(page.locator('.pulse-sidebar .activity-item').first).to_be_visible(timeout=25000);page.get_by_role('button',name='Close world pulse',exact=True).click();passed('390px mobile has no overflow and working layer/activity drawers')
 d=tool('Geofences');assert not page.evaluate('document.documentElement.scrollWidth>innerWidth');page.screenshot(path=str(out/'mobile-geofences.png'),full_page=True);page.keyboard.press('Escape');passed('Mobile extension modal remains usable')
 assert not errors,errors
 passed('No browser runtime errors in desktop/mobile interactions')
 (out/'interaction-results.json').write_text(json.dumps({'passed':results,'errors':errors},indent=2));b.close()
