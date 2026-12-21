"""Reproducible map scheduling/interaction benchmark; never changes application files.

Uses public DOM, actual network responses and browser performance APIs. rAF cadence is
not a guarantee that each WebGL frame was presented. Software rendering, feed size,
network/tile state, clock updates and uncached assets affect the result.
"""
import argparse,json,os,time,math,statistics,re
from pathlib import Path
from urllib.parse import urlparse,parse_qs
from browser_helpers import CHROMIUM
from playwright.sync_api import sync_playwright

parser=argparse.ArgumentParser();parser.add_argument('--url',default=os.environ.get('TURBOWORLD_TEST_URL','http://terminal.local:4174'));parser.add_argument('--label',default='run');parser.add_argument('--duration',type=float,default=15);parser.add_argument('--cadence-window',type=float,default=35);parser.add_argument('--out',default=os.environ.get('TURBOWORLD_PERF_OUTPUT','/tmp/turboworld-map-performance'));args=parser.parse_args()
parsed_target=urlparse(args.url)
if parsed_target.scheme not in ['http','https'] or not parsed_target.hostname or parsed_target.username or parsed_target.password or parsed_target.query or parsed_target.fragment:parser.error('Use a public HTTP(S) base URL without credentials, query strings or fragments.')
if not 13<=args.duration<=120 or not 15<=args.cadence_window<=180:parser.error('Use13–120seconds for the interaction window and15–180seconds for cadence.')
out=Path(args.out)/args.label;out.mkdir(parents=True,exist_ok=True)
feed_responses=[];flight_responses=[];api_requests=[];errors=[];failures=[];nav_start=time.monotonic()
def elapsed():return round((time.monotonic()-nav_start)*1000,2)
def percentile(values,p):
 if not values:return None
 values=sorted(values);index=(len(values)-1)*p;low=math.floor(index);high=math.ceil(index);return values[low]+(values[high]-values[low])*(index-low)
def response_received(response):
 parsed=urlparse(response.url)
 if parsed.path!='/api/feed':return
 query=parse_qs(parsed.query);kind=query.get('kind',['unknown'])[0];region=query.get('region',[None])[0]
 row={'atMs':elapsed(),'kind':kind,'region':region,'httpStatus':response.status}
 try:
  data=response.json();items=data.get('items',[]);row.update({'feedStatus':data.get('status'),'itemCount':len(items),'providerUpdatedAt':data.get('updatedAt')})
  if kind=='flights':
   points={item['id']:(item.get('lat'),item.get('lon')) for item in items if isinstance(item,dict) and item.get('id')}
   flight_responses.append({**row,'points':points})
 except Exception:row['payloadReadable']=False
 feed_responses.append(row)
def request_started(request):
 parsed=urlparse(request.url)
 if parsed.path=='/api/feed':
  query=parse_qs(parsed.query);api_requests.append({'atMs':elapsed(),'kind':query.get('kind',['unknown'])[0],'region':query.get('region',[None])[0]})

