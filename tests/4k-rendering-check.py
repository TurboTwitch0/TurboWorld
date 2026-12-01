"""Verify real 4K drawing buffers, Retina phone density and aircraft rendering."""
import json,os
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
base=os.environ.get('TW_4K_URL','http://127.0.0.1:4173');out=Path(os.environ.get('TW_4K_OUT','/tmp/tw-4k-proof'));out.mkdir(parents=True,exist_ok=True)
report={'url':base,'engine':'WebKit','screens':{},'errors':[],'passed':False}
proxy={'server':os.environ['HTTPS_PROXY'],'bypass':'localhost,127.0.0.1,terminal.local'} if os.environ.get('HTTPS_PROXY') else None
with sync_playwright() as p:
 browser=p.webkit.launch(executable_path=os.getenv('TURBOWORLD_WEBKIT_EXECUTABLE'),headless=True,proxy=proxy)
 def metrics(page):
  return page.evaluate('''()=>{const e=document.querySelector('.immersive-globe'),c=e.querySelector('.cesium-widget > canvas'),gl=c.getContext('webgl2')||c.getContext('webgl');return {cssWidth:c.clientWidth,cssHeight:c.clientHeight,width:gl.drawingBufferWidth,height:gl.drawingBufferHeight,dpr:devicePixelRatio,...e.dataset}}''')
 try:
  context=browser.new_context(viewport={'width':1920,'height':1080},device_scale_factor=2)
  page=context.new_page();page.set_default_timeout(30000);page.on('pageerror',lambda e:report['errors'].append(str(e)))
  page.goto(base,wait_until='domcontentloaded',timeout=90000)
  page.wait_for_function("Number(document.querySelector('.immersive-globe')?.dataset.aircraftIcons)>0",timeout=90000)
  page.wait_for_function("document.querySelector('.immersive-globe').dataset.bufferWidth==='3840' && document.querySelector('.immersive-globe').dataset.bufferHeight==='2160'",timeout=45000)
  expect(page.get_by_role('combobox',name='Map rendering quality')).to_have_value('4k')
  page.wait_for_timeout(5000);report['screens']['desktop4k']=metrics(page)
  assert (report['screens']['desktop4k']['width'],report['screens']['desktop4k']['height'])==(3840,2160)
  assert int(report['screens']['desktop4k']['aircraftIcons'])>0
  page.screenshot(path=str(out/'desktop-4k.png'))
  print('PASS Actual desktop drawing buffer3840x2160 and plane silhouettes',flush=True)
  page.get_by_role('button',name='Places',exact=True).click()
  page.get_by_role('textbox',name='Find a place',exact=True).fill('New York')
  page.locator('.cinema-places button').filter(has_text='New York').first.click()
  page.wait_for_function("JSON.parse(document.querySelector('.immersive-globe').dataset.view).height < 16000", timeout=20000)
  page.wait_for_function("document.querySelector('.immersive-globe')?.dataset.tilesLoaded==='true'",timeout=90000)
  report['screens']['city4k']=metrics(page)
  assert json.loads(report['screens']['city4k']['view'])['pitch'] < -89
  page.screenshot(path=str(out/'city-4k.png'))
  print('PASS City framing and close-up aircraft at4K',flush=True)
  quality=page.get_by_role('combobox',name='Map rendering quality');quality.select_option('speed')
  page.wait_for_function("document.querySelector('.immersive-globe').dataset.bufferWidth==='1920'",timeout=20000)
  report['screens']['speed']=metrics(page)
  page.locator('.cinema-flight-list button').first.click();page.wait_for_timeout(6500)
  expect(page.locator('.cinema-flight-hud')).to_be_visible()
  assert int(metrics(page)['nearbyModels'])<=16
  page.get_by_role('button',name='Cockpit',exact=True).click()
  expect(page.locator('.immersive-globe')).to_have_attribute('data-camera-mode','cockpit',timeout=20000)
  page.get_by_role('button',name='Free view',exact=True).click()
  print('PASS Quality switching, actual flight follow, bounded nearby3D models and cockpit',flush=True)
  await_source=page.locator('.cinema-flight-hud time').inner_text();report['sourceFlightTime']=await_source
  context.close()
  context=browser.new_context(viewport={'width':390,'height':844},device_scale_factor=3)
  page=context.new_page();page.on('pageerror',lambda e:report['errors'].append(str(e)))
  page.add_init_script('localStorage.setItem("turboworld.renderQuality",JSON.stringify("native"))')
  page.goto(base,wait_until='domcontentloaded',timeout=90000)
  page.wait_for_function("Number(document.querySelector('.immersive-globe')?.dataset.aircraftIcons)>0",timeout=90000)
  page.wait_for_function("document.querySelector('.immersive-globe').dataset.bufferWidth==='1170' && document.querySelector('.immersive-globe').dataset.bufferHeight==='2532'",timeout=45000)
  report['screens']['retinaPhone']=metrics(page)
  assert (report['screens']['retinaPhone']['width'],report['screens']['retinaPhone']['height'])==(1170,2532)
  assert not page.evaluate('document.documentElement.scrollWidth>innerWidth')
  for box in page.locator('.cinema-header > button,.cinema-header > select').all():
   r=box.bounding_box();assert r['x']>=0 and r['x']+r['width']<=391,r
  page.screenshot(path=str(out/'retina-phone.png'))
  print('PASS DPR3phone native buffer1170x2532 and visible quality/navigation controls',flush=True)
  context.close()
  assert not report['errors'],report['errors'];report['passed']=True
 finally:
  (out/'report.json').write_text(json.dumps(report,indent=2)+'\n');browser.close()
print(json.dumps({'passed':report['passed'],'errors':report['errors']},indent=2))
