"""Isolated request scheduling test: delayed unavailable feed, no invented traffic."""
import argparse,asyncio,json,os,time
from pathlib import Path
from urllib.parse import urlparse,parse_qs
from browser_helpers import CHROMIUM
from playwright.async_api import async_playwright
parser=argparse.ArgumentParser();parser.add_argument('--url',default=os.environ.get('TURBOWORLD_TEST_URL','http://terminal.local:4174'));parser.add_argument('--out',default=os.environ.get('TURBOWORLD_PERF_OUTPUT','/tmp/turboworld-cadence-check'));args=parser.parse_args()
parsed_target=urlparse(args.url)
if parsed_target.scheme not in ['http','https'] or not parsed_target.hostname or parsed_target.username or parsed_target.password or parsed_target.query or parsed_target.fragment:parser.error('Use a public HTTP(S) base URL without credentials, query strings or fragments.')
out=Path(args.out);out.mkdir(parents=True,exist_ok=True)
async def main():
 async with async_playwright() as p:
  browser=await p.chromium.launch(executable_path=CHROMIUM,headless=True,proxy=({'server':os.environ['HTTPS_PROXY'],'bypass':'localhost,127.0.0.1,terminal.local'} if os.environ.get('HTTPS_PROXY') else None),args=['--no-sandbox','--enable-unsafe-swiftshader','--host-resolver-rules=MAP terminal.local 127.0.0.1'])
  page=await browser.new_page(viewport={'width':1440,'height':1000});requests=[];active=0;max_active=0;errors=[];started=time.monotonic();page.on('pageerror',lambda error:errors.append(str(error).split('\n')[0]))
  fixture={'items':[],'source':'Controlled scheduling test','updatedAt':time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime()),'status':'unavailable','error':'Controlled test response: no traffic injected.'}
  async def intercept(route):
   nonlocal active,max_active
   if parse_qs(urlparse(route.request.url).query).get('kind')!=['flights']:
    await route.continue_();return
   row={'index':len(requests)+1,'startedMs':(time.monotonic()-started)*1000};requests.append(row);active+=1;max_active=max(max_active,active)
   try:
    if row['index']==1:await asyncio.sleep(9)
    await route.fulfill(status=200,content_type='application/json',headers={'Cache-Control':'no-store'},body=json.dumps(fixture))
    row['fulfilledMs']=(time.monotonic()-started)*1000
   finally:active-=1
  await page.route('**/api/feed?*',intercept)
  try:
   await page.goto(args.url,wait_until='domcontentloaded',timeout=60000)
   deadline=time.monotonic()+24
   while len(requests)<2 and time.monotonic()<deadline:await asyncio.sleep(.1)
   await asyncio.sleep(.3)
   spacing=requests[1]['startedMs']-requests[0]['startedMs'] if len(requests)>=2 else None
   first_latency=requests[0].get('fulfilledMs',0)-requests[0]['startedMs'] if requests else None
   result={'url':args.url,'fixture':'First flight response delayed9s, unavailable with empty items; no fabricated traffic.','firstResponseLatencyMs':first_latency,'firstToSecondRequestMs':spacing,'maxConcurrentFlightRequests':max_active,'requests':requests,'pageErrors':errors,'passed':bool(spacing is not None and 9000<=spacing<=12500 and max_active==1 and not errors),'comparison':'A response-then8swait loop would start request2 near17s. Target-start scheduling with a1s minimum rest starts it near10s.'}
   (out/'report.json').write_text(json.dumps(result,indent=2));print(json.dumps(result,indent=2),flush=True)
   if not result['passed']:raise SystemExit(1)
  finally:await browser.close()
asyncio.run(main())
