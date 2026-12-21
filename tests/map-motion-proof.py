"""Read-only motion proof from the public DOM diagnostics and actual map pixels."""
import argparse,json,os,time,math
from pathlib import Path
from urllib.parse import urlparse
from browser_helpers import CHROMIUM
from playwright.sync_api import sync_playwright

parser=argparse.ArgumentParser();parser.add_argument('--url',default=os.environ.get('TURBOWORLD_TEST_URL','http://terminal.local:4174'));parser.add_argument('--label',default='run');parser.add_argument('--out',default=os.environ.get('TURBOWORLD_PERF_OUTPUT','/tmp/turboworld-map-performance'));args=parser.parse_args();parsed_target=urlparse(args.url)
if parsed_target.scheme not in ['http','https'] or not parsed_target.hostname or parsed_target.username or parsed_target.password or parsed_target.query or parsed_target.fragment:parser.error('Use a public HTTP(S) base URL without credentials, query strings or fragments.')
out=Path(args.out)/args.label;out.mkdir(parents=True,exist_ok=True)
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=CHROMIUM,headless=True,proxy=({'server':os.environ['HTTPS_PROXY'],'bypass':'localhost,127.0.0.1,terminal.local'} if os.environ.get('HTTPS_PROXY') else None),args=['--no-sandbox','--enable-unsafe-swiftshader','--host-resolver-rules=MAP terminal.local 127.0.0.1'])
 page=b.new_page(viewport={'width':1440,'height':1000},device_scale_factor=1);errors=[];page.on('pageerror',lambda error:errors.append(str(error).split('\n')[0]));polls=[];page.on('request',lambda req:polls.append({'at':time.time(),'path':req.url.split('?')[0]}) if '/api/feed?' in req.url and 'kind=flights' in req.url else None)
 page.add_init_script('localStorage.setItem("turboworld.viewMode", JSON.stringify("atlas"))')
 page.goto(args.url,wait_until='domcontentloaded',timeout=60000)
 page.wait_for_function("document.querySelector('.source-button')?.textContent?.includes('feeds connected')",timeout=60000)
 def sample():
  return page.evaluate("""()=>{const data={...document.querySelector('.world-map').dataset};return {at:Date.now(),counters:data,motion:data.motionSample?JSON.parse(data.motionSample):null,rendered:data.renderedMotionSample?JSON.parse(data.renderedMotionSample):null}}""")
 # Use only public controls: avoid zooming an empty or changing scan area.
 auto_scan=page.get_by_role('checkbox',name='Auto-scan aircraft as I explore')
 if auto_scan.count():auto_scan.uncheck()
 page.locator('.activity-tabs').get_by_role('button',name='Aircraft',exact=True).click()
 page.wait_for_function("document.querySelectorAll('.activity-list .activity-item').length>0",timeout=30000)
 action_notes=['Disabled public auto-scan while choosing a real aircraft to keep the observed coverage area stable.']
 first=None
 for index in range(min(10,page.locator('.activity-list .activity-item').count())):
  page.locator('.activity-list .activity-item').nth(index).click();page.wait_for_timeout(1800)
  candidate=sample();point=candidate.get('motion') or {};rendered=candidate.get('rendered') or {}
  if (point.get('speedKnots') or 0)>100 and (point.get('ageMs') or 0)<12000 and rendered.get('source')=='rendered':
   first=candidate;action_notes.append('Selected a genuine moving aircraft through the public Aircraft activity list; selection centres the map at zoom7.');break
 if first is None:first=sample();action_notes.append('No moving rendered aircraft was confirmed from the first ten public activity items; result may be inconclusive.')
 canvas=page.locator('.world-map canvas').first;box=canvas.bounding_box();assert box
 zoom=page.get_by_role('button',name='Zoom in',exact=True)
 if zoom.count():
  for _ in range(2):zoom.first.click();page.wait_for_timeout(500)
  action_notes.append('Clicked public Zoom in control twice with500ms settling; no private map API was used.')
 else:
  for _ in range(2):page.mouse.move(box['x']+box['width']*.5,box['y']+box['height']*.48);page.mouse.wheel(0,-450);page.wait_for_timeout(600)
  action_notes.append('Zoomed at public canvas centre with two wheel gestures; no private map API was used.')
 page.wait_for_timeout(1800)
 samples=[]
 page.screenshot(path=str(out/'motion-before.png'))
 for _ in range(20):samples.append(sample());page.wait_for_timeout(400)
 page.screenshot(path=str(out/'motion-after.png'))
 pair=None;rendered_pair=None
 for i,a in enumerate(samples):
  for c in samples[i+1:]:
   x,y=a.get('motion'),c.get('motion')
   if not x or not y or x.get('id')!=y.get('id'):continue
   unchanged_source=all(x.get(k)==y.get(k) for k in ['sourceLon','sourceLat','sourceTime'])
   display_moved=abs(x.get('lon',0)-y.get('lon',0))>1e-9 or abs(x.get('lat',0)-y.get('lat',0))>1e-9
   screen_moved=math.hypot(x.get('screenX',0)-y.get('screenX',0),x.get('screenY',0)-y.get('screenY',0))
   if unchanged_source and display_moved and screen_moved>.25:
    if pair is None:pair={'first':a,'second':c,'screenDistancePixels':screen_moved,'elapsedMs':c['at']-a['at']}
    rx,ry=a.get('rendered'),c.get('rendered')
    if rx and ry and rx.get('source')=='rendered' and ry.get('source')=='rendered' and rx.get('id')==ry.get('id')==x.get('id'):
     rendered_distance=math.hypot(rx.get('screenX',0)-ry.get('screenX',0),rx.get('screenY',0)-ry.get('screenY',0))
     if rendered_distance>.5 and (rx.get('lon')!=ry.get('lon') or rx.get('lat')!=ry.get('lat')):
      rendered_pair={'first':a,'second':c,'renderedScreenDistancePixels':rendered_distance,'elapsedMs':c['at']-a['at']};break
  if rendered_pair:break
 pixel_difference=None
 try:
  from PIL import Image,ImageChops,ImageStat
  im1=Image.open(out/'motion-before.png').convert('RGB');im2=Image.open(out/'motion-after.png').convert('RGB');crop=(int(box['x']+40),int(box['y']+130),int(box['x']+box['width']-40),int(box['y']+box['height']-45));difference=ImageChops.difference(im1.crop(crop),im2.crop(crop));pixel_difference={'region':crop,'nonzeroBoundingBox':difference.getbbox(),'meanAbsoluteChannelDifference':ImageStat.Stat(difference).mean}
 except Exception as e:pixel_difference={'unavailable':str(e)}
 report={'url':args.url,'observedAtUTC':time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime()),'viewport':{'width':1440,'height':1000},'status':'rendered-motion-demonstrated' if rendered_pair else 'estimated-position-updated-only' if pair else 'inconclusive','initialDiagnostics':first,'actions':action_notes,'samples':samples,'sameSourceMovingDisplayPair':pair,'sameSourceMovingRenderedFeaturePair':rendered_pair,'screenshotDifference':pixel_difference,'flightRequests':polls,'pageErrors':errors,'limitations':['DOM diagnostics describe source-preserving rendered position estimates, not additional actual ADS-B observations.','Between-poll motion is estimated from source heading/speed and freezes after the configured maximum age.','Pixel changes can include other moving map elements or late-loading tiles; source-preserving diagnostic changes are the stronger evidence.','Software WebGL does not reproduce every user device.']};(out/'motion-report.json').write_text(json.dumps(report,indent=2));print(json.dumps(report,indent=2),flush=True);b.close()
 if not rendered_pair or errors:raise SystemExit(1)
