import { Component, lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { ArrowLeft, Check, ChevronRight, Copy, Globe2, Map as MapIcon, Play, Share2, Square, Video } from "lucide-react";
import type { MapHandle } from "./WorldMap";
import type { ImmersiveGlobeHandle } from "./ImmersiveGlobe";
import type { Observation } from "./types";
import { loadCesium } from "./loadCesium";
import { featuredCameras } from "./featuredCameras";
import { frameTiming, rendererInfo } from "./renderCapability.js";
import { nativeLiveWindow } from "./nativeHls.js";
import { videoFrames } from "./videoFrames.js";
import CameraPlayer from "./CameraPlayer";
import YouTubePlayer, { type YouTubeIssue } from "./YouTubePlayer";
import "./device-check.css";

const Atlas = lazy(() => import("./WorldMap"));
const Globe = lazy(async () => {
  await loadCesium();
  return import("./ImmersiveGlobe");
});
const steps = [
  { name: "3D globe", icon: Globe2, description: "Cesium · adaptive quality" },
  { name: "Atlas", icon: MapIcon, description: "MapLibre · adaptive quality" },
  { name: "Camera playback", icon: Video, description: "WLNG studio · Sag Harbor, NY" },
];
type Reading = { measured: boolean; detail: string; data?: Record<string, unknown> };
type Finish = (reading: Reading) => void;
const items: Observation[] = [];
const noop = () => {};
const duration = 5000;
const end = { lon: 2.35, lat: 48.86 };
const studio = featuredCameras.find(camera => camera.id === "live-wlng-studio");
const youtube = featuredCameras.filter(camera => camera.details?.mediaType === "youtube");

// Keep each map and decoder isolated. A missing engine must not prevent
// the other checks from completing or leave an active WebGL context behind.
class CheckBoundary extends Component<{ children: ReactNode; finish: Finish }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() {
    this.props.finish({ measured: false, detail: "Could not open this check. Reload the page and retry." });
  }
  render() { return this.state.failed ? null : this.props.children; }
}

function MapCheck({ globe, finish }: { globe: boolean; finish: Finish }) {
  const globeRef = useRef<ImmersiveGlobeHandle>(null);
  const atlasRef = useRef<MapHandle>(null);
  const [ready, setReady] = useState(false);
  const imagery = useRef("loading");
  const fail = (detail: string) => finish({ measured: false, detail });
  useEffect(() => {
    if (!ready) return;
    const map = globe ? globeRef.current : atlasRef.current;
    if (!map) return;
    const times: number[] = [];
    let canvas: HTMLCanvasElement | undefined;
    let last = map.getView();
    let stop: (() => void) | undefined;
    let done: number;
    let finalFrame: "moving" | "waiting" | "seen" = "moving";
    const atTarget = () => last && Math.abs(last.lon - end.lon) < 0.1 && Math.abs(last.lat - end.lat) < 0.1;
    const warmup = window.setTimeout(() => {
      stop = map.subscribeFrames(node => {
        const view = map.getView();
        if (!view || (view.lon === last?.lon && view.lat === last.lat)) return;
        canvas = node;
        times.push(performance.now());
        last = view;
        if (finalFrame === "waiting" && atTarget()) {
          finalFrame = "seen";
          clearTimeout(done);
          done = window.setTimeout(readMotion, 0);
        }
      });
      if (globe)
        globeRef.current?.flyTo({ ...end, height: 2_700_000, heading: 0, pitch: -90, duration: duration / 1000 });
      else
        atlasRef.current?.flyTo(end.lon, end.lat, 5, [0, 0], duration);
      done = window.setTimeout(readMotion, duration + 650);
      function readMotion() {
        // The animation clock can finish before the renderer presents its
        // final frame. Count the delay in the real intervals and require
        // the destination as before. A cancelled move must still time out.
        if (times.length && !atTarget() && finalFrame === "moving") {
          finalFrame = "waiting";
          done = window.setTimeout(readMotion, 4000);
          return;
        }
        const timing = frameTiming(times);
        if (!canvas || !timing || !atTarget()) {
          finish({ measured: false, detail: "Motion did not complete. Check reduced motion settings and leave the map untouched." });
          return;
        }
        const gl = canvas.getContext("webgl2") || canvas.getContext("webgl");
        const { kind, name } = rendererInfo(gl);
        const renderer = kind === "software" ? "Software renderer"
          : kind === "hardware" ? "GPU name reported" : "Renderer unidentified";
        const buffer = canvas.width + " × " + canvas.height;
        const tiles = globe ? imagery.current : canvas.closest(".device-stage")?.querySelector(".atlas-catalog-recovery")
          ? "incomplete" : "no error reported";
        finish({
          measured: true,
          detail: timing.fps + " fps · " + timing.p95Ms + " ms p95 · " + buffer + " · " + renderer +
            " · " + (globe ? "Imagery " : "Tiles ") + tiles,
          data: { ...timing, buffer, rendererHint: kind, rendererName: name || null, tiles,
            webgl: gl?.getParameter(gl.VERSION) ?? null },
        });
      }
    }, 1200);
    return () => {
      clearTimeout(warmup);
      clearTimeout(done);
      stop?.();
    };
  }, [ready, globe, finish]);
  return globe ? (
    <Globe ref={globeRef} mode="orbit" quality="auto" items={items} onSelect={noop}
      onReady={() => setReady(true)} onError={fail} onUnavailable={fail}
      onBasemapStatus={status => { imagery.current = status; }} />
  ) : (
    <Atlas ref={atlasRef} items={items} fences={[]} globe={false} basemap="dark"
      initialView={{ lon: -28, lat: 25, zoom: 2 }} performanceMode="auto"
      countries={false} radar={false} measure={false} onMeasurement={noop} onManualPan={noop}
      onReady={() => setReady(true)} onSelect={noop} onMove={noop} onCountry={noop} onLocation={noop}
      onMapError={fail} onContextLost={() => fail("Graphics context lost.")} onContextRestored={noop} />
  );
}

