"""Use the actual player and public media with controlled interruptions.

Run against Vite dev. Native mode disables MediaSource detection and leaves
the browser's native codec, HLS and frame APIs unchanged. Neither transport
selection nor a playing event counts as proof that the camera is moving.
"""
import io
import json
import os
import time
from email.utils import formatdate
from urllib.parse import urlsplit
from PIL import Image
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


def connect(page,id,compact=False,custom_url=None,alternatives=False):
    page.evaluate("""async ([id,compact,url,alternatives]) => {
      const {default: Refresh} = await import('/@react-refresh');
      Refresh.injectIntoGlobalHook(window);
      window.$RefreshReg$ = () => {};
      window.$RefreshSig$ = () => type => type;
      window.__vite_plugin_react_preamble_installed__ = true;
      const [{default:React}, dom, {default:CameraPlayer}, {featuredCameras}] =
        await Promise.all([import('/node_modules/.vite/deps/react.js'),
        import('/node_modules/.vite/deps/react-dom_client.js'),import('/src/CameraPlayer.tsx'),
        import('/src/featuredCameras.ts')]);
      const cameras = id.startsWith('nps-') || id.startsWith('lta-') || /^(hktd|cita|dgt|lyon|usap|galicia)-/.test(id)
        ? (await import('/src/publicCameraDirectory.js')).publicCameras : featuredCameras;
      const source = url
        ? {id, title:"Controlled photo", source:"Your camera", kind:"cameras", lat:0, lon:0, url,
           details:{mode:"image", streamUrl:url, providerUrl:url}}
        : cameras.find(c=>c.id===id);
      if(!source) throw Error("Missing real camera "+id);
      const root=(dom.createRoot || dom.default.createRoot)(document.querySelector('main'));
      const onSelectAlternative = alternatives ? other => { window.twSelection = other.id; } : undefined;
      const player = React.createElement(CameraPlayer,{camera:source,compact,onSelectAlternative});
      if (alternatives) {
        const {RegionalMedia} = await import('/src/RegionalStreams.ts');
        root.render(React.createElement(RegionalMedia.Provider,{value:{streams:[],photos:[source]}},player));
      } else root.render(player);
      window.twUnmount=()=>root.unmount();
    }""",[id,compact,custom_url,alternatives])
    expect(page.locator(".tw-camera-player")).to_have_attribute("data-camera-id",id)


def first_picture(page):
    page.wait_for_function("""()=>{
        const el=document.querySelector('.tw-camera-picture img');
        return el?.complete && el.naturalWidth>0 && el.naturalHeight>0;
    }""",timeout=30000)
    expect(page.locator(".tw-camera-playback-status")).to_have_text("Snapshot")
    return page.locator(".tw-camera-picture img").get_attribute("src")


def singapore(page):
    """An omitted station can use a recent listing, never another station's photo."""
    from datetime import datetime, timedelta, timezone
    from urllib.parse import parse_qs
    local = timezone(timedelta(hours=8))
    now = datetime(2026, 12, 30, 17, 56, tzinfo=local)
    page.clock.install(time=now)
    requests = []
    fetched = []
    picture = ("https://images.data.gov.sg/api/traffic-images/" + now.strftime("%Y/%m/") +
               "deb32c5a-e473-4491-b50a-86bb1749a10a.jpg")

    def listing(route):
        req = route.request
        url = urlsplit(req.url)
        assert url.path == "/v1/transport/traffic-images" and req.method == "GET"
        requests.append(req.url)
        correct = bool(url.query)
        stamp = datetime.fromisoformat(parse_qs(url.query)["date_time"][0]) if correct else now
        row = {"camera_id": "2701" if correct else "2702", "location": {
            "latitude": 1.447023728, "longitude": 103.7716543},
            "timestamp": (stamp - timedelta(seconds=45)).isoformat(),
            "image": picture if correct else picture.replace("deb32c5a", "01010101")}
        route.fulfill(json={"api_info":{"status":"healthy"},
                            "items":[{"timestamp":stamp.isoformat(), "cameras":[row]}]},
                      headers={"Access-Control-Allow-Origin":"*"})

    def still(route):
        fetched.append(route.request.url)
        body = io.BytesIO()
        Image.new("RGB", (640,360), "blue").save(body, "JPEG")
        route.fulfill(content_type="image/jpeg", body=body.getvalue())

    page.route("https://api.data.gov.sg/**", listing)
    page.route("https://images.data.gov.sg/**", still)
    connect(page, "lta-2701")
    assert first_picture(page) == picture
    assert fetched == [picture] and len(requests) == 2
    panel = page.locator(".tw-camera-player")
    expect(panel).to_contain_text("Operator time")
    expect(panel).to_contain_text("25 minutes")
    credit = panel.locator('a[href="https://data.gov.sg/open-data-licence"]')
    expect(credit).to_contain_text("LTA Traffic Images")
    expect(credit).to_contain_text("Singapore Open Data Licence 1.0")
    panel.get_by_role("checkbox", name="Refresh every 5 min").uncheck()
    page.clock.fast_forward(20 * 60_000)
    expect(panel).not_to_contain_text("LAST IMAGE")
    page.clock.fast_forward(3 * 60_000)
    expect(panel).to_contain_text("LAST IMAGE")
    expect(panel).to_contain_text("Over 25 minutes old.")
    assert len(requests) == 2 and fetched == [picture]
    results["singapore"] = {"listings":len(requests), "photos":len(fetched)}
    note("One recent LTA photo from rotating listings, exact station, licence and paused expiry")


