import { clearAircraftTarget } from "./globeVisibility.js";
import { beyondAtlas } from "./polarCoverage.js";
import { rendererInfo } from "./renderCapability.js";
import { atlasImageBudget } from "./atlasImageBudget.js";
import { addLayerCredits } from "./atlasCredits";
import { atlasControlBounds, atlasFocusOffset } from "./atlasLayout";
import { routeLongitude, showReferenceRoute } from "./atlasRoute";
import type { FlightRoute } from "./flightRoutes.js";
import { flightReadings } from "./flightReadings.js";
import { airframes, airframeFor, type Airframe } from "./airframes.js";
import { atlasTileRecovery, type TileProblem } from "./atlasTileRecovery";
import { corridorHitLayer, updateCorridors, updateVessels, vesselHitLayers } from "./atlasRegional";
import { aircraftPositionSprite, aircraftRasterSize, aircraftSprite } from "./aircraftSprite";
import { isContinuousWebcam } from "./cameras";
import { addCameraLayers, cameraHitLayers, handleClusterImage, zoomToCluster } from "./atlasCameras";
import {
  forwardRef,
  useEffect,
  useLayoutEffect,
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
import { createMotionTracks, reportBearing, sampleAircraft } from "./motion.js";
import {
  aircraftPriority,
  aircraftSpacing,
  selectMapAircraft,
} from "./aircraftDensity.js";
import { circleCoordinates, flightCoverageOutline } from "./map-geometry";
import { RefreshCw } from "lucide-react";
import { radarFrameTime, radarScanLabel, radarTileMaxZoom } from "./radarFrames.js";
import { useRadarFrames } from "./useRadarFrames";
import type { AtlasView } from "./mapViewHandoff.js";
import { atlasFlightPaths, stationHistoryPaths } from "./atlasFlightPaths.js";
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
  hasVisibleAircraft: boolean;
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
  subscribeFrames: (draw: (canvas: HTMLCanvasElement) => void) => (() => void) | undefined;
  getView: () => (AtlasView & { height: number }) | undefined;
  isMoving: () => boolean;
  flyTo: (
    lng: number,
    lat: number,
    zoom?: number,
    offset?: [number, number],
    durationMs?: number,
  ) => void;
  trackTo: (lng: number, lat: number, offset?: [number, number]) => void;
  uncover: (lng: number, lat: number, offset: [number, number]) => void;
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
  selectedLocation?: Observation;
  historyReports?: Observation[];
  followedId?: string;
  routeView?: { route: FlightRoute; report: Observation };
  onManualPan: () => void;
  globe: boolean;
  basemap: string;
  measure: boolean;
  onMeasurement: (distanceKm: number | null) => void;
  countries: boolean;
  radar: boolean;
  cables?: GeoJSON.FeatureCollection<GeoJSON.MultiLineString>;
  ships?: Observation[];
  staleShips?: boolean;
  staleFlights?: boolean;
  paused?: boolean;
  covered?: boolean;
  performanceMode?: "auto" | "quality" | "performance";
  catalog?: boolean;
  catalogKinds?: CatalogKind[];
  initialView?: AtlasView;
  flightCoverage?: { lat: number; lon: number };
  onCatalogSelect?: (item: Observation) => void;
  onMotionStatus?: (status: MotionStatus) => void;
  onCountry: (id: string) => void;
  track?: Observation[];
  showFlightTrails?: boolean;
  onSelect: (o: Observation) => void;
  onLocation: (lat: number, lon: number) => void;
  onMove: (lat: number, lon: number, zoom: number, focusId?: string) => void;
  onReady: () => void;
  onMapError: (message: string) => void;
  onContextLost: (view?: AtlasView) => void;
  onContextRestored: () => void;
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
  conflict: "#ff8591",
  markets: "#b6a1ee",
  custom: "#e6edf3",
};
const aircraftDetailZoom = 7;
const maximumRenderPixels = 3840 * 2160;

function mapPixelRatio(
  element: HTMLElement,
  mode: Props["performanceMode"] = "auto",
  software = false,
  moving = false,
) {
  const nativeRatio = window.devicePixelRatio || 1;
  const requestedRatio =
    mode === "performance"
      ? 0.65
      : mode === "quality"
        ? Math.max(nativeRatio, 2)
        : nativeRatio;
  const cssPixels = Math.max(1, element.clientWidth * element.clientHeight);
  const budget = mode === "auto" && software
    ? moving ? 550_000 : 1_200_000
    : maximumRenderPixels;
  return Math.min(requestedRatio, Math.sqrt(budget / cssPixels));
}

function registerAircraftIcon(m: maplibregl.Map, density: number) {
  const size = aircraftRasterSize(density);
  const key = `plane-marker-${size}`;
  for (const airframe of airframes) {
    const name = key + "-" + airframe;
    if (m.hasImage(name)) continue;
    const icon = aircraftSprite(size, false, "#fff1ad", airframe);
    m.addImage(name, icon.getContext("2d")!.getImageData(0, 0, size, size), { pixelRatio: size / 32 });
  }
  return key;
}