function VideoCheck({ finish }: { finish: Finish }) {
  const holder = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = holder.current;
    if (!node || !studio) {
      finish({ measured: false, detail: "The studio camera is unavailable." });
      return;
    }
    let first: { src: string; time: number; frames: number; counter: string } | undefined;
    let element: HTMLVideoElement | null = null;
    let counter: ReturnType<typeof videoFrames> | undefined;
    let movingEdge = nativeLiveWindow(true);
    const timer = window.setInterval(() => {
      const v = node.querySelector("video");
      if (v !== element) {
        counter?.dispose();
        element = v;
        counter = v ? videoFrames(v) : undefined;
        first = undefined;
      }
      if (!v || !v.videoWidth || v.paused || v.seeking || v.readyState < 2) {
        first = undefined;
        return;
      }
      const frames = counter?.read();
      if (!counter || frames === undefined) {
        finish({ measured: false, detail: "This browser does not expose video frame counters." });
        return;
      }
      if (!first || first.src !== v.currentSrc || first.counter !== counter.method ||
          v.currentTime < first.time || frames < first.frames) {
        first = { src: v.currentSrc, time: v.currentTime, frames, counter: counter.method };
        movingEdge = nativeLiveWindow(true);
      }
      const seconds = v.currentTime - first.time;
      const shown = frames - first.frames;
      if (shown < 6 || seconds < 2) return;
      const method = v.currentSrc.startsWith("blob:") || v.srcObject ? "HLS via MediaSource" : "Native HLS";
      // Native WebKit can set ended while the finite HLS window is growing
      // behind the playback clock. Require independent live-window evidence.
      if (v.ended && (method !== "Native HLS" || !movingEdge(v))) return;
      const size = v.videoWidth + " × " + v.videoHeight;
      finish({
        measured: true,
        detail: method + " · " + size + " · " + shown + " frames in " + seconds.toFixed(1) + " s of media",
        data: { method, size, frames: shown, counter: counter.method,
          seconds: Number(seconds.toFixed(2)), endedAtMovingEdge: v.ended },
      });
    }, 250);
    return () => {
      window.clearInterval(timer);
      counter?.dispose();
    };
  }, [finish]);
  return <div ref={holder} className="device-video">
    {studio && <CameraPlayer camera={studio} playbackOnly onStatus={value => {
      if (value === "unavailable") finish({ measured: false, detail: "No studio video on this connection." });
    }} />}
  </div>;
}

type NetworkResult = {
  camera: string;
  checkedAt: string;
  result: "live reported" | "video reported" | "unavailable";
  issue?: YouTubeIssue;
};

