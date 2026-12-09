import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import maplibregl, {
  Map as LibreMap,
  type MapGeoJSONFeature,
  type StyleSpecification,
  type SymbolLayerSpecification,
} from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import "./atlas-catalog-recovery.css";
import type { Observation, Fence } from "./types";
import type { Feature, FeatureCollection, Point } from "geojson";
import { createMotionTracks, sampleAircraft } from "./motion.js";
import {
  aircraftPriority,
  aircraftSpacing,
  selectMapAircraft,
} from "./aircraftDensity.js";
import { circleCoordinates, flightCoverageOutline } from "./map-geometry";
import { radarFrameTime, radarTileMaxZoom } from "./radarFrames.js";
import { useRadarFrames } from "./useRadarFrames";
import type { AtlasView } from "./mapViewHandoff.js";
import { atlasFlightPaths } from "./atlasFlightPaths.js";
import type { attachDeckFlightTrails } from "./deckFlightTrails";
import {
  addCatalog,
  catalogLayerIds,
  catalogObservation,
  isCatalogCluster,
  reloadCatalog,
  setCatalogVisibility,
  type CatalogKind,
} from "./map-catalog";

export type MotionStatus = {
  estimated: number;
  stale: number;
  tracked: number;
};
export type MapDiagnostics = {
  renderCount: number;
  motionUpdates: number;
  staticUpdates: number;
  motionErrors: number;
  issUpdates: number;
  pixelRatio: number;
  renderingMode: string;
  softwareRenderer: boolean;
  renderedMotionSample: {
    id: string;
    lon: number;
    lat: number;
    heading: number;
    mode: string;
    screenX: number;
    screenY: number;
    source: "rendered" | "source";
  } | null;
  trackedAircraft: number;
  catalogLoaded: boolean;
  lastMotionAt: number;
  estimatedAircraft: number;
  staleAircraft: number;
  motionSample: {
    id: string;
    lon: number;
    lat: number;
    mode: string;
    sourceLon: number;
    sourceLat: number;
    sourceTime: number | null;
    speedKnots: number | null;
    heading: number | null;
    ageMs: number | null;
    screenX: number;
    screenY: number;
  } | null;
};
export type MapHandle = {
  getView: () => (AtlasView & { height: number }) | undefined;
  flyTo: (
    lng: number,
    lat: number,
    zoom?: number,
    offset?: [number, number],
  ) => void;
  trackTo: (lng: number, lat: number, offset?: [number, number]) => void;
  fitFlightCoverage: (lon: number, lat: number) => void;
  zoomIn: () => void;
  zoomOut: () => void;
  reset: () => void;
  resize: () => void;
  getDiagnostics: () => MapDiagnostics;
};
type Props = {
  items: Observation[];
  fences: Fence[];
  selectedId?: string;
  followedId?: string;
  globe: boolean;
  basemap: string;
  measure: boolean;
  countries: boolean;
  radar: boolean;
  paused?: boolean;
  performanceMode?: "auto" | "quality" | "performance";
  catalog?: boolean;
  catalogKinds?: CatalogKind[];
  initialView?: AtlasView;
  flightCoverage?: { lat: number; lon: number };
  onCatalogSelect?: (item: Observation) => void;
  onMotionStatus?: (status: MotionStatus) => void;
  onCountry: (id: string) => void;
  onRadarInfo: (time: string) => void;
  track?: Observation[];
  showFlightTrails?: boolean;
  onSelect: (o: Observation) => void;
  onLocation: (lat: number, lon: number) => void;
  onMove: (lat: number, lon: number, zoom: number) => void;
  onReady: () => void;
  onMapError: (message: string) => void;
};
const colors: Record<string, string> = {
  earthquakes: "#ffae67",
  events: "#f16b83",
  flights: "#31dbcf",
  iss: "#c9acff",
  cameras: "#74bcff",
  broadcasts: "#cda4ff",
  airports: "#b0bcc9",
  ports: "#77a6dc",
  power: "#d5d37a",
  markets: "#b6a1ee",
  custom: "#e6edf3",
};
const aircraftDetailZoom = 7;
const maximumRenderPixels = 3840 * 2160;

function mapPixelRatio(
  element: HTMLElement,
  mode: Props["performanceMode"] = "auto",
) {
  const nativeRatio = window.devicePixelRatio || 1;
  const requestedRatio =
    mode === "performance"
      ? 0.65
      : mode === "quality"
        ? Math.max(nativeRatio, 2)
        : nativeRatio;
  const cssPixels = Math.max(1, element.clientWidth * element.clientHeight);
  return Math.min(requestedRatio, Math.sqrt(maximumRenderPixels / cssPixels));
}