function aircraftIcons(
  sprite: string,
  selectedId?: string,
): NonNullable<SymbolLayerSpecification["layout"]> {
  const selected: maplibregl.ExpressionSpecification = [
    "==",
    ["get", "id"],
    selectedId || "__none__",
  ];
  return {
    "icon-image": ["case", ["==", ["get", "locatedOnly"], true], "aircraft-position",
      ["concat", sprite, "-", ["coalesce", ["get", "airframe"], "plane"]]],
    "icon-size": [
      "interpolate",
      ["linear"],
      ["zoom"],
      0,
      ["case", selected, 1.05, 0.7],
      aircraftDetailZoom,
      ["case", selected, 1.25, 0.9],
      9,
      ["case", selected, 1.38, 1.0],
      12,
      ["case", selected, 1.5, 1.18],
    ],
    "symbol-sort-key": ["case", selected, 1, 0],
  };
}
const labelOpacity = 0.95;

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
          : '© Esri, HERE, Garmin, <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a>',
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
          paint: {
            "raster-opacity": labelOpacity,
            // Reveal already-decoded labels in the next paint, including
            // on devices that take several frames to finish a zoom.
            "raster-opacity-transition": { duration: 0 },
            "raster-brightness-min": kind === "dark" ? 0.2 : 0,
            "raster-fade-duration": 0,
          },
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
// MapLibre covers the viewport with source tiles even for an empty
// FeatureCollection. Hide every layer of an idle overlay as a group.
function showOverlay(map: LibreMap, layers: string[], active: boolean) {
  const visibility = active ? "visible" : "none";
  for (const layer of layers) {
    if ((map.getLayoutProperty(layer, "visibility") ?? "visible") !== visibility)
      map.setLayoutProperty(layer, "visibility", visibility);
  }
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
  locatedOnly?: boolean;
  airframe?: Airframe;
  mode?: string;
  liveCamera?: boolean;
};
type PointFeature = Feature<Point, PointProperties>;
const emptyPoints = (): FeatureCollection<Point, PointProperties> => ({
  type: "FeatureCollection",
  features: [],
});
function pointFeature(o: Observation): PointFeature {
  const liveCamera = isContinuousWebcam(o);
  const heading = o.kind === "flights" ? reportBearing(o.details?.heading) ?? reportBearing(o.details?.track) : null;
  return {
    type: "Feature",
    id: o.id,
    geometry: { type: "Point", coordinates: [o.lon, o.lat] },
    properties: {
      id: o.id,
      kind: o.kind,
      color: liveCamera ? "#62ffc7" : colors[o.kind] || "#c6d8e5",
      liveCamera,
      ...(o.kind === "flights" && {
        heading: heading ?? 0, locatedOnly: heading === null, airframe: airframeFor(o), mode: "stale",
      }),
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
          isContinuousWebcam(o) === isContinuousWebcam(b[i])),
    )
  );
}
const WorldMap = forwardRef<MapHandle, Props>(function WorldMap(props, ref) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<LibreMap | null>(null);
  const zoomTarget = useRef<number | undefined>(undefined);
  const flightFocus = useRef<{ id: string; zoom: number } | undefined>(undefined);
  const followAnchor = useRef<{ id: string; offset: [number, number] } | undefined>(undefined);
  const latest = useRef(props);
  latest.current = props;
  const [loaded, setLoaded] = useState(0);
  const [deckReady, setDeckReady] = useState(false);
  const deckTrails = useRef<ReturnType<typeof attachDeckFlightTrails> | undefined>(
    undefined,
  );
  const deckLoading = useRef<LibreMap | undefined>(undefined);
  const deckFailed = useRef(false);
  // The archived pin and its trail own this aircraft while reviewing a
  // report. Other live flights keep moving and the feed keeps updating.
  const reviewedId = props.historyReports?.[0]?.id;
  const visibleTrailItems = props.showFlightTrails ? props.items : undefined;
  const flightPaths = useMemo(() => {
    if (!props.track?.length) return [];
    const visibleFlights = new Set<string>();
    for (const item of visibleTrailItems ?? []) {
      if (item.kind === "flights" && item.id !== reviewedId) visibleFlights.add(item.id);
    }
    return atlasFlightPaths(props.track, visibleFlights, props.selectedId);
  }, [props.track, props.selectedId, visibleTrailItems, reviewedId]);
  const wantsDeck = Boolean(
    props.showFlightTrails && !props.globe && flightPaths.length,
  );
  const trailInput = useRef({ wantsDeck, flightPaths });
  trailInput.current = { wantsDeck, flightPaths };
  const drawingDeckTrails = wantsDeck && deckReady;
  const [tileProblem, setTileProblem] = useState<TileProblem>();
  const tileRecovery = useRef<ReturnType<typeof atlasTileRecovery> | undefined>(undefined);
  const [catalogProblem, setCatalogProblem] = useState<"failed" | "retrying">();
  const points = useRef<number[][]>([]);
  const hoveredCountry = useRef<string | number | null>(null);
  const [radarAttempt, setRadarAttempt] = useState(0);
  const [radarTileError, setRadarTileError] = useState(false);
  const { frames: radarFrames, loading: radarLoading, unavailable: radarUnavailable } = useRadarFrames(
    props.radar, radarAttempt, props.paused,
  );
  const radarFrame = radarFrames.at(-1);
  const observationsById = useRef(new Map<string, Observation>());
  const staticCache = useRef<{
    items: Observation[];
    data: FeatureCollection<Point, PointProperties>;
  }>({ items: [], data: emptyPoints() });
  const cameraCache = useRef<Observation[]>([]);
  const issCache = useRef<{
    items: Observation[];
    data: FeatureCollection<Point, PointProperties>;
  }>({ items: [], data: emptyPoints() });
  const softwareRenderer = useRef(false);
  const imageBudget = useRef<ReturnType<typeof atlasImageBudget>>(undefined);
  useLayoutEffect(() => {
    imageBudget.current?.cover(Boolean(props.covered));
  }, [props.covered]);
  const renderer = useRef<ReturnType<typeof rendererInfo>["kind"]>("unidentified");
  const resizingBuffer = useRef(false);
  const flightItems = useRef<Observation[]>([]);
  const tracks = useRef<ReturnType<typeof createMotionTracks>>(new Map());
  const visibleAircraft = useRef(new Set<string>());
  const renderedAircraft = useRef(new Map<string, PointFeature>());
  const catalogSelection = useRef<Observation | null>(null);
  const pendingMotion = useRef(false);
  const flightBatchCanChange = useRef(true);
  const movingAircraft = useRef(false);
  const wakeAircraft = useRef<(() => void) | undefined>(undefined);
  const motionTask = useRef(0);
  const reducedMotion = useRef(false);
  const lastStatusAt = useRef(-Infinity);
  const syncedStyle = useRef(-1);
  const selectedKey = useRef("");
  const aircraftIcon = useRef("");
  const highlightedAircraft = useRef<string | undefined>(undefined);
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
    tileRecovery.current?.reset();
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
  // Both calls fire movement events. Treating a layout change as a pan
  // would temporarily shrink the buffer and then allocate it all over again.
  function resizeBuffer(m: maplibregl.Map, ratio?: number) {
    resizingBuffer.current = true;
    try {
      if (ratio === undefined) m.resize();
      else m.setPixelRatio(ratio);
    } finally {
      resizingBuffer.current = false;
    }
  }
  function applyPixelRatio(value: number) {
    const m = map.current;
    if (!m) return;
    if (Math.abs(m.getPixelRatio() - value) > 0.02) resizeBuffer(m, value);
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
    const pixelRatio = mapPixelRatio(container.current, mode, softwareRenderer.current);
    diagnostics.current.renderingMode =
      mode === "auto"
        ? `auto-${renderer.current}`
        : mode;
    diagnostics.current.softwareRenderer = softwareRenderer.current;
    applyPixelRatio(pixelRatio);
    const m = map.current;
    if (m?.getLayer("aircraft")) {
      const key = registerAircraftIcon(m, pixelRatio);
      if (aircraftIcon.current !== key) {
        aircraftIcon.current = key;
        m.setLayoutProperty("aircraft", "icon-image", aircraftIcons(key)["icon-image"]);
        m.setLayoutProperty("held-aircraft", "icon-image", aircraftIcons(key)["icon-image"]);
      }
    }
    // Keep markers legible in Speed/Adaptive too. Static halos need no pulse
    // timer; low mode only reduces their footprint, never their visibility.
    if (m?.getLayer("observation-glow")) {
      m.setLayoutProperty("observation-glow", "visibility", latest.current.routeView ? "none" : "visible");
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
  // A regional result can disappear entirely. Keep its last report available
  // to the selection controls without introducing a track or a live count.
  function selectedAircraftPoint(id: string) {
    const live = renderedAircraft.current.get(id)?.geometry;
    if (live) return live;
    const held = latest.current.selectedLocation;
    if (held?.kind === "flights" && held.id === id && !tracks.current.has(id) &&
        Number.isFinite(held.lat) && Number.isFinite(held.lon))
      return pointFeature(held).geometry;
  }
  // A pan or a selection changes the projection even while reports are paused.
  // Keep it independent of the rate-limited provider and motion statistics.
  function publishSelection() {
    const el = container.current, m = map.current;
    if (!el || !m) return;
    const id = latest.current.selectedId;
    const point = id && selectedAircraftPoint(id);
    if (point && !m.isMoving()) {
      const [rawLon, lat] = point.coordinates;
      const lon = routeLongitude(m, latest.current.routeView?.route, rawLon);
      const { x, y } = m.project([lon, lat]);
      el.dataset.selectedAircraft = JSON.stringify({ id, x, y });
    } else delete el.dataset.selectedAircraft;
  }
  function publishDiagnostics(now: number, force = false, elapsed = performance.now()) {
    if (!force && elapsed - lastStatusAt.current < 1000) return;
    lastStatusAt.current = elapsed;
    const d = diagnostics.current,
      el = container.current;
    const m = map.current,
      sample = d.motionSample;
    // A moving sample's age belongs to the position sampled on that frame.
    // Only a held point can keep ageing without a new position calculation.
    if (sample?.mode === "stale" && sample.sourceTime != null)
      sample.ageMs = Math.max(0, now - sample.sourceTime);
    d.renderedMotionSample = null;
    if (m?.getLayer("aircraft") && sample) {
      try {
        const { x, y } = m.project([sample.lon, sample.lat]);
        const rendered = m
          .queryRenderedFeatures([[x-32, y-32], [x+32, y+32]], { layers: ["aircraft"] })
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
      publishSelection();
    }
    const hasVisibleAircraft = renderedAircraft.current.size > 0;
    const key = `${d.estimatedAircraft}/${d.staleAircraft}/${d.trackedAircraft}/${hasVisibleAircraft}`;
    if (key !== lastMotionStatus.current) {
      lastMotionStatus.current = key;
      latest.current.onMotionStatus?.({
        estimated: d.estimatedAircraft,
        stale: d.staleAircraft,
        tracked: d.trackedAircraft,
        hasVisibleAircraft,
      });
    }
  }
  function aircraftForView(m: LibreMap, now: number) {
    const focus = latest.current.routeView?.report.id;
    if (focus) return new Set(tracks.current.has(focus) ? [focus] : []);
    if (!flightItems.current.length) return new Set<string>();
    const { clientWidth: width, clientHeight: height } = m.getCanvas();
    const zoom = m.getZoom();
    const compact = width <= 700 || height <= 450;
    const occupied = atlasControlBounds(m.getCanvas());
    // A last-known aircraft is drawn from the selected layer, outside
    // the live grid. Reserve its 24 px ring and 2 px stroke while held.
    const held = latest.current.selectedLocation;
    if (held?.kind === "flights" && held.id === latest.current.selectedId &&
        !tracks.current.has(held.id) && Number.isFinite(held.lat) && Number.isFinite(held.lon)) {
      const location = new maplibregl.LngLat(held.lon, held.lat);
      if (!latest.current.globe || !m.transform.isLocationOccluded(location)) {
        const {x, y} = m.project(location);
        occupied.push({left:x-26, top:y-26, right:x+26, bottom:y+26});
      }
    }
    // Even two cameras can merge. Reserve space around the pin people
    // can see and tap. Its centre can be well away from either camera.
    const cameras = cameraCache.current;
    const pins = cameras.length > 1 && m.getLayer("camera-clusters")
      ? m.queryRenderedFeatures({ layers: cameraHitLayers }) : [];
    if (!pins.length && cameras.length > 0 && cameras.length <= 32) {
      // One pin or a small filter waiting for its first worker result.
      for (const marker of cameras) {
        const point = new maplibregl.LngLat(marker.lon, marker.lat);
        if (latest.current.globe && m.transform.isLocationOccluded(point)) continue;
        const {x, y} = m.project(point);
        if (x >= -30 && y >= -30 && x < width+30 && y < height+30)
          occupied.push({left:x-13,top:y-13,right:x+13,bottom:y+13});
      }
    } else {
      for (const feature of pins) {
        if (feature.geometry.type !== "Point") continue;
        const {x, y} = m.project(feature.geometry.coordinates as [number,number]);
        const r = feature.layer.id === "camera-clusters" ? 18 : 13;
        occupied.push({left:x-r,top:y-r,right:x+r,bottom:y+r});
      }
    }
    const padding = zoom > 10 ? 21 : 17;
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
      if (
        flight.id !== latest.current.selectedId && flight.id !== latest.current.followedId &&
        !clearAircraftTarget({x, y}, width, height, occupied, padding)
      ) continue;
      candidates.push({
        id: flight.id,
        x,
        y,
        priority: aircraftPriority(flight, now),
      });
    }
    return selectMapAircraft(candidates, {
      width,
      height,
      spacing: Math.max(compact ? 44 : 38, aircraftSpacing(zoom, compact)),
      maxVisible: Math.round(
        Math.min(
          compact ? 105 : 185,
          (compact ? 5 : 10) + Math.max(0, zoom - 1) ** 1.6 * (compact ? 1.45 : 2.9),
        ),
      ),
      selectedId: tracks.current.has(latest.current.selectedId || "") ? latest.current.selectedId : undefined,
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
  // Keep Follow locked to the very same point submitted to MapLibre. At
  // street zoom even a few seconds of motion can carry a jet off the screen.
  // Do not run a second estimator, advance the source clock or start a camera
  // animation that would suspend the aircraft update loop.
  function followDisplayedPoint(m: LibreMap) {
    const anchor = followAnchor.current;
    if (!anchor || anchor.id !== latest.current.followedId || document.hidden || latest.current.covered ||
        latest.current.paused || m.isMoving() || m.dragPan.isActive() || zoomTarget.current !== undefined) return;
    const point = renderedAircraft.current.get(anchor.id);
    if (!point) return;
    const [lon, lat] = point.geometry.coordinates;
    const pixel = m.project([lon, lat]);
    const canvas = m.getCanvas();
    const dx = pixel.x - canvas.clientWidth / 2 - anchor.offset[0];
    const dy = pixel.y - canvas.clientHeight / 2 - anchor.offset[1];
    if (!Number.isFinite(dx + dy) || Math.hypot(dx, dy) < 0.4) return;
    m.easeTo({ center: [lon, lat], offset: anchor.offset, duration: 0, animate: false },
      { flightStep: true, focusId: anchor.id });
  }
  function renderAircraft(now: number, full = false, visible?: Set<string>) {
    if (latest.current.covered) return;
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
    // Incremental updates keep the existing membership. Most projected
    // changes at regional zoom are too small to submit, so allocate features
    // only for a visible change and keep the previous subpixel anchor.
    const next = full ? new Map<string, PointFeature>() : renderedAircraft.current;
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
    let animated = false;
    let firstSample: MapDiagnostics["motionSample"] = null,
      visibleSample: MapDiagnostics["motionSample"] = null;
    let sampleRank = -1,
      visibleRank = -1;
    const elapsed = performance.now();
    const sampleDiagnostics = full || elapsed - lastStatusAt.current >= 1000;
    const width = m.getContainer().clientWidth,
      height = m.getContainer().clientHeight;
    const policy = latest.current.paused || latest.current.staleFlights ? "held"
      : reducedMotion.current ? "reported" : "moving";
    for (const id of visibleAircraft.current) {
      const track = tracks.current.get(id);
      if (!track) continue;
      const position = sampleAircraft(track, now, { policy });
      if (position.mode === "estimated") estimated++;
      if (position.mode === "stale") stale++;
      else if (track.current.sourceTimeMs !== null) {
        flightBatchCanStillChange = true;
        if (position.mode === "interpolated" ||
            (track.current.speedKnots && track.current.course !== null)) animated = true;
      }
      const locatedOnly = position.heading === null;
      const airframe = airframeFor(observationsById.current.get(id));
      const heading = position.heading ?? 0;
      const old = renderedAircraft.current.get(id);
      let shouldUpdate = full || !old || old.properties.mode !== position.mode ||
        old.properties.locatedOnly !== locatedOnly || old.properties.airframe !== airframe;
      if (!shouldUpdate && old) {
        const headingDelta = Math.abs(
          ((heading - Number(old.properties.heading) + 540) % 360) - 180,
        );
        const dx =
          ((((position.lon - old.geometry.coordinates[0] + 540) % 360) - 180) /
            360) *
          worldSize;
        const dy = position.lat === old.geometry.coordinates[1] ? 0 :
          (mercatorY(position.lat) - mercatorY(old.geometry.coordinates[1])) * worldSize;
        shouldUpdate = headingDelta >= 1 || Math.hypot(dx, dy) >= 0.15;
      }
      if (shouldUpdate) {
        const feature: PointFeature = {
          type: "Feature", id,
          geometry: { type: "Point", coordinates: [position.lon, position.lat] },
          properties: { id, kind: "flights", color: "#38dfd1", heading, locatedOnly, airframe, mode: position.mode },
        };
        next.set(id, feature);
        if (!full && !old) additions.push(feature);
        if (!full && old) {
          // A straight course usually changes geometry alone. Do not
          // re-send the same icon, heading and status to the map worker.
          const diff: maplibregl.GeoJSONFeatureDiff = { id, newGeometry:feature.geometry };
          const p = old.properties;
          if (p.heading !== heading || p.mode !== position.mode ||
              p.locatedOnly !== locatedOnly || p.airframe !== airframe) {
            diff.addOrUpdateProperties = [];
            if (p.heading !== heading) diff.addOrUpdateProperties.push({ key:"heading", value:heading });
            if (p.mode !== position.mode) diff.addOrUpdateProperties.push({ key:"mode", value:position.mode });
            if (p.locatedOnly !== locatedOnly) diff.addOrUpdateProperties.push({ key:"locatedOnly", value:locatedOnly });
            if (p.airframe !== airframe) diff.addOrUpdateProperties.push({ key:"airframe", value:airframe });
          }
          updates.push(diff);
        }
      }
      // A whole viewport can expire between one-second samples. Commit the
      // previous sample's last position and mode before the loop goes idle.
      if (!sampleDiagnostics && !(position.mode === "stale" &&
          diagnostics.current.motionSample?.id === id &&
          diagnostics.current.motionSample.mode !== "stale")) continue;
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
      if (rank > sampleRank || rank > visibleRank) {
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
    movingAircraft.current = animated;
    if (full && animated) wakeAircraft.current?.();
    diagnostics.current.trackedAircraft = tracks.current.size;
    diagnostics.current.estimatedAircraft = estimated;
    diagnostics.current.staleAircraft = stale;
    if (sampleDiagnostics || firstSample)
      diagnostics.current.motionSample = visibleSample || firstSample;
    const emptyChanged = (renderedAircraft.current.size === 0) !== (next.size === 0);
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
          if (motionTask.current !== task || map.current !== m) return;
          needsAircraftReset.current = false;
          if (latest.current.followedId) followDisplayedPoint(m);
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
    // If the last icon disappears behind a pin there may be no later
    // animation frame to clear the visible status. The same applies when
    // the feed is suspended or the first visible icon returns.
    publishDiagnostics(now, emptyChanged || (full && policy === "held") ||
      (!sampleDiagnostics && !!firstSample), elapsed);
  }
  function selectedStatic() {
    const m = map.current;
    if (!m?.getSource("selected")) return;
    const selected = props.selectedId
      ? props.selectedLocation || observationsById.current.get(props.selectedId) ||
        (catalogSelection.current?.id === props.selectedId
          ? catalogSelection.current
          : null)
      : undefined;
    const point = selected &&
      (selected.kind !== "flights" || !tracks.current.has(selected.id)) &&
      Number.isFinite(selected.lat) && Number.isFinite(selected.lon)
        ? selected : undefined;
    const key = point ? JSON.stringify([point.kind, point.id, point.lat, point.lon, point.time,
      point.details?.heading, point.details?.track]) : "";
    if (selectedKey.current !== key) {
      selectedKey.current = key;
      showOverlay(m, ["selected-ring"], !!point);
      (m.getSource("selected") as maplibregl.GeoJSONSource).setData({
        type: "FeatureCollection",
        features: point ? [pointFeature(point)] : [],
      });
    }
    const highlighted = props.selectedId || props.followedId || undefined;
    if (highlightedAircraft.current === highlighted) return;
    highlightedAircraft.current = highlighted;
    for (const layer of [
      "aircraft-selection-ring",
      "aircraft-selection-backdrop",
    ]) {
      if (m.getLayer(layer))
        m.setFilter(layer, ["==", ["get", "id"], highlighted || "__none__"]);
    }
    if (m.getLayer("aircraft")) {
      for (const [name, value] of Object.entries(aircraftIcons(aircraftIcon.current, highlighted))) {
        m.setLayoutProperty("aircraft", name, value);
      }
    }
  }
  // Zoom controls and auto-scan should agree about which aircraft is
  // still visible. A projected point can be under the card or sidebar.
  function exposedAircraft(m: LibreMap) {
    const id = latest.current.selectedId;
    const point = id && selectedAircraftPoint(id);
    if (!id || !point) return;
    const [rawLon, lat] = point.coordinates;
    const lon = routeLongitude(m, latest.current.routeView?.route, rawLon);
    const canvas = m.getCanvas();
    const rect = canvas.getBoundingClientRect();
    const { x, y } = m.project([lon, lat]);
    if (!Number.isFinite(x + y) ||
        document.elementFromPoint(rect.left + x, rect.top + y) !== canvas) return;
    const center: [number, number] = [lon, lat];
    const offset: [number, number] = [x - rect.width / 2, y - rect.height / 2];
    return { id, center, offset };
  }
  function zoomByStep(step: number) {
    const m = map.current;
    if (!m) return;
    flightFocus.current = undefined;
    // MapLibre normally starts each click at the current animation frame.
    // Accumulate quick presses against the requested level instead, with
    // one uninterrupted motion and a single settled viewport update.
    const level = zoomTarget.current ?? m.getZoom();
    const zoom = Math.min(m.getMaxZoom(), Math.max(m.getMinZoom(), level + step));
    if (zoom === level) return;
    zoomTarget.current = zoom;
    const options = { easeId: "atlas-step", duration: 270, easing: (t: number) => 1 - (1 - t) ** 3 };
    const anchor = exposedAircraft(m);
    if (anchor) {
      m.zoomTo(zoom, { ...options, center: anchor.center, offset: anchor.offset },
        { focusId: anchor.id, atlasStep: true });
      return;
    }
    m.zoomTo(zoom, options, { atlasStep: true });
  }
  useImperativeHandle(ref, () => ({
    subscribeFrames(draw) {
      const current = map.current;
      if (!current) return;
      const frame = () => draw(current.getCanvas());
      current.on("render", frame);
      return () => { current.off("render", frame); };
    },
    isMoving: () => Boolean(map.current?.isMoving()),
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
    flyTo(lng, lat, zoom = 6, offset = [0, 0], durationMs) {
      const m = map.current;
      if (!m) return;
      const id = latest.current.selectedId;
      const report = id && tracks.current.get(id)?.current;
      const focusing = id && report && report.lon === lng && report.lat === lat;
      flightFocus.current = focusing ? { id, zoom } : undefined;
      // A held or moving symbol can be some distance from its last report.
      // Recenter on what the user picked without modifying the observation.
      const marker = focusing && renderedAircraft.current.get(id);
      if (marker) [lng, lat] = marker.geometry.coordinates;
      const point = m.project([lng, lat]);
      const local = Math.abs(point.x - m.getCanvas().clientWidth / 2) < m.getCanvas().clientWidth &&
        Math.abs(point.y - m.getCanvas().clientHeight / 2) < m.getCanvas().clientHeight;
      m.flyTo({
        center: [lng, lat],
        zoom,
        offset,
        duration: durationMs ?? (local ? 650 : 1100),
        pitch: 0,
      }, { focusId: latest.current.selectedId });
    },
    uncover(lng, lat, offset) {
      const m = map.current;
      if (!m || !Number.isFinite(lng) || !Number.isFinite(lat) || Math.abs(lat) > 90) return;
      const canvas = m.getCanvas();
      const box = canvas.getBoundingClientRect();
      const point = m.project([lng, lat]);
      const exposed = (x: number, y: number) =>
        document.elementFromPoint(box.left + x, box.top + y) === canvas;
      // A direct pick should leave the viewport alone when the card has
      // enough room beside the marker. Search and aircraft use explicit focus.
      if (exposed(point.x, point.y) ||
          !exposed(box.width/2 + offset[0], box.height/2 + offset[1])) return;
      m.easeTo({ center: [lng, lat], offset, duration: 350, pitch: 0 });
    },
    trackTo(lng, lat, offset = [0, 0]) {
      const follow = latest.current.followedId;
      const id = follow || latest.current.selectedId;
      if (follow) followAnchor.current = { id: follow, offset };
      const point = id && renderedAircraft.current.get(id);
      if (point) [lng, lat] = point.geometry.coordinates;
      if (zoomTarget.current !== undefined || map.current?.dragPan.isActive()) return;
      if (
        !Number.isFinite(lng) ||
        !Number.isFinite(lat) ||
        lng < -180 ||
        lng > 180 ||
        lat < -90 ||
        lat > 90
      )
        return;
      // Resizing the map can interrupt flyTo before it reaches the chosen
      // scale. Finish the same selection with the new panel offset.
      const focus = flightFocus.current;
      map.current?.easeTo({
        center: [lng, lat],
        ...(focus && focus.id === id ? { zoom: focus.zoom } : {}),
        offset,
        duration: 0,
        animate: false,
      }, { focusId: latest.current.selectedId });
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
      zoomByStep(1);
    },
    zoomOut() {
      zoomByStep(-1);
    },
    reset() {
      flightFocus.current = undefined;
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
        pitch: initialView?.pitch ?? 0,
        bearing: initialView?.bearing ?? 0,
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
        // Our observer also updates the adaptive pixel ratio. MapLibre's
        // observer would resize and clear the same buffer a second time.
        trackResize: false,
        attributionControl: { compact: false },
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
      latest.current.onContextLost();
      return;
    }
    map.current = m;
    const tiles = tileRecovery.current = atlasTileRecovery(m, setTileProblem, (base, radar) => {
      if (map.current !== m) return;
      if (base && m.getLayer("basemap")) {
        tileRecovery.current?.reset();
        swapBasemap(m, basemapRef.current);
      }
      if (radar && latest.current.radar) setRadarAttempt(value => value + 1);
    });
    // MapLibre destroys its style before emitting webglcontextlost. Remove
    // our reference immediately so in-flight source updates cannot use it.
    // Rebuild all custom layers on a fresh map after a restore or retry.
    m.on("webglcontextlost", () => {
      if (map.current !== m) return;
      map.current = null;
      tiles.reset();
      setLoaded(0);
      pendingMotion.current = false;
      motionTask.current++;
      const center = m.getCenter().wrap();
      latest.current.onContextLost({
        lat: center.lat, lon: center.lng, zoom: m.getZoom(),
        bearing: m.getBearing(), pitch: m.getPitch(),
      });
    });
    m.on("webglcontextrestored", () => latest.current.onContextRestored());
    basemapRef.current = basemap;
    try {
      const canvas = m.getCanvas();
      const gl = (canvas.getContext("webgl2") || canvas.getContext("webgl")) as
        | WebGLRenderingContext
        | WebGL2RenderingContext
        | null;
      renderer.current = rendererInfo(gl).kind;
    } catch {
      renderer.current = "unidentified";
    }
    softwareRenderer.current = renderer.current === "software";
    const budget = atlasImageBudget(
      maplibregl, renderer.current !== "hardware", Boolean(latest.current.covered),
    );
    imageBudget.current = budget;
    m.once("load", budget.ready);
    // A resize can fire movestart without navigation. Only an actual drag
    // or zoom should lift the initial cap before the tiles load.
    m.once("dragstart", budget.ready);
    m.once("zoomstart", budget.ready);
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
    let hoverReportTimer: ReturnType<typeof setTimeout> | undefined;
    let hoverPoint: maplibregl.Point | null = null;
    let awaitingHover = false;
    let hoverAfterPaint = false;
    let cameraLayoutPending = false;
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
    // The circle is painted independently of icon placement. Its whole
    // surface belongs to the aircraft during tile swaps and zoom fades too.
    const flightHitLayers = ["aircraft", "aircraft-selection-ring"];
    function pickLayers(includeCountries = true) {
      return [
        ...flightHitLayers,
        ...cameraHitLayers,
        ...vesselHitLayers,
        corridorHitLayer,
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
          flightHitLayers.includes(hit.layer.id) &&
          observationsById.current.has(String(hit.properties?.id)),
      );
    }
    const isCatalogMarker = (hit: MapGeoJSONFeature) =>
      catalogLayerIds.includes(hit.layer.id);
    function updateHover() {
      clearTimeout(hoverReportTimer);
      hoverTimer = null;
      if (!hoverPoint || m.isMoving() || document.hidden) return;
      const hoverLngLat = m.unproject(hoverPoint);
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
      if (top && flightHitLayers.includes(top.layer.id)) {
        const hit = closestAircraft(hits, hoverPoint);
        const id = String(hit?.properties?.id);
        const aircraft = observationsById.current.get(id);
        if (aircraft) {
          awaitingHover = false;
          const held = latest.current.paused || latest.current.staleFlights || hit?.properties?.mode === "stale";
          const key = `aircraft:${id}:${held}:${aircraft.time}`;
          if (hoveredCatalog !== key) {
            hoveredCatalog = key;
            const data = flightReadings(aircraft);
            const body = document.createElement("div");
            body.className = "flight-tooltip";
            const title = document.createElement("strong");
            title.textContent = aircraft.title;
            body.append(title);
            const metrics = [data.altitude, data.speed].filter(Boolean).join(" · ");
            const direction = data.angle && data.bearingLabel + " " + data.angle;
            for (const label of [data.identity, metrics, direction, data.verticalRate, held && "Position held"]) {
              if (!label) continue;
              const line = document.createElement("span");
              line.textContent = label;
              body.append(line);
            }
            tooltip
              .setLngLat(hoverLngLat)
              .setDOMContent(body)
              .addTo(m);
          }
          // Check for a new report even when the pointer is stationary.
          hoverReportTimer = setTimeout(updateHover, 1000);
          return;
        }
      }
      if (top && (vesselHitLayers.includes(top.layer.id) || top.layer.id === corridorHitLayer ||
          (top.layer.id === "observation-points" && top.properties?.kind === "conflict"))) {
        const item = observationsById.current.get(String(top.properties?.id));
        const key = `${top.layer.id}:${top.properties?.cluster_id ?? item?.id}`;
        if (key !== hoveredCatalog) {
          hoveredCatalog = key;
          const label = top.layer.id === "vessel-clusters" ? `${top.properties.point_count} vessels · Zoom in`
            : item?.title;
          if (label) tooltip.setLngLat(hoverLngLat).setText(label).addTo(m);
        }
        return;
      }
      const cameraGroup = hits.find(f => f.layer.id === "camera-clusters");
      if (cameraGroup) {
        const count = Number(cameraGroup.properties.point_count);
        const key = "camera-group:" + cameraGroup.properties.cluster_id;
        if (hoveredCatalog !== key) {
          hoveredCatalog = key;
          tooltip.setLngLat(hoverLngLat).setText(count.toLocaleString() + " cameras · Zoom in").addTo(m);
        }
        return;
      }
      const liveCamera = hits.find(f => cameraHitLayers.includes(f.layer.id));
      const catalog = closestMarker(hits, hoverPoint, isCatalogMarker);
      if (liveCamera) {
        const id = String(liveCamera.properties?.id || "");
        if (hoveredCatalog !== `live-camera:${id}`) {
          hoveredCatalog = `live-camera:${id}`;
          const item = observationsById.current.get(id);
          tooltip
            .setLngLat(hoverLngLat)
            .setText(
              item?.title || "Public camera",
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
          tooltip.setLngLat(hoverLngLat).setText(label).addTo(m);
        }
      } else if (hoveredCatalog) {
        hoveredCatalog = "";
        tooltip.remove();
      }
    }
    m.on("styleimagemissing", ({ id }) => handleClusterImage(m, id));
    m.on("style.load", () => {
      if (map.current !== m) return;
      styleVersion++;
      syncedStyle.current = -1;
      selectedKey.current = "";
      highlightedAircraft.current = latest.current.selectedId || undefined;
      hoveredCountry.current = null;
      hoveredCatalog = "";
      tooltip.remove();
      pendingMotion.current = false;
      motionTask.current++;
      renderedAircraft.current = new Map();
      diagnostics.current.catalogLoaded = false;
      m.setProjection({ type: latest.current.globe && !latest.current.routeView ? "globe" : "mercator" });
      aircraftIcon.current = registerAircraftIcon(m, m.getPixelRatio());
      if (!m.hasImage("aircraft-position")) {
        const mark = aircraftPositionSprite();
        m.addImage("aircraft-position", mark.getContext("2d")!.getImageData(0, 0, 64, 64), { pixelRatio: 2 });
      }
      m.addSource("countries", {
        type: "geojson",
        data: "/countries.geojson",
        attribution:
          '<a href="https://www.naturalearthdata.com/" target="_blank" rel="noopener" title="Generalised 1:110m country boundaries, public domain">Natural Earth</a>',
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
        layout: { "line-cap": "round", "line-join": "round", visibility: "none" },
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
        layout: { visibility: "none" },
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
        paint: {
          "circle-color": ["get", "color"],
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 1, 11, 6, 15],
          "circle-opacity": 0.4,
          "circle-blur": 0.8,
        },
      });
      m.addLayer({
        id: "observation-points",
        type: "circle",
        source: "observations",
        paint: {
          "circle-color": ["get", "color"],
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 1, 4.2, 6, 6],
          "circle-stroke-color": "#08232d",
          "circle-stroke-width": 1.4,
          "circle-opacity": 1,
        },
      });
      addCameraLayers(m);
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
          ...aircraftIcons(aircraftIcon.current, latest.current.selectedId),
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
        layout: { visibility: "none" },
        paint: { "fill-color": "#2dd4bf", "fill-opacity": 0.06 },
      });
      m.addLayer({
        id: "fence-line",
        type: "line",
        source: "fences",
        layout: { visibility: "none" },
        paint: {
          "line-color": "#2dd4bf",
          "line-width": 1.5,
          "line-dasharray": [4, 3],
        },
      });
      m.addSource("selected", { type: "geojson", data: emptyPoints() });
      m.addSource("history-route", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      m.addLayer({
        id: "history-route",
        type: "line",
        source: "history-route",
        layout: { visibility: "none" },
        paint: { "line-color": "#cdb9ff", "line-width": 3, "line-opacity": 0.95 },
      });
      m.addLayer({
        id: "selected-ring",
        type: "circle",
        source: "selected",
        layout: { visibility: "none" },
        paint: {
          "circle-radius": ["match", ["get", "kind"], "flights", 24, 14],
          "circle-color": ["match", ["get", "kind"], "history", "#442f7be6", "flights", "#071a27e8", "transparent"],
          "circle-stroke-color": ["match", ["get", "kind"], "history", "#e0d6ff", "flights", "#ffda86", "#d8fff9"],
          "circle-stroke-width": 2,
        },
      });
      m.addLayer({
        id: "held-aircraft",
        type: "symbol",
        source: "selected",
        filter: ["==", ["get", "kind"], "flights"],
        layout: {
          "icon-image": aircraftIcons(aircraftIcon.current)["icon-image"],
          "icon-size": 1.23,
          "icon-rotate": ["get", "heading"],
          "icon-rotation-alignment": "map",
          "icon-allow-overlap": true,
          "icon-ignore-placement": true,
        },
        paint: { "icon-opacity": 0.65 },
      });
      m.addLayer({
        id: "history-pin",
        type: "circle",
        source: "selected",
        filter: ["==", ["get", "kind"], "history"],
        paint: { "circle-radius": 4, "circle-color": "#fff" },
      });
      m.addSource("measure", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      m.addLayer({
        id: "measure-line",
        type: "line",
        source: "measure",
        layout: { visibility: "none" },
        filter: ["==", ["geometry-type"], "LineString"],
        paint: {
          "line-color": "#f9da83",
          "line-width": 2,
          "line-dasharray": [3, 2],
        },
      });
      m.addLayer({
        id: "measure-points", type: "circle", source: "measure",
        layout: { visibility: "none" },
        filter: ["==", ["geometry-type"], "Point"],
        paint: { "circle-radius": 5, "circle-color": "#f9da83",
          "circle-stroke-width": 2, "circle-stroke-color": "#152a36" },
      });
      applyRenderingMode();
      applyBasemap();
      if (styleVersion === 1 && !initialView) showWorld(m, false);
      setLoaded(styleVersion);
      const pos = m.getCenter();
      latest.current.onMove(pos.lat, pos.lng, m.getZoom());
      latest.current.onReady();
    });
    // A buffer resize during a drag can reset MapLibre's internal click
    // tolerance. Never turn the trailing browser click into a marker selection.
    const surface = m.getCanvas();
    let pointerDown: [number, number] | null = null;
    let dragged = false;
    const pointers = new Set<number>();
    let settleTimer: ReturnType<typeof setTimeout> | undefined;
    // setPixelRatio calls MapLibre.resize(), which stops active input handlers.
    // Size the buffer before a gesture starts. Resizing on its first move
    // discards subsequent pinch, wheel and drag deltas on high-DPI displays.
    function prepareMotion() {
      if (resizingBuffer.current || !softwareRenderer.current || !container.current ||
          latest.current.performanceMode !== "auto") return;
      clearTimeout(settleTimer);
      applyPixelRatio(mapPixelRatio(container.current, "auto", true, true));
    }
    function finishMotion() {
      clearTimeout(settleTimer);
      if (pointers.size || !softwareRenderer.current || latest.current.performanceMode !== "auto") return;
      settleTimer = setTimeout(() => {
        if (!pointers.size && container.current && !m.isMoving() &&
            latest.current.performanceMode === "auto")
          applyPixelRatio(mapPixelRatio(container.current, "auto", true));
      }, 260);
    }
    function rememberPress(event: PointerEvent) {
      flightFocus.current = undefined;
      if (!pointers.size) prepareMotion();
      pointers.add(event.pointerId);
      dragged = !event.isPrimary;
      pointerDown = [event.clientX, event.clientY];
    }
    function releasePress(event: PointerEvent) {
      if (pointers.delete(event.pointerId) && !pointers.size) finishMotion();
    }
    function releaseAll() {
      if (!pointers.size) return;
      pointers.clear();
      finishMotion();
    }
    function wheel() {
      flightFocus.current = undefined;
      prepareMotion();
      finishMotion();
    }
    function flightKeys(event: KeyboardEvent) {
      const { selectedId, followedId, onManualPan } = latest.current;
      if (!selectedId || event.defaultPrevented || event.isComposing ||
          event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key.startsWith("Arrow")) {
        // MapLibre implements keyboard panning as easeTo, without dragstart.
        if (!event.shiftKey && followedId) onManualPan();
        return;
      }
      const direction = event.key === "+" || event.key === "=" ? 1
        : event.key === "-" || event.key === "_" ? -1 : 0;
      if (!direction || !renderedAircraft.current.has(selectedId)) return;
      // The default keyboard handler zooms the canvas centre. Keep an
      // off-centre aircraft stationary and preserve MapLibre's Shift step.
      event.preventDefault();
      event.stopPropagation();
      zoomByStep(direction * (event.shiftKey ? 2 : 1));
    }
    surface.addEventListener("keydown", flightKeys);
    surface.addEventListener("pointerdown", rememberPress);
    surface.addEventListener("wheel", wheel, { capture: true, passive: true });
    window.addEventListener("pointerup", releasePress, true);
    window.addEventListener("pointercancel", releasePress, true);
    window.addEventListener("blur", releaseAll);
    m.on("dragstart", () => {
      dragged = true;
      if (latest.current.followedId) latest.current.onManualPan();
    });
    m.on("click", (e) => {
      const origin = pointerDown;
      pointerDown = null;
      if (origin && (dragged || Math.hypot(
        e.originalEvent.clientX - origin[0], e.originalEvent.clientY - origin[1],
      ) >= 5)) return;
      tooltip.remove();
      hoveredCatalog = "";
      if (latest.current.measure) {
        if (!Number.isFinite(e.lngLat.lng) || !Number.isFinite(e.lngLat.lat)) return;
        const start = points.current.length === 1 ? points.current[0] : undefined;
        const end = e.lngLat.wrap().toArray();
        // Draw the short segment across the antimeridian, never a line that
        // runs around the opposite side of the planet.
        if (start) end[0] += 360 * Math.round((start[0] - end[0]) / 360);
        const coords = start ? [start, end] : [end];
        points.current = coords;
        const features: GeoJSON.Feature[] = coords.map(coordinates => ({
          type: "Feature", properties: {}, geometry: { type: "Point", coordinates },
        }));
        if (start) features.push({
          type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: coords },
        });
        m.getSource<maplibregl.GeoJSONSource>("measure")?.setData({ type: "FeatureCollection", features });
        latest.current.onMeasurement(start
          ? new maplibregl.LngLat(start[0], start[1]).distanceTo(e.lngLat) / 1000 : null);
        return;
      }
      const active = pickLayers();
      const hits = active.length
        ? m.queryRenderedFeatures(e.point, { layers: active })
        : [];
      let observation = hits.find((f) =>
        [
          ...flightHitLayers,
          ...cameraHitLayers,
          ...vesselHitLayers,
          "observation-points",
          "iss-point",
        ].includes(f.layer.id),
      );
      if (observation && flightHitLayers.includes(observation.layer.id)) {
        observation = closestAircraft(hits, e.point);
      }
      let catalog = closestMarker(hits, e.point, isCatalogMarker);
      if (
        !observation &&
        !catalog &&
        (m.getZoom() < aircraftDetailZoom || matchMedia("(pointer: coarse)").matches) &&
        active.some(layer => layer === "aircraft" || layer === "observation-points" || cameraHitLayers.includes(layer) || vesselHitLayers.includes(layer))
      ) {
        // Overview aircraft remain easy to tap. Prefer a direct hit on any other
        // observation or catalogue point before expanding the aircraft target.
        const radius = matchMedia("(pointer: coarse)").matches ? 16 : 12;
        const { x, y } = e.point;
        const nearby = m.queryRenderedFeatures(
          [
            [x - radius, y - radius],
            [x + radius, y + radius],
          ],
          { layers: active.filter(layer => layer === "aircraft" || layer === "observation-points" || cameraHitLayers.includes(layer) || vesselHitLayers.includes(layer)) },
        );
        observation = closestMarker(nearby, e.point, () => true);
      }
      if (observation?.layer.id === "camera-clusters" || observation?.layer.id === "vessel-clusters") {
        void zoomToCluster(m, observation, () => map.current === m);
        return;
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
      if (latest.current.cables && active.includes(corridorHitLayer)) {
        const { x, y } = e.point;
        const radius = matchMedia("(pointer: coarse)").matches ? 16 : 6;
        const corridor = hits.find(f => f.layer.id === corridorHitLayer) ??
          m.queryRenderedFeatures([[x-radius,y-radius],[x+radius,y+radius]], { layers:[corridorHitLayer] })[0];
        const region = corridor && observationsById.current.get(String(corridor.properties.id));
        if (region) {
          const point = e.lngLat.wrap();
          latest.current.onSelect({ ...region, lat: point.lat, lon: point.lng });
          return;
        }
      }
      const country = hits.find((f) => f.layer.id === "country-fill");
      if (country?.properties?.id)
        latest.current.onCountry(String(country.properties.id));
      else latest.current.onLocation(e.lngLat.lat, e.lngLat.lng);
    });
    function scheduleHover() {
      if (hoverTimer) return;
      const wait = Math.max(0, 60 - (performance.now() - lastHoverAt));
      hoverTimer = setTimeout(updateHover, wait);
    }
    m.on("mousemove", (e) => {
      clearTimeout(hoverReportTimer);
      hoverPoint = e.point;
      awaitingHover = true;
      scheduleHover();
    });
    function clearHover() {
      clearTimeout(hoverReportTimer);
      hoverPoint = null;
      awaitingHover = false;
      hoverAfterPaint = false;
      if (hoverTimer) {
        clearTimeout(hoverTimer);
        hoverTimer = null;
      }
      setCountryHover(null);
      hoveredCatalog = "";
      tooltip.remove();
    }
    m.on("mouseout", clearHover);
    let followTimer: ReturnType<typeof setTimeout> | undefined;
    m.on("movestart", event => {
      if (resizingBuffer.current || "flightStep" in event) return;
      clearTimeout(followTimer);
      followTimer = undefined;
      if (event.originalEvent && event.originalEvent.type !== "resize") flightFocus.current = undefined;
      if (container.current) delete container.current.dataset.selectedAircraft;
      clearTimeout(hoverReportTimer);
      tooltip.remove();
      hoveredCatalog = "";
      if (!event.originalEvent && !pointers.size) prepareMotion();
    });
    let aircraftViewTimer: ReturnType<typeof setTimeout> | undefined;
    m.on("move", event => {
      if (resizingBuffer.current || "flightStep" in event || aircraftViewTimer !== undefined) return;
      aircraftViewTimer = setTimeout(() => {
        aircraftViewTimer = undefined;
        refreshAircraftView();
      }, 160);
    });
    // MapLibre scales parent rasters while a new zoom loads. This works for
    // terrain, but on a large jump the old lettering can cover aircraft.
    // Keep the source visible to the tile loader and fade only its paint.
    let labelZoom = m.getZoom();
    let checkingLabels = false;
    let labelsFaded = false;
    let destinationDrawn = false;
    function restoreLabels() {
      if (!checkingLabels || !destinationDrawn || m.isZooming() ||
          !m.getLayer("labels") || !m.isSourceLoaded("labels")) return;
      checkingLabels = false;
      labelZoom = m.getZoom();
      if (labelsFaded) {
        labelsFaded = false;
        m.setPaintProperty("labels", "raster-opacity", labelOpacity);
      }
    }
    m.on("zoom", () => {
      checkingLabels = true;
      destinationDrawn = false;
      if (!labelsFaded && m.getZoom() - labelZoom > 1 && m.getLayer("labels")) {
        labelsFaded = true;
        m.setPaintProperty("labels", "raster-opacity", 0);
      }
    });
    let gestureFocus: string | undefined;
    m.on("zoomstart", () => {
      // On a slow frame even the gesture handler may have finished before
      // MapLibre dispatches zoomstart. Decide from the actual view at the
      // end of the zoom. A plain pan can still replace the regional scan.
      if (!resizingBuffer.current) gestureFocus = latest.current.selectedId;
    });
    let lastFollowUpdate = -Infinity;
    function publishFollowEnd(focusId?: string) {
      followTimer = undefined;
      if (map.current !== m || m.isMoving()) return;
      lastFollowUpdate = performance.now();
      const center = m.getCenter();
      refreshAircraftView();
      publishSelection();
      latest.current.onMove(center.lat, center.lng, m.getZoom(), focusId);
    }
    m.on("moveend", event => {
      // The resize observer publishes layout changes separately.
      if (resizingBuffer.current) return;
      const zoomed = gestureFocus;
      gestureFocus = undefined;
      if (flightFocus.current && Math.abs(m.getZoom() - flightFocus.current.zoom) < 0.001)
        flightFocus.current = undefined;
      if ("atlasStep" in event) zoomTarget.current = undefined;
      tiles.prune();
      if ("flightStep" in event) {
        publishSelection();
        // Refresh density and React readouts at most once per second. Keep
        // the adaptive drawing buffer steady throughout continuous tracking.
        const delay = 1000 - (performance.now() - lastFollowUpdate);
        const target = "focusId" in event && typeof event.focusId === "string" ? event.focusId : undefined;
        // A held aircraft can be kilometres from the last estimated
        // position. Publish the trailing camera step even when motion
        // stops before the next tick, or auto-scan sees an abandoned view.
        if (delay > 0) {
          followTimer ??= setTimeout(() => publishFollowEnd(target), delay);
          return;
        }
        clearTimeout(followTimer);
        publishFollowEnd(target);
        return;
      } else finishMotion();
      clearTimeout(aircraftViewTimer);
      aircraftViewTimer = undefined;
      refreshAircraftView();
      publishSelection();
      const p = m.getCenter();
      // A wheel or pinch over the selected aircraft should retain the
      // region just like button zoom. Panning away still starts a scan.
      const focusId = "focusId" in event && typeof event.focusId === "string" ? event.focusId
        : zoomed && exposedAircraft(m)?.id === zoomed ? zoomed : undefined;
      latest.current.onMove(p.lat, p.lng, m.getZoom(), focusId);
      if (hoverPoint && !hoverTimer) {
        awaitingHover = true;
        hoverTimer = setTimeout(updateHover, 60);
      }
    });
    let paintAfterLayout = false;
    let settledPaint = 0;
    function markNewLayout() {
      window.clearTimeout(settledPaint);
      paintAfterLayout = true;
    }
    // A cached, stationary map can finish within the one-second sampling
    // window and never request another frame. Publish its final count
    // without waking the map or querying aircraft on every idle event.
    m.on("idle", () => {
      if (map.current === m && container.current)
        container.current.dataset.renderCount = String(diagnostics.current.renderCount);
    });
    m.on("render", () => {
      diagnostics.current.renderCount++;
      // A source event can still see the previous symbol placement. Wait
      // for the paint and coalesce replies from neighbouring camera tiles.
      if (cameraLayoutPending && !m.isMoving()) {
        cameraLayoutPending = false;
        refreshAircraftView();
      }
      // The first worker reply can be an empty neighbouring tile. Coalesce
      // replies per paint and keep checking until the aircraft layer has
      // settled or the pointer has already found its target.
      if (hoverAfterPaint && !m.isMoving()) {
        hoverAfterPaint = false;
        if (awaitingHover && hoverPoint && !document.hidden && m.getSource("aircraft")) {
          if (m.isSourceLoaded("aircraft")) awaitingHover = false;
          scheduleHover();
        }
      }
      // A WebKit compositor can keep showing the old viewport (or miss
      // the held symbol) even after the projection and hit test changed.
      // A repaint in the resize itself is coalesced with that first draw.
      // Schedule just one after the new layout has finished moving.
      if (paintAfterLayout && !m.isMoving()) {
        paintAfterLayout = false;
        settledPaint = window.setTimeout(() => {
          if (map.current === m && !document.hidden && !latest.current.covered && !m.isMoving())
            m.triggerRepaint();
        }, 550);
      }
      // Check after render, when MapLibre has requested the destination
      // tiles. Continuous flight updates can prevent an idle event.
      if (checkingLabels && !m.isZooming()) {
        destinationDrawn = true;
        restoreLabels();
      }
    });
    m.on("sourcedataabort", (e) => {
      if (e.tile) tiles.finished(e.tile);
    });
    m.on("sourcedata", (e) => {
      if (e.sourceId === "labels" && e.isSourceLoaded) restoreLabels();
      if (e.sourceId === "selected" && e.tile && e.isSourceLoaded) markNewLayout();
      if (e.sourceId === "aircraft" && e.tile && awaitingHover && hoverPoint)
        hoverAfterPaint = true;
      if (e.sourceId === "base" || e.sourceId === "labels" || e.sourceId === "weather-radar") {
        if (e.tile) tiles.finished(e.tile);
        return;
      }
      if (e.sourceId === "cameras" && e.tile) {
        if (cameraCache.current.length > 1) cameraLayoutPending = true;
        return;
      }
      if (e.sourceId === "catalog" && e.tile) {
        setCatalogProblem((problem) =>
          problem === "retrying" ? undefined : problem,
        );
        if (diagnostics.current.catalogLoaded) return;
        diagnostics.current.catalogLoaded = true;
        publishDiagnostics(Date.now(), true);
      }
    });
    m.on("error", (e) => {
      const {sourceId, tile} = e as {sourceId?: string; tile?: maplibregl.Tile};
      if ((sourceId === "base" || sourceId === "labels") && tile) {
        tiles.failed(sourceId, tile, (e.error as {status?: number}).status);
        return;
      }
      if (sourceId === "weather-radar") {
        if (tile) tiles.finished(tile);
        if (latest.current.radar) setRadarTileError(true);
        return;
      }
      if (sourceId === "catalog") {
        setCatalogProblem("failed");
        return;
      }
      latest.current.onMapError("A map layer could not load. Check your connection or change the basemap.");
    });
    // Keep attribution in its own row even as radar and boundary credits change.
    const area = container.current.parentElement;
    const removeLayerCredits = addLayerCredits(container.current);
    const credits = container.current.querySelector(".maplibregl-ctrl-bottom-right");
    const shell = area?.closest<HTMLElement>(".app-shell");
    // Phone drawers are siblings of the map. Keep them above the actual
    // credit row even as the desk expands or the attribution wraps.
    function reserveCredits() {
      if (!credits || !shell || window.innerWidth > 900) return;
      const top = Math.floor(credits.getBoundingClientRect().top);
      if (top > 0) shell.style.setProperty("--atlas-credit-top", top + "px");
    }
    const creditObserver = new ResizeObserver(([entry]) => {
      reserveCredits();
      area?.style.setProperty("--atlas-credit-height", Math.ceil(entry.contentRect.height) + "px");
    });
    if (credits) creditObserver.observe(credits);
    const observer = new ResizeObserver(() => {
      if (map.current !== m) return;
      reserveCredits();
      const host = m.getContainer();
      const width = host.clientWidth, height = host.clientHeight;
      if (!width || !height) return;
      // The constructor sizes the map before the initial notification.
      // Writing the same canvas dimensions again also clears WebGL.
      if (surface.style.width === width + "px" && surface.style.height === height + "px") return;
      markNewLayout();
      clearHover();
      const before = m.getCenter(), zoom = m.getZoom(), ratio = m.getPixelRatio();
      applyRenderingMode();
      // setPixelRatio already resized the canvas to its new CSS dimensions.
      if (m.getPixelRatio() === ratio) resizeBuffer(m);
      tiles.prune();
      refreshAircraftView();
      publishSelection();
      // MapLibre can constrain the view near a pole or the minimum zoom.
      // Leave scan and aircraft focus intact when only the layout changed.
      const after = m.getCenter();
      if (before.lat !== after.lat || before.lng !== after.lng || zoom !== m.getZoom())
        latest.current.onMove(after.lat, after.lng, m.getZoom());
      m.redraw();
    });
    observer.observe(container.current);
    return () => {
      observer.disconnect();
      imageBudget.current = undefined;
      budget.dispose();
      window.clearTimeout(settledPaint);
      tiles.dispose();
      tileRecovery.current = undefined;
      surface.removeEventListener("keydown", flightKeys);
      surface.removeEventListener("pointerdown", rememberPress);
      surface.removeEventListener("wheel", wheel, true);
      window.removeEventListener("pointerup", releasePress, true);
      window.removeEventListener("pointercancel", releasePress, true);
      window.removeEventListener("blur", releaseAll);
      creditObserver.disconnect();
      removeLayerCredits?.();
      area?.style.removeProperty("--atlas-credit-height");
      shell?.style.removeProperty("--atlas-credit-top");
      clearTimeout(settleTimer);
      clearTimeout(followTimer);
      clearTimeout(aircraftViewTimer);
      if (hoverTimer) clearTimeout(hoverTimer);
      clearTimeout(hoverReportTimer);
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
      (o) => o.id !== reviewedId && Number.isFinite(o.lat) && Number.isFinite(o.lon) &&
        Math.abs(o.lat) <= 90 && Math.abs(o.lon) <= 180,
    );
    observationsById.current = new Map(valid.map((o) => [o.id, o]));
    const staticItems = valid.filter(
      (o) =>
        !["flights", "iss", "news", "countries", "quotes", "cameras", "ships", "cables"].includes(o.kind),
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
    // Keep high-latitude stations in search and on the 3D globe. Placing
    // a pole on the last row of this map would mark another location.
    const cameras = valid.filter(o => o.kind === "cameras" && !beyondAtlas(o.lat));
    const cameraSource = m?.getSource("cameras") as maplibregl.GeoJSONSource | undefined;
    const camerasChanged = syncedStyle.current !== loaded || !sameStatic(cameras, cameraCache.current);
    if (cameraSource && camerasChanged) {
      cameraCache.current = cameras;
      cameraSource.setData({ type: "FeatureCollection", features: cameras.map(pointFeature) });
      if (container.current) container.current.dataset.cameraCount = String(cameras.length);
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
    else if (camerasChanged) refreshAircraftView();
    syncedStyle.current = loaded;
    selectedStatic();
    publishDiagnostics(Date.now(), true);
  }, [props.items, loaded, reviewedId]);
  useEffect(() => {
    const m = map.current;
    if (!m?.getLayer("observed-track") || !loaded) return;
    updateCorridors(m, props.cables);
  }, [props.cables, loaded]);
  useEffect(() => {
    const m = map.current;
    if (!m?.getLayer("observation-glow") || !loaded) return;
    updateVessels(m, props.ships, Boolean(props.staleShips));
  }, [props.ships, props.staleShips, loaded]);
  useEffect(() => {
    applyRenderingMode();
  }, [props.performanceMode, loaded]);
  useEffect(() => {
    if (props.routeView || props.selectedId !== flightFocus.current?.id) flightFocus.current = undefined;
    if (props.followedId !== followAnchor.current?.id) followAnchor.current = undefined;
    selectedStatic();
    refreshAircraftView();
    publishSelection();
  }, [props.selectedId, props.selectedLocation, props.followedId, props.routeView, loaded]);
  // At planetary zoom the globe projection can hide an endpoint behind
  // the horizon and ignores the asymmetric room left by a flight sheet.
  // Temporarily unfold it without changing the user's projection setting.
  const routeOpen = Boolean(props.routeView);
  useEffect(() => {
    const m = map.current;
    if (!m?.getSource("observations")) return;
    const type = props.globe && !routeOpen ? "globe" : "mercator";
    if (m.getProjection().type !== type) m.setProjection({ type });
    if (projectionRef.current !== props.globe && !routeOpen && m.getZoom() < 2)
      showWorld(m);
    projectionRef.current = props.globe;
    refreshAircraftView();
  }, [props.globe, routeOpen, loaded]);
  useEffect(() => {
    const m = map.current;
    if (!loaded || !m) return;
    // An intentional route overview should keep both endpoints readable.
    // Leave the layer preferences and all regional sources intact.
    showOverlay(m, ["observation-glow", "observation-points", "iss-glow", "iss-point",
      "live-camera-glow", "live-camera-ring", ...cameraHitLayers], !props.routeView);
    if (props.routeView) {
      const { route, report } = props.routeView;
      return showReferenceRoute(m, route, report, () => renderedAircraft.current.get(report.id));
    }
  }, [props.routeView, loaded]);
  const wasCovered = useRef(false);
  useEffect(() => {
    if (!loaded) return;
    // A modal makes Atlas inert. Keep ingesting reports, but leave the
    // render budget to the open wall. Rebuild from current tracks on return,
    // even if the layer emptied or the user paused during the dialog.
    if (props.covered) {
      wasCovered.current = true;
      return;
    }
    const resumed = wasCovered.current;
    wasCovered.current = false;
    if (props.paused || props.staleFlights) {
      renderAircraft(Date.now(), true);
      return;
    }
    let frame = 0, timer = 0, lastDraw = 0;
    const reduced = window.matchMedia("(prefers-reduced-motion:reduce)");
    reducedMotion.current = reduced.matches;
    if (resumed || (tracks.current.size && !flightBatchCanChange.current)) renderAircraft(Date.now(), true);
    const preference = () => {
      reducedMotion.current = reduced.matches;
      lastDraw = 0;
      renderAircraft(Date.now(), true);
    };
    // MapLibre accepts a position update every 80 ms here. On a 120 Hz
    // display most frame callbacks used to wake up only to return. Wait
    // until just before the next update, then align it with a real frame.
    const stepMs = 80;
    function requestDraw() {
      timer = 0;
      if (!document.hidden && !frame) frame = requestAnimationFrame(tick);
    }
    const schedule = () => {
      if (document.hidden || frame) return;
      if (movingAircraft.current && !reducedMotion.current) {
        clearTimeout(timer);
        const wait = lastDraw + stepMs - performance.now() - 8;
        if (wait > 0) timer = window.setTimeout(requestDraw, wait);
        else requestDraw();
      } else if (!timer) {
        // Static symbols need only the one-second status clock. A fresh
        // moving report cancels this wait and requests a new frame.
        timer = window.setTimeout(() => {
          timer = 0;
          if (!document.hidden) {
            renderAircraft(Date.now());
            schedule();
          }
        }, 1000);
      }
    };
    const tick = (at: number) => {
      frame = 0;
      if (document.hidden) return;
      if (at - lastDraw >= stepMs) {
        lastDraw = at;
        renderAircraft(Date.now());
      }
      schedule();
    };
    wakeAircraft.current = schedule;
    const visibility = () => {
      if (document.hidden) {
        if (frame) cancelAnimationFrame(frame);
        clearTimeout(timer);
        frame = timer = 0;
      } else if (!frame) {
        lastDraw = 0;
        renderAircraft(Date.now());
        schedule();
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
      clearTimeout(timer);
      wakeAircraft.current = undefined;
    };
  }, [props.covered, props.paused, props.staleFlights, loaded]);
  useEffect(() => {
    const m = map.current;
    const source = m?.getSource<maplibregl.GeoJSONSource>("fences");
    if (!m || !source) return;
    showOverlay(m, ["fence-line", "fence-fill"], props.fences.length > 0);
    source.setData(circles(props.fences));
  }, [props.fences, loaded]);
  const coverageLat = props.flightCoverage?.lat;
  const coverageLon = props.flightCoverage?.lon;
  useEffect(() => {
    const m = map.current;
    const source = m?.getSource<maplibregl.GeoJSONSource>("flight-coverage");
    if (!m || !source) return;
    showOverlay(m, ["flight-coverage-outline"], coverageLat !== undefined && coverageLon !== undefined);
    source.setData(
      flightCoverageOutline(
        coverageLat !== undefined && coverageLon !== undefined
          ? { lat: coverageLat, lon: coverageLon }
          : undefined,
      ),
    );
  }, [coverageLat, coverageLon, loaded]);
  useEffect(() => {
    applyBasemap();
  }, [props.basemap]);
  useEffect(() => {
    const m = map.current;
    const source = m?.getSource<maplibregl.GeoJSONSource>("measure");
    if (!m || !source) return;
    showOverlay(m, ["measure-line", "measure-points"], props.measure);
    if (!props.measure) {
      points.current = [];
      source.setData(emptyPoints());
    }
  }, [props.measure, loaded]);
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
  // The compact card can finish laying out a frame after the map resizes.
  // Route responses, opening Details and radar status can also move an edge
  // without resizing the canvas. Protect the entire 56 px ring in those cases.
  useEffect(() => {
    const m = map.current;
    const area = container.current?.parentElement;
    if (!loaded || !props.selectedId || props.routeView || !m || !area) return;
    const controls = Array.from(area.querySelectorAll(".radar-timestamp, .flight-detail"));
    if (!controls.length) return;
    let frame = 0;
    function schedule() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(check);
    }
    function check() {
      const id = latest.current.selectedId;
      const point = id && selectedAircraftPoint(id);
      if (!id || !point || latest.current.routeView || !m || map.current !== m || !area) return;
      if (m.isMoving()) {
        // A route response may arrive while flyTo is still in progress.
        // Let the camera finish at its chosen scale before checking it.
        m.off("moveend", schedule);
        m.once("moveend", schedule);
        return;
      }
      const [lon, lat] = point.coordinates;
      const pixel = m.project([lon, lat]);
      const canvas = m.getCanvas().getBoundingClientRect();
      const x = canvas.left + pixel.x, y = canvas.top + pixel.y;
      if (x < canvas.left || x > canvas.right || y < canvas.top || y > canvas.bottom) return;
      const blocked = controls.some(control => {
        const r = control.getBoundingClientRect();
        return r.width && r.height && x + 30 > r.left && x - 30 < r.right &&
          y + 30 > r.top && y - 30 < r.bottom;
      });
      if (!blocked) return;
      const offset = atlasFocusOffset(area);
      if (followAnchor.current?.id === id) followAnchor.current.offset = offset;
      m.easeTo({ center: [lon, lat], offset, animate: false, duration: 0 }, { focusId: id });
    }
    const observer = new ResizeObserver(schedule);
    for (const control of controls) observer.observe(control);
    return () => {
      observer.disconnect();
      m.off("moveend", schedule);
      cancelAnimationFrame(frame);
    };
  }, [props.radar, props.selectedId, props.routeView, loaded]);
  useEffect(() => {
    const m = map.current;
    if (!m?.getSource("observations")) return;
    setRadarTileError(false);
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
  }, [props.radar, radarFrame, radarAttempt, loaded]);
  useEffect(() => {
    const m = map.current;
    const source = m?.getSource<maplibregl.GeoJSONSource>("history-route");
    if (!m || !source || !m.getLayer("history-route")) return;
    const rows = props.historyReports;
    const last = rows?.at(-1);
    // Reuse live trail gap/altitude/dateline rules, relative to the last
    // saved report in this series. Never extend to the live aircraft.
    const paths = !rows || !last ? [] : last.kind === "iss" ? stationHistoryPaths(rows)
      : atlasFlightPaths(rows, new Set(), last.id, new Date(last.time ?? NaN).getTime());
    showOverlay(m, ["history-route"], paths.length > 0);
    source.setData({
      type: "FeatureCollection",
      features: paths.map(({ path }) => ({
        type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: path },
      })),
    });
  }, [props.historyReports, loaded]);
  useEffect(() => {
    const m = map.current;
    const source = m?.getSource<maplibregl.GeoJSONSource>("track");
    if (!m || !source || !m.getLayer("observed-track")) return;
    showOverlay(m, ["observed-track"], !drawingDeckTrails && flightPaths.length > 0);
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
      {props.radar && (
        <div className={`radar-timestamp ${radarUnavailable || radarTileError ? "is-stale" : ""}`}>
          <span role="status">
            {radarFrame ? (
              <>
                {radarUnavailable ? "RADAR · Last scan" : radarTileError ? "RADAR · Partial" : "RADAR"}
                {" "}
                <time dateTime={radarFrameTime(radarFrame.time)}>{radarScanLabel(radarFrame.time)}</time>
              </>
            ) : radarUnavailable ? "Radar unavailable" : "Loading radar…"}
          </span>
          <button type="button" disabled={radarLoading}
            aria-label="Refresh rain radar" title="Refresh RainViewer radar"
            onClick={() => setRadarAttempt(previous => previous + 1)}>
            <RefreshCw size={15} className={radarLoading ? "spinning" : ""} />
          </button>
        </div>
      )}
      {(tileProblem || (props.catalog && catalogProblem)) && (
        <div className="atlas-catalog-recovery" role="status">
          {tileProblem && <>
            <span>{tileProblem === "retrying" ? "Restoring map tiles…"
              : tileProblem === "offline" ? "Map incomplete. Waiting for a connection…"
              : "Some map tiles could not load."}</span>
            <button type="button" disabled={tileProblem !== "failed"}
              onClick={() => tileRecovery.current?.retry()}>
              Retry map tiles
            </button>
          </>}
          {props.catalog && catalogProblem && <>
            <span>{catalogProblem === "retrying"
              ? "Checking reference tiles…"
              : "Some reference tiles could not load."}</span>
            <button type="button" disabled={catalogProblem === "retrying"} onClick={retryCatalog}>
              Retry reference tiles
            </button>
          </>}
        </div>
      )}
    </>
  );
});
export default WorldMap;