// Keep the most recent completed result for each public camera. The player
// owns the origin checks, stall timer and live metadata validation.
function NetworkCheck({ results, record, clear, review }: {
  results: NetworkResult[];
  record: (result: NetworkResult) => void;
  clear: () => void;
  review: () => void;
}) {
  const [id, setId] = useState(youtube[0]?.id);
  const [open, setOpen] = useState(false);
  const [session, setSession] = useState(0);
  const host = useRef<HTMLDivElement>(null);
  const index = youtube.findIndex(entry => entry.id === id);
  const camera = youtube[index];
  const completed = new Map(results.map(row => [row.camera, row.result]));
  const next = [...youtube.slice(index + 1), ...youtube.slice(0, index)]
    .find(entry => !completed.has(entry.id));
  const moving = results.filter(row => row.result !== "unavailable").length;
  function advance() {
    if (!next) return;
    setId(next.id);
    requestAnimationFrame(() => {
      const node = host.current;
      node?.scrollIntoView({ block: "center" });
      node?.querySelector<HTMLButtonElement>(".tw-youtube-start")?.focus({ preventScroll: true });
    });
  }
  return <details className="device-network" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Try YouTube on this network{results.length > 0 && " · " + results.length + " checked"}</summary>
    {open && camera && <>
      <p>Start one camera at a time. Only YouTube can report its playback clock. This page cannot count frames inside the player.</p>
      <div className="device-network-summary">
        <p role="status">{results.length} of {youtube.length} checked · {moving} advanced · {results.length - moving} unavailable</p>
        {results.length > 0 && (
          <div className="device-actions">
            <button type="button" onClick={review}>Review results</button>
            <button type="button" className="clear-network" onClick={() => {
              setSession(value => value + 1);
              clear();
            }}>Clear checks</button>
          </div>
        )}
      </div>
      <div className="device-network-choice device-actions">
        <label htmlFor="device-camera">Camera {index + 1} / {youtube.length}</label>
        {next && <button type="button" onClick={advance}>Next unchecked <ChevronRight size={16} /></button>}
      </div>
      <select id="device-camera" value={id} onChange={event => setId(event.currentTarget.value)}>
        {youtube.map(entry => <option key={entry.id} value={entry.id}>
          {completed.has(entry.id) ? completed.get(entry.id) === "unavailable" ? "× " : "✓ " : ""}
          {entry.title}
        </option>)}
      </select>
      <div ref={host}>
        <YouTubePlayer camera={camera} compact key={id + "-" + session} onStatus={(status, issue) => {
          if (status === "live" || status === "video" || status === "unavailable") {
            record({ camera: camera.id, checkedAt: new Date().toISOString(),
              result: status === "live" ? "live reported" : status === "video" ? "video reported" : "unavailable",
              issue: status === "unavailable" ? issue : undefined });
          }
        }} />
      </div>
    </>}
  </details>;
}

function Step({ index, complete }: { index: number; complete: Finish }) {
  const ended = useRef(false);
  const finish = useCallback((result: Reading) => {
    if (!ended.current) {
      ended.current = true;
      complete(result);
    }
  }, [complete]);
  useEffect(() => {
    ended.current = false;
    const timer = window.setTimeout(() => finish({
      measured: false, detail: "The check timed out before it could collect a sample.",
    }), index === 2 ? 60_000 : 45_000);
    return () => { ended.current = true; clearTimeout(timer); };
  }, [index, finish]);
  return (
    <CheckBoundary finish={finish}>
      <Suspense fallback={<span>Loading {steps[index].name}…</span>}>
        {index === 2 ? <VideoCheck finish={finish} /> : <MapCheck globe={!index} finish={finish} />}
      </Suspense>
    </CheckBoundary>
  );
}