def park_tile(page):
    from datetime import datetime, timedelta, timezone
    listings=[]
    paths=[]
    expired=False
    def listing(route):
        key=urlsplit(route.request.url).query.split("=")[1]
        listings.append(key)
        now=datetime.now(timezone.utc)
        if expired:
            old=(now-timedelta(days=2)).isoformat()
            route.fulfill(status=503,headers={"Retry-After":"30","X-Camera-Stale-At":old})
            return
        zone,offset=("MST",7) if key=="nps-grca-air" else ("PST",8)
        stamp=(now-timedelta(hours=offset,minutes=15)).strftime("Updated %m/%d/%Y %I:%M %p ")+zone
        route.fulfill(json={"station":key,"stamp":stamp})
    page.route("**/api/nps?station=*",listing)
    def image(route):
        path=urlsplit(route.request.url).path
        paths.append(path)
        sizes={"grca.jpg":(640,360),"grcalarge.jpg":(3840,2160),"moralarge.jpg":(512,288)}
        data=io.BytesIO()
        Image.new("RGB",sizes[path.split("/")[-1]],"green").save(data,"JPEG")
        route.fulfill(content_type="image/jpeg",body=data.getvalue())
    folder="https://www.nps.gov/featurecontent/ard/webcams/images/"
    page.route(folder+"*",image)
    connect(page,"nps-grca-air",compact=True)
    assert first_picture(page)==folder+"grca.jpg",paths
    preview=page.locator(".tw-camera-picture img")
    assert preview.evaluate("img=>img.naturalWidth") == 640
    assert all(path.endswith("/grca.jpg") for path in paths),paths
    page.evaluate("twUnmount()")
    connect(page,"nps-grca-air")
    assert first_picture(page)==folder+"grcalarge.jpg", paths
    assert preview.evaluate("img=>img.naturalWidth") == 3840
    page.evaluate("twUnmount()")
    # Mount Rainier's nominal 'large' file is already smaller than 640 px.
    connect(page,"nps-mora-air",compact=True)
    assert first_picture(page)==folder+"moralarge.jpg",paths
    expect(page.locator(".tw-camera-player")).to_contain_text("NPS observation time")
    assert listings==["nps-grca-air","nps-grca-air","nps-mora-air"]
    note("The wall requests the park's thumbnail only and the open player keeps the full-resolution view")
    page.evaluate("twUnmount()")
    expired=True
    before=paths[:]
    connect(page,"nps-grca-air")
    expect(page.locator(".tw-camera-playback-status")).to_have_text("Feed unavailable")
    expect(page.locator(".tw-camera-player")).to_contain_text("Station file is too old. Last updated")
    assert len(listings)==4 and paths==before
    note("An expired park observation prevents a request for the reissued image")


def galicia(page):
    calls=[]
    direct=[]
    def photo(route):
        key=urlsplit(route.request.url).query
        calls.append(key)
        if len(calls)==4:
            route.fulfill(status=404)
            return
        if len(calls)==5:
            route.fulfill(status=403)
            return
        stamp=formatdate(time.time()-(720 if len(calls)==3 else 120),usegmt=True)
        small=key.endswith("-wall")
        route.fulfill(content_type="image/jpeg",body=picture_bytes("JPEG",(280,158) if small else (1920,1080)),
                      headers={"Last-Modified":stamp,"Cache-Control":"no-store"})
    def external(route):
        direct.append(route.request.url)
        route.abort()
    page.route("https://www.meteogalicia.gal/**",external)
    page.route("**/api/galicia?station=*",photo)
    connect(page,"galicia-13",compact=True)
    assert first_picture(page).startswith("blob:")
    assert page.locator(".tw-camera-picture img").evaluate("el=>el.naturalWidth")==280
    assert calls==["station=galicia-13-wall"],calls
    page.evaluate("twUnmount()")

    connect(page,"galicia-13")
    full=first_picture(page)
    panel=page.locator(".tw-camera-player")
    picture=panel.locator(".tw-camera-picture img")
    expect(panel).to_contain_text("1920 × 1080")
    expect(panel).to_contain_text("Snapshot file updated")
    expect(panel.locator('a[href$="/aviso-legal"]')).to_contain_text("Xunta de Galicia")
    refresh=panel.get_by_role("checkbox",name="Refresh every",exact=False)
    for message in ["The operator returned an older file.", "Refresh failed.", "Image access denied"]:
        refresh.uncheck()
        refresh.check()
        expect(panel).to_contain_text(message)
        expect(picture).to_have_attribute("src",full)
        expect(panel.locator(".tw-camera-playback-heading")).to_contain_text("LAST IMAGE")
    expect(refresh).not_to_be_checked()
    assert not direct and calls[1:]==["station=galicia-13"]*4, (direct,calls)
    note("Galicia keeps its original timestamp through a late image, a missing API and a refusal")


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
    expect(page.locator(".tw-camera-playback-heading")).to_contain_text("LAST IMAGE")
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
    expect(page.locator(".tw-camera-playback-heading")).not_to_contain_text("LAST IMAGE")
    assert len(transfers)==4 and all(method=="GET" for method,url in transfers),transfers
    assert page.evaluate("urls=>urls.every(u=>twReleased.includes(u))",[original,successful])
    expect(page.locator(".tw-camera-playback-message")).to_have_count(0)
    assert not page.evaluate("performance.getEntriesByType('resource').some(r=>r.name.includes('hls.js'))")
    note("NOAA snapshot holds its last good frame and timestamp on pause and HTTP 503, then refreshes on resume without HLS.js")


def picture_bytes(kind, size=(320,240)):
    data=io.BytesIO()
    Image.new("RGB",size,"#405870").save(data,format=kind)
    return data.getvalue()


def notice(page):
    # The transport service can send a 320 × 240 GIF notice as HTTP 200
    # image/jpeg from the exact same URL as the road photo.
    notice=picture_bytes("GIF")
    photo=picture_bytes("JPEG")
    deliveries=[notice,photo,notice,picture_bytes("JPEG",(1,1)),photo]
    seen=[]

    def transfer(route):
        seen.append(route.request.method)
        route.fulfill(content_type="image/jpeg",body=deliveries[len(seen)-1],
                      headers={"Access-Control-Allow-Origin":"*", "Cache-Control":"no-store"})

    page.route("https://tdcctv.data.one.gov.hk/**",transfer)
    connect(page,"hktd-ST109F")
    player=page.locator(".tw-camera-player")
    status=player.locator(".tw-camera-playback-status")
    expect(status).to_have_text("Feed unavailable")
    expect(player).to_contain_text("No Service")
    expect(player.locator(".tw-camera-picture img")).to_have_count(0)
    player.get_by_role("button",name="Retry feed").click()
    original=first_picture(page)
    assert original.startswith("blob:")
    refresh=player.get_by_role("checkbox",name="Refresh every 2 min")
    for attempt in (3,4,5):
        refresh.uncheck()
        with page.expect_response("https://tdcctv.data.one.gov.hk/**"):
            refresh.check()
        if attempt<5:
            expect(player.locator(".tw-camera-playback-heading")).to_contain_text("LAST IMAGE")
            expect(player).to_contain_text("No Service" if attempt==3 else "Refresh failed")
            if attempt==4:
                expect(player).not_to_contain_text("No Service")
            expect(player.locator(".tw-camera-picture img")).to_have_attribute("src",original)
            assert original not in page.evaluate("twReleased")
    expect(player.locator(".tw-camera-picture img")).not_to_have_attribute("src",original)
    expect(player.locator(".tw-camera-playback-heading")).to_contain_text("320 × 240")
    expect(player).not_to_contain_text("LAST IMAGE")
    assert seen==["GET"]*5 and original in page.evaluate("twReleased")
    note("A No Service notice and a single pixel never replace the last road image. A later JPEG restores playback")


