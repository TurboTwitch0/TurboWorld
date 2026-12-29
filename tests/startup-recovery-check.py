"""Compiled app. Interrupt individual assets and exercise visible recovery actions."""
import json
import os
import re
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright
from browser_helpers import BASE, OUTPUT, by_button, launch, new_page, wait_for_globe

engine = os.getenv("TW_ENGINE","chromium")
width = int(os.getenv("TW_WIDTH","320"))
height = int(os.getenv("TW_HEIGHT","568"))
out = OUTPUT / f"startup-{engine}-{width}"
out.mkdir(parents=True,exist_ok=True)
stats = {"checks":[],"requests":{},"pageErrors":[],"console":[],"hostedFallback":[]}


def note(message):
    stats["checks"].append(message)
    print("PASS",message,flush=True)


def shot(page,name):
    page.screenshot(path=out/(name+".png"),scale="css")
    assert page.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
    assert page.locator(".workspace-recovery button,.cinema-loading button").evaluate_all("""items =>
        items.every(el => {
          const r=el.getBoundingClientRect();
          const top=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
          return el.contains(top) && r.width>=42 && r.height>=42 && r.left>=0 && r.right<=innerWidth+1;
        })""")


def setup(name,mode,route):
    page=new_page(browser,width,height,mode,stats["pageErrors"])
    urls=stats["requests"][name]=[]
    page.on("request",lambda r:urls.append(urlsplit(r.url).path) if r.url.startswith(BASE) else None)
    page.on("request",lambda r:stats["hostedFallback"].append([name,r.url]) if r.url.startswith("https://turboworld.vercel.app/api/") else None)
    page.on("console",lambda m:stats["console"].append([name,m.type,m.text[:210]]) if m.type=="error" else None)
    if name=="atlasTools":
        # Match WebKit's ordering on a slow connection. A cancelled read
        # rejects with TypeError before pagehide. Only intercept the first
        # document so the restored map is tested with the actual ISS feed.
        page.add_init_script("""(() => {
          if (sessionStorage.getItem("canceledRead")) return;
          const native=fetch.bind(window);
          window.fetch=(url, options)=>{
            if (url!=="/api/feed?kind=iss") return native(url, options);
            return new Promise((_resolve,reject)=>addEventListener("beforeunload",()=>{
              sessionStorage.setItem("canceledRead","yes");
              reject(new TypeError("Load failed"));
            },{once:true}));
          };
        })()""")
    if route:
        page.route(route, lambda r:r.fulfill(status=503,content_type="text/plain",body="Injected asset outage"))
    page.goto(BASE,wait_until="domcontentloaded",timeout=45000)
    return page,urls


def atlas_ready(page):
    page.wait_for_function("Number(document.querySelector('.world-map')?.dataset.trackedAircraft)>0",timeout=55000)
    expect(page.locator(".maplibregl-canvas")).to_be_visible(timeout=30000)
    expect(page.locator(".workspace-recovery")).to_have_count(0)


def engines(paths):
    return [path for path in paths if re.fullmatch(r"/(?:cesium/Cesium|assets/cesium-engine-[\w-]+)\.js",path)]


def engine_recovery():
    route="**/assets/cesium-engine-*.js*"
    page,paths=setup("engine","3d",route)
    retry=by_button(page,"Retry 3D globe")
    try:
        expect(retry).to_be_visible(timeout=35000)
        expect(by_button(page,"Atlas & tools")).to_be_enabled()
        shot(page,"cesium-failure")
        failed=len(engines(paths))
        assert 1<=failed<=2,paths
        assert "/cesium/Cesium.js" not in paths
        page.unroute(route)
        retry.click()
        wait_for_globe(page,120000)
        assert len(engines(paths))==failed+1 and len(set(engines(paths)))==1
        assert page.evaluate("typeof window.Cesium?.Viewer === 'function'")
        assert not any(all(part in path for part in ("/assets/",word)) for path in paths
                       for word in ("WorldMap-","hls-","atlasTools-","deckFlightTrails-",
                                    "featuredCameras-","catalog-","CameraPlayer-")),paths
        assert "/catalog-metadata.json" not in paths
        by_button(page,"Atlas & tools").click()
        atlas_ready(page)
        assert paths.count("/catalog-metadata.json")==1
        by_button(page.get_by_role("navigation",name="TurboWorld sections"),"3D").click()
        wait_for_globe(page,120000)
        assert len(engines(paths))==failed+1
        note("Retry downloads Cesium after a deliberate asset failure. Atlas assets wait for Atlas. The round trip reuses Cesium")
    except Exception:
        page.screenshot(path=out/"unexpected-engine.png",scale="css")
        raise
    finally:
        page.close()


def chunk_recovery(mode,asset):
    pattern="**/assets/"+asset+"-*.js"
    page,paths=setup(asset,mode,pattern)
    try:
        message=page.locator(".workspace-recovery")
        expect(message).to_be_visible(timeout=45000)
        expect(message).to_contain_text("could not open")
        expect(by_button(message,"Reload")).to_be_enabled()
        expect(by_button(message,"Open 3D globe" if mode=="atlas" else "Open Atlas")).to_be_enabled()
        shot(page,asset+"-recovery")
        page.unroute(pattern)
        if asset=="ImmersiveGlobe":
            # Reload first awaits a revalidation fetch. A completed click may
            # still be in the failed document, before navigation even starts.
            with page.expect_event("domcontentloaded", timeout=45000):
                by_button(message,"Reload").click()
            wait_for_globe(page,120000)
            note("3D renderer module can recover with an explicit reload")
            return
        if mode=="atlas":
            assert not engines(paths)
            page.evaluate("""localStorage.setItem("turboworld.note","Recovery check")""")
            with page.expect_event("domcontentloaded", timeout=45000):
                by_button(message,"Reload").click()
            atlas_ready(page)
            assert page.evaluate('localStorage.getItem("turboworld.note")')=="Recovery check"
            if asset=="atlasTools":
                assert page.evaluate('sessionStorage.getItem("canceledRead")')=="yes"
            assert not engines(paths)
        else:
            by_button(message,"Open Atlas").click()
            atlas_ready(page)
        note(asset+" chunk failure provides an accessible recovery action and a working Atlas")
    except Exception:
        page.screenshot(path=out/("unexpected-"+asset+".png"),scale="css")
        raise
    finally:
        page.close()


with sync_playwright() as p:
    browser=launch(p,engine)
    try:
        for scenario in os.getenv("TW_STARTUP_STEPS","engine atlas 3d map renderer").split():
            if scenario=="engine":
                engine_recovery()
            elif scenario=="atlas":
                chunk_recovery("atlas","atlasTools")
            elif scenario=="renderer":
                chunk_recovery("3d","ImmersiveGlobe")
            elif scenario=="map":
                chunk_recovery("atlas","WorldMap")
            else:
                chunk_recovery("3d","ImmersiveWorkspace")
        assert not stats["pageErrors"],stats["pageErrors"]
        assert not stats["hostedFallback"],stats["hostedFallback"]
    finally:
        (out/"report.json").write_text(json.dumps(stats,indent=2))
        browser.close()
