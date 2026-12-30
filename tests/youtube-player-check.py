"""Controlled iframe protocol regression; it does not claim provider playback."""
import os,json
from urllib.parse import urlparse
from pathlib import Path
from browser_helpers import launch
from playwright.sync_api import sync_playwright,expect
out=Path(os.environ.get('TURBOWORLD_TEST_OUTPUT','/tmp/turboworld-youtube-status-check'));out.mkdir(exist_ok=True,parents=True)
base=os.environ.get('TURBOWORLD_TEST_URL','http://terminal.local:4173').rstrip('/')
parsed=urlparse(base)
if parsed.scheme not in ['http','https'] or not parsed.hostname or parsed.username or parsed.password:raise ValueError('Use a local Vite HTTP(S) URL without credentials')
origin=parsed.scheme+'://'+parsed.netloc
checks=[]
with sync_playwright() as p:
 b=launch(p,os.getenv("TW_ENGINE","chromium"))
 page=b.new_page(viewport={'width':900,'height':700});page.clock.install();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 page.route('https://www.youtube-nocookie.com/embed/**',lambda route:route.fulfill(status=200,content_type='text/html',body='<!doctype html><html><body>Controlled YouTube iframe API fixture. No media.</body></html>'))
 harness=base+'/_youtube-protocol'
 page.route(harness,lambda route:route.fulfill(status=200,content_type='text/html',body='<!doctype html><main></main>'))
 page.goto(harness,wait_until='domcontentloaded')
 page.evaluate("""async()=> {
   const {default: Refresh} = await import('/@react-refresh');
   Refresh.injectIntoGlobalHook(window);
   window.$RefreshReg$=()=>{};
   window.$RefreshSig$=()=>type=>type;
   window.__vite_plugin_react_preamble_installed__ = true;
 }""")
 page.evaluate('''async()=>{const[{default:React},rootModule,{default:Player}]=await Promise.all([import('/node_modules/.vite/deps/react.js'),import('/node_modules/.vite/deps/react-dom_client.js'),import('/src/CameraPlayer.tsx')]);const node=document.createElement('div');node.style.cssText='position:fixed;inset:0;z-index:999999;background:#07121a;padding:20px;overflow:auto;';document.body.append(node);window.__ytTest={React,Player,node,root:(rootModule.createRoot||rootModule.default.createRoot)(node)};window.__ytTest.show=(details,compact=false)=>window.__ytTest.root.render(React.createElement(Player,{compact,onSelectAlternative:cam=>window.__ytTest.selected=cam.id,camera:{id:'fixture-camera',kind:'cameras',title:'Controlled camera protocol',lat:0,lon:0,source:'TEST FIXTURE',description:'No provider video',details}}));window.__ytTest.show({mode:'video',mediaType:'youtube',youtubeVideoId:'dfVK7ld38Ys',continuousLive:true,verifiedLive:true})}''')
 validation=page.evaluate('''async()=>{const m=await import('/src/YouTubePlayer.tsx');return {video:m.youtubeVideoId('https://youtu.be/dfVK7ld38Ys'),channel:m.youtubeChannelId('https://www.youtube.com/channel/UCfNoVlW5-BHsoCKTGs_F0WQ/live'),bad:[m.youtubeVideoId('javascript:alert(1)'),m.youtubeVideoId('https://www.youtube.com.evil.test/watch?v=dfVK7ld38Ys'),m.youtubeVideoId('https://user:pass@www.youtube.com/watch?v=dfVK7ld38Ys'),m.youtubeChannelId('https://youtube-nocookie.com.evil.test/embed/live_stream?channel=UCfNoVlW5-BHsoCKTGs_F0WQ')]}}''')
 assert validation['video']=='dfVK7ld38Ys' and validation['channel']=='UCfNoVlW5-BHsoCKTGs_F0WQ' and validation['bad']==[None]*4;checks.append('Video/channel parsing rejects script URLs, credentials and lookalike hosts')
 catalog=page.evaluate("""async () => {
   const {featuredCameras} = await import('/src/featuredCameras.ts');
   const {matchesCameraFilter} = await import('/src/cameras.ts');
   const {youtubeVideoId, youtubeChannelId} = await import('/src/YouTubePlayer.tsx');
   return featuredCameras.filter(c => c.details.mediaType === 'youtube').map(c => {
     const d = c.details;
     const target = d.youtubeChannelId || d.youtubeVideoId;
     const parsed = d.youtubeChannelId ? youtubeChannelId(c.url) : youtubeVideoId(c.url);
     return {id:c.id, target, valid:target === parsed && c.url === d.streamUrl &&
       d.verifiedVideoId === youtubeVideoId(d.verifiedVideoId) &&
       (!d.youtubeVideoId || d.youtubeVideoId === d.verifiedVideoId) &&
       matchesCameraFilter(c, 'youtube') && !matchesCameraFilter(c, 'live')};
   });
 }""")
 assert len(catalog)==len({c['id'] for c in catalog})==len({c['target'] for c in catalog})==16
 assert all(c["valid"] for c in catalog), [c for c in catalog if not c["valid"]]
 checks.append("16 distinct operator links match their embeds and stay out of the playback-verified filter")
 extra=page.evaluate("""async () => {
   const {cameraDirectory, natureCameras} = await import('/src/featuredCameras.ts');
   const {matchesCameraFilter} = await import('/src/cameras.ts');
   const {youtubeVideoId} = await import('/src/YouTubePlayer.tsx');
   const all = cameraDirectory([]);
   return natureCameras.map(c => {
     const d = c.details;
     return {id:c.id, target:d.youtubeVideoId, valid:
       all.filter(other => other.id === c.id).length === 1 &&
       youtubeVideoId(c.url) === d.youtubeVideoId && d.youtubeVideoId === d.verifiedVideoId &&
       d.sourceLiveVerified === true && d.livePlaybackVerified === false &&
       !!d.operator && new URL(d.sourcePage).protocol === 'https:' && Number.isFinite(Date.parse(d.liveVerifiedAt)) &&
       matchesCameraFilter(c, 'youtube') && !matchesCameraFilter(c, 'live')};
   });
 }""")
 assert len(extra)>=6 and all(c["valid"] for c in extra),extra
 assert len(set(c["target"] for c in catalog+extra))==len(catalog)+len(extra)
 assert len(set(c["id"] for c in catalog+extra))==len(catalog)+len(extra)
 checks.append(f'{len(extra)} additional camera listings retain distinct provider IDs without claiming playback')
 player=page.locator('.tw-youtube-player');expect(player).to_be_visible();frame=page.frame_locator('iframe');frame.locator('body').wait_for();page.wait_for_timeout(200)
 assert player.get_attribute('data-live-confirmed')=='false';checks.append('Iframe load and static live flags alone never claim LIVE')
 page.evaluate('''()=>window.dispatchEvent(new MessageEvent('message',{origin:'https://www.youtube-nocookie.com',source:window,data:JSON.stringify({event:'infoDelivery',info:{playerState:1,currentTime:10,videoData:{isLive:true}}})}))''');page.wait_for_timeout(100);assert player.get_attribute('data-live-confirmed')=='false';checks.append('Trusted-looking origin with wrong window source is ignored')
 def event(data):
  target=next((f for f in page.frames if 'youtube-nocookie.com/embed' in f.url),None)
  if target is None:target=page.wait_for_event('framenavigated',predicate=lambda f:'youtube-nocookie.com/embed' in f.url)
  target.evaluate("arg=>parent.postMessage(JSON.stringify(arg.data),arg.origin)",{'data':data,'origin':origin});page.wait_for_timeout(100)
 event({'event':'infoDelivery','info':{'playerState':1,'currentTime':10,'videoData':{'isLive':True}}})
 assert player.get_attribute('data-live-confirmed')=='false'
 checks.append('One live metadata message without advancing media time is not confirmation')
 event({'event':'infoDelivery','info':{'playerState':1,'currentTime':10,'videoData':{'isLive':False}}})
 expect(player.locator('[role=status]')).to_have_text('Connecting to YouTube')
 checks.append('Recordings also need advancing playback to claim Playing')
 event({'event':'infoDelivery','info':{'playerState':1,'currentTime':10.25,'videoData':{'isLive':False}}});expect(player.locator('[role=status]')).to_have_text('Playing YouTube');assert player.get_attribute('data-live-confirmed')=='false';checks.append('Playing a recording does not inherit LIVE from catalogue flags')
 event({'event':'infoDelivery','info':{'playerState':3,'currentTime':10,'videoData':{'isLive':True}}});assert player.get_attribute('data-live-confirmed')=='false';checks.append('A genuinely live source buffering is not labelled playing LIVE')
 event({'event':'infoDelivery','info':{'playerState':1,'currentTime':11,'videoData':{'isLive':True}}});expect(player.locator('[role=status]')).to_have_text('Live YouTube');assert player.get_attribute('data-live-confirmed')=='true';checks.append('Only PLAYING plus current provider isLive metadata enables LIVE')
 event({'event':'onStateChange','info':2});expect(player.locator('[role=status]')).to_have_text('Paused');assert player.get_attribute('data-live-confirmed')=='false';checks.append('Paused streams stop reporting LIVE')
 event({'event':'onStateChange','info':1})
 expect(player.locator('[role=status]')).to_have_text('Connecting to YouTube')
 event({'event':'infoDelivery','info':{'currentTime':11.5}})
 expect(player.locator('[role=status]')).to_have_text('Live YouTube')
 checks.append('A paused stream must show new progress before displaying Live again')
 # A seek, timestamp reset or jump to the live edge is a new baseline.
 event({'event':'infoDelivery','info':{'currentTime':671}})
 expect(player.locator('[role=status]')).to_have_text('Connecting to YouTube')
 event({'event':'infoDelivery','info':{'currentTime':671.3}})
 expect(player.locator('[role=status]')).to_have_text('Live YouTube')
 event({'event':'infoDelivery','info':{'currentTime':0}})
 expect(player.locator('[role=status]')).to_have_text('Connecting to YouTube')
 event({'event':'infoDelivery','info':{'currentTime':0.3}})
 expect(player.locator('[role=status]')).to_have_text('Live YouTube')
 page.evaluate("""() => {
   Object.defineProperty(document,'hidden',{value:true, configurable:true});
   document.dispatchEvent(new Event('visibilitychange'));
 }""")
 event({'event':'infoDelivery','info':{'playerState':1,'currentTime':0.6,'videoData':{'isLive':True}}})
 expect(player.locator('[role=status]')).to_have_text('Paused')
 page.evaluate("delete document.hidden;document.dispatchEvent(new Event('visibilitychange'))")
 expect(player.locator('[role=status]')).to_have_text('Paused')
 checks.append('Seeks, restarts and late messages while hidden never count as current playback')
 event({'event':'onError','info':150});expect(player.locator('[role=status]')).to_have_text('Stream unavailable');expect(player).to_contain_text('YouTube did not allow this stream to play here');checks.append('Provider refusal is disclosed with a user-operated official source link')
 options=player.locator(".tw-youtube-other")
 expect(options).to_be_visible()
 assert page.evaluate("!window.__ytTest.selected")
 options.locator("summary").click()
 expect(options.get_by_role("button")).to_have_count(3)
 options.get_by_role("button").first.click()
 assert page.evaluate("""async() => {
   const {nearbyDirect} = await import('/src/directCameras.ts');
   const {publicCameras} = await import('/src/publicCameraDirectory.js');
   const oslo = publicCameras.find(c => c.id === 'vegvesen-0329007_1');
   const agder = publicCameras.find(c => c.id === 'vegvesen-1029002_1');
   const fake = {...structuredClone(agder), id:'custom-test', lat:oslo.lat+0.0001, lon:oslo.lon};
   const options = nearbyDirect(oslo, new Set([agder.id]), [fake, ...publicCameras]);
   return options.length === 3 && options[0].camera.id === 'vegvesen-3000806_1' &&
     new Set(options.map(({camera}) => camera.details.region)).size === 3 &&
     options.every(({camera,distance},i) => camera.details.livePlaybackVerified &&
       camera.details.mediaType === 'hls' && ![fake.id, oslo.id, agder.id].includes(camera.id) &&
       distance > 0 && (i === 0 || distance >= options[i-1].distance));
 }""")
 checks.append('Regional suggestions require an original verified stream and exclude occupied views')
 assert page.evaluate("""async() => {
   const {featuredCameras} = await import('/src/featuredCameras.ts');
   const {directCameras} = await import('/src/directCameras.ts');
   const d = featuredCameras.find(c => c.id === window.__ytTest.selected)?.details;
   const custom = {id:'caltrans-3-1',source:'Caltrans',details:{region:'california',mediaType:'hls',
     status:'available',streamUrl:'https://wzmedia.dot.ca.gov.example.com/no.m3u8'}};
   return d?.livePlaybackVerified && d.mediaType === 'hls' &&
     directCameras([custom]).every(c => c.id !== custom.id && c.details.mediaType === 'hls');
 }""")
 checks.append("Blocked source alternatives require selection and exclude custom stream hosts")
 event({'event':'infoDelivery','info':{'playerState':-1,'currentTime':11,'videoData':{'isLive':True}}});event({'event':'onStateChange','info':3});event({'event':'onReady'});event({'event':'onAutoplayBlocked'});expect(player.locator('[role=status]')).to_have_text('Stream unavailable');expect(player).to_contain_text('YouTube did not allow this stream to play here');checks.append('Idle, buffering, ready and autoplay metadata cannot erase a provider denial')
 event({'event':'infoDelivery','info':{'playerState':1,'currentTime':11,'videoData':{'isLive':True}}})
 expect(player.locator('[role=status]')).to_have_text('Stream unavailable')
 event({'event':'infoDelivery','info':{'currentTime':12}})
 expect(player.locator('[role=status]')).to_have_text('Live YouTube')
 checks.append('Actual PLAYING and fresh time progress recover a provider-error latch')
 event({'event':'infoDelivery','info':{'currentTime':12.5,'videoData':{'isLive':True,'video_id':'dfVK7ld38Ys'}}})
 event({'event':'infoDelivery','info':{'playerState':1,'currentTime':15,'videoData':{'isLive':True,'video_id':'XvQ_o3m7_5c'}}})
 expect(player.locator('[role=status]')).to_have_text('Connecting to YouTube')
 event({'event':'infoDelivery','info':{'currentTime':15.5}})
 expect(player.locator('[role=status]')).to_have_text('Live YouTube')
 checks.append('A changed broadcast in the same frame cannot reuse progress from a previous video')
 # Offset only wall time, keeping the provider clock and timers independent.
 page.evaluate("() => { const original=Date.now; window.offset=60*60*1000; Date.now=()=>original()+window.offset }")
 page.clock.fast_forward(1400)
 expect(player.locator('[role=status]')).to_have_text('Live YouTube')
 page.evaluate("window.offset=-60*60*1000")
 page.clock.fast_forward(21000)
 expect(player.locator('[role=status]')).to_have_text('Stream unavailable')
 page.evaluate("window.offset=0")
 event({'event':'infoDelivery','info':{'currentTime':16}})
 expect(player.locator('[role=status]')).to_have_text('Live YouTube')
 checks.append('Wall-clock adjustments neither create nor hide a playback stall')
 event({'event':'onStateChange','info':0})
 page.clock.fast_forward(21000)
 expect(player).to_contain_text('broadcast has ended')
 checks.append('An ended broadcast retains its actual cause after the stall timeout')
 event({'event':'onError','info':150});player.get_by_role('button',name='Play stream',exact=True).click();event({'event':'onStateChange','info':-1});expect(player.locator('[role=status]')).to_have_text('Connecting to YouTube');checks.append('An explicit user play attempt clears a provider-error latch')
 assert player.get_by_role('button',name='Start recording',exact=False).count()==0;checks.append('YouTube sources do not offer unsupported local recording')
 page.evaluate("window.__ytTest.show({mode:'video',mediaType:'youtube',youtubeChannelId:'UCfNoVlW5-BHsoCKTGs_F0WQ',continuousLive:true})");expect(player.locator('iframe')).to_have_attribute('src',__import__('re').compile('.*embed/live_stream.*channel=UCfNoVlW5-BHsoCKTGs_F0WQ.*'));assert player.get_attribute('data-live-confirmed')=='false';checks.append('Validated stable channel embeds work and reset prior playback status')
 event({'event':'infoDelivery','info':{'playerState':-1,'currentTime':0,'videoData':{'isLive':True}}});page.clock.fast_forward(21000);expect(player.locator('[role=status]')).to_have_text('Stream unavailable');expect(player).to_contain_text('has not started on this connection')
 event({'event':'infoDelivery','info':{'playerState':-1,'currentTime':0,'videoData':{'isLive':True}}});event({'event':'onStateChange','info':3});event({'event':'onReady'});event({'event':'onAutoplayBlocked'});expect(player.locator('[role=status]')).to_have_text('Stream unavailable');expect(player).to_contain_text('has not started on this connection');checks.append('A 20-second stall remains unavailable through repeated idle, buffering and ready metadata')
 event({'event':'infoDelivery','info':{'playerState':1,'currentTime':0,'videoData':{'isLive':True}}});expect(player.locator('[role=status]')).to_have_text('Stream unavailable');checks.append('PLAYING without advancing time cannot erase a stalled-stream failure')
 event({'event':'infoDelivery','info':{'currentTime':1}});expect(player.locator('[role=status]')).to_have_text('Live YouTube');checks.append('Genuinely increasing media time recovers the stalled-stream latch')
 page.clock.fast_forward(21000);expect(player.locator('[role=status]')).to_have_text('Stream unavailable');player.get_by_role('button',name='Play stream',exact=True).click();event({'event':'onStateChange','info':-1});expect(player.locator('[role=status]')).to_have_text('Connecting to YouTube');checks.append('Explicit user retry also clears a stalled-stream failure')
 page.evaluate("window.__ytTest.show({mode:'video',mediaType:'youtube',youtubeVideoId:'bad<script>'})");expect(player).to_contain_text('Invalid YouTube video or channel identifier');assert player.locator('iframe').count()==0;checks.append('Malformed video identifiers cannot create an iframe')
 page.evaluate("""() => {
   const test = window.__ytTest;
   test.node.style.width = '188px';
   test.show({mode:'video',mediaType:'youtube',youtubeVideoId:'dfVK7ld38Ys'},true);
 }""")
 expect(player).to_contain_text("Expand this panel")
 expect(player.locator("iframe")).to_have_count(0)
 page.evaluate("window.__ytTest.node.style.width = '320px'")
 start=player.get_by_role("button",name="Play stream",exact=True)
 expect(start).to_be_visible()
 page.clock.fast_forward(25000)
 expect(player.locator("iframe")).to_have_count(0)
 expect(player).not_to_contain_text("unavailable")
 assert start.bounding_box()['height'] >= 44
 checks.append('Small or idle wall tiles never request provider playback or start a stall timer')
 start.click()
 frame.locator('body').wait_for()
 expect(player.locator('iframe')).to_have_attribute('src',__import__('re').compile('.*autoplay=0.*'))
 box=player.locator('iframe').bounding_box()
 assert box['height'] >= 200 and box['width'] >= 200,box
 target=next(f for f in page.frames if 'youtube-nocookie.com/embed' in f.url)
 target.evaluate("""() => {
   window.commands = [];
   addEventListener('message', e => {
     const d = JSON.parse(e.data);
     if (d.event === 'command') commands.push(d.func);
   });
 }""")
 page.evaluate("window.__ytTest.node.style.paddingTop='920px'")
 page.evaluate("window.__ytTest.node.scrollTop=0")
 page.wait_for_timeout(150)
 event({'event':'onReady'})
 assert 'playVideo' not in target.evaluate("commands")
 page.clock.fast_forward(24000)
 expect(player).not_to_contain_text("unavailable")
 page.evaluate("window.__ytTest.node.style.paddingTop='20px'")
 target.wait_for_function("commands.includes('playVideo')",timeout=5000)
 event({'event':'onStateChange','info':2})
 page.evaluate("window.__ytTest.node.style.paddingTop='920px'")
 page.wait_for_timeout(150)
 page.evaluate("window.__ytTest.node.style.paddingTop='20px'")
 page.wait_for_timeout(150)
 assert target.evaluate("commands.filter(c => c === 'playVideo').length") == 1
 checks.append('A requested tile waits for visibility and scrolling cannot resume a paused player')
 event({'event':'infoDelivery','info':{'playerState':1,'currentTime':10,'videoData':{'isLive':True,'isPlayable':False}}})
 event({'event':'infoDelivery','info':{'currentTime':11}})
 expect(player).to_have_attribute("data-live-confirmed","false")
 event({'event':'infoDelivery','info':{'currentTime':12,'videoData':{'isLive':True,'isPlayable':True}}})
 expect(player).to_have_attribute("data-live-confirmed","true")
 event({'event':'onError','info':153})
 start.click()
 event({'event':'infoDelivery','info':{'playerState':1,'currentTime':15,'videoData':{'isLive':True}}})
 expect(player).to_have_attribute("data-live-confirmed","false")
 event({'event':'infoDelivery','info':{'currentTime':16}})
 expect(player).to_have_attribute("data-live-confirmed","true")
 event({'event':'onError','info':5})
 expect(player).to_contain_text("Try stopping other streams, then reconnect")
 expect(player).to_have_attribute("data-live-confirmed","false")
 checks.append("A YouTube HTML5 player error clears Live and offers recovery")
 player.get_by_role("button",name="Stop",exact=True).click()
 expect(player.locator("iframe")).to_have_count(0)
 expect(player).to_have_attribute("data-live-confirmed","false")
 checks.append("Explicit retries require fresh movement and Stop releases the player")
 page.evaluate('window.__ytTest.root.unmount()');assert page.locator('.tw-youtube-player').count()==0;checks.append('Unmount removes the embedded player and listeners without errors')
 assert not errors,errors
 result={'checks':checks,'errors':errors,'fixture':'Controlled cross-origin iframe events; no real media or provider-playback claim','passed':True};(out/'report.json').write_text(json.dumps(result,indent=2));print(json.dumps(result,indent=2));b.close()