def road_notice(page,network):
    """These operators return a fixed JPEG of an outage card with status 200."""
    code="CW1L8114" if network=="lyon" else "3"
    operator="CRITER" if network=="lyon" else network.upper()
    host,path,notice,cadence={
        "lyon":("download.data.grandlyon.com","/files/rdata/pvo_patrimoine_voirie.pvocameracriter/CW1L8114.JPG",
                (300,200),"5 min"),
        "dgt":("etraffic.dgt.es","/camarasEtraffic/3.jpg",(639,359),"10 min"),
        "cita":("www.cita.lu","/info_trafic/cameras/images/cccam_3.jpg",(159,119),"2 min"),
    }[network]
    endpoint="https://"+host+"/**"
    sizes=[notice,(853,480),notice,(704,576)]
    seen=[]

    def transfer(route):
        size=sizes[len(seen)]
        seen.append((route.request.method,urlsplit(route.request.url).path))
        data=io.BytesIO()
        Image.new("RGB",size,"#405870").save(data,format="JPEG")
        headers={"Cache-Control":"no-store"}
        if network=="cita":
            headers.update({"Access-Control-Allow-Origin":"*","Last-Modified":formatdate(usegmt=True)})
        route.fulfill(content_type="image/jpeg",body=data.getvalue(),headers=headers)

    page.route(endpoint,transfer)
    connect(page,network+"-"+code)
    player=page.locator(".tw-camera-player")
    expect(player.locator(".tw-camera-playback-status")).to_have_text("Feed unavailable")
    expect(player).to_contain_text(operator+" reports that this view is unavailable")
    expect(player.locator(".tw-camera-picture img")).to_have_count(0)
    player.get_by_role("button",name="Retry feed").click()
    original=first_picture(page)
    picture=player.locator(".tw-camera-picture img")
    expect(picture).to_have_js_property("naturalWidth",853)
    refresh=player.get_by_role("checkbox",name="Refresh every "+cadence)
    for attempt in (3,4):
        refresh.uncheck()
        with page.expect_response(endpoint):
            refresh.check()
        if attempt==3:
            expect(player).to_contain_text("Showing the last loaded snapshot")
            expect(player.locator(".tw-camera-playback-heading")).to_contain_text("LAST IMAGE")
            expect(picture).to_have_attribute("src",original)
    expect(picture).to_have_js_property("naturalWidth",704)
    expect(player).not_to_contain_text("LAST IMAGE")
    assert seen==[("GET",path)]*4,seen
    note(network.upper()+" unavailable card rejected before and after a good photo. A later refresh restores it")


def held_file(page):
    """An operator file ages even while this tab is idle with refresh paused."""
    page.clock.install()
    dates=[]
    def send(route):
        stamp=formatdate(page.evaluate("Date.now()")/1000-120,usegmt=True)
        dates.append(stamp)
        data=io.BytesIO()
        Image.new("RGB",(320,240),(80,110,136)).save(data,format="JPEG")
        route.fulfill(content_type="image/jpeg",body=data.getvalue(),headers={
            "Access-Control-Allow-Origin":"*", "Cache-Control":"no-store", "Last-Modified":stamp})

    page.route("https://tdcctv.data.one.gov.hk/**",send)
    connect(page,"hktd-H429F")
    first=first_picture(page)
    player=page.locator(".tw-camera-player")
    refresh=player.get_by_role("checkbox",name="Refresh every",exact=False)
    refresh.uncheck()
    expect(player).to_contain_text("Refresh paused.")
    expect(player).not_to_contain_text("signed links")
    page.clock.fast_forward(25*60_000)
    expect(player).not_to_contain_text("LAST IMAGE")
    page.clock.fast_forward(5*60_000)
    expect(player).to_contain_text("LAST IMAGE")
    expect(player).to_contain_text("older than expected")
    assert len(dates)==1 and first_picture(page)==first,dates
    refresh.check()
    expect(player).not_to_contain_text("LAST IMAGE")
    assert len(dates)==2 and first_picture(page)!=first,dates
    note("A paused still crosses its freshness deadline without making requests and a newer picture clears the warning")


def older_file(page):
    """A successful proxy response can still hold an earlier version of a JPEG."""
    issued=time.time()
    dates=[issued-120,issued-900,issued-60,issued+86400,issued-30]
    requests=[]

    def transfer(route):
        stamp=formatdate(dates[len(requests)],usegmt=True)
        requests.append(stamp)
        data=io.BytesIO()
        Image.new("RGB",(320,240),(40*len(requests),100,135)).save(data,format="JPEG")
        route.fulfill(content_type="image/jpeg",body=data.getvalue(),headers={
            "Access-Control-Allow-Origin":"*", "Last-Modified":stamp, "Cache-Control":"no-store"})

    page.route("https://weathercam.digitraffic.fi/**",transfer)
    connect(page,"fintraffic-C1453301")
    original=first_picture(page)
    player=page.locator(".tw-camera-player")
    picture=player.locator(".tw-camera-picture img")
    details=player.locator(".tw-camera-freshness")
    stamp=details.get_by_text("Snapshot file updated",exact=False).inner_text()
    refresh=player.get_by_role("checkbox",name="Refresh every",exact=False)
    refresh.uncheck()
    refresh.check()
    expect(player).to_contain_text("The operator returned an older file.")
    expect(player.locator(".tw-camera-playback-heading")).to_contain_text("LAST IMAGE")
    expect(picture).to_have_attribute("src",original)
    assert details.get_by_text("Snapshot file updated",exact=False).inner_text()==stamp
    refresh.uncheck()
    refresh.check()
    expect(picture).not_to_have_attribute("src",original)
    expect(player).not_to_contain_text("LAST IMAGE")
    assert len(requests)==3 and original in page.evaluate("twReleased")
    for has_date in (False,True):
        previous=picture.get_attribute("src")
        refresh.uncheck()
        refresh.check()
        expect(picture).not_to_have_attribute("src",previous)
        expect(player).not_to_contain_text("LAST IMAGE")
        assert ("Snapshot file updated" in details.inner_text())==has_date, details.inner_text()
    assert len(requests)==5
    note("Older JPEGs cannot replace a recent photo, and future file dates cannot block later updates")