with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=CHROMIUM,headless=True,proxy=({'server':os.environ['HTTPS_PROXY'],'bypass':'localhost,127.0.0.1,terminal.local'} if os.environ.get('HTTPS_PROXY') else None),args=['--no-sandbox','--enable-unsafe-swiftshader','--host-resolver-rules=MAP terminal.local 127.0.0.1'])
 context=browser.new_context(viewport={'width':1440,'height':1000},device_scale_factor=1,locale='en-US')
 page=context.new_page();page.on('response',response_received);page.on('request',request_started);page.on('pageerror',lambda error:errors.append(str(error).split('\n')[0]));page.on('requestfailed',lambda request:failures.append({'host':urlparse(request.url).netloc,'path':urlparse(request.url).path[:160],'failure':request.failure}))
 page.add_init_script('''window.__twLongTasks=[];try{new PerformanceObserver(list=>{for(const entry of list.getEntries())window.__twLongTasks.push({startTime:entry.startTime,duration:entry.duration})}).observe({type:'longtask',buffered:true})}catch{};''')
 cdp=context.new_cdp_session(page);cdp.send('Performance.enable')
 page.add_init_script('localStorage.setItem("turboworld.viewMode", JSON.stringify("atlas"))')
 nav_start=time.monotonic();page.goto(args.url,wait_until='domcontentloaded',timeout=60000)
 source_ready=True
 try:page.wait_for_function("document.querySelector('.source-button')?.textContent?.includes('feeds connected')",timeout=45000)
 except Exception:source_ready=False
 source_settled_ms=elapsed();page.wait_for_timeout(8000)
 source_text=page.locator('.source-button').inner_text() if page.locator('.source-button').count() else None
 canvas=page.locator('.world-map canvas').first
 if not canvas.count():canvas=page.locator('canvas.maplibregl-canvas').first
 if not canvas.count():
  report={'label':args.label,'url':args.url,'status':'blocked','reason':'No public map canvas rendered','sourceText':source_text,'errors':errors,'feedResponses':feed_responses};(out/'report.json').write_text(json.dumps(report,indent=2));print(json.dumps(report,indent=2),flush=True);browser.close();raise SystemExit(1)
 box=canvas.bounding_box();assert box
 renderer=canvas.evaluate('''canvas=>{const gl=canvas.getContext('webgl2')||canvas.getContext('webgl');if(!gl)return null;const info=gl.getExtension('WEBGL_debug_renderer_info');return {renderer:info?gl.getParameter(info.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER),vendor:info?gl.getParameter(info.UNMASKED_VENDOR_WEBGL):gl.getParameter(gl.VENDOR),version:gl.getParameter(gl.VERSION),width:canvas.width,height:canvas.height,cssWidth:canvas.clientWidth,cssHeight:canvas.clientHeight,dataset:{...canvas.dataset}}}''')
 def metrics():return {entry['name']:entry['value'] for entry in cdp.send('Performance.getMetrics')['metrics'] if entry['name'] in ['JSHeapUsedSize','JSHeapTotalSize','ScriptDuration','LayoutDuration','RecalcStyleDuration','TaskDuration','LayoutCount','RecalcStyleCount','Nodes']}
 before_metrics=metrics();page.screenshot(path=str(out/'before.png'))
 page.evaluate('''duration=>{window.__twMeasurement={start:performance.now(),end:null,intervals:[],heapSamples:[],raf:null,last:null};const m=window.__twMeasurement;function sample(t){if(m.last!==null)m.intervals.push(t-m.last);m.last=t;if(performance.memory&&(!m.heapSamples.length||t-m.heapSamples.at(-1).at>1000))m.heapSamples.push({at:t,bytes:performance.memory.usedJSHeapSize});if(m.end===null)m.raf=requestAnimationFrame(sample)}m.raf=requestAnimationFrame(sample);setTimeout(()=>{m.end=performance.now();cancelAnimationFrame(m.raf)},duration)}''',args.duration*1000)
 phase_start=time.monotonic();phase_nav_ms=elapsed();x=box['x']+box['width']*.55;y=box['y']+min(box['height']*.45,420)
 actions=[]
 def wait_until(offset):
  left=phase_start+offset-time.monotonic()
  if left>0:page.wait_for_timeout(left*1000)
 def drag(dx,dy):
  page.mouse.move(x,y);page.mouse.down()
  for step in range(1,13):page.mouse.move(x+dx*step/12,y+dy*step/12);page.wait_for_timeout(16)
  page.mouse.up()
 for offset,name,action in [(1.5,'pan-left',lambda:drag(-120,25)),(5,'pan-right',lambda:drag(120,-25)),(8,'pan-up',lambda:drag(0,-90)),(10.5,'zoom-out',lambda:(page.mouse.move(x,y),page.mouse.wheel(0,550))),(12.3,'zoom-in',lambda:(page.mouse.move(x,y),page.mouse.wheel(0,-550)))]:
  if offset>=args.duration:continue
  wait_until(offset);at=elapsed();action();actions.append({'name':name,'startedAtNavigationMs':at,'finishedAtNavigationMs':elapsed(),'x':round(x,1),'y':round(y,1)})
 page.wait_for_function('window.__twMeasurement.end!==null',timeout=30000)
 measurement=page.evaluate('''()=>{const m=window.__twMeasurement;return {...m,raf:undefined,longTasks:window.__twLongTasks.filter(t=>t.startTime>=m.start&&t.startTime<m.end),domMapData:{...document.querySelector('.world-map')?.dataset}}}''');after_metrics=metrics();page.screenshot(path=str(out/'after.png'))
 # Remain idle until the cadence window contains at least one normal refresh opportunity.
 wait_until(args.cadence_window);page.wait_for_timeout(500)
 footer=page.locator('.system-bar').inner_text() if page.locator('.system-bar').count() else None
 dataset_ui=page.locator('.metric-tile,.stat-card,.desk-panel header,.atlas-layer-controls,.map-summary,.live-counters').all_text_contents()
 sample=measurement['intervals'];tasks=measurement['longTasks'];cadence=[entry['atMs'] for entry in api_requests if entry['kind']=='flights'];moved=None;common=None
 if len(flight_responses)>1:
  first,last=flight_responses[0]['points'],flight_responses[-1]['points'];ids=set(first)&set(last);common=len(ids);moved=sum(first[id]!=last[id] for id in ids)
 flight_public=[{key:value for key,value in entry.items() if key!='points'} for entry in flight_responses]
 report={'label':args.label,'url':args.url,'status':'measured','observedAtUTC':time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime()),'browserVersion':browser.version,'viewport':{'width':1440,'height':1000,'deviceScaleFactor':1},'flags':['--no-sandbox','--enable-unsafe-swiftshader','--host-resolver-rules=MAP terminal.local 127.0.0.1'],'freshContext':True,'sourceReadiness':{'settledBeforeWarmup':source_ready,'settledAtNavigationMs':source_settled_ms,'extraWarmupMs':8000,'sourceText':source_text},'renderer':renderer,'canvasBoundingBox':box,'measurement':{'requestedDurationMs':args.duration*1000,'actualDurationMs':measurement['end']-measurement['start'],'phaseStartedAtNavigationMs':phase_nav_ms,'rafSampleCount':len(sample),'medianFrameIntervalMs':percentile(sample,.5),'p95FrameIntervalMs':percentile(sample,.95),'p99FrameIntervalMs':percentile(sample,.99),'maxFrameIntervalMs':max(sample) if sample else None,'meanSchedulingFPS':1000/statistics.mean(sample) if sample else None,'framesOver50ms':sum(v>50 for v in sample),'framesOver100ms':sum(v>100 for v in sample),'longTaskCount':len(tasks),'longTaskDurationMs':sum(t['duration'] for t in tasks),'longestTaskMs':max([t['duration'] for t in tasks],default=0),'heapPeakSampleBytes':max([h['bytes'] for h in measurement['heapSamples']],default=None),'cdpBefore':before_metrics,'cdpAfter':after_metrics,'cdpDurationDeltas':{key:after_metrics[key]-before_metrics[key] for key in ['ScriptDuration','LayoutDuration','TaskDuration','RecalcStyleDuration'] if key in before_metrics and key in after_metrics},'actions':actions,'domMapData':measurement.get('domMapData')},'feedResponses':feed_responses,'flightPolling':{'requestNavigationTimesMs':cadence,'requestIntervalsMs':[cadence[i]-cadence[i-1] for i in range(1,len(cadence))],'responses':flight_public,'commonAircraftFirstLast':common,'changedCoordinatesFirstLast':moved,'observationWindowMs':elapsed()},'datasetUI':dataset_ui,'footer':footer,'pageErrors':errors,'failedRequests':failures[:30],'limitations':['requestAnimationFrame cadence measures browser main-thread scheduling, not guaranteed WebGL frame presentation.','Chromium uses software SwiftShader; results do not predict GPU-equipped user devices.','This is a single run per target with actual external data and network/tile variability.','JS heap metrics exclude GPU/native memory; no forced garbage collection is performed.','Flight request cadence alone cannot prove or disprove animation/interpolation between actual reports.','Loaded reference catalogue count differs from points actually rendered in the current viewport.']}
 (out/'raw-timing.json').write_text(json.dumps(measurement,indent=2));(out/'report.json').write_text(json.dumps(report,indent=2));print(json.dumps(report,indent=2),flush=True);browser.close()
