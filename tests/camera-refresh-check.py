"""Use the actual player and public media with controlled interruptions.

Run against Vite dev. Native mode disables MediaSource detection and leaves
the browser's native codec, HLS and frame APIs unchanged. Neither transport
selection nor a playing event counts as proof that the camera is moving.
"""
import json
import os
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect
from browser_helpers import BASE, OUTPUT, assert_video_advances, launch, new_page

if urlsplit(BASE).hostname not in {"127.0.0.1", "localhost", "terminal.local"}:
    raise ValueError("Use a local Vite development server")
engine = os.getenv("TW_ENGINE","chromium")
out = OUTPUT/("camera-refresh-"+engine)
out.mkdir(exist_ok=True,parents=True)
results = {"checks":[], "errors":[], "mediaRequests":[], "engine":engine}


def note(message):
    print("PASS",message,flush=True)
    results["checks"].append(message)


def connect(page,id):
    page.evaluate("""async id => {
      const {default: Refresh} = await import('/@react-refresh');
      Refresh.injectIntoGlobalHook(window);
      window.$RefreshReg$ = () => {};
      window.$RefreshSig$ = () => type => type;
      window.__vite_plugin_react_preamble_installed__ = true;
      const [{default:React}, dom, {default:CameraPlayer}, {featuredCameras}] =
        await Promise.all([import('/node_modules/.vite/deps/react.js'),
        import('/node_modules/.vite/deps/react-dom_client.js'),import('/src/CameraPlayer.tsx'),
        import('/src/featuredCameras.ts')]);
      const source=featuredCameras.find(c=>c.id===id);
      if(!source) throw Error("Missing real camera "+id);
      const root=(dom.createRoot || dom.default.createRoot)(document.querySelector('main'));
      root.render(React.createElement(CameraPlayer,{camera:source}));
      window.twUnmount=()=>root.unmount();
    }""",id)
    expect(page.locator(".tw-camera-player")).to_have_attribute("data-camera-id",id)


def first_picture(page):
    page.wait_for_function("""()=>{
        const el=document.querySelector('.tw-camera-picture img');
        return el?.complete && el.naturalWidth>0 && el.naturalHeight>0;
    }""",timeout=30000)
    expect(page.locator(".tw-camera-playback-status")).to_have_text("Snapshot")
    return page.locator(".tw-camera-picture img").get_attribute("src")


def picture(page):
    transfers=[]
    page.on("request",lambda req:transfers.append((req.method,req.url)) if "gml.noaa.gov" in req.url else None)
    connect(page,"noaa-brw")
    original=first_picture(page)
    refresh=page.get_by_role("checkbox")
    expect(refresh).to_be_checked()
    refresh.uncheck()
    refresh.check()
    page.wait_for_function("old=>document.querySelector('.tw-camera-picture img').src!==old",arg=original)
    successful=first_picture(page)
    assert original.startswith("blob:") and successful.startswith("blob:")
    assert len(transfers)==2 and "_tw_refresh=" in transfers[-1][1],transfers
    expect(page.locator(".tw-camera-freshness")).to_contain_text("Snapshot file updated")
    stamp=page.locator(".tw-camera-freshness").get_by_text("Loaded",exact=False).inner_text()
    refresh.uncheck()
    page.wait_for_timeout(1200)
    assert page.locator(".tw-camera-picture img").get_attribute("src")==successful,"Turning off updates reverted to a cached picture"
    assert page.locator(".tw-camera-freshness").get_by_text("Loaded",exact=False).inner_text()==stamp
    def interrupt(route):
        route.fulfill(status=503,body="Controlled snapshot failure",headers={"Access-Control-Allow-Origin":"*"})
    pattern="https://gml.noaa.gov/**"
    page.route(pattern,interrupt)
    refresh.check()
    expect(page.locator(".tw-camera-playback-message")).to_contain_text("Refresh failed",timeout=17000)
    assert first_picture(page)==successful
    assert page.locator(".tw-camera-freshness").get_by_text("Loaded",exact=False).first.inner_text()==stamp
    page.screenshot(path=out/"last-snapshot.png",scale="css")
    page.unroute(pattern)
    # Simulate the elapsed interval on a phone returning from background.
    page.evaluate("""()=>{
        twVisibility(true);
        const now=Date.now;
        try { Date.now=()=>now()+610000; twVisibility(false); }
        finally { Date.now=now; }
    }""")
    page.wait_for_function("old=>document.querySelector('.tw-camera-picture img').src!==old",arg=successful)
    recovered=first_picture(page)
    assert recovered!=original and "_tw_refresh=" in transfers[-1][1]
    assert len(transfers)==4 and all(method=="GET" for method,url in transfers),transfers
    assert page.evaluate("urls=>urls.every(u=>twReleased.includes(u))",[original,successful])
    expect(page.locator(".tw-camera-playback-message")).to_have_count(0)
    assert not page.evaluate("performance.getEntriesByType('resource').some(r=>r.name.includes('hls.js'))")
    note("NOAA snapshot holds its last good frame and timestamp on pause and HTTP 503, then refreshes on resume without HLS.js")