def image_only(page):
    """Custom photos may work as images without supporting HEAD or CORS."""
    url = "https://snapshots.invalid/controlled.jpg?ticket=sample"
    methods = []
    def deliver(route):
        methods.append((route.request.method, route.request.url))
        route.fulfill(content_type="image/jpeg", body=picture_bytes("JPEG"))
    page.route("https://snapshots.invalid/**", deliver)
    connect(page, "camera-custom-image", custom_url=url)
    assert first_picture(page) == url
    player = page.locator(".tw-camera-player")
    expect(player.get_by_role("checkbox")).not_to_be_checked()
    expect(player).not_to_contain_text("Snapshot file updated")
    page.evaluate("twVisibility(true); twVisibility(false)")
    assert methods == [("GET", url)], methods
    note("A custom display-only image loads once with its original query and no second request for metadata")


def image_http(page):
    """Use only HTTP status exposed to a normal credential-free image GET."""
    page.clock.install()
    responses = [403, 410, 404, 503, 200]
    seen = []
    def photo(route):
        code = responses[len(seen)]
        seen.append(code)
        headers = {"Access-Control-Allow-Origin": "*", "Cache-Control": "no-store"}
        if code == 200:
            route.fulfill(body=picture_bytes("JPEG"), content_type="image/jpeg", headers=headers)
        else:
            route.fulfill(status=code, body="Private diagnostic text", headers=headers)
    page.route("https://weathercam.digitraffic.fi/**", photo)
    connect(page, "fintraffic-C1453301")
    player = page.locator(".tw-camera-player")
    for i, code in enumerate(responses[:-1]):
        expect(player).to_contain_text("HTTP " + str(code))
        expect(player).not_to_contain_text("Private diagnostic")
        expect(player.locator(".tw-camera-playback-status")).to_have_text("Feed unavailable")
        if code in (403, 410):
            expect(player).to_contain_text("Refresh paused")
            page.evaluate("twNetwork(false); twNetwork(true)")
            page.clock.fast_forward(1_200_000)
        assert seen == responses[:i + 1], seen
        page.get_by_role("button", name="Retry feed").click()
    first_picture(page)
    expect(player).not_to_contain_text("HTTP 503")
    expect(player.get_by_role("checkbox")).not_to_be_checked()
    assert seen == responses, seen
    note("Denied or withdrawn images stop polling, manual checks show HTTP status and clear on success")


def first_frame(page):
    attempts=[]
    def interrupt(route):
        attempts.append(route.request.url)
        if len(attempts) == 1:
            route.fulfill(status=503,body="Transient first image error",headers={"Access-Control-Allow-Origin":"*"})
        else:
            route.continue_()
    page.route("https://weathercam.digitraffic.fi/**",interrupt)
    connect(page,"fintraffic-C1453301")
    expect(page.locator(".tw-camera-playback-status")).to_have_text("Feed unavailable")
    page.evaluate("twVisibility(true)")
    page.wait_for_timeout(4300)
    assert len(attempts)==1,attempts
    page.evaluate("twVisibility(false)")
    first_picture(page)
    assert len(attempts)==2 and attempts[0]==attempts[1], attempts
    note("A transient initial 503 retries once on return to the foreground with an unchanged URL")


def offscreen_first(page):
    """An initial transient failure is still a wall refresh. Respect the viewport."""
    attempts=[]
    def image(route):
        attempts.append(route.request.url)
        if len(attempts)==1:
            return route.fulfill(status=404, body="Image not published",headers={"Cache-Control":"no-store"})
        photo=io.BytesIO()
        Image.new("RGB",(640,360),"#405870").save(photo,format="JPEG")
        route.fulfill(body=photo.getvalue(),content_type="image/jpeg",headers={"Cache-Control":"no-store"})

    page.route("https://download.data.grandlyon.com/**",image)
    connect(page,"lyon-CWL9018",compact=True)
    picture=page.locator(".tw-camera-picture")
    expect(page.locator(".tw-camera-playback-status")).to_have_text("Feed unavailable")
    page.evaluate("document.querySelector('main').style.transform='translateY(120vh)'")
    expect(picture).not_to_be_in_viewport()
    page.wait_for_timeout(4400)
    assert len(attempts)==1,attempts
    page.evaluate("twVisibility(true);document.querySelector('main').style.transform=''")
    expect(picture).to_be_in_viewport()
    page.wait_for_timeout(300)
    assert len(attempts)==1,attempts
    page.evaluate("twVisibility(false)")
    first_picture(page)
    page.wait_for_timeout(400)
    assert len(attempts)==2 and attempts[0]==attempts[1],attempts
    note("A failed wall photo waits until both the tile and its tab are visible, then retries once")


