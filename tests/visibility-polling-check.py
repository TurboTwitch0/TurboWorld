"""Test application visibility handlers and pause controls with real feeds.
Visibility events are controlled here because a headless browser cannot be minimized.
No positions or source records are mocked.
"""
import json
import os
from playwright.sync_api import sync_playwright, expect
from browser_helpers import BASE, OUTPUT, launch, new_page, by_button, wait_for_globe

engine = os.getenv("TW_ENGINE","chromium")
out = OUTPUT / ("visibility-"+engine)
out.mkdir(exist_ok=True,parents=True)
report = {"errors":[],"checks":[]}
script = """() => {
 const fetcher = window.fetch.bind(window);
 const p=window.pollProbe={ log:[], active:{}, maximum:{}, hidden:false };
 Object.defineProperty(document,'hidden',{configurable:true, get:()=>p.hidden});
 Object.defineProperty(document,'visibilityState',{configurable:true, get:()=>p.hidden?'hidden':'visible'});
 p.change=value=>{
  p.hidden=value;
  document.dispatchEvent(new Event('visibilitychange'));
 };
 window.fetch=async function(input,init) {
  const url = new URL(input instanceof Request?input.url:input,location.href);
  if(url.origin!==location.origin || !url.pathname.startsWith('/api/')) return fetcher(input,init);
  let name=url.searchParams.get('kind')||url.pathname.slice(5);
  if(name==='cameras') name+=url.searchParams.get('region');
  let e={name,hidden:document.hidden,at:Date.now(),lat:url.searchParams.get('lat')};
  p.log.push(e);
  p.active[name]=(p.active[name]||0)+1;
  p.maximum[name]=Math.max(p.maximum[name]||0,p.active[name]);
  try {
   const result=await fetcher(input,init);
   e.status=result.status;
   return result;
  } finally {
   p.active[name]--;
   e.finished=Date.now();
  }
 };
}"""


def record(message):
    report["checks"].append(message)
    print("PASS",message,flush=True)


def calls(kind=None):
    return page.evaluate("k=>pollProbe.log.filter(e=>!k||e.name===k).length",kind)


def change(hidden):
    page.evaluate("value=>pollProbe.change(value)",hidden)


def hidden_interval(view):
    change(True)
    page.wait_for_timeout(1100)
    counter="motionUpdates" if view=="atlas" else "renderCount"
    surface=page.locator(".world-map" if view=="atlas" else ".immersive-globe")
    before=surface.evaluate("(el,key)=>Number(el.dataset[key])",counter)
    requests=calls()
    utc=page.locator(".utc-clock")
    clock=utc.inner_text() if view=="atlas" else ""
    page.wait_for_timeout(9500)
    after=surface.evaluate("(el,key)=>Number(el.dataset[key])",counter)
    assert requests==calls(),[requests,calls()]
    assert after==before,(counter,before,after)
    if view=="atlas": assert utc.inner_text()==clock
    change(False)
    page.wait_for_function("p=>pollProbe.log.length>p",arg=requests,timeout=16000)
    page.wait_for_function("args=>Number(document.querySelector(args[0]).dataset[args[1]])>args[2]",
                           arg=[".world-map" if view=="atlas" else ".immersive-globe",counter,before])
    record(f"{view} hidden for >10s, unchanged {counter}, no polls. Resume fetches overdue sources")