def native(page):
    supported=page.evaluate("""()=>{
      const video=document.createElement("video");
      if (!video.canPlayType("application/vnd.apple.mpegurl")) return false;
      delete window.MediaSource;
      delete window.ManagedMediaSource;
      return !("MediaSource" in window) && !("ManagedMediaSource" in window)
    }""")
    assert supported,"The selected browser has no native HLS playback"
    connect(page,os.getenv("TW_NATIVE_CAMERA","live-earnewald-waterfront"))
    video=page.locator("video")
    assert_video_advances(video,timeout=55000)
    expect(page.locator(".tw-camera-playback-status")).to_have_text("Live HLS")
    assert video.evaluate("v=>v.currentSrc.startsWith('https:')&&v.crossOrigin==='anonymous'")
    assert not page.evaluate("performance.getEntriesByType('resource').some(r=>r.name.includes('hls.js'))")
    page.screenshot(path=out/"native.png",scale="css")
    note("Native browser HLS advances on a real stream with no HLS.js download")


def background(page):
    connect(page,"live-wlng-studio")
    video=page.locator("video")
    assert_video_advances(video,timeout=55000)
    expect(page.locator(".tw-camera-playback-status")).to_have_text("Live HLS")
    assert video.evaluate("v=>v.currentSrc.startsWith('blob:')")
    def count():
        return results["mediaRequests"].count("play.video.serverroom.net")
    assert count()>0
    for pause in (True,False):
        if pause:
            video.evaluate("v=>v.pause()")
        page.evaluate("twVisibility(true)")
        page.wait_for_timeout(10500)
        first=count()
        page.wait_for_timeout(8000)
        assert first==count(),("hidden requests",pause,first,count())
        assert video.evaluate("v=>v.paused")
        page.evaluate("twVisibility(false)")
        if pause:
            page.wait_for_timeout(900)
            assert video.evaluate("v=>v.paused")
            video.evaluate("v=>v.play()")
        assert_video_advances(video,timeout=30000)
        expect(page.locator(".tw-camera-playback-status")).to_have_text("Live HLS")
        note("Background stops HLS traffic and "+("preserves user pause" if pause else "restores playing video"))


with sync_playwright() as p:
    browser=launch(p,engine)
    try:
        for step in os.getenv("TW_REFRESH_STEPS","snapshot background" if engine=="webkit" else "snapshot native background").split():
            page=new_page(browser,390,844,errors=results["errors"])
            page.on("request",lambda r:results["mediaRequests"].append(urlsplit(r.url).hostname) if not r.url.startswith(BASE) else None)
            page.add_init_script("""(()=>{
              let hidden=false;
              window.twReleased=[];
              const revoke=URL.revokeObjectURL.bind(URL);
              URL.revokeObjectURL=url=>{twReleased.push(url);revoke(url)};
              Object.defineProperty(document,'hidden',{configurable:true,get:()=>hidden});
              window.twVisibility=value=>{hidden=value;document.dispatchEvent(new Event("visibilitychange"))}
            })()""")
            harness=BASE+"/__camera-refresh"
            page.route(harness,lambda r:r.fulfill(content_type="text/html",body='<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{background:#07151f;color:white}</style><main></main>'))
            page.goto(harness)
            try:
                {"snapshot":picture,"native":native,"background":background}[step](page)
                final=first_picture(page) if step=="snapshot" else None
                page.evaluate("twUnmount()")
                expect(page.locator(".tw-camera-player")).to_have_count(0)
                if final:
                    assert page.evaluate("url=>twReleased.includes(url)",final)
                assert not results["errors"],results["errors"]
            except Exception:
                page.screenshot(path=out/(step+"-failure.png"),scale="css")
                raise
            finally:
                page.close()
    finally:
        (out/"report.json").write_text(json.dumps(results,indent=2))
        browser.close()