function aircraftIcons(
  selectedId?: string,
): NonNullable<SymbolLayerSpecification["layout"]> {
  const selected: maplibregl.ExpressionSpecification = [
    "==",
    ["get", "id"],
    selectedId || "__none__",
  ];
  return {
    "icon-image": "plane-marker",
    "icon-size": [
      "interpolate",
      ["linear"],
      ["zoom"],
      0,
      ["case", selected, 0.9, 0.55],
      aircraftDetailZoom,
      ["case", selected, 1.25, 0.72],
      9,
      ["case", selected, 1.38, 1.0],
      12,
      ["case", selected, 1.5, 1.18],
    ],
    "symbol-sort-key": ["case", selected, 1, 0],
  };
}
function style(kind: string): StyleSpecification {
  const satellite = kind === "satellite";
  const shade = kind === "light" ? "World_Light_Gray" : "World_Dark_Gray";
  const tiles = satellite
    ? [
        "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
      ]
    : [
        `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/${shade}_Base/MapServer/tile/{z}/{y}/{x}`,
      ];
  return {
    version: 8,
    sources: {
      base: {
        type: "raster",
        tiles,
        tileSize: 256,
        maxzoom: satellite ? 23 : 16,
        attribution: satellite
          ? "Imagery © Esri, Maxar, Earthstar Geographics"
          : "Tiles © Esri · HERE, Garmin, OpenStreetMap contributors",
      },
      labels: {
        type: "raster",
        tiles: [
          `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/${shade}_Reference/MapServer/tile/{z}/{y}/{x}`,
        ],
        tileSize: 256,
        maxzoom: 16,
      },
    },
    layers: [
      {
        id: "background",
        type: "background",
        paint: { "background-color": "#080e14" },
      },
      {
        id: "basemap",
        type: "raster",
        source: "base",
        paint: {
          "raster-opacity": 1,
          "raster-saturation": 0,
          "raster-brightness-max": 1,
          "raster-fade-duration": 0,
        },
      },
      ...[
        {
          id: "labels",
          type: "raster" as const,
          source: "labels",
          paint: { "raster-opacity": 0.8, "raster-fade-duration": 0 },
        },
      ],
    ],
  };
}
function swapBasemap(map: LibreMap, kind: string) {
  const next = style(kind);
  const remount = next.layers.filter((layer) => layer.type === "raster");
  const basemapLayers = new Set(next.layers.map((layer) => layer.id));
  const firstOverlay = map
    .getLayersOrder()
    .find((id) => !basemapLayers.has(id));
  for (const layer of remount) map.removeLayer(layer.id);
  for (const [id, source] of Object.entries(next.sources)) {
    map.removeSource(id);
    map.addSource(id, source);
  }
  for (const layer of remount) map.addLayer(layer, firstOverlay);
}
function circles(fences: Fence[]) {
  return {
    type: "FeatureCollection" as const,
    features: fences.map((f) => {
      return {
        type: "Feature" as const,
        properties: { id: f.id },
        geometry: {
          type: "Polygon" as const,
          coordinates: [circleCoordinates(f.lat, f.lon, f.radiusKm)],
        },
      };
    }),
  };
}
type PointProperties = {
  id: string;
  kind: string;
  color: string;
  heading?: number;
  mode?: string;
  liveCamera?: boolean;
};
type PointFeature = Feature<Point, PointProperties>;
const emptyPoints = (): FeatureCollection<Point, PointProperties> => ({
  type: "FeatureCollection",
  features: [],
});
function isLiveCamera(o: Observation) {
  return (
    o.kind === "cameras" &&
    ["youtube", "hls"].includes(String(o.details?.mediaType)) &&
    (o.details?.isLive === true ||
      o.details?.continuousLive === true ||
      o.details?.verifiedLive === true)
  );
}
function pointFeature(o: Observation): PointFeature {
  const liveCamera = isLiveCamera(o);
  return {
    type: "Feature",
    id: o.id,
    geometry: { type: "Point", coordinates: [o.lon, o.lat] },
    properties: {
      id: o.id,
      kind: o.kind,
      color: liveCamera ? "#62ffc7" : colors[o.kind] || "#c6d8e5",
      liveCamera,
    },
  };
}
function sameStatic(a: Observation[], b: Observation[]) {
  return (
    a.length === b.length &&
    a.every(
      (o, i) =>
        o === b[i] ||
        (o.id === b[i].id &&
          o.kind === b[i].kind &&
          o.lat === b[i].lat &&
          o.lon === b[i].lon &&
          isLiveCamera(o) === isLiveCamera(b[i])),
    )
  );
}
const WorldMap = forwardRef<MapHandle, Props>(function WorldMap(props, ref) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<LibreMap | null>(null);
  const latest = useRef(props);
  latest.current = props;
  const [loaded, setLoaded] = useState(0);
  const [deckReady, setDeckReady] = useState(false);
  const deckTrails = useRef<ReturnType<typeof attachDeckFlightTrails> | undefined>(
    undefined,
  );
  const deckLoading = useRef<LibreMap | undefined>(undefined);
  const deckFailed = useRef(false);
  const visibleTrailItems = props.showFlightTrails ? props.items : undefined;
  const flightPaths = useMemo(() => {
    if (!props.track?.length) return [];
    const visibleFlights = new Set<string>();
    for (const item of visibleTrailItems ?? []) {
      if (item.kind === "flights") visibleFlights.add(item.id);
    }
    return atlasFlightPaths(props.track, visibleFlights, props.selectedId);
  }, [props.track, props.selectedId, visibleTrailItems]);
  const wantsDeck = Boolean(
    props.showFlightTrails && !props.globe && flightPaths.length,
  );
  const trailInput = useRef({ wantsDeck, flightPaths });
  trailInput.current = { wantsDeck, flightPaths };
  const drawingDeckTrails = wantsDeck && deckReady;
  const [catalogProblem, setCatalogProblem] = useState<"failed" | "retrying">();
  const points = useRef<number[][]>([]);
  const hoveredCountry = useRef<string | number | null>(null);
  const { frames: radarFrames, unavailable: radarUnavailable } = useRadarFrames(
    props.radar,
  );
  const radarFrame = radarFrames.at(-1);
  const observationsById = useRef(new Map<string, Observation>());
  const staticCache = useRef<{
    items: Observation[];
    data: FeatureCollection<Point, PointProperties>;
  }>({ items: [], data: emptyPoints() });
  const issCache = useRef<{
    items: Observation[];
    data: FeatureCollection<Point, PointProperties>;
  }>({ items: [], data: emptyPoints() });
  const softwareRenderer = useRef(false);
  const ratioGuard = useRef(false);
  const flightItems = useRef<Observation[]>([]);
  const tracks = useRef<ReturnType<typeof createMotionTracks>>(new Map());
  const visibleAircraft = useRef(new Set<string>());
  const renderedAircraft = useRef(new Map<string, PointFeature>());
  const catalogSelection = useRef<Observation | null>(null);
  const pendingMotion = useRef(false);
  const flightBatchCanChange = useRef(true);
  const motionTask = useRef(0);
  const reducedMotion = useRef(false);
  const lastStatusAt = useRef(0);
  const syncedStyle = useRef(-1);
  const diagnostics = useRef<MapDiagnostics>({
    renderCount: 0,
    motionUpdates: 0,
    staticUpdates: 0,
    motionErrors: 0,
    issUpdates: 0,
    pixelRatio: 1,
    renderingMode: "auto",
    softwareRenderer: false,
    renderedMotionSample: null,
    trackedAircraft: 0,
    catalogLoaded: false,
    lastMotionAt: 0,
    estimatedAircraft: 0,
    staleAircraft: 0,
    motionSample: null,
  });
  const needsAircraftReset = useRef(false);
  const lastMotionStatus = useRef("");
  const basemapRef = useRef(props.basemap);
  const projectionRef = useRef(props.globe);
  function applyBasemap() {
    const m = map.current;
    const next = latest.current.basemap;
    if (!m?.getLayer("basemap") || basemapRef.current === next) return;
    swapBasemap(m, next);
    basemapRef.current = next;
  }
  function retryCatalog() {
    const m = map.current;
    if (!m || !props.catalog || !m.getLayer("observed-track")) return;
    setCatalogProblem("retrying");
    diagnostics.current.catalogLoaded = false;
    publishDiagnostics(Date.now(), true);
    reloadCatalog(m, props.catalogKinds, "observed-track");
  }
  function showWorld(m: LibreMap, animate = true) {
    const { clientWidth: width, clientHeight: height } = m.getContainer();
    const mobile = width < 500;
    if (latest.current.globe) {
      // Fit a whole globe disk, rather than retaining a zoomed-out Mercator
      // scale that makes the globe tiny on narrow screens.
      const diameter = Math.max(180, Math.min(width - 36, height - 150));
      m.flyTo({
        center: [15, 14],
        zoom: Math.max(-1, Math.min(2, Math.log2((diameter * Math.PI) / 512))),
        bearing: 0,
        pitch: 0,
        padding: { top: mobile ? 72 : 90, bottom: 35, left: 12, right: 12 },
        duration: animate ? 800 : 0,
      });
    } else {
      m.fitBounds(
        [
          [-179.99, -60],
          [179.99, 80],
        ],
        {
          padding: {
            top: mobile ? 165 : 145,
            bottom: mobile ? 165 : 85,
            left: mobile ? 14 : 30,
            right: mobile ? 14 : 50,
          },
          maxZoom: 1.2,
          bearing: 0,
          pitch: 0,
          duration: animate ? 800 : 0,
        },
      );
    }
  }
  function applyPixelRatio(value: number) {
    const m = map.current;
    if (!m) return;
    if (Math.abs(m.getPixelRatio() - value) > 0.02) {
      ratioGuard.current = true;
      try {
        m.setPixelRatio(value);
      } finally {
        ratioGuard.current = false;
      }
    }
    diagnostics.current.pixelRatio = m.getPixelRatio();
    if (container.current)
      container.current.dataset.pixelRatio = String(
        diagnostics.current.pixelRatio,
      );
  }
  function applyRenderingMode() {
    const mode = latest.current.performanceMode || "auto";
    const low = mode === "performance";
    if (!container.current) return;
    const pixelRatio = mapPixelRatio(container.current, mode);
    diagnostics.current.renderingMode =
      mode === "auto"
        ? softwareRenderer.current
          ? "auto-software"
          : "auto-hardware"
        : mode;
    diagnostics.current.softwareRenderer = softwareRenderer.current;
    applyPixelRatio(pixelRatio);
    const m = map.current;
    // Keep markers legible in Speed/Adaptive too. Static halos need no pulse
    // timer; low mode only reduces their footprint, never their visibility.
    if (m?.getLayer("observation-glow")) {
      m.setLayoutProperty("observation-glow", "visibility", "visible");
      m.setPaintProperty(
        "observation-glow",
        "circle-opacity",
        low ? 0.28 : 0.4,
      );
      m.setPaintProperty("observation-glow", "circle-radius", [
        "interpolate",
        ["linear"],
        ["zoom"],
        1,
        low ? 8 : 11,
        6,
        low ? 11 : 15,
      ]);
    }
    if (m?.getLayer("basemap"))
      m.setPaintProperty("basemap", "raster-opacity", 1);
    if (container.current) {
      container.current.dataset.renderingMode =
        diagnostics.current.renderingMode;
      container.current.dataset.softwareRenderer = String(
        softwareRenderer.current,
      );
    }
  }
  function publishDiagnostics(now: number, force = false) {
    if (!force && now - lastStatusAt.current < 1000) return;
    lastStatusAt.current = now;
    const d = diagnostics.current,
      el = container.current;
    const m = map.current,
      sample = d.motionSample;
    if (sample?.sourceTime != null)
      sample.ageMs = Math.max(0, now - sample.sourceTime);
    d.renderedMotionSample = null;
    if (m?.getLayer("aircraft") && sample) {
      try {
        const rendered = m
          .queryRenderedFeatures({ layers: ["aircraft"] })
          .find((f) => String(f.properties?.id) === sample.id);
        const source =
          rendered ||
          m
            .querySourceFeatures("aircraft")
            .find((f) => String(f.properties?.id) === sample.id);
        if (source?.geometry.type === "Point") {
          const [lon, lat] = source.geometry.coordinates,
            screen = m.project([lon, lat]);
          d.renderedMotionSample = {
            id: sample.id,
            lon,
            lat,
            heading: Number(source.properties?.heading || 0),
            mode: String(source.properties?.mode || "observed"),
            screenX: screen.x,
            screenY: screen.y,
            source: rendered ? "rendered" : "source",
          };
        }
      } catch {
        // Async source replacement can invalidate renderer query dictionaries.
        // An unavailable diagnostic sample must not stop the animation loop.
        d.renderedMotionSample = null;
      }
    }
    if (el) {
      const canvas = m?.getCanvas();
      if (canvas) {
        el.dataset.renderWidth = String(canvas.width);
        el.dataset.renderHeight = String(canvas.height);
      }
      el.dataset.renderCount = String(d.renderCount);
      el.dataset.motionUpdates = String(d.motionUpdates);
      el.dataset.staticUpdates = String(d.staticUpdates);
      el.dataset.motionErrors = String(d.motionErrors);
      el.dataset.issUpdates = String(d.issUpdates);
      el.dataset.pixelRatio = String(d.pixelRatio);
      el.dataset.renderingMode = d.renderingMode;
      el.dataset.softwareRenderer = String(d.softwareRenderer);
      el.dataset.renderedMotionSample = JSON.stringify(d.renderedMotionSample);
      el.dataset.trackedAircraft = String(d.trackedAircraft);
      el.dataset.visibleAircraft = String(renderedAircraft.current.size);
      el.dataset.estimatedAircraft = String(d.estimatedAircraft);
      el.dataset.staleAircraft = String(d.staleAircraft);
      el.dataset.reducedMotion = String(reducedMotion.current);
      el.dataset.catalogLoaded = String(d.catalogLoaded);
      el.dataset.lastMotionAt = String(d.lastMotionAt);
      el.dataset.motionSample = JSON.stringify(d.motionSample);
    }
    const key = `${d.estimatedAircraft}/${d.staleAircraft}/${d.trackedAircraft}`;
    if (key !== lastMotionStatus.current) {
      lastMotionStatus.current = key;
      latest.current.onMotionStatus?.({
        estimated: d.estimatedAircraft,
        stale: d.staleAircraft,
        tracked: d.trackedAircraft,
      });
    }
  }
  function aircraftForView(m: LibreMap, now: number) {
    const { clientWidth: width, clientHeight: height } = m.getCanvas();
    const zoom = m.getZoom();
    const compact = width <= 700;
    const inset = 30;
    const candidates = [];
    for (const flight of flightItems.current) {
      // Keep each icon's place in the grid tied to its report, not each frame
      // of estimated movement. This avoids swapping nearby planes mid-flight.
      const report = tracks.current.get(flight.id)?.current;
      if (!report) continue;
      const location = new maplibregl.LngLat(report.lon, report.lat);
      if (latest.current.globe && m.transform.isLocationOccluded(location))
        continue;
      const { x, y } = m.project(location);
      candidates.push({
        id: flight.id,
        x: x + inset,
        y: y + inset,
        priority: aircraftPriority(flight, now),
      });
    }
    return selectMapAircraft(candidates, {
      width: width + inset * 2,
      height: height + inset * 2,
      spacing: aircraftSpacing(zoom, compact),
      maxVisible: Math.round(
        Math.min(
          compact ? 105 : 185,
          (compact ? 10 : 20) + Math.max(0, zoom - 2) * (compact ? 10 : 16),
        ),
      ),
      selectedId: latest.current.selectedId,
      followedId: latest.current.followedId,
    });
  }
  function refreshAircraftView() {
    const m = map.current;
    if (!m?.getSource("aircraft")) return;
    const now = Date.now();
    const visible = aircraftForView(m, now);
    if (
      visible.size !== visibleAircraft.current.size ||
      [...visible].some((id) => !visibleAircraft.current.has(id))
    ) {
      renderAircraft(now, true, visible);
    }
  }
  function renderAircraft(now: number, full = false, visible?: Set<string>) {
    const m = map.current,
      source = m?.getSource("aircraft") as maplibregl.GeoJSONSource | undefined;
    if (!m || !source || (!full && (pendingMotion.current || m.isMoving())))
      return;
    full = full || needsAircraftReset.current;
    if (full) visibleAircraft.current = visible ?? aircraftForView(m, now);
    if (!full && !flightBatchCanChange.current) {
      publishDiagnostics(now);
      return;
    }
    const next = new Map<string, PointFeature>();
    const updates: maplibregl.GeoJSONFeatureDiff[] = [];
    const additions: PointFeature[] = [];
    const worldSize = 512 * Math.pow(2, m.getZoom());
    const mercatorY = (lat: number) =>
      Math.log(
        Math.tan(
          Math.PI / 4 +
            (Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI) / 360,
        ),
      ) /
      (2 * Math.PI);
    let estimated = 0,
      stale = 0;
    let flightBatchCanStillChange = false;
    let firstSample: MapDiagnostics["motionSample"] = null,
      visibleSample: MapDiagnostics["motionSample"] = null;
    let sampleRank = -1,
      visibleRank = -1;
    const sampleDiagnostics = full || now - lastStatusAt.current >= 1000;
    const width = m.getContainer().clientWidth,
      height = m.getContainer().clientHeight;
    for (const id of visibleAircraft.current) {
      const track = tracks.current.get(id);
      if (!track) continue;
      const sampled = sampleAircraft(track, now, {
        maxEstimateMs: 15000,
        interpolationDelayMs: 1500,
      });
      // Reduced-motion users still receive real source updates and stale-state
      // changes, without continuous dead-reckoning movement between reports.
      const position = reducedMotion.current
        ? {
            ...sampled,
            lon: track.current.lon,
            lat: track.current.lat,
            heading: track.current.heading,
            mode: sampled.mode === "stale" ? "stale" : "observed",
          }
        : sampled;
      if (position.mode === "estimated") estimated++;
      if (position.mode === "stale") stale++;
      else if (track.current.sourceTimeMs !== null)
        flightBatchCanStillChange = true;
      const heading = position.heading ?? 0;
      const feature: PointFeature = {
        type: "Feature",
        id,
        geometry: { type: "Point", coordinates: [position.lon, position.lat] },
        properties: {
          id,
          kind: "flights",
          color: "#38dfd1",
          heading,
          mode: position.mode,
        },
      };
      const old = renderedAircraft.current.get(id);
      let shouldUpdate = full || !old || old.properties.mode !== position.mode;
      if (!shouldUpdate && old) {
        const headingDelta = Math.abs(
          ((heading - Number(old.properties.heading) + 540) % 360) - 180,
        );
        const dx =
          ((((position.lon - old.geometry.coordinates[0] + 540) % 360) - 180) /
            360) *
          worldSize;
        const dy =
          (mercatorY(position.lat) - mercatorY(old.geometry.coordinates[1])) *
          worldSize;
        shouldUpdate = headingDelta >= 1 || Math.hypot(dx, dy) >= 0.15;
      }
      // Keep the last submitted feature for skipped points so subpixel travel accumulates.
      next.set(id, shouldUpdate ? feature : old!);
      if (!full && shouldUpdate) {
        if (!old) additions.push(feature);
        else
          updates.push({
            id,
            newGeometry: feature.geometry,
            addOrUpdateProperties: [
              { key: "heading", value: heading },
              { key: "mode", value: position.mode },
            ],
          });
      }
      const rank =
        id === latest.current.selectedId
          ? 100
          : position.mode === "estimated"
            ? 20
            : position.mode === "interpolated"
              ? 15
              : position.mode === "observed" &&
                  (track.current.speedKnots || 0) > 0
                ? 10
                : position.mode === "stale"
                  ? 0
                  : 5;
      if (sampleDiagnostics && (rank > sampleRank || rank > visibleRank)) {
        const screen = m.project([position.lon, position.lat]);
        const value = {
          id,
          lon: position.lon,
          lat: position.lat,
          mode: position.mode,
          sourceLon: track.current.lon,
          sourceLat: track.current.lat,
          sourceTime: track.current.sourceTimeMs,
          speedKnots: track.current.speedKnots,
          heading: position.heading,
          ageMs: position.ageMs,
          screenX: screen.x,
          screenY: screen.y,
        };
        if (rank > sampleRank) {
          firstSample = value;
          sampleRank = rank;
        }
        if (
          rank > visibleRank &&
          screen.x > 30 &&
          screen.y > 30 &&
          screen.x < width - 30 &&
          screen.y < height - 30
        ) {
          visibleSample = value;
          visibleRank = rank;
        }
      }
    }
    // Held positions and reports without source times cannot change between
    // arrivals. Keep the low-frequency diagnostics without resampling them.
    flightBatchCanChange.current = flightBatchCanStillChange;
    diagnostics.current.trackedAircraft = tracks.current.size;
    diagnostics.current.estimatedAircraft = estimated;
    diagnostics.current.staleAircraft = stale;
    if (sampleDiagnostics)
      diagnostics.current.motionSample = visibleSample || firstSample;
    if (full || updates.length || additions.length) {
      const task = ++motionTask.current;
      pendingMotion.current = true;
      renderedAircraft.current = next;
      const operation = full
        ? source.setData(
            { type: "FeatureCollection", features: [...next.values()] },
            true,
          )
        : source.updateData({ update: updates, add: additions }, true);
      diagnostics.current.motionUpdates++;
      diagnostics.current.lastMotionAt = now;
      void operation
        .then(() => {
          if (motionTask.current === task) needsAircraftReset.current = false;
        })
        .catch(() => {
          if (map.current === m && m.getSource("aircraft") === source) {
            diagnostics.current.motionErrors++;
            needsAircraftReset.current = true;
            if (diagnostics.current.motionErrors === 1)
              latest.current.onMapError(
                "Aircraft animation is temporarily unavailable; source observations remain intact.",
              );
          }
        })
        .finally(() => {
          if (motionTask.current === task) pendingMotion.current = false;
        });
    }
    publishDiagnostics(now);
  }
  function selectedStatic() {
    const m = map.current;
    if (!m?.getSource("selected")) return;
    const selected = props.selectedId
      ? observationsById.current.get(props.selectedId) ||
        (catalogSelection.current?.id === props.selectedId
          ? catalogSelection.current
          : null)
      : undefined;
    const feature =
      selected &&
      selected.kind !== "flights" &&
      Number.isFinite(selected.lat) &&
      Number.isFinite(selected.lon)
        ? [pointFeature(selected)]
        : [];
    (m.getSource("selected") as maplibregl.GeoJSONSource).setData({
      type: "FeatureCollection",
      features: feature,
    });
    const highlighted = props.selectedId || props.followedId;
    for (const layer of [
      "aircraft-selection-ring",
      "aircraft-selection-backdrop",
    ]) {
      if (m.getLayer(layer))
        m.setFilter(layer, ["==", ["get", "id"], highlighted || "__none__"]);
    }
    if (m.getLayer("aircraft")) {
      for (const [name, value] of Object.entries(aircraftIcons(highlighted))) {
        m.setLayoutProperty("aircraft", name, value);
      }
    }
  }
  useImperativeHandle(ref, () => ({
    getView() {
      const current = map.current;
      if (!current || current.getCanvas().clientHeight <= 0) return;
      const center = current.getCenter().wrap();
      return {
        lat: center.lat,
        lon: center.lng,
        zoom: current.getZoom(),
        height: current.getCanvas().clientHeight,
      };
    },
    flyTo(lng, lat, zoom = 6, offset = [0, 0]) {
      map.current?.flyTo({
        center: [lng, lat],
        zoom,
        offset,
        duration: 1300,
        pitch: 0,
      });
    },
    trackTo(lng, lat, offset = [0, 0]) {
      if (
        !Number.isFinite(lng) ||
        !Number.isFinite(lat) ||
        lng < -180 ||
        lng > 180 ||
        lat < -90 ||
        lat > 90
      )
        return;
      // Follow received coordinates without starting a camera animation that
      // would suspend the independently updating aircraft motion source.
      map.current?.easeTo({
        center: [lng, lat],
        offset,
        duration: 0,
        animate: false,
      });
    },
    fitFlightCoverage(lon, lat) {
      const m = map.current;
      const outline = flightCoverageOutline({ lon, lat }).features[0];
      if (!m || !outline) return;
      const bounds = new maplibregl.LngLatBounds();
      for (const [lng, latitude] of outline.geometry.coordinates.flat()) {
        // Keep both sides of a dateline crossing next to the scan center.
        const longitude = lng + 360 * Math.round((lon - lng) / 360);
        bounds.extend([
          longitude,
          Math.max(-85.051129, Math.min(85.051129, latitude)),
        ]);
      }
      const { clientWidth, clientHeight } = m.getContainer();
      const vertical = Math.min(125, Math.floor(clientHeight / 4));
      const horizontal = Math.min(60, Math.floor(clientWidth / 8));
      m.fitBounds(bounds, {
        padding: {
          top: vertical,
          bottom: vertical,
          left: horizontal,
          right: horizontal,
        },
        duration: 700,
        maxZoom: 6,
      });
    },
    zoomIn() {
      map.current?.zoomIn();
    },
    zoomOut() {
      map.current?.zoomOut();
    },
    reset() {
      if (map.current) showWorld(map.current);
    },
    resize() {
      map.current?.resize();
    },
    getDiagnostics() {
      return {
        ...diagnostics.current,
        motionSample: diagnostics.current.motionSample
          ? { ...diagnostics.current.motionSample }
          : null,
      };
    },
  }));
  useEffect(() => {
    if (!container.current) return;
    const { initialView, basemap } = latest.current;
    let m: LibreMap;
    try {
      m = new maplibregl.Map({
        container: container.current,
        style: style(basemap),
        center: initialView ? [initialView.lon, initialView.lat] : [0, 15],
        zoom:
          initialView?.zoom ??
          Math.max(
            -1,
            Math.min(1, Math.log2((container.current.clientWidth - 48) / 512)),
          ),
        minZoom: -1,
        maxZoom: 20,
        renderWorldCopies: false,
        // Mercator's default constraint zooms in until the world fills the
        // viewport height. On a portrait phone that hides entire continents.
        // Honor the requested overview scale and allow empty space around a
        // single world, while keeping ordinary navigation within valid bounds.
        transformConstrain: (center, zoom) => ({
          center: new maplibregl.LngLat(
            center.wrap().lng,
            Math.max(-85.051129, Math.min(85.051129, center.lat)),
          ),
          zoom: Math.max(-1, Math.min(20, zoom)),
        }),
        attributionControl: { compact: true },
        canvasContextAttributes: {
          preserveDrawingBuffer: false,
          antialias: false,
        },
        fadeDuration: 0,
        pixelRatio: mapPixelRatio(
          container.current,
          latest.current.performanceMode,
        ),
        maxPitch: 70,
      });
    } catch {
      latest.current.onMapError(
        "This browser cannot create a WebGL map. Observation lists and workspace tools remain available.",
      );
      return;
    }
    map.current = m;
    basemapRef.current = basemap;
    try {
      const canvas = m.getCanvas();
      const gl = (canvas.getContext("webgl2") || canvas.getContext("webgl")) as
        | WebGLRenderingContext
        | WebGL2RenderingContext
        | null;
      if (gl) {
        const info = gl.getExtension("WEBGL_debug_renderer_info");
        const renderer = String(
          gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ||
            "",
        );
        softwareRenderer.current =
          /swiftshader|llvmpipe|softpipe|software rasterizer|microsoft basic render/i.test(
            renderer,
          );
      }
    } catch {
      /* Browser privacy controls can hide renderer identity. */
    }
    applyRenderingMode();
    m.addControl(
      new maplibregl.ScaleControl({ maxWidth: 90, unit: "metric" }),
      "bottom-left",
    );
    const tooltip = new maplibregl.Popup({
      closeButton: false,
      closeOnClick: false,
      offset: 10,
      maxWidth: "230px",
    });
    let hoveredCatalog = "";
    let hoverTimer: ReturnType<typeof setTimeout> | null = null;
    let hoverPoint: maplibregl.Point | null = null;
    let hoverLngLat: maplibregl.LngLat | null = null;
    let lastHoverAt = 0;
    let styleVersion = 0;
    function setCountryHover(id: string | number | null) {
      if (id === hoveredCountry.current) return;
      if (hoveredCountry.current !== null && m.getSource("countries"))
        m.setFeatureState(
          { source: "countries", id: hoveredCountry.current },
          { hover: false },
        );
      hoveredCountry.current = id;
      if (id !== null && m.getSource("countries"))
        m.setFeatureState({ source: "countries", id }, { hover: true });
    }
    function pickLayers(includeCountries = true) {
      return [
        "aircraft",
        "live-camera-points",
        "observation-points",
        "iss-point",
        ...(latest.current.catalog ? catalogLayerIds : []),
        ...(includeCountries && latest.current.countries
          ? ["country-fill"]
          : []),
      ].filter(
        (id) =>
          m.getLayer(id) && m.getLayoutProperty(id, "visibility") !== "none",
      );
    }
    function closestMarker(
      hits: MapGeoJSONFeature[],
      point: maplibregl.Point,
      matches: (hit: MapGeoJSONFeature) => boolean,
    ) {
      let closest: MapGeoJSONFeature | undefined;
      let bestDistance = Infinity;
      for (const hit of hits) {
        if (hit.geometry.type !== "Point" || !matches(hit)) continue;
        const [lon, lat] = hit.geometry.coordinates;
        const marker = m.project([lon, lat]);
        const distance = marker.distSqr(point);
        if (distance < bestDistance) {
          closest = hit;
          bestDistance = distance;
        }
      }
      return closest;
    }
    function closestAircraft(
      hits: MapGeoJSONFeature[],
      point: maplibregl.Point,
    ) {
      return closestMarker(
        hits,
        point,
        (hit) =>
          hit.layer.id === "aircraft" &&
          observationsById.current.has(String(hit.properties?.id)),
      );
    }
    const isCatalogMarker = (hit: MapGeoJSONFeature) =>
      catalogLayerIds.includes(hit.layer.id);
    function updateHover() {
      hoverTimer = null;
      if (!hoverPoint || m.isMoving()) return;
      lastHoverAt = performance.now();
      if (latest.current.measure) {
        m.getCanvas().style.cursor = "crosshair";
        setCountryHover(null);
        tooltip.remove();
        hoveredCatalog = "";
        return;
      }
      const layers = pickLayers();
      const hits = layers.length
        ? m.queryRenderedFeatures(hoverPoint, { layers })
        : [];
      const top = hits[0];
      const country = hits.find((f) => f.layer.id === "country-fill");
      setCountryHover(country?.id ?? null);
      m.getCanvas().style.cursor = top ? "pointer" : "grab";
      if (top?.layer.id === "aircraft") {
        const hit = closestAircraft(hits, hoverPoint);
        const id = String(hit?.properties?.id);
        const aircraft = observationsById.current.get(id);
        if (aircraft) {
          const held = hit?.properties?.mode === "stale";
          const key = `aircraft:${id}:${held}`;
          if (hoveredCatalog !== key) {
            hoveredCatalog = key;
            tooltip
              .setLngLat(hoverLngLat!)
              .setText(`${aircraft.title}${held ? " · Position held" : ""}`)
              .addTo(m);
          }
          return;
        }
      }
      const liveCamera = hits.find((f) => f.layer.id === "live-camera-points");
      const catalog = closestMarker(hits, hoverPoint, isCatalogMarker);
      if (liveCamera) {
        const id = String(liveCamera.properties?.id || "");
        if (hoveredCatalog !== `live-camera:${id}`) {
          hoveredCatalog = `live-camera:${id}`;
          const item = observationsById.current.get(id);
          tooltip
            .setLngLat(hoverLngLat!)
            .setText(
              `LIVE webcam · ${item?.title || "Public camera"} · click to watch`,
            )
            .addTo(m);
        }
        return;
      }
      if (catalog) {
        const key = `${catalog.layer.id}:${catalog.properties?.id || catalog.id}`;
        if (key !== hoveredCatalog) {
          hoveredCatalog = key;
          const p = catalog.properties || {};
          const label = isCatalogCluster(catalog)
            ? `${Number(p.count || 0).toLocaleString()} reference ${p.kind === "airports" ? "airfields" : "places"} · click to zoom`
            : `${String(p.name || "Reference location")}${p.country ? ` · ${String(p.country)}` : ""}`;
          tooltip.setLngLat(hoverLngLat!).setText(label).addTo(m);
        }
      } else if (hoveredCatalog) {
        hoveredCatalog = "";
        tooltip.remove();
      }
    }
    m.on("style.load", () => {
      styleVersion++;
      syncedStyle.current = -1;
      hoveredCountry.current = null;
      hoveredCatalog = "";
      tooltip.remove();
      pendingMotion.current = false;
      motionTask.current++;
      renderedAircraft.current = new Map();
      diagnostics.current.catalogLoaded = false;
      m.setProjection({ type: latest.current.globe ? "globe" : "mercator" });
      if (!m.hasImage("plane-marker")) {
        const canvas = document.createElement("canvas");
        canvas.width = 256;
        canvas.height = 256;
        const c = canvas.getContext("2d")!;
        c.scale(4, 4);
        c.fillStyle = "#fff1ad";
        c.strokeStyle = "#0b1926";
        c.lineWidth = 4.5;
        c.lineJoin = "round";
        c.beginPath();
        // The high-density sprite keeps the silhouette sharp on Retina screens.
        c.moveTo(32, 3);
        c.bezierCurveTo(29, 3, 28, 6, 28, 12);
        c.lineTo(28, 25);
        c.lineTo(5, 38);
        c.lineTo(5, 43);
        c.lineTo(28, 35);
        c.lineTo(28, 49);
        c.lineTo(20, 56);
        c.lineTo(20, 60);
        c.lineTo(32, 56);
        c.lineTo(44, 60);
        c.lineTo(44, 56);
        c.lineTo(36, 49);
        c.lineTo(36, 35);
        c.lineTo(59, 43);
        c.lineTo(59, 38);
        c.lineTo(36, 25);
        c.lineTo(36, 12);
        c.bezierCurveTo(36, 6, 35, 3, 32, 3);
        c.closePath();
        c.fill();
        c.stroke();
        m.addImage("plane-marker", c.getImageData(0, 0, 256, 256), {
          pixelRatio: 8,
        });
      }
      m.addSource("countries", {
        type: "geojson",
        data: "/countries.geojson",
        attribution:
          "Country boundaries © Natural Earth (public domain, generalised 1:110m)",
      });
      m.addLayer({
        id: "country-fill",
        type: "fill",
        source: "countries",
        layout: { visibility: latest.current.countries ? "visible" : "none" },
        paint: {
          "fill-color": "#3fded3",
          "fill-opacity": [
            "case",
            ["boolean", ["feature-state", "hover"], false],
            0.11,
            0.001,
          ],
        },
      });
      m.addLayer({
        id: "country-outline",
        type: "line",
        source: "countries",
        layout: { visibility: latest.current.countries ? "visible" : "none" },
        paint: {
          "line-color": "#75b8c0",
          "line-opacity": 0.25,
          "line-width": 0.6,
        },
      });
      m.addSource("flight-coverage", {
        type: "geojson",
        data: flightCoverageOutline(),
      });
      m.addLayer({
        id: "flight-coverage-outline",
        type: "line",
        source: "flight-coverage",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": "#60e7d4",
          "line-dasharray": [3, 3],
          "line-opacity": 0.7,
          "line-width": 1.7,
        },
      });
      m.addSource("track", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      m.addLayer({
        id: "observed-track",
        type: "line",
        source: "track",
        paint: {
          "line-color": ["case", ["get", "selected"], "#73ffe6", "#65c7d4"],
          "line-width": ["case", ["get", "selected"], 2.5, 1.15],
          "line-opacity": ["case", ["get", "selected"], 0.92, 0.41],
        },
      });
      m.addSource("observations", { type: "geojson", data: emptyPoints() });
      m.addLayer({
        id: "observation-glow",
        type: "circle",
        source: "observations",
        filter: ["!=", ["get", "liveCamera"], true],
        paint: {
          "circle-color": ["get", "color"],
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 1, 11, 6, 15],
          "circle-opacity": ["match", ["get", "kind"], "cameras", 0.58, 0.4],
          "circle-blur": 0.8,
        },
      });
      m.addLayer({
        id: "observation-points",
        type: "circle",
        source: "observations",
        filter: ["!=", ["get", "liveCamera"], true],
        paint: {
          "circle-color": ["get", "color"],
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 1, 4.2, 6, 6],
          "circle-stroke-color": "#08232d",
          "circle-stroke-width": 1.4,
          "circle-opacity": 1,
        },
      });
      m.addLayer({
        id: "live-camera-glow",
        type: "circle",
        source: "observations",
        filter: ["==", ["get", "liveCamera"], true],
        paint: {
          "circle-color": "#3cffb4",
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 0, 19, 6, 24],
          "circle-opacity": 0.78,
          "circle-blur": 0.72,
        },
      });
      m.addLayer({
        id: "live-camera-ring",
        type: "circle",
        source: "observations",
        filter: ["==", ["get", "liveCamera"], true],
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 0, 8, 6, 11],
          "circle-color": "#092e29",
          "circle-opacity": 0.28,
          "circle-stroke-color": "#90ffdb",
          "circle-stroke-opacity": 0.98,
          "circle-stroke-width": 1.55,
        },
      });
      m.addLayer({
        id: "live-camera-points",
        type: "circle",
        source: "observations",
        filter: ["==", ["get", "liveCamera"], true],
        paint: {
          "circle-color": "#78ffd2",
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 0, 5.1, 6, 7],
          "circle-stroke-color": "#edfff9",
          "circle-stroke-width": 1.35,
          "circle-opacity": 1,
        },
      });
      m.addSource("iss", { type: "geojson", data: emptyPoints() });
      m.addLayer({
        id: "iss-glow",
        type: "circle",
        source: "iss",
        paint: {
          "circle-color": "#d7b4ff",
          "circle-radius": 14,
          "circle-opacity": 0.45,
          "circle-blur": 0.8,
        },
      });
      m.addLayer({
        id: "iss-point",
        type: "circle",
        source: "iss",
        paint: {
          "circle-color": "#e1c8ff",
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 1, 5, 5, 7],
          "circle-stroke-color": "#f6ebff",
          "circle-stroke-width": 1.2,
          "circle-opacity": 0.95,
        },
      });
      m.addSource("aircraft", { type: "geojson", data: emptyPoints() });
      m.addLayer({
        id: "aircraft-glow",
        type: "circle",
        source: "aircraft",
        paint: {
          "circle-color": "#ffd879",
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 0, 5, 6, 9],
          "circle-opacity": ["match", ["get", "mode"], "stale", 0.05, 0.2],
          "circle-blur": 0.8,
        },
      });
      m.addLayer({
        id: "aircraft-selection-backdrop",
        type: "circle",
        source: "aircraft",
        filter: ["==", ["get", "id"], latest.current.selectedId || "__none__"],
        paint: {
          "circle-radius": 22,
          "circle-color": "#06121e",
          "circle-opacity": 0.8,
        },
      });
      m.addLayer({
        id: "aircraft",
        type: "symbol",
        source: "aircraft",
        layout: {
          ...aircraftIcons(latest.current.selectedId),
          "icon-rotate": ["get", "heading"],
          "icon-rotation-alignment": "map",
          "icon-allow-overlap": true,
          "icon-ignore-placement": true,
        },
        paint: {
          "icon-opacity": [
            "match",
            ["get", "mode"],
            "stale",
            0.4,
            "estimated",
            0.92,
            1,
          ],
        },
      });
      m.addLayer({
        id: "aircraft-selection-ring",
        type: "circle",
        source: "aircraft",
        filter: ["==", ["get", "id"], latest.current.selectedId || "__none__"],
        paint: {
          "circle-radius": 25,
          "circle-color": "transparent",
          "circle-stroke-color": "#ffe484",
          "circle-stroke-width": 3,
        },
      });
      m.addSource("fences", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      m.addLayer({
        id: "fence-fill",
        type: "fill",
        source: "fences",
        paint: { "fill-color": "#2dd4bf", "fill-opacity": 0.06 },
      });
      m.addLayer({
        id: "fence-line",
        type: "line",
        source: "fences",
        paint: {
          "line-color": "#2dd4bf",
          "line-width": 1.5,
          "line-dasharray": [4, 3],
        },
      });
      m.addSource("selected", { type: "geojson", data: emptyPoints() });
      m.addLayer({
        id: "selected-ring",
        type: "circle",
        source: "selected",
        paint: {
          "circle-radius": 14,
          "circle-color": "transparent",
          "circle-stroke-color": "#d8fff9",
          "circle-stroke-width": 2,
        },
      });
      m.addSource("measure", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      m.addLayer({
        id: "measure-line",
        type: "line",
        source: "measure",
        paint: {
          "line-color": "#f9da83",
          "line-width": 2,
          "line-dasharray": [3, 2],
        },
      });
      applyRenderingMode();
      applyBasemap();
      if (styleVersion === 1 && !initialView) showWorld(m, false);
      setLoaded(styleVersion);
      const pos = m.getCenter();
      latest.current.onMove(pos.lat, pos.lng, m.getZoom());
      latest.current.onReady();
    });
    m.on("click", (e) => {
      tooltip.remove();
      hoveredCatalog = "";
      if (latest.current.measure) {
        points.current =
          points.current.length >= 2
            ? [[e.lngLat.lng, e.lngLat.lat]]
            : [...points.current, [e.lngLat.lng, e.lngLat.lat]];
        const coords = points.current;
        (m.getSource("measure") as maplibregl.GeoJSONSource)?.setData({
          type: "FeatureCollection",
          features:
            coords.length === 2
              ? [
                  {
                    type: "Feature",
                    properties: {},
                    geometry: { type: "LineString", coordinates: coords },
                  },
                ]
              : [],
        });
        if (coords.length === 2) {
          const km =
            new maplibregl.LngLat(coords[0][0], coords[0][1]).distanceTo(
              new maplibregl.LngLat(coords[1][0], coords[1][1]),
            ) / 1000;
          new maplibregl.Popup({ closeButton: true })
            .setLngLat(e.lngLat)
            .setText(`${km.toFixed(1)} km · great-circle distance`)
            .addTo(m);
        }
        return;
      }
      const active = pickLayers();
      const hits = active.length
        ? m.queryRenderedFeatures(e.point, { layers: active })
        : [];
      let observation = hits.find((f) =>
        [
          "aircraft",
          "live-camera-points",
          "observation-points",
          "iss-point",
        ].includes(f.layer.id),
      );
      if (observation?.layer.id === "aircraft") {
        observation = closestAircraft(hits, e.point);
      }
      let catalog = closestMarker(hits, e.point, isCatalogMarker);
      if (
        !observation &&
        !catalog &&
        m.getZoom() < aircraftDetailZoom &&
        active.includes("aircraft")
      ) {
        // Overview aircraft remain easy to tap. Prefer a direct hit on any other
        // observation or catalogue point before expanding the aircraft target.
        const radius = 12;
        const { x, y } = e.point;
        const nearby = m.queryRenderedFeatures(
          [
            [x - radius, y - radius],
            [x + radius, y + radius],
          ],
          { layers: ["aircraft"] },
        );
        observation = closestAircraft(nearby, e.point);
      }
      if (observation) {
        const item = observationsById.current.get(
          String(observation.properties?.id),
        );
        if (item) {
          catalogSelection.current = null;
          latest.current.onSelect(item);
          return;
        }
      }
      if (!catalog && latest.current.catalog) {
        const layers = active.filter((id) => catalogLayerIds.includes(id));
        if (layers.length) {
          const radius = matchMedia("(pointer: coarse)").matches ? 14 : 8;
          const { x, y } = e.point;
          catalog = closestMarker(
            m.queryRenderedFeatures(
              [
                [x - radius, y - radius],
                [x + radius, y + radius],
              ],
              { layers },
            ),
            e.point,
            isCatalogMarker,
          );
        }
      }
      if (catalog) {
        if (isCatalogCluster(catalog)) {
          const coordinates =
            catalog.geometry.type === "Point"
              ? catalog.geometry.coordinates
              : [e.lngLat.lng, e.lngLat.lat];
          m.easeTo({
            center: [coordinates[0], coordinates[1]],
            zoom: Math.min(m.getZoom() + 2.5, 7),
            duration: 500,
          });
          return;
        }
        const item = catalogObservation(catalog);
        if (item) {
          catalogSelection.current = item;
          (latest.current.onCatalogSelect || latest.current.onSelect)(item);
          return;
        }
      }
      const country = hits.find((f) => f.layer.id === "country-fill");
      if (country?.properties?.id)
        latest.current.onCountry(String(country.properties.id));
      else latest.current.onLocation(e.lngLat.lat, e.lngLat.lng);
    });
    m.on("mousemove", (e) => {
      hoverPoint = e.point;
      hoverLngLat = e.lngLat;
      if (hoverTimer) return;
      const wait = Math.max(0, 60 - (performance.now() - lastHoverAt));
      hoverTimer = setTimeout(updateHover, wait);
    });
    m.on("mouseout", () => {
      hoverPoint = null;
      hoverLngLat = null;
      if (hoverTimer) {
        clearTimeout(hoverTimer);
        hoverTimer = null;
      }
      setCountryHover(null);
      hoveredCatalog = "";
      tooltip.remove();
    });
    m.on("movestart", () => {
      if (ratioGuard.current) return;
      tooltip.remove();
      hoveredCatalog = "";
    });
    let aircraftViewTimer: ReturnType<typeof setTimeout> | undefined;
    m.on("move", () => {
      if (ratioGuard.current || aircraftViewTimer !== undefined) return;
      aircraftViewTimer = setTimeout(() => {
        aircraftViewTimer = undefined;
        refreshAircraftView();
      }, 160);
    });
    m.on("moveend", () => {
      if (ratioGuard.current) return;
      clearTimeout(aircraftViewTimer);
      aircraftViewTimer = undefined;
      refreshAircraftView();
      const p = m.getCenter();
      latest.current.onMove(p.lat, p.lng, m.getZoom());
      if (hoverPoint && !hoverTimer) hoverTimer = setTimeout(updateHover, 60);
    });
    m.on("render", () => {
      diagnostics.current.renderCount++;
    });
    m.on("sourcedata", (e) => {
      if (e.sourceId === "catalog" && e.tile) {
        setCatalogProblem((problem) =>
          problem === "retrying" ? undefined : problem,
        );
        if (diagnostics.current.catalogLoaded) return;
        diagnostics.current.catalogLoaded = true;
        publishDiagnostics(Date.now(), true);
      }
    });
    let failures = 0;
    m.on("error", (e) => {
      const sourceId = (e as unknown as { sourceId?: string }).sourceId;
      if (sourceId === "catalog") {
        setCatalogProblem("failed");
        return;
      }
      failures++;
      if (failures === 4)
        latest.current.onMapError(
          "Some map tiles could not load. Try a different basemap.",
        );
    });
    const observer = new ResizeObserver(() => {
      applyRenderingMode();
      m.resize();
      refreshAircraftView();
    });
    observer.observe(container.current);
    return () => {
      observer.disconnect();
      clearTimeout(aircraftViewTimer);
      if (hoverTimer) clearTimeout(hoverTimer);
      tooltip.remove();
      deckTrails.current?.destroy();
      deckTrails.current = undefined;
      deckLoading.current = undefined;
      deckFailed.current = false;
      m.remove();
      map.current = null;
      motionTask.current++;
      pendingMotion.current = false;
    };
  }, []);
  useEffect(() => {
    const valid = props.items.filter(
      (o) => Number.isFinite(o.lat) && Number.isFinite(o.lon),
    );
    observationsById.current = new Map(valid.map((o) => [o.id, o]));
    const staticItems = valid.filter(
      (o) =>
        !["flights", "iss", "news", "countries", "quotes"].includes(o.kind),
    );
    const staticChanged = !sameStatic(staticItems, staticCache.current.items);
    if (staticChanged)
      staticCache.current = {
        items: staticItems,
        data: {
          type: "FeatureCollection",
          features: staticItems.map(pointFeature),
        },
      };
    const m = map.current;
    if (
      m?.getSource("observations") &&
      (staticChanged || syncedStyle.current !== loaded)
    ) {
      (m.getSource("observations") as maplibregl.GeoJSONSource).setData(
        staticCache.current.data,
      );
      diagnostics.current.staticUpdates++;
    }
    const issItems = valid.filter((o) => o.kind === "iss");
    const issChanged = !sameStatic(issItems, issCache.current.items);
    if (issChanged)
      issCache.current = {
        items: issItems,
        data: {
          type: "FeatureCollection",
          features: issItems.map(pointFeature),
        },
      };
    if (m?.getSource("iss") && (issChanged || syncedStyle.current !== loaded)) {
      (m.getSource("iss") as maplibregl.GeoJSONSource).setData(
        issCache.current.data,
      );
      diagnostics.current.issUpdates++;
    }
    const flights = valid.filter((o) => o.kind === "flights");
    const recordsChanged =
      flights.length !== flightItems.current.length ||
      flights.some((o, i) => o !== flightItems.current[i]);
    let tracksChanged = false;
    if (recordsChanged) {
      flightItems.current = flights;
      const previous = tracks.current;
      const next = createMotionTracks(previous, flights, Date.now());
      tracksChanged =
        next.size !== previous.size ||
        [...next].some(([id, track]) => previous.get(id) !== track);
      tracks.current = next;
    }
    if (
      m?.getSource("aircraft") &&
      (tracksChanged || syncedStyle.current !== loaded)
    )
      renderAircraft(Date.now(), true);
    syncedStyle.current = loaded;
    selectedStatic();
    publishDiagnostics(Date.now(), true);
  }, [props.items, loaded]);
  useEffect(() => {
    applyRenderingMode();
  }, [props.performanceMode, loaded]);
  useEffect(() => {
    selectedStatic();
    refreshAircraftView();
  }, [props.selectedId, props.followedId, loaded]);
  useEffect(() => {
    if (!loaded || props.paused) return;
    let frame = 0,
      lastDraw = 0;
    const reduced = window.matchMedia("(prefers-reduced-motion:reduce)");
    reducedMotion.current = reduced.matches;
    const preference = () => {
      reducedMotion.current = reduced.matches;
      lastDraw = 0;
      renderAircraft(Date.now(), true);
    };
    const tick = (at: number) => {
      frame = 0;
      if (document.hidden) return;
      if (at - lastDraw >= (reducedMotion.current ? 1000 : 80)) {
        lastDraw = at;
        renderAircraft(Date.now());
      }
      frame = requestAnimationFrame(tick);
    };
    const visibility = () => {
      if (document.hidden) {
        if (frame) cancelAnimationFrame(frame);
        frame = 0;
      } else if (!frame) {
        lastDraw = 0;
        frame = requestAnimationFrame(tick);
      }
    };
    document.addEventListener("visibilitychange", visibility);
    if (typeof reduced.addEventListener === "function")
      reduced.addEventListener("change", preference);
    else reduced.addListener(preference);
    visibility();
    return () => {
      document.removeEventListener("visibilitychange", visibility);
      if (typeof reduced.removeEventListener === "function")
        reduced.removeEventListener("change", preference);
      else reduced.removeListener(preference);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [props.paused, loaded]);
  useEffect(() => {
    if (map.current?.getSource("fences"))
      (map.current.getSource("fences") as maplibregl.GeoJSONSource).setData(
        circles(props.fences),
      );
  }, [props.fences, loaded]);
  const coverageLat = props.flightCoverage?.lat;
  const coverageLon = props.flightCoverage?.lon;
  useEffect(() => {
    const source =
      map.current?.getSource<maplibregl.GeoJSONSource>("flight-coverage");
    source?.setData(
      flightCoverageOutline(
        coverageLat !== undefined && coverageLon !== undefined
          ? { lat: coverageLat, lon: coverageLon }
          : undefined,
      ),
    );
  }, [coverageLat, coverageLon, loaded]);
  useEffect(() => {
    const m = map.current;
    if (m?.getSource("observations")) {
      m.setProjection({ type: props.globe ? "globe" : "mercator" });
      if (projectionRef.current !== props.globe && m.getZoom() < 2)
        showWorld(m);
      projectionRef.current = props.globe;
      refreshAircraftView();
    }
  }, [props.globe, loaded]);
  useEffect(() => {
    applyBasemap();
  }, [props.basemap]);
  useEffect(() => {
    if (!props.measure) {
      points.current = [];
      if (map.current?.getSource("measure"))
        (map.current.getSource("measure") as maplibregl.GeoJSONSource).setData({
          type: "FeatureCollection",
          features: [],
        });
    }
  }, [props.measure]);
  useEffect(() => {
    const m = map.current;
    if (!m?.getLayer("country-fill")) return;
    for (const id of ["country-fill", "country-outline"])
      m.setLayoutProperty(
        id,
        "visibility",
        props.countries ? "visible" : "none",
      );
    if (!props.countries && hoveredCountry.current !== null) {
      m.setFeatureState(
        { source: "countries", id: hoveredCountry.current },
        { hover: false },
      );
      hoveredCountry.current = null;
    }
  }, [props.countries, loaded]);
  useEffect(() => {
    const m = map.current;
    if (!m?.getLayer("observed-track")) return;
    if (m.getSource("catalog")) {
      setCatalogVisibility(m, !!props.catalog, props.catalogKinds);
    } else if (props.catalog) {
      addCatalog(m, props.catalogKinds, "observed-track");
    }
  }, [props.catalog, props.catalogKinds, loaded]);
  useEffect(() => {
    latest.current.onRadarInfo(
      props.radar && radarFrame ? radarFrameTime(radarFrame.time) : "",
    );
  }, [props.radar, radarFrame?.time]);
  useEffect(() => {
    if (radarUnavailable)
      latest.current.onMapError(
        "Weather radar is unavailable. Other layers are still active.",
      );
  }, [radarUnavailable]);
  useEffect(() => {
    const m = map.current;
    if (!m?.getSource("observations")) return;
    if (m.getLayer("weather-radar")) m.removeLayer("weather-radar");
    if (m.getSource("weather-radar")) m.removeSource("weather-radar");
    if (props.radar && radarFrame) {
      m.addSource("weather-radar", {
        type: "raster",
        tiles: [radarFrame.url],
        tileSize: 256,
        maxzoom: radarTileMaxZoom,
        attribution:
          'Radar © <a href="https://www.rainviewer.com/" target="_blank" rel="noopener">RainViewer</a>',
      });
      m.addLayer(
        {
          id: "weather-radar",
          type: "raster",
          source: "weather-radar",
          paint: { "raster-opacity": 0.6, "raster-fade-duration": 0 },
        },
        "country-fill",
      );
    }
  }, [props.radar, radarFrame, loaded]);
  useEffect(() => {
    const m = map.current;
    const source = m?.getSource<maplibregl.GeoJSONSource>("track");
    if (!m || !source || !m.getLayer("observed-track")) return;
    const visibility = drawingDeckTrails ? "none" : "visible";
    if ((m.getLayoutProperty("observed-track", "visibility") ?? "visible") !== visibility)
      m.setLayoutProperty("observed-track", "visibility", visibility);
    if (drawingDeckTrails) return;
    source.setData({
      type: "FeatureCollection",
      features: flightPaths.map(({ path, selected }) => ({
        type: "Feature",
        properties: { selected },
        geometry: { type: "LineString", coordinates: path },
      })),
    });
  }, [flightPaths, loaded, drawingDeckTrails]);
  useEffect(() => {
    const m = map.current;
    if (!m?.getLayer("observed-track")) return;
    const controller = deckTrails.current;
    if (!wantsDeck) {
      controller?.setPaths([]);
      setDeckReady(false);
      return;
    }
    if (controller) {
      controller.setPaths(flightPaths);
      return;
    }
    if (deckFailed.current || deckLoading.current === m) return;
    function useNativeTrails() {
      if (map.current !== m) return;
      deckFailed.current = true;
      deckTrails.current = undefined;
      setDeckReady(false);
    }
    try {
      if (!m.getCanvas().getContext("webgl2")) {
        useNativeTrails();
        return;
      }
    } catch {
      useNativeTrails();
      return;
    }
    deckLoading.current = m;
    void import("./deckFlightTrails")
      .then(({ attachDeckFlightTrails }) => {
        if (map.current !== m || !trailInput.current.wantsDeck) return;
        const renderer = attachDeckFlightTrails(m, () => {
          if (map.current === m && trailInput.current.wantsDeck) setDeckReady(true);
        }, useNativeTrails);
        deckTrails.current = renderer;
        renderer.setPaths(trailInput.current.flightPaths);
      })
      .catch(useNativeTrails)
      .finally(() => {
        if (deckLoading.current === m) deckLoading.current = undefined;
      });
  }, [flightPaths, wantsDeck, loaded]);
  return (
    <>
      <div
        ref={container}
        className="world-map"
        aria-label="Interactive world map"
        data-flight-paths={flightPaths.length}
        data-flight-trail-renderer={drawingDeckTrails ? "deck.gl" : "maplibre"}
      />
      {props.catalog && catalogProblem && (
        <div className="atlas-catalog-recovery" role="status">
          <span>
            {catalogProblem === "retrying"
              ? "Checking reference tiles…"
              : "Some reference tiles could not load."}
          </span>
          <button
            type="button"
            disabled={catalogProblem === "retrying"}
            onClick={retryCatalog}
          >
            Retry reference tiles
          </button>
        </div>
      )}
    </>
  );
});
export default WorldMap;