def outage(page):
    transfers=[]
    pattern="https://weathercam.digitraffic.fi/**"
    page.on("request",lambda req:transfers.append(req.url) if "weathercam.digitraffic.fi" in req.url else None)
    page.route(pattern,lambda route:route.fulfill(status=503,body="Controlled first image failure",
        headers={"Access-Control-Allow-Origin":"*","Access-Control-Expose-Headers":"Retry-After","Retry-After":"120"}))
    connect(page,"fintraffic-C1453301")
    status=page.locator(".tw-camera-playback-status")
    expect(status).to_have_text("Feed unavailable",timeout=18000)
    page.get_by_role("button",name="Retry feed").click()
    expect(status).to_have_text("Feed unavailable")
    expect(page.locator(".tw-camera-player")).to_contain_text("asked us to wait")
    assert len(transfers)==1,transfers
    page.unroute(pattern)
    page.evaluate("twNetwork(false);twVisibility(true);twNetwork(true);twVisibility(false)")
    page.wait_for_timeout(400)
    assert len(transfers)==1,transfers
    page.evaluate("""()=>{
        const now=Date.now;
        // Simulate elapsed time across a long suspension. Advancing
        // only the wall clock must not defeat an operator cooldown.
        const elapsed=performance.now.bind(performance);
        Object.defineProperty(performance,"now",{configurable:true,value:()=>elapsed()+1300000});
        Date.now=()=>now()+1300000;
        twVisibility(true);twVisibility(false);
    }""")
    expect(status).to_have_text("Snapshot",timeout=25000)
    visible=first_picture(page)
    assert len(transfers)==2 and "_tw_refresh=" in transfers[-1],transfers
    page.evaluate("twNetwork(false)")
    expect(status).to_have_text("Offline")
    page.evaluate("""()=>{
        const now=Date.now;
        try { Date.now=()=>now()+2700000;twVisibility(true);twVisibility(false); }
        finally { Date.now=now; }
    }""")
    page.wait_for_timeout(300)
    assert len(transfers)==2 and page.locator(".tw-camera-picture img").get_attribute("src")==visible
    page.evaluate("twVisibility(true);twNetwork(true)")
    page.wait_for_timeout(400)
    assert len(transfers)==2
    page.evaluate("twVisibility(false)")
    page.wait_for_function("old=>document.querySelector('.tw-camera-picture img').src!==old",arg=visible)
    assert len(transfers)==3,transfers
    expect(status).to_have_text("Snapshot")
    page.get_by_role("checkbox").uncheck()
    page.evaluate("twNetwork(false)")
    expect(status).to_have_text("Offline")
    page.evaluate("twNetwork(true)")
    expect(status).to_have_text("Snapshot")
    page.wait_for_timeout(500)
    assert len(transfers)==3,transfers
    note("First snapshot failure honours Retry-After, recovers automatically, holds the last image offline and respects a manual pause")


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
    decoded=video.evaluate("v=>v.videoWidth + ' × ' + v.videoHeight")
    expect(page.locator(".tw-camera-playback-heading")).to_contain_text(decoded)
    assert video.evaluate("v=>v.currentSrc.startsWith('https:')&&v.crossOrigin==='anonymous'")
    assert not page.evaluate("performance.getEntriesByType('resource').some(r=>r.name.includes('hls.js'))")
    page.screenshot(path=out/"native.png",scale="css")
    note("Native browser HLS advances on a real stream with no HLS.js download")


def scroll_native(page):
    # Exercise an actual native decoder and real layout. Emulate the pause
    # some mobile browsers apply to a muted video outside the scrollport.
    page.evaluate("""() => {
      delete window.MediaSource;
      delete window.ManagedMediaSource;
      window.wallSeeks = [];
      window.mediaTransitions = [];
      for (const name of ["error","loadedmetadata","play","pause","waiting","ended","seeking"])
        document.addEventListener(name,event=>{
          const v=event.target;
          if (v instanceof HTMLVideoElement) mediaTransitions.push([name,v.currentTime,v.readyState,v.error?.code,v.error?.message]);
        },true);
      const desc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "currentTime");
      Object.defineProperty(HTMLMediaElement.prototype, "currentTime", {...desc, set(value) {
        window.wallSeeks.push([this.currentTime,value]);
        desc.set.call(this,value);
      }});
    }""")
    connect(page,"live-wlng-studio",compact=True)
    video=page.locator("video")
    assert_video_advances(video,timeout=55000)
    expect(page.locator(".tw-camera-playback-status")).to_have_text("Live HLS")
    assert video.evaluate("v=>v.currentSrc.startsWith('https:')")
    for _ in range(3):
        page.evaluate("document.querySelector('main').style.transform='translateY(120vh)'")
        expect(video).not_to_be_in_viewport()
        page.wait_for_timeout(400)
        video.evaluate("v=>v.pause()")
        expect(page.locator(".tw-camera-playback-status")).to_have_text("Paused")
        page.evaluate("document.querySelector('main').style.transform=''")
        expect(video).to_be_in_viewport()
        page.wait_for_timeout(300)
        assert not page.evaluate("wallSeeks"), page.evaluate("wallSeeks")
        assert_video_advances(video,timeout=35000)
        expect(page.locator(".tw-camera-playback-status")).to_have_text("Live HLS")
        assert not page.evaluate("wallSeeks"), page.evaluate("wallSeeks")
    note("Native wall tile resumes with advancing frames after three offscreen pauses without scripted seeks")


def dormant_picture(page):
    transfers=[]
    page.on("request",lambda r:transfers.append(r.url) if "weathercam.digitraffic.fi" in r.url else None)
    connect(page,"fintraffic-C1453301",compact=True)
    original=first_picture(page)
    img=page.locator(".tw-camera-picture img")
    page.evaluate("document.querySelector('main').style.transform='translateY(120vh)'")
    expect(img).not_to_be_in_viewport()
    page.wait_for_timeout(500)
    page.evaluate("""()=>{
        const now=Date.now;
        Date.now=()=>now()+3_700_000;
        twVisibility(true);twVisibility(false);
        twNetwork(false);twNetwork(true);
    }""")
    page.wait_for_timeout(1300)
    print("Requests after a missed refresh and reconnect out of view",len(transfers)-1)
    assert len(transfers)==1 and img.get_attribute("src")==original
    page.evaluate("document.querySelector('main').style.transform=''")
    expect(img).to_be_in_viewport()
    page.wait_for_function("old=>document.querySelector('.tw-camera-picture img').src!==old",arg=original)
    assert len(transfers)==2 and "_tw_refresh=" in transfers[-1]
    first_picture(page)
    assert page.evaluate("url=>twReleased.includes(url)",original)
    note("Offscreen snapshots wait through missed refreshes and update once on return")


def dormant_video(page):
    requests=[]
    page.on("request",lambda r:requests.append(r.url) if urlsplit(r.url).hostname == "play.video.serverroom.net" or urlsplit(r.url).path.endswith((".m3u8", ".ts", ".m4s")) else None)
    connect(page,"live-wlng-studio",compact=True)
    video = page.locator("video")
    status = page.locator(".tw-camera-playback-status")
    assert_video_advances(video,timeout=55000)
    expect(status).to_have_text("Live HLS",timeout=30000)
    mse=video.evaluate("v=>v.currentSrc.startsWith('blob:')")
    page.evaluate("document.querySelector('main').style.transform='translateY(120vh)'")
    expect(video).not_to_be_in_viewport()
    page.wait_for_timeout(10000)
    start = len(requests)
    if mse:
        assert start >= 2, "The test did not observe the playlist and video requests"
    at = video.evaluate("v=>v.currentTime")
    page.wait_for_timeout(8000)
    elapsed = video.evaluate("v=>v.currentTime") - at
    count = len(requests)-start
    print("After ten seconds out of view", "MSE" if mse else "native", "additional playlist/segments", count,
          "media progress", round(elapsed,2), "paused", video.evaluate("v=>v.paused"))
    assert abs(elapsed) < 0.2 and video.evaluate("v=>v.paused")
    expect(status).to_have_text("Paused")
    if mse:
        assert count == 0, count
    page.evaluate("document.querySelector('main').style.transform=''")
    expect(video).to_be_in_viewport()
    assert_video_advances(video,timeout=45000)
    expect(status).to_have_text("Live HLS",timeout=30000)
    # Manual pause must survive the same long scroll.
    video.evaluate("v=>v.pause()")
    expect(status).to_have_text("Paused")
    page.evaluate("document.querySelector('main').style.transform='translateY(120vh)'")
    page.wait_for_timeout(9500)
    page.evaluate("document.querySelector('main').style.transform=''")
    page.wait_for_timeout(1100)
    assert video.evaluate("v=>v.paused")
    expect(status).to_have_text("Paused")
    video.evaluate("v=>v.play()")
    assert_video_advances(video,timeout=45000)
    expect(status).to_have_text("Live HLS",timeout=30000)
    note("Offscreen wall video rests, resumes on return and keeps a manual pause")


