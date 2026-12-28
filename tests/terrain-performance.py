"""Fixed low-altitude Cesium view. Count WebGL work and wait for real imagery.
Compare on the same renderer, viewport, location and quality. Run in isolation.
"""
import argparse
import json
import statistics
import time
from collections import Counter
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect
from browser_helpers import BASE, OUTPUT, launch, new_page

parser=argparse.ArgumentParser()
parser.add_argument("--height",type=int,default=1100,help="Camera altitude above the ellipsoid, in metres")
parser.add_argument("--viewport", nargs=2, type=int, default=[1280, 860], metavar=("WIDTH", "HEIGHT"))
parser.add_argument("--lon",type=float,default=-73.991)
parser.add_argument("--lat",type=float,default=40.731)
parser.add_argument("--pitch",type=float,default=-17.19)
parser.add_argument("--heading",type=float,default=212)
parser.add_argument("--maximum",type=float,default=85)
parser.add_argument("--quality",choices=["speed","auto","native","4k"],default="auto")
parser.add_argument("--engine",choices=["chromium","webkit"],default="chromium")
args=parser.parse_args()
if min(args.viewport) < 1:
    parser.error("Viewport dimensions must be positive")
out=OUTPUT
out.mkdir(exist_ok=True,parents=True)
stats={"pageErrors":[],"console":[],"status":[], "viewport":args.viewport}
codes=Counter()
levels=Counter()
# Count actual submitted indices and vertices, not CPU-generated mesh sizes.
# Leave the browser scheduling and application rendering loop intact.
install="""(() => {
  let vertices=0,draws=0,previous=0,counts={};
  const frames=window.twFrames=[];
  for (const cls of [WebGLRenderingContext,WebGL2RenderingContext]) {
    for (const name of ["drawElements","drawArrays","drawElementsInstanced","drawArraysInstanced"]) {
      const call=cls.prototype[name];
      if(!call)continue;
      cls.prototype[name]=function(...args) {
        const elements=name.startsWith("drawElements");
        const instances=name.endsWith("Instanced")?args[elements?4:3]:1;
        const size=args[elements?1:2]*instances;
        vertices+=size;
        if (size>5000) counts[size]=(counts[size]||0)+1;
        draws++;
        return call.apply(this,args);
      };
    }
  }
  function sample() {
    if (draws) {
      const now=performance.now();
      frames.push({end:now,dt:now-previous,draws,vertices,counts});
      counts={};
      previous=now;
      draws=vertices=0;
    }
    requestAnimationFrame(sample);
  }
  requestAnimationFrame(sample);
})()"""


def network(response):
    path=urlsplit(response.url).path
    if "Terrain3D/ImageServer/tile/" in path:
        levels[path.split("/tile/")[1].split("/")[0]]+=1
        codes["terrain-"+str(response.status)]+=1
    elif "World_Imagery/MapServer/tile/" in path:
        codes["imagery-"+str(response.status)]+=1


with sync_playwright() as p:
    browser=launch(p,args.engine)
    page=new_page(browser,*args.viewport,"3d",stats["pageErrors"])
    page.on("console",lambda msg:stats["console"].append(msg.text[:170]) if msg.type=="error" else None)
    page.on("response",network)
    page.add_init_script(install)
    page.add_init_script('localStorage.setItem("turboworld.renderQuality",'+json.dumps(json.dumps(args.quality))+')')
    start=time.perf_counter()
    try:
        page.goto(BASE+f"/?view=3d&lon={args.lon}&lat={args.lat}&height={args.height}&pitch={args.pitch}&heading={args.heading}&scanLat={args.lat}&scanLon={args.lon}",wait_until="domcontentloaded")
        steady=None
        while time.perf_counter()-start < args.maximum:
            page.wait_for_timeout(1150)
            data=page.evaluate("""()=>{const el=document.querySelector('.immersive-globe');
               const d=el?.dataset || {};
               return {time:performance.now(),frames:window.twFrames.length,last:window.twFrames.at(-1),
                 renderer:d.renderingMode,grid:d.terrainGrid,loaded:d.tilesLoaded==="true",basemap:d.basemap, camera:d.view,
                 size:[d.bufferWidth,d.bufferHeight],terrain:document.querySelector('.immersive-terrain-status')?.textContent};}""")
            elapsed=round(time.perf_counter()-start,2)
            data["elapsed"]=elapsed
            stats["status"].append(data)
            if len(stats["status"])%4==0 or elapsed<5:
                print(elapsed,data["frames"],data["loaded"],data.get("last"),sum(codes.values()),flush=True)
            if elapsed >= 5 and data["loaded"] and data.get("basemap")=="ready" and str(data.get("terrain","")).startswith("3D terrain"):
                if steady is None: steady=data["time"]
                if data["time"]-steady>=6500: break
            else: steady=None
        stats["requests"]=dict(codes)
        stats["levels"]=dict(levels)
        stats["frames"]=page.evaluate("window.twFrames")
        frames=stats["frames"]
        if frames:
            stats["peak"]=max(entry["vertices"] for entry in frames)
            recent=[entry for entry in frames if steady and entry["end"] >= steady]
            if len(recent)>=2:
                stats["settledMs"]=round(steady) if steady else None
                stats["typicalIndices"]=round(statistics.median(f["vertices"] for f in recent))
                stats["renderRate"]=round((len(recent)-1)*1000 / (recent[-1]["end"]-recent[0]["end"]),2)
        print(json.dumps({k:v for k,v in stats.items() if k not in {"status","frames","console"}}),flush=True)
        page.screenshot(path=out/"terrain.png",scale="css",timeout=60000)
        assert not stats["pageErrors"],stats["pageErrors"]
        assert codes["terrain-200"]>0 and codes["imagery-200"]>0
        assert steady and data["loaded"], "The fixed viewport did not settle"
        view=json.loads(data["camera"])
        assert abs(view["height"]-args.height)<2 and abs(view["lat"]-args.lat)<0.0001
        assert abs(view["lon"]-args.lon)<0.0001 and abs(view["pitch"]-args.pitch)<0.1
        assert abs(((view["heading"]-args.heading+180)%360)-180)<0.1
        expect(page.locator(".cinema-error,.cesium-widget-errorPanel")).to_have_count(0)
    finally:
        (out/"terrain.json").write_text(json.dumps(stats,indent=1))
        browser.close()