def run():
    page.add_init_script("("+script+")()")
    page.goto(BASE,wait_until="domcontentloaded")
    # Exercise the rapid switches as soon as the initial requests settle.
    # Waiting for a software GPU first can cross the next 8 s flight / ISS poll.
    page.wait_for_function("pollProbe.log.length>=8 && Object.values(pollProbe.active).every(n=>!n)", polling=50)
    initial = page.evaluate("pollProbe.log.map(e=>e.name)")
    assert sorted(initial) == sorted(["flights","iss","cameraslondon","camerascalifornia",
                                      "events","markets","earthquakes","news"]), initial
    for _ in range(3):
        change(True)
        change(False)
    page.wait_for_timeout(450)
    assert calls()==8,page.evaluate("pollProbe.log")
    report["rapidSwitchElapsedMs"] = page.evaluate("Date.now()-pollProbe.log[0].at")
    record("Eight independent sources, no duplicate initial polls or refetch burst after rapid tab switches")
    page.wait_for_function("Number(document.querySelector('.world-map')?.dataset.trackedAircraft)>0",timeout=70000)
    hidden_interval("atlas")
    by_button(page,"Layers").click()
    check=page.get_by_role("checkbox",name="Automatic feed updates",exact=True)
    expect(check).to_be_checked()
    check.uncheck()
    by_button(page,"Close layers").click()
    expect(page.locator(".source-button")).to_have_text("Paused")
    before=calls()
    page.wait_for_timeout(8900)
    assert calls()==before
    by_button(page,"Refresh flight source").click()
    page.wait_for_function("n=>pollProbe.log.length===n+1 && !pollProbe.active.flights",arg=before)
    expect(page.locator(".source-button")).to_have_text("Paused")
    region=page.get_by_role("combobox",name="Live flight region")
    region.select_option("london")
    page.wait_for_function("pollProbe.log.at(-1).lat==='51.5' && pollProbe.log.at(-1).status===200")
    page.wait_for_function("Number(document.querySelector('.world-map').dataset.trackedAircraft)>1")
    expect(page.locator(".live-flight-panel")).to_contain_text("London")
    assert calls()==before+2
    record("Pausing stops automatic updates. Manual refresh and London scan work while remaining paused")
    by_button(page,"3D").click()
    wait_for_globe(page)
    by_button(page,"Sources").click()
    expect(check).not_to_be_checked()
    expect(page.get_by_role("region",name="Flight source")).to_contain_text("Paused")
    check.check()
    page.wait_for_function("document.querySelector('.immersive-globe')?.dataset.aircraft>1")
    hidden_interval("globe")
    # The globe only polls flights until the user requests other data.
    assert calls("cameraslondon")==calls("camerascalifornia")==calls("markets")==1
    assert not page.evaluate("pollProbe.log.some(e=>e.hidden)")
    assert all(count==1 for count in page.evaluate("pollProbe.maximum").values())
    record("The same pause state survives Atlas → globe. No duplicate feed requests during transitions")
    by_button(page,"Cameras").click()
    expect(page.locator(".cinema-camera-search")).to_be_visible()
    page.wait_for_timeout(500)
    assert calls("cameraslondon")==calls("camerascalifornia")==1
    # Simulate resuming a long-suspended phone. Move only the scheduler
    # clock during the synchronous visibility event. Sources stay unmodified.
    page.evaluate("""() => {
        pollProbe.change(true);
        const now=Date.now;
        try {
            Date.now=()=>now()+310000;
            pollProbe.change(false);
        } finally { Date.now=now; }
    }""")
    page.wait_for_function("""() => ['cameraslondon','camerascalifornia'].every(k=>
      pollProbe.log.filter(r=>r.name===k && r.status===200).length===2)""")
    assert calls("cameraslondon")==calls("camerascalifornia")==2
    assert calls("markets")==calls("events")==1
    assert all(count==1 for count in page.evaluate("pollProbe.maximum").values())
    record("The active globe camera layer renews each expired catalogue once without waking unrelated Atlas sources")
    assert not report["errors"],report["errors"]


with sync_playwright() as pw:
    b=launch(pw,engine)
    page=new_page(b,1280,860,"atlas",report["errors"])
    page.set_default_timeout(30000)
    try:
        run()
    except Exception:
        page.screenshot(path=out/"failure.png",scale="css")
        raise
    finally:
        report["requests"]=page.evaluate("pollProbe.log")
        (out/"report.json").write_text(json.dumps(report,indent=2))
        b.close()