def force_mse(page):
    # Exercise the HLS.js transport. Native HLS remains a separate test
    # using the browser's real playlist and decoder.
    page.evaluate("""() => {
      const original = HTMLMediaElement.prototype.canPlayType;
      HTMLMediaElement.prototype.canPlayType = function(type) {
        return /mpegurl/i.test(type) ? "" : original.call(this,type);
      };
    }""")


def pause_before_live(page):
    """A pause on the first playable frame precedes confirmation of live motion."""
    force_mse(page)
    page.evaluate("""() => {
      window.firstPause = null;
      document.addEventListener('playing',e=>{
        if (window.firstPause !== null || e.target.tagName!=='VIDEO') return;
        window.firstPause = e.target.currentTime;
        e.target.pause();
      },true);
    }""")
    connect(page,"live-wlng-studio")
    video=page.locator("video")
    page.wait_for_function("typeof firstPause==='number' && document.querySelector('video')?.paused",timeout=55000)
    status=page.locator(".tw-camera-playback-status")
    expect(status).to_have_text("Paused")
    page.evaluate("twVisibility(true)")
    page.wait_for_timeout(9500)
    page.evaluate("twVisibility(false)")
    page.wait_for_timeout(12000)
    assert video.evaluate("v=>v.paused")
    expect(status).to_have_text("Paused")
    assert not page.locator(".tw-camera-playback-status.live").count()
    video.evaluate("v=>v.play()")
    assert_video_advances(video,timeout=40000)
    expect(status).to_have_text("Live HLS", timeout=25000)
    note("First frame pause survives hiding and the stall deadline. Live status requires new frames after Play")


def background(page):
    force_mse(page)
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


def limited_stream(page, pause=False):
    # Interrupt one real HLS.js playlist request. Keep the browser online.
    waiting=False
    times=[]
    held=[]
    def handler(route):
        if waiting and urlsplit(route.request.url).path.endswith(".m3u8"):
            times.append(time.monotonic())
            if not held:
                held.append(route)
                return
        route.continue_()
    page.route("**/wlngstudiowebcam/**",handler)
    force_mse(page)
    connect(page,"live-wlng-studio",True)
    video=page.locator("video")
    status=page.locator(".tw-camera-playback-status")
    assert_video_advances(video,timeout=50000)
    expect(status).to_have_text("Live HLS",timeout=30000)
    assert video.evaluate("v=>v.currentSrc.startsWith('blob:')"), "Requires HLS.js"
    waiting=True
    for _ in range(300):
        if held: break
        page.wait_for_timeout(100)
    assert held, "No live playlist refresh"
    if pause:
        video.evaluate("v=>v.pause()")
        expect(status).to_have_text("Paused")
    start=time.monotonic()
    held[0].fulfill(status=503,headers={"Access-Control-Allow-Origin":"*",
        "Access-Control-Expose-Headers":"Retry-After","Retry-After":"5" if pause else "16"})
    if pause:
        retry=page.get_by_role("button",name="Retry feed")
        expect(retry).to_be_disabled()
        expect(retry).to_be_enabled(timeout=12000)
        page.wait_for_timeout(1300)
        assert len(times)==1,"Restarted a manually paused stream"
        expect(status).to_have_text("Feed unavailable")
        expect(page.get_by_role("button", name="Cancel retry")).to_have_count(0)
        note("A paused camera does not start automatically after the operator delay")
        return
    page.wait_for_timeout(4200)
    print("After 503",[round(t-times[0],2) for t in times],status.inner_text(),flush=True)
    assert len(times)==1,"The stream retried before Retry-After expired"
    expect(status).to_have_text("Feed unavailable")
    expect(page.locator(".tw-camera-player")).to_contain_text("operator")
    page.screenshot(path=out/"operator-wait.png",scale="css")
    page.evaluate("twVisibility(true)")
    page.wait_for_timeout(13500)
    assert len(times)==1, "Hidden cameras must not resume"
    page.evaluate("twVisibility(false)")
    expect(video).to_be_visible(timeout=15000)
    assert_video_advances(video,timeout=50000)
    expect(status).to_have_text("Live HLS",timeout=30000)
    assert len(times)>1 and times[1]-start>=16
    results["firstRetrySeconds"]=round(times[1]-start,2)
    note("Visible playback resumes after a live playlist 503, operator delay and hidden interval")