function environment() {
  const ua = navigator.userAgent;
  return {
    started: new Date().toISOString(),
    viewport: [innerWidth, innerHeight],
    pixelRatio: devicePixelRatio,
    browserHint: ua.match(/(?:Firefox|Chrom(?:e|ium)|Version|Edg|CriOS|FxiOS)\/[\d.]+/)?.[0] || "unknown",
    platformHint: navigator.platform,
    build: import.meta.url.match(/\/(DeviceCheck-[\w-]+\.js)(?:[?#]|$)/)?.[1] ?? "development",
    reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches,
  };
}

export default function DeviceCheck() {
  const [opened] = useState(environment);
  const [meta, setMeta] = useState<ReturnType<typeof environment>>();
  const [readings, setReadings] = useState<Reading[]>([]);
  const [network, setNetwork] = useState<NetworkResult[]>([]);
  const [running, setRunning] = useState(false);
  const [notice, setNotice] = useState("");
  const [reportOpen, setReportOpen] = useState(false);
  const start = useRef<HTMLButtonElement>(null);
  const technical = useRef<HTMLDetailsElement>(null);
  const active = readings.length;
  const done = active === steps.length;
  const finish = useCallback((reading: Reading) => {
    setReadings(previous => [...previous, reading]);
  }, []);
  const hasResults = done || (!running && network.length > 0);
  const report = JSON.stringify({ ...(meta ?? opened), checks: readings.map((row, i) => ({
    name: steps[i].name, ...row,
  })), ...(network.length && { youtube: {
    method: "Individual player events. Frame counts and simultaneous playback are unverified.",
    results: network,
  } }) }, null, 2);
  useEffect(() => {
    if (!running) return;
    if (done) {
      setRunning(false);
      setNotice("Checks complete. Review each result below.");
      return;
    }
    const hidden = () => {
      if (document.hidden) {
        setRunning(false);
        setNotice("Interrupted while this tab was hidden. Run again for a complete measurement.");
      }
    };
    document.addEventListener("visibilitychange", hidden);
    return () => document.removeEventListener("visibilitychange", hidden);
  }, [running, done]);
  useEffect(() => {
    if (running) start.current?.scrollIntoView({ block: "start" });
  }, [running]);
  function toggle() {
    if (running) {
      setRunning(false);
      setNotice("Check stopped.");
      return;
    }
    setReadings([]);
    setMeta(environment());
    setReportOpen(false);
    setNotice("");
    setRunning(true);
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(report);
      setNotice("Results copied.");
    } catch {
      setReportOpen(true);
      setNotice("Select and copy the results below.");
    }
  }
  async function share() {
    try {
      await navigator.share({ title: "TurboWorld device check", text: report });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setReportOpen(true);
      setNotice("Sharing is unavailable. Copy the results below.");
    }
  }
  return <main className="device-check" data-check-state={done ? "complete" : running ? "running" : "idle"}>
    <header>
      <a href="./"><ArrowLeft size={16} /> TurboWorld</a>
      <span>DEVICE CHECK</span>
    </header>
    <h1>Map &amp; video performance</h1>
    <p>Run two moving maps and a public camera in this browser. Results stay here until you copy or share them. Map and camera providers receive normal requests.</p>
    {/iPhone|iPad|iPod/.test(navigator.userAgent) && !meta &&
      <p>To measure Safari, open this page in Safari outside any other app.</p>}
    <div className="device-actions">
      <button ref={start} type="button" onClick={toggle}>
        {running ? <Square size={15} /> : <Play size={17} />}
        {running ? "Stop check" : meta ? "Run again" : "Start checks"}
      </button>
      {hasResults && <button type="button" onClick={copy}><Copy size={16} /> Copy results</button>}
      {hasResults && typeof navigator.share === "function" &&
        <button type="button" onClick={share}><Share2 size={16} /> Share results</button>}
    </div>
    <p role="status">{running && !done ? (active + 1) + " / 3 · " + steps[active].name +
      (active === 2 ? " · Press play if needed." : " · Leave the map untouched.") :
      notice || "Keep this tab visible. Video and map tiles use data."}</p>
    {running && !done && <div className={"device-stage" + (active < 2 ? " device-map" : "")}>
      <Step key={active} index={active} complete={finish} />
    </div>}
    <ol>
      {steps.map(({ name, icon: Icon, description }, i) => {
        const reading = readings[i];
        const state = reading ? reading.measured ? "Measured" : "Unavailable"
          : running && active === i ? "Running" : "Waiting";
        return <li key={name} data-result={state}>
          <Icon aria-hidden="true" size={20} />
          <div><h2>{name}</h2><p>{reading ? reading.detail : description}</p></div>
          <strong>{reading?.measured && <Check size={14} />}{state}</strong>
        </li>;
      })}
    </ol>
    {hasResults && <details ref={technical} open={reportOpen}
      onToggle={event => setReportOpen(event.currentTarget.open)}>
      <summary>Technical results</summary>
      <textarea aria-label="Device check results" readOnly value={report} onFocus={e => e.target.select()} />
    </details>}
    {!running && <NetworkCheck results={network}
      record={row => setNetwork(previous => [
        ...previous.filter(item => item.camera !== row.camera), row,
      ])}
      clear={() => { setNetwork([]); setNotice(""); setReportOpen(false); }}
      review={() => {
        const details = technical.current;
        if (!details) return;
        setReportOpen(true);
        details.open = true;
        details.querySelector("summary")?.focus({ preventScroll: true });
        details.scrollIntoView({ block: "start" });
      }}
    />}
    <footer>Rates count map frames during a five-second move without traffic layers. The 95th percentile (p95) shows slower frame intervals. Renderer and browser names are hints. They cannot prove physical hardware or certify Apple Safari.</footer>
  </main>;
}
