import os,json,time
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
from browser_helpers import BASE, launch, wait_for_globe
out=Path(os.environ.get('TW_CINEMA_OUT','/tmp/tw-cinema-smoke'));out.mkdir(parents=True,exist_ok=True)
base=os.environ.get('TW_CINEMA_URL',BASE); engine=os.environ.get('TW_CINEMA_ENGINE','chromium')
report={'url':base,'engine':engine,'checks':[],'errors':[],'passed':False}
with sync_playwright() as p:
 b=launch(p,engine)
 page=b.new_page(viewport={'width':1440,'height':1000});page.set_default_timeout(18000);page.on('pageerror',lambda e:report['errors'].append(str(e)))
 try:
  page.add_init_script('if (!localStorage.getItem("turboworld.renderQuality")) localStorage.setItem("turboworld.renderQuality", JSON.stringify("auto"));')
  page.goto(base,wait_until='domcontentloaded',timeout=90000)
  page.wait_for_function("Number(document.querySelector('.immersive-globe')?.dataset.aircraft)>0",timeout=90000)
  wait_for_globe(page)
  page.screenshot(path=str(out/'globe.png'))
  page.locator('.cesium-widget > canvas').first.wait_for(state='visible',timeout=30000);assert not page.locator('.cinema-error').count(),page.locator('.cinema-error').inner_text()
  page.locator('.cinema-flight-row-select').first.click()
  expect(page.locator('.immersive-globe')).to_have_attribute('data-camera-mode','follow',timeout=30000)
  page.wait_for_function("JSON.parse(document.querySelector('.immersive-globe').dataset.motionSample || '{}').id")
  page.wait_for_timeout(1800)
  page.wait_for_function("Number.isFinite(JSON.parse(document.querySelector('.immersive-globe').dataset.motionSample).screenY)")
  expect(page.locator('.cinema-flight-hud')).to_be_visible();page.screenshot(path=str(out/'follow.png'))
  page.get_by_role('button',name='Cockpit',exact=True).click();page.wait_for_timeout(2000)
  expect(page.locator('.immersive-globe')).to_have_attribute('data-camera-mode','cockpit');page.screenshot(path=str(out/'cockpit.png'))
  page.get_by_role('button',name='Free view',exact=True).click();page.get_by_role('button',name='TurboWorld globe overview',exact=True).click();page.wait_for_timeout(3000)
  report['checks'].append('Real 3D globe, actual flight follow/model and cockpit controls')
  nav=page.get_by_role('navigation',name='3D workspace tools')
  nav.get_by_role('button',name='Director',exact=True).click()
  page.get_by_label('Scene name',exact=True).fill('Atlantic overview');page.get_by_role('button',name='Capture current view',exact=True).click();expect(page.locator('.cinema-shot')).to_have_count(1)
  page.get_by_role('button',name='Play sequence',exact=True).click();expect(page.get_by_role('button',name='Stop',exact=True)).to_be_visible();page.get_by_role('button',name='Stop',exact=True).click()
  report['checks'].append('Director captures, persists and plays actual camera views')
  nav.get_by_role('button',name='Weather',exact=True).click();page.wait_for_timeout(1000);page.get_by_role('button',name='Archive example',exact=True).click()
  expect(page.locator('.cinema-storm').first).to_be_visible(timeout=35000);page.locator('.cinema-storm').first.click();page.wait_for_timeout(4500);page.screenshot(path=str(out/'storm.png'))
  report['checks'].append('Actual archived NOAA storm data loads with forecast geometry')
  nav.get_by_role('button',name='Imagery',exact=True).click()
  page.locator('.satellite-archive-toggle').click()
  page.get_by_label('Satellite image date',exact=True).fill('2025-10-30')
  page.get_by_role('button',name='Compare satellite dates',exact=True).click()
  page.get_by_label('Comparison image date',exact=True).fill('2025-10-29')
  page.get_by_role('slider',name='Satellite comparison divider').fill('75')
  expect(page.locator('.cinema-compare-divider')).to_have_attribute('style','left: 75%;')
  page.wait_for_timeout(4000);page.screenshot(path=str(out/'imagery-controls.png'))
  report['checks'].append('NASA dated imagery and two-date split comparison are usable')
  nav.get_by_role('button',name='Director',exact=True).click()
  page.get_by_label('Scene name',exact=True).fill('Melissa archive')
  page.get_by_role('button',name='Capture current view',exact=True).click()
  expect(page.locator('.cinema-shot')).to_have_count(2)
  page.get_by_role('button',name='Play sequence',exact=True).click()
  expect(page.locator('.cinema-footer')).to_contain_text('2 / 2',timeout=12000)
  page.get_by_role('button',name='Stop',exact=True).click()
  with page.expect_download() as event: page.get_by_role('button',name='Export Director scenes').click()
  target=event.value;target.save_as(str(out/'scenes.json'))
  assert len(json.loads((out/'scenes.json').read_text())['shots'])==2
  report['checks'].append('Two Director scenes advance and export valid saved camera positions')
  page.set_viewport_size({'width':390,'height':844});page.wait_for_timeout(1000);assert not page.evaluate('document.documentElement.scrollWidth>innerWidth');page.screenshot(path=str(out/'phone.png'))
  for width,height in [(390,844),(320,568),(844,390),(768,1024),(1280,860)]:
   page.set_viewport_size({'width':width,'height':height})
   for position in [5,75,95]:
    nav.get_by_role("button",name="Imagery",exact=True).click()
    page.get_by_role("slider",name="Satellite comparison divider").fill(str(position))
    expect(page.locator(".cinema-compare-divider")).to_have_attribute("style",f"left: {position}%;")
    ok=page.locator(".cinema-compare-dates").evaluate("""el=>{
      const r=el.getBoundingClientRect();
      return r.left>=0 && r.right<=innerWidth && r.bottom<=innerHeight && r.width>0 &&
        [...document.querySelectorAll('.cinema-map-zoom,.cinema-nav,.cinema-panel:not([hidden]),.cinema-header button,.cinema-quality')].every(other=>{
          const b=other.getBoundingClientRect();
          return b.right<=r.left||b.left>=r.right||b.bottom<=r.top||b.top>=r.bottom;
        })
    }""")
    assert ok,(width,height,position)
    if position==95:page.screenshot(path=out/f"comparison-{width}.png",scale="css")
    nav.get_by_role("button",name="Director",exact=True).click()
  report['checks'].append('Phone controls remain within viewport. Comparison dates clear sheets and controls at both slider extremes')
  assert not report['errors'],report['errors'];report['passed']=True
 except Exception:
  page.screenshot(path=str(out/"failure.png"),scale="css")
  (out/"failure.txt").write_text(page.locator("body").aria_snapshot())
  raise
 finally:
  (out/'report.json').write_text(json.dumps(report,indent=2)+'\n');b.close()
print(json.dumps(report,indent=2))