def station_cache(page, satellite=False):
    """The first retry must outlive the server's 30-second failure cache."""
    from datetime import datetime, timezone
    page.clock.install()
    requests, frames = [], []
    stamp = datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    name = "spole00025.jpg?=88202034.4814"
    def station(route):
        requests.append(route.request.url)
        if len(requests) == 1:
            info = {"X-Camera-Wait":"satellite"} if satellite else {
                "X-Camera-Stale-At":"2026-12-30T03:39:19.000Z"}
            return route.fulfill(status=503, headers={"Retry-After":"30", "Cache-Control":"no-store", **info})
        route.fulfill(json={"station":"usap-aro", "name":name, "time":stamp})
    def frame(route):
        frames.append(route.request.url)
        route.fulfill(content_type="image/svg+xml",
                      body='<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"/>')
    page.route("**/api/usap?station=usap-aro", station)
    page.route("https://www.usap.gov/**", frame)
    connect(page, "usap-aro", compact=True)
    expect(page.locator(".tw-camera-playback-status")).to_have_text("Feed unavailable")
    message = "Waiting for a satellite link" if satellite else "Station file is too old. Last updated"
    expect(page.locator(".tw-camera-player")).to_contain_text(message)
    copy = page.locator(".tw-camera-player").inner_text()
    assert copy.count("Feed unavailable") == 1 and "Loaded here" not in copy, copy
    page.clock.fast_forward(6_000)
    page.get_by_role("button", name="Retry feed").click()
    expect(page.locator(".tw-camera-player")).to_contain_text(message)
    page.clock.fast_forward(15_000)
    assert len(requests) == 1 and not frames
    page.evaluate("twVisibility(true)")
    page.clock.fast_forward(10_000)
    assert len(requests) == 1 and not frames
    page.evaluate("twVisibility(false)")
    expect(page.locator(".tw-camera-playback-status")).to_have_text("Snapshot")
    assert first_picture(page).endswith(name)
    expect(page.locator(".tw-camera-player")).not_to_contain_text(message)
    assert len(requests) == 2 and len(set(requests)) == 1 and len(frames) == 1
    page.clock.fast_forward(120_000)
    assert len(requests) == 2
    player = page.locator(".tw-camera-player")
    player.get_by_role("checkbox", name="Refresh every").uncheck()
    page.clock.fast_forward(16*60_000)
    expect(player).not_to_contain_text("LAST IMAGE")
    page.clock.fast_forward(2*60_000)
    expect(player).to_contain_text("LAST IMAGE")
    expect(player).to_contain_text("older than expected")
    assert len(requests) == 2 and len(frames) == 1 and first_picture(page).endswith(name)
    note("Station waits out the cached 503 and hidden tab, then marks a paused polar file old at 20 min")


def station_choices(page):
    """A background retry must not close a disclosure the viewer is using."""
    page.clock.install()
    calls = []

    def unavailable(route):
        calls.append(route.request.url)
        route.fulfill(status=503, headers={"Retry-After":"30", "Cache-Control":"no-store",
                                           "X-Camera-Wait":"satellite"})

    page.route("**/api/usap?station=usap-aro", unavailable)
    connect(page, "usap-aro", compact=True, alternatives=True)
    player = page.locator(".tw-camera-player")
    expect(player).to_contain_text("Waiting for a satellite link")
    options = player.locator("details.tw-camera-other")
    options.locator("summary").click()
    choice = options.get_by_role("button").first
    choice.focus()
    name = choice.inner_text()
    assert "South Pole" in name
    assert len(calls) == 1
    with page.expect_response("**/api/usap?station=usap-aro"):
        page.clock.fast_forward(31_000)
    expect(player).to_contain_text("Waiting for a satellite link")
    assert len(calls) == 2
    expect(options).to_have_js_property("open", True)
    expect(choice).to_be_focused()
    assert choice.inner_text() == name
    page.keyboard.press("Enter")
    assert page.evaluate("twSelection") == "noaa-spo"
    assert len(calls) == 2
    note("An automatic station retry keeps other snapshots open and preserves keyboard focus")


def reopened_snapshot(page):
    """Neither a new wall tile nor a different map mode resets a camera's budget."""
    page.clock.install()
    seen=[]
    data=io.BytesIO()
    Image.new("RGB",(320,240),"#3c9383").save(data,format="JPEG")
    def limit(route):
        seen.append(urlsplit(route.request.url).path)
        headers={"Access-Control-Allow-Origin":"*", "Cache-Control":"no-store"}
        if len(seen)==1:
            return route.fulfill(status=503,headers={**headers,
                "Access-Control-Expose-Headers":"Retry-After","Retry-After":"35"})
        if len(seen)==2:
            return route.fulfill(status=429,headers=headers)
        return route.fulfill(content_type="image/jpeg",headers=headers,body=data.getvalue())

    page.route("https://tdcctv.data.one.gov.hk/**",limit)
    connect(page,"hktd-H429F",compact=True)
    retry=page.get_by_role("button",name="Retry feed")
    expect(retry).to_be_visible()
    assert len(seen)==1, seen
    page.evaluate("twUnmount()")
    connect(page,"hktd-H429F")
    expect(retry).to_be_visible()
    assert len(seen)==1, ("Reopened the camera before the 503 wait expired",seen)
    page.clock.fast_forward(36_000)
    retry.click()
    expect(page.locator(".tw-camera-player")).to_contain_text("asked us to wait")
    assert len(seen)==2, seen
    page.clock.fast_forward(45_000)
    retry.click()
    page.wait_for_timeout(250)
    assert len(seen)==2, ("Unexposed Retry-After on 429 must still delay retries",seen)
    page.clock.fast_forward(16_000)
    retry.click()
    first_picture(page)
    assert len(seen)==3 and len(set(seen))==1, seen
    note("Snapshot cooldown survives reopening, then expires even when 429 headers are unavailable")


def snapshot_deadline(page):
    """A device clock adjustment must not defeat Retry-After."""
    times=[]
    data=io.BytesIO()
    Image.new("RGB",(480,270),"#315174").save(data,format="JPEG")

    def limit(route):
        times.append(time.monotonic())
        headers={"Access-Control-Allow-Origin":"*", "Cache-Control":"no-store"}
        if len(times)==1:
            return route.fulfill(status=429,headers={**headers,
                "Access-Control-Expose-Headers":"Retry-After","Retry-After":"8"})
        route.fulfill(content_type="image/jpeg",headers=headers,body=data.getvalue())

    page.route("https://weathercam.digitraffic.fi/**",limit)
    connect(page,"fintraffic-C1453301")
    retry=page.get_by_role("button",name="Retry feed")
    expect(retry).to_be_visible()
    page.evaluate("""()=>{
        window.twWall=Date.now;
        Date.now=()=>twWall()+3600000;
        twVisibility(true);twVisibility(false);
    }""")
    page.wait_for_timeout(350)
    assert len(times)==1, ("Early automatic request on foreground",times)
    retry.click()
    page.wait_for_timeout(450)
    assert len(times)==1, ("Early request after clock jump",times)
    expect(page.locator(".tw-camera-player")).to_contain_text("asked us to wait")
    page.evaluate("Date.now=()=>twWall()-3600000")
    page.wait_for_timeout(max(1, round(8250-1000*(time.monotonic()-times[0]))))
    retry.click()
    first_picture(page)
    assert len(times)==2 and times[1]-times[0]>=7.95, times
    note("A camera 429 expires in elapsed seconds across forward and backward wall-clock changes")


def cooldowns(page):
    force_mse(page)
    times=[]
    def limit(route):
        path=urlsplit(route.request.url).path
        if not path.endswith(".m3u8"):
            return route.continue_()
        times.append(time.monotonic())
        return route.fulfill(status=429,headers={"Access-Control-Allow-Origin":"*",
            "Access-Control-Expose-Headers":"Retry-After","Retry-After":"7" if len(times)==1 else "2"})
    page.route("**/wlngstudiowebcam/**",limit)
    connect(page,"live-wlng-studio",True)
    retry=page.get_by_role("button",name="Retry feed")
    cancel=page.get_by_role("button",name="Cancel retry")
    cancel.click(timeout=25000)
    expect(retry).to_be_disabled()
    page.evaluate("""()=>{
        window.twWall=Date.now;
        Date.now=()=>twWall()+3600000;
        twVisibility(true);twVisibility(false);
    }""")
    page.wait_for_timeout(250)
    expect(retry).to_be_disabled(timeout=1000)
    page.evaluate("Date.now=()=>twWall()-3600000;twVisibility(true);twVisibility(false)")
    expect(retry).to_be_enabled(timeout=18000)
    page.evaluate("Date.now=twWall")
    page.wait_for_timeout(850)
    assert len(times)==1,("Request after cancellation",len(times))
    retry.click()
    expect(cancel).to_be_visible()
    expect(retry).to_be_enabled(timeout=25000)
    page.wait_for_timeout(2300)
    gaps=[round(b-a,2) for a,b in zip(times,times[1:])]
    print("Manifest rate limit",len(times),"requests, gaps",gaps,flush=True)
    assert len(times)==4 and gaps[0]>=6.9 and min(gaps[1:])>=1.9
    note("429 deadline survives cancellation and manual retry allows only two automatic retries")


def reconnect(page):
    connect(page,"live-wlng-studio")
    video=page.locator("video")
    status=page.locator(".tw-camera-playback-status")
    linux_webkit = engine == "webkit" and page.evaluate("""() =>
        /^Linux/.test(navigator.platform) && !/Android|CrOS/.test(navigator.userAgent)
        && !!(window.MediaSource || window.ManagedMediaSource)""")
    assert_video_advances(video,timeout=55000)
    if linux_webkit:
        assert video.evaluate("v=>v.currentSrc.startsWith('blob:')"), "Linux WebKit used the blocking native pipeline"
    expect(status).to_have_text("Live HLS")
    page.evaluate("twNetwork(false)")
    expect(status).to_have_text("Offline")
    page.wait_for_function("document.querySelector('video').paused")
    page.evaluate("twVisibility(true);twNetwork(true)")
    page.wait_for_timeout(900)
    assert video.evaluate("v=>v.paused")
    page.evaluate("twVisibility(false)")
    assert_video_advances(video,timeout=55000)
    expect(status).to_have_text("Live HLS")
    video.evaluate("v=>v.pause()")
    expect(status).to_have_text("Paused")
    page.evaluate("twNetwork(false)")
    expect(status).to_have_text("Offline")
    page.evaluate("twNetwork(true)")
    page.wait_for_timeout(1600)
    assert video.evaluate("v=>v.paused")
    expect(status).to_have_text("Paused")
    video.evaluate("v=>v.play()")
    assert_video_advances(video,timeout=45000)
    if linux_webkit:
        assert video.evaluate("v=>v.currentSrc.startsWith('blob:')"), "Resume changed transport"
    expect(status).to_have_text("Live HLS")
    note("HLS waits for visible reconnection, proves new frames and preserves a manual pause across an outage")


with sync_playwright() as p:
    browser=launch(p,engine)
    try:
        steps = "snapshot first outage imageRest native scroll dormant background reconnect"
        if engine == "webkit" and os.getenv("WEBKIT_GST_ENABLE_HLS_SUPPORT") != "1":
            steps = "snapshot first outage imageRest dormant background reconnect"
        steps += " earlyPause offscreenFirst imageOnly imageHttp stationCache satelliteWait stationChoices"
        steps += " singapore parkTile galicia notice dgtNotice citaNotice lyonNotice olderFile heldFile reopenSnapshot snapshotClock cooldowns limited pausedLimit"
        for step in os.getenv("TW_REFRESH_STEPS", steps).split():
            page=new_page(browser,390,844,errors=results["errors"])
            page.on("request",lambda r:results["mediaRequests"].append(urlsplit(r.url).hostname) if not r.url.startswith(BASE) else None)
            page.add_init_script("""(()=>{
              let hidden=false,online=true;
              Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>online});
              window.twNetwork=value=>{online=value;window.dispatchEvent(new Event(online?'online':'offline'))};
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
                {"imageOnly":image_only,"imageHttp":image_http,"offscreenFirst":offscreen_first,"earlyPause":pause_before_live,"singapore":singapore,"parkTile":park_tile,"galicia":galicia,"snapshot":picture,"first":first_frame,"outage":outage,"native":native,"scroll":scroll_native,
                 "imageRest":dormant_picture,"dormant":dormant_video,"notice":notice,
                 "lyonNotice":lambda p:road_notice(p,"lyon"),
                 "dgtNotice":lambda p:road_notice(p,"dgt"),"citaNotice":lambda p:road_notice(p,"cita"),
                 "olderFile":older_file,"heldFile":held_file,"reopenSnapshot":reopened_snapshot,
                 "stationChoices":station_choices, "stationCache":station_cache, "satelliteWait":lambda page: station_cache(page, satellite=True),
                 "limited":limited_stream,"pausedLimit":lambda p:limited_stream(p,True),"cooldowns":cooldowns,"snapshotClock":snapshot_deadline,
                 "background":background,"reconnect":reconnect}[step](page)
                final=first_picture(page) if step=="snapshot" else None
                page.evaluate("twUnmount()")
                expect(page.locator(".tw-camera-player")).to_have_count(0)
                if final:
                    assert page.evaluate("url=>twReleased.includes(url)",final)
                assert not results["errors"],results["errors"]
            except Exception:
                if step=="scroll":
                    results["scroll"]=page.evaluate("({seeks:wallSeeks, events:mediaTransitions})")
                    print(results["scroll"],flush=True)
                page.screenshot(path=out/(step+"-failure.png"),scale="css")
                raise
            finally:
                page.close()
    finally:
        (out/"report.json").write_text(json.dumps(results,indent=2))
        browser.close()
