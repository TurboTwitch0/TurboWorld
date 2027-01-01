import { LayerCoverage, useReferenceLayer } from "./RegionalLayers";
import { RegionalMedia } from "./RegionalStreams";
import { newestSelection, partialFeedNote } from "./feed-state.js";
import { subscribeVisibleTime, useVisibleTime } from "./useVisibleTime";
import { followContinuity, followGraceMs } from "./automaticFlightScan.js";
import { sourceReportTime } from "./flightReportHistory.js";
import { useSearchViewport } from "./useSearchViewport";
import { useObservationHistory } from "./useObservationHistory";
import { aircraftInScan } from "./observationHistory.js";
import { useAtlasFullscreen } from "./useAtlasFullscreen";
import { atlasFocusOffset } from "./atlasLayout";
import { useFlightRoute } from "./useFlightRoute";
import type { FlightRoute } from "./flightRoutes.js";
import { FlightRow } from "./FlightGlyph";
import { resultNavigation } from "./resultNavigation";
import { activitySourceKeys } from "./explorer.js";
import { usePlaceSearch } from "./usePlaceSearch";
import { placeDescription } from "./placeSearch.js";
import { searchResultKey } from "./referenceSearch.js";
import {
  Fragment,
  lazy,
  useCallback,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  Activity,
  ArrowDownToLine,
  ArrowRight,
  ArrowUpRight,
  Bell,
  Bookmark,
  Camera as CameraIcon,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsRight,
  Clock,
  CloudSun,
  Crosshair,
  Database,
  ExternalLink,
  Flame,
  Globe2,
  Image as ImageIcon,
  Info,
  Layers3,
  LayoutDashboard,
  MapPin,
  PanelRightClose,
  PanelRightOpen,
  MoreHorizontal,
  Plane,
  Play,
  Radio,
  RefreshCw,
  Route,
  Ruler,
  Search,
  Send,
  Settings2,
  ShieldCheck,
  Ship,
  Sparkles,
  SquareStack,
  Target,
  Trash2,
  Wind,
  X,
  Zap,
} from "lucide-react";
import { createId } from "./id";
import type { MapHandle } from "./WorldMap";
import { exploreItems, matchesFlightFilter } from "./explorer.js";
import { cameraMarkers } from "./cameraSites.js";
import { useLiveFeeds } from "./useLiveFeeds";
import type { MotionStatus } from "./LiveIndicators";
import { loadCesium } from "./loadCesium";
import { OpeningTools, useAtlasTools, useOptionalModule, WorkspaceRecovery, WorkspaceBoundary } from "./WorkspaceLoader";
import type { FlightArea } from "./LiveFlightPanel";
import { localReportUrl, useReport } from "./useReport";
import { needsRegionalDirectory, readSharedCameraId, readSharedGlobeView } from "./sharedGlobeView.js";
import { globeOverAtlas, type AtlasView } from "./mapViewHandoff.js";
import { beyondAtlas } from "./polarCoverage.js";
import {
  cameraSourceLabel,
  cameraRegionName,
  isContinuousWebcam,
  isVerifiedLiveCamera,
  matchesCameraFilter,
  type CameraFilter,
  type CameraLayer,
} from "./cameras";
import { cameraFilters } from "./cameraFilters.js";
const loadExtensions = () => import("./Extensions");
const loadPublicCameras = () => import("./publicCameraDirectory.js");
const ImmersiveWorkspace = lazy(() => {
  const workspace = import("./ImmersiveWorkspace");
  // Download the engine while controls load. GlobeLoader handles failure
  // and provides a local retry without leaving the current session.
  void loadCesium().catch(() => {});
  return workspace;
});
const WorldMap = lazy(() => import("./WorldMap"));
import {
  answerQuestion,
  evaluateAlerts,
  validateFence,
  haversineKm,
} from "./workspace.js";
import type {
  Camera,
  ExtensionMode,
  Fence,
  FeedResult,
  Observation,
  PositionReview,
} from "./types";

import { readSetting as read, writeWorkspace, asImportedPoint, writeImports,
  writeZones, checkWorkspaceEdit, WorkspaceChanged } from "./workspaceBackup.js";
import type { ZoneAlert } from "./AlertPanel";
import { FLIGHT_REPORT_FRESH_MS, FLIGHT_REPORT_FUTURE_MS } from "./flightSourceState.js";

function quietNow() {
  if (!read("quietEnabled", false)) return false;
  const { start, end } = read("quietHours", { start: "22:00", end: "07:00" });
  const now = new Date();
  const current = now.getHours() * 60 + now.getMinutes();
  const minutes = (s: string) => {
    const [h, m] = s.split(":").map(Number);
    return h * 60 + m;
  };
  const from = minutes(start),
    to = minutes(end);
  return from <= to
    ? current >= from && current < to
    : current >= from || current < to;
}
function save(key: string, value: unknown) {
  try {
    localStorage.setItem(`turboworld.${key}`, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}
function elapsed(t?: number | string) {
  if (!t) return "Reference";
  const diff = Math.max(0, Date.now() - new Date(t).getTime());
  if (!Number.isFinite(diff)) return "Unknown time";
  return diff < 60000
    ? "Just now"
    : diff < 3600000
      ? `${Math.floor(diff / 60000)}m ago`
      : diff < 86400000
        ? `${Math.floor(diff / 3600000)}h ago`
        : `${Math.floor(diff / 86400000)}d ago`;
}
const n = (v: number) => v.toLocaleString("en-US");
const iconByKind: Record<string, typeof Activity> = {
  earthquakes: Activity,
  events: Flame,
  flights: Plane,
  flightTrails: Route,
  iss: Globe2,
  cameras: CameraIcon,
  airports: Plane,
  ports: Ship,
  ships: Ship,
  cables: Route,
  conflict: Activity,
  power: Zap,
  markets: Activity,
  weather: CloudSun,
  countries: Globe2,
  radar: CloudSun,
  broadcasts: Radio,
};
function SignalIcon({ kind, size = 17 }: { kind: string; size?: number }) {
  const Icon = iconByKind[kind] || MapPin;
  return <Icon size={size} />;
}
function safeUrl(url?: string) {
  try {
    const u = new URL(url || "");
    return ["https:", "http:"].includes(u.protocol) &&
      !u.username &&
      !u.password
      ? u.href
      : undefined;
  } catch {
    return undefined;
  }
}
type AtlasOptions = {
  explorerSaved: Record<string, boolean>;
  explorerSorts: Record<string, string>;
  globe: boolean;
  autoScan: boolean;
  freshOnly: boolean;
  showFlightCoverage: boolean;
  compactFlightOpen: boolean;
  cameraRegion: string;
  cameraFilter: CameraFilter;
  flightFilter: string;
};
export default function App() {
  useSearchViewport();
  const [atlasOptions] = useState(() => read<Partial<AtlasOptions>>("atlasOptions", {}));
  const [sharedGlobeView, setSharedGlobeView] = useState(() =>
    readSharedGlobeView(window.location.search),
  );
  const [sharedCameraId, setSharedCameraId] = useState(() =>
    readSharedCameraId(window.location.search),
  );
  const [immersive, setImmersive] = useState(
    () =>
      Boolean(sharedGlobeView || sharedCameraId) ||
      read("viewMode", "3d") === "3d",
  );
  const { board, failed: atlasFailed } = useAtlasTools(!immersive);
  const [enabled, setEnabled] = useState<Record<string, boolean>>(() => ({
    countries: true,
    places: false,
    catalogAirports: false,
    cameras: true,
    ...read<Record<string, boolean>>("layers", {
      earthquakes: true,
      events: true,
      flights: true,
      iss: true,
      cameras: true,
      airports: false,
      ports: false,
      power: false,
      markets: false,
      weather: false,
      custom: true,
    }),

  }));
  const [catalogMeta, setCatalogMeta] = useState<{
    totalRecords: number;
    counts: { places: number; airports: number };
    generatedAt: string;
  } | null>(null);
  const catalogKinds = useMemo(
    () => [
      ...(enabled.places ? ["places" as const] : []),
      ...(enabled.catalogAirports ? ["airports" as const] : []),
    ],
    [enabled.places, enabled.catalogAirports],
  );
  const [cameraExtras, setCameraExtras] = useState<Camera[]>(() =>
    read("cameras", []),
  );
  const [imported, setImported] = useState<Observation[]>(() =>
    read<Observation[]>("imported", []).map(asImportedPoint),
  );
  const [fences, setFences] = useState<Fence[]>(() => read("fences", []));
  const [watchIds, setWatchIds] = useState<string[]>(() =>
    read("watchIds", []),
  );
  const [watchRecords, setWatchRecords] = useState<Record<string, Observation>>(
    () => read("watchRecords", {}),
  );
  const [retainedSelection, setSelected] = useState<(Observation & { review?: PositionReview }) | null>(null);
  const [extension, setExtension] = useState<ExtensionMode | null>(null);
  const [rightTab, setRightTab] = useState("flights");
  const [mapMode, setMapMode] = useState<"flights" | "world">("flights");
  const pendingFlightFocus = useRef(false);
  const mapArea = useRef<HTMLDivElement>(null);
  const [focusTarget, setFocusTarget] = useState<{ item: Observation; zoom?: number } | null>(null);
  const [atlasEntry, setAtlasEntry] = useState<AtlasView>();
  const [globeEntry, setGlobeEntry] = useState<Observation>();
  const [sideTab, setSideTab] = useState("layers");
  const [layerQuery, setLayerQuery] = useState("");
  const [search, setSearch] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [explorerQueries, setExplorerQueries] = useState<
    Record<string, string>
  >({});
  const [explorerSorts, setExplorerSorts] = useState<Record<string, string>>(
    atlasOptions.explorerSorts ?? {},
  );
  const [freshOnly, setFreshOnly] = useState(atlasOptions.freshOnly ?? false);
  const explorerNow = useVisibleTime(!immersive && rightTab === "flights" && freshOnly);
  const [explorerSaved, setExplorerSaved] = useState<Record<string, boolean>>(
    atlasOptions.explorerSaved ?? {},
  );
  const savedOnly = Boolean(explorerSaved[rightTab]);
  const setSavedOnly = (value: boolean) =>
    setExplorerSaved((previous) => ({ ...previous, [rightTab]: value }));
  const [explorerLimit, setExplorerLimit] = useState(50);
  const [cameraRecording, setCameraRecording] = useState(false);
  const [globe, setGlobe] = useState(atlasOptions.globe ?? false);
  const [performanceMode, setPerformanceMode] = useState<
    "auto" | "quality" | "performance"
  >(() => read("performanceMode", "auto"));
  const [basemap, setBasemap] = useState(() => read("clearMapStyle", read("basemap", "dark")));
  const [toolsOpen, setToolsOpen] = useState(false);
  const { module: toolsModule, ...openingTools } =
    useOptionalModule(loadExtensions, toolsOpen || !!extension, "tools");
  const Extensions = toolsModule?.default;
  const [compactLayout, setCompactLayout] = useState(
    () => window.matchMedia("(max-width:900px)").matches,
  );
  useEffect(() => {
    const query = window.matchMedia("(max-width:900px)");
    const update = () => setCompactLayout(query.matches);
    if (query.addEventListener) query.addEventListener("change", update);
    else query.addListener(update);
    return () => {
      if (query.removeEventListener)
        query.removeEventListener("change", update);
      else query.removeListener(update);
    };
  }, []);
  const [cameraRegion, setCameraRegion] = useState(atlasOptions.cameraRegion ?? "all");
  const [cameraFilter, setCameraFilter] = useState<CameraFilter>(atlasOptions.cameraFilter ?? "live");
  const [autoScan, setAutoScan] = useState(atlasOptions.autoScan ?? true);
  const [flightFilter, setFlightFilter] = useState(atlasOptions.flightFilter ?? "airborne");
  const [followId, setFollowId] = useState<string | null>(null);
  const lastFollowed = useRef<Observation | null>(null);
  const [styleMenu, setStyleMenu] = useState(false);
  const [measure, setMeasure] = useState(false);
  const [distanceKm, setDistanceKm] = useState<number | undefined | null>();
  const fullscreen = useAtlasFullscreen();
  const [mapReady, setMapReady] = useState(false);
  const [outsideView, setOutsideView] = useState(false);
  const [mapError, setMapError] = useState("");
  const [graphicsLost, setGraphicsLost] = useState("");
  const [atlasRevision, setAtlasRevision] = useState(0);
  function restartAtlas() {
    setGraphicsLost("");
    setMapReady(false);
    setMapError("");
    setAtlasRevision(revision => revision + 1);
  }
  const [paused, setPaused] = useState(false);
  const [globeCameras, setGlobeCameras] = useState<CameraLayer>("off");
  const [cameraWallOpen, setCameraWallOpen] = useState(false);
  const [globeStation, setGlobeStation] = useState(false);
  const [toast, setToast] = useState("");
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
  }, []);
  const notify = useCallback((message: string) => {
    setToast(message);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), 4500);
  }, []);
  const [drawer, setDrawer] = useState<"assistant" | "layers" | "pulse" | null>(null);
  const assistant = drawer === "assistant";
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<{
    text: string;
    items: Observation[];
  } | null>(null);
  const [position, setPosition] = useState<AtlasView & { focusId?: string }>(
    { lat: 28, lon: -22, zoom: 1.65 },
  );
  const [flightCenter, setFlightCenter] = useState<FlightArea>(
    sharedGlobeView?.area || {
      lat: 40.7,
      lon: -74,
    },
  );
  const [compactFlightOpen, setCompactFlightOpen] = useState(atlasOptions.compactFlightOpen ?? false);
  const [showFlightCoverage, setShowFlightCoverage] = useState(atlasOptions.showFlightCoverage ?? false);
  const flightOverviewZoom = compactLayout ? 6 : 6.5;
  const showMobileLayers = drawer === "layers";
  const showMobilePulse = drawer === "pulse" && compactLayout;
  const [flightListHidden, setFlightListHidden] = useState(false);
  const canHideFlightList = !compactLayout && !fullscreen.active && rightTab === "flights";
  const hideList = canHideFlightList && flightListHidden;
  function toggleFlightList(hidden: boolean) {
    setFlightListHidden(hidden);
    requestAnimationFrame(() => {
      document.querySelector<HTMLElement>(hidden ? ".restore-flight-list" : ".hide-flight-list")
        ?.focus({ preventScroll: true });
    });
  }
  useEffect(() => {
    if (compactLayout || rightTab !== "flights") setFlightListHidden(false);
  }, [compactLayout, rightTab]);
  function dismissDrawer() {
    setDrawer(null);
    const trigger = assistant ? '.rail-button[aria-label^="Ask"], [aria-controls="unified-tools"]'
      : showMobileLayers ? ".mobile-layer-toggle" : ".mobile-pulse-toggle";
    document.querySelector<HTMLElement>(trigger)?.focus({ preventScroll: true });
  }
  useEffect(() => {
    if (!drawer || immersive) return;
    if (drawer === "pulse" && !compactLayout) {
      setDrawer(null);
      return;
    }
    const target = drawer === "assistant" ? ".assistant-panel input"
      : drawer === "layers" ? ".layer-sidebar .sidebar-close" : ".pulse-sidebar .sidebar-close";
    const button = document.querySelector<HTMLElement>(target);
    if (drawer === "layers" && button) {
      const container = button.closest(".layer-sidebar");
      if (container) container.scrollTop = 0;
    }
    button?.focus({ preventScroll: true });
  }, [drawer, compactLayout, immersive]);
  const [alertOpen, setAlertOpen] = useState(false);
  const [alerts, setAlerts] = useState<ZoneAlert[]>(() => read("alerts", []));
  const unread = alerts.some(alert => !alert.read);
  const [seenMatches] = useState(() => ({ids:read<string[]>("seenAlerts", [])}));
  const restored = useRef(false);
  const globeTarget = useRef<{ id?: string; following?: boolean }>({});
  const noteGlobeSelection = useCallback((id?: string, following?: boolean) => {
    globeTarget.current = { id, following };
  }, []);
  const map = useRef<MapHandle>(null);
  const [weatherPlace, setWeatherPlace] = useState<Observation>();
  const target = immersive ? undefined : weatherPlace;
  const weather = useReport(localReportUrl("weather", target), { paused });
  const air = useReport(localReportUrl("airQuality", target), { paused });
  const forecast = useMemo(() => {
    const item = weather.data?.items[0];
    return item && target ? { ...item, title: target.title,
      ...(target.kind === "weather" && { id: target.id }) } : undefined;
  }, [weather.data, target]);
  const searchRef = useRef<HTMLInputElement>(null);
  const feedSearchRef = useRef<HTMLInputElement>(null);
  const pulseRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (pulseRef.current) pulseRef.current.scrollTop = 0;
  }, [rightTab, showMobilePulse]);
  const {
    online,
    feeds,
    loading,
    refreshing,
    refresh,
    refreshSources,
    loadCameraCatalogs,
  } = useLiveFeeds(flightCenter, paused, {
    atlasVisible: !immersive, showVessels: enabled.ships, globeCameras, globeStation,
    followedId: () => immersive ? (globeTarget.current.following ? globeTarget.current.id : undefined) : followId,
    moveScan: setFlightCenter,
  });
  // Resolve the card and the list from the same scan. Waiting for the
  // effect that retains the report for outages can show two altitudes.
  const fromFeed = retainedSelection &&
    ["flights", "ships", "iss", "earthquakes", "events", "quotes", "news"].includes(retainedSelection.kind);
  const selectionFeed = fromFeed ? feeds[retainedSelection.kind] : undefined;
  const latestReport = useMemo(() => selectionFeed?.items.find(item => item.id === retainedSelection?.id),
    [selectionFeed, retainedSelection?.id]);
  const selected: typeof retainedSelection = newestSelection(retainedSelection, latestReport);
  const selectionAvailable = Boolean(latestReport && selectionFeed && !selectionFeed.stale &&
    selectionFeed.status !== "unavailable" && selected === latestReport);
  const detailItem = selected?.kind === "weather" ? forecast || selected : selected;
  const cables = useReferenceLayer("cables", !immersive && enabled.cables);
  const conflict = useReferenceLayer("conflict", !immersive && enabled.conflict, board?.countryObservations);
  const currentFlightFeed = feeds.flights;
  const { trackSamples, history: observedHistory, clearHistory, cancelHistorySave } =
    useObservationHistory(currentFlightFeed, feeds.iss, {
      paused, restored, extension, notify,
      focus: () => ({
        selectedId: immersive ? globeTarget.current.id : selected?.kind === "flights" ? selected.id
          : selected?.review?.reports[selected.review.index]?.id,
        watchIds,
      }),
    });
  const currentAircraft = useMemo(() => selected?.review && online && !paused
    ? aircraftInScan(selected.review, currentFlightFeed) : undefined,
  [selected?.review, online, paused, currentFlightFeed]);
  const staleFlights = Boolean(currentFlightFeed?.stale || currentFlightFeed?.status === "unavailable");
  const routeLookup = useFlightRoute(immersive ? null : selected, paused);
  const [routePreview, setRoutePreview] = useState<{
    route: FlightRoute; report: Observation; zoom: number; following: boolean;
  }>();
  const routeView = routePreview && routePreview.report.id === selected?.id &&
    routePreview.route === routeLookup.route && !followId && mapMode === "flights" ? routePreview : undefined;
  useEffect(() => {
    if (!routePreview || routeView) return;
    // A withdrawn or revised VRS reference can end a preview while zoomed
    // out to an entire continent. Restore the original scale for this plane.
    if (selected?.id === routePreview.report.id && !immersive && !followId && mapMode === "flights" &&
      (routeLookup.status === "matched" || routeLookup.status === "unmatched")) {
      setFocusTarget({ item: selected, zoom: routePreview.zoom });
    }
    setRoutePreview(undefined);
  }, [routeView, routePreview, selected, immersive, followId, mapMode, routeLookup.status]);
  function returnToAircraft(item: Observation) {
    if (!routeView) return;
    setRoutePreview(undefined);
    if (routeView.following && selectionAvailable && !paused) setFollowId(item.id);
    setFocusTarget({ item, zoom: routeView.zoom });
  }
  const holdReason = !fromFeed ? undefined
    : paused ? "Updates paused."
    : !online ? "Offline."
    : !selectionFeed ? "Checking the source…"
    : selectionFeed.status === "unavailable" ? "Refresh failed."
    : selectionFeed.stale ? "Checking for updates…"
    : !latestReport ? (selected?.kind === "flights" ? "Not in this scan." : "No match in the current feed.")
    : !selectionAvailable ? "Waiting for a newer report."
    : undefined;
  const selectionNotice = !fromFeed ? undefined
    : holdReason ? (paused ? holdReason : "Last known data. " + holdReason)
    : partialFeedNote(selectionFeed);
  const savedFlightRecords = useMemo(
    () =>
      watchIds
        .map((id) => watchRecords[id])
        .filter((item) => item?.kind === "flights"),
    [watchIds, watchRecords],
  );
  useEffect(() => {
    if (!watchIds.length) return;
    const saved = new Set(watchIds);
    const matching = [currentFlightFeed, feeds.ships, feeds.iss]
      .flatMap(feed => feed?.status === "live" && !feed.stale ? feed.items : [])
      .filter(item => saved.has(item.id) && !item.details?.modelBased);
    if (!matching.length) return;
    setWatchRecords((previous) => {
      let next = previous;
      for (const item of matching) {
        const receivedAt = new Date(item.time || 0).getTime();
        const priorAt = new Date(previous[item.id]?.time || 0).getTime();
        if (
          !Number.isFinite(receivedAt) ||
          receivedAt <= 0 ||
          (Number.isFinite(priorAt) && receivedAt <= priorAt)
        )
          continue;
        if (next === previous) next = { ...previous };
        next[item.id] = item;
      }
      return next;
    });
  }, [currentFlightFeed, feeds.ships, feeds.iss, watchIds]);
  useEffect(() => setCameraRecording(false), [selected?.id]);
  const handleMotionStatus = useCallback((status: MotionStatus) => {
    setOutsideView(status.tracked > 0 && !status.hasVisibleAircraft);
    window.dispatchEvent(
      new CustomEvent("tw-motion-status", {
        detail: { ...status, diagnostics: map.current?.getDiagnostics() },
      }),
    );
  }, []);
  useEffect(() => {
    if (immersive || catalogMeta) return;
    const c = new AbortController();
    const timeout = window.setTimeout(() => c.abort(), 10000);
    fetch("/catalog-metadata.json", { signal: c.signal })
      .then((r) => {
        if (!r.ok) throw new Error("Catalogue metadata unavailable");
        return r.json();
      })
      .then((meta) => {
        if (
          !c.signal.aborted && Number.isInteger(meta.totalRecords) &&
          meta.totalRecords > 0 &&
          meta.counts &&
          Number.isInteger(meta.counts.places) &&
          Number.isInteger(meta.counts.airports)
        )
          setCatalogMeta(meta);
      })
      .catch(() => {})
      .finally(() => clearTimeout(timeout));
    return () => {
      clearTimeout(timeout);
      c.abort();
    };
  }, [immersive, catalogMeta]);
  const publicLink = needsRegionalDirectory(sharedCameraId);
  const needsIndex = immersive ? globeCameras !== "off" || publicLink || globeEntry?.kind === "cameras"
    : !!board && (enabled.cameras || drawer === "layers" || rightTab === "cameras" ||
      searchOpen || extension === "cameras" || cameraWallOpen);
  const coverage = useOptionalModule(loadPublicCameras, needsIndex, "publicCameras");
  const regionalMedia = useMemo(() => ({
    streams: coverage.module?.publicCameras.filter(isVerifiedLiveCamera) ?? [],
    photos: coverage.module?.publicCameras.filter(c => c.details?.mediaType === "snapshot") ?? [],
  }), [coverage.module]);
  const loadingCoverage = needsIndex && !coverage.module && !coverage.failed;
  const coverageNotice = !coverage.module && coverage.failed ? (
    <div className="camera-index-notice" role="status">
      <span>{!coverage.online ? "Offline. Waiting for more camera listings."
        : coverage.retried ? "Regional listings unavailable. Save your work and reload to retry."
        : "Some regional cameras couldn’t be listed."}</span>
      <button type="button" disabled={!coverage.online} onClick={coverage.retry}>Retry listings</button>
    </div>
  ) : null;
  const regionalCameras = useMemo(
    () =>
      [
        ...(feeds.cameraLondon?.items || []),
        ...(feeds.cameraCalifornia?.items || []),
        ...cameraExtras,
        ...(coverage.module?.publicCameras || []),
        ...(coverage.module?.operatorPages || []),
      ] as Camera[],
    [cameraExtras, coverage.module, feeds.cameraLondon, feeds.cameraCalifornia],
  );
  const cameras = useMemo(() => board ? board.cameraDirectory(regionalCameras) : regionalCameras,
    [board, regionalCameras]);
  const wallSources = useMemo(() => board ? [...board.featuredStreams, ...cameras] : cameras, [board, cameras]);
  const liveCameras = useMemo(
    () => cameras.filter(isVerifiedLiveCamera),
    [cameras],
  );
  const liveCameraCountries = useMemo(
    () =>
      new Set(
        liveCameras
          .map((c) => String(c.details?.country || ""))
          .filter(Boolean),
      ).size,
    [liveCameras],
  );
  const cameraRegions = useMemo(
    () => [
      ...new Set(
        cameras.map((c) => String(c.details?.region || "")).filter(Boolean),
      ),
    ],
    [cameras],
  );
  const cameraCandidates = useMemo(
    () => immersive ? [] : cameras.filter(camera =>
      matchesCameraFilter(camera, cameraFilter) &&
      (cameraRegion === "all" || camera.details?.region === cameraRegion)),
    [immersive, cameras, cameraFilter, cameraRegion],
  );
  const pickedCamera = selected?.kind === "cameras" ? selected.id : undefined;
  const mappedCameras = useMemo(() => enabled.cameras
    ? cameraMarkers(cameraCandidates, pickedCamera) : [], [enabled.cameras, cameraCandidates, pickedCamera]);
  const otherObservations = useMemo(
    () => immersive || !board ? [] : [
      ...Object.entries(feeds).flatMap(([key, feed]) =>
        ["cameraLondon", "cameraCalifornia", "news", "quotes"].includes(key) ? [] :
          feed.items.filter(item => !["cameras", "news", "quotes", "search"].includes(item.kind))),
      ...(forecast ? [forecast] : []),
      ...board.staticObservations,
      ...(conflict.data?.items || []),
      ...(cables.data?.items || []),
      ...board.countryObservations,
      ...board.featuredStreams,
      ...imported,
      ...Object.values(watchRecords).filter(
        (o) =>
          ["places", "airports"].includes(o.kind) &&
          !board.staticObservations.some((r) => r.id === o.id),
      ),
    ],
    [immersive, board, feeds, imported, watchRecords, forecast, cables.data, conflict.data],
  );
  const observations = useMemo(() => immersive || !board ? [] : [...otherObservations, ...cameras],
    [immersive, board, otherObservations, cameras]);
  const visible = useMemo(
    () => [
      ...otherObservations.filter(
        (o) =>
          enabled[o.kind] &&
          Number.isFinite(o.lat) &&
          Number.isFinite(o.lon) &&
          (o.id === selected?.id || matchesFlightFilter(o, flightFilter)),
      ),
      ...mappedCameras,
    ],
    [otherObservations, enabled, mappedCameras, flightFilter, selected?.id],
  );
  const watchlist = useMemo(() => {
    if (immersive || !watchIds.length) return [];
    const byId = new Map(observations.map(item => [item.id,item]));
    return watchIds.map(id => byId.get(id) || watchRecords[id]).filter(Boolean);
  },[immersive, watchIds, observations, watchRecords]);
  const events = useMemo(
    () => immersive ? [] : [
        ...(feeds.earthquakes?.items || []).filter(
          (o) => Number(o.details?.magnitude) >= 3,
        ),
        ...(feeds.events?.items || []),
      ].sort(
        (a, b) =>
          new Date(b.time || 0).getTime() - new Date(a.time || 0).getTime(),
      ),
    [immersive, feeds.earthquakes, feeds.events],
  );
  const activeCount = Object.entries(enabled).filter(
    ([id, on]) =>
      on && (id !== "custom" || imported.some((o) => o.kind === "custom")),
  ).length;
  const liveCount = Object.values(feeds).filter(
    (f) => !paused && !f.stale && !f.partial && f.status !== "unavailable",
  ).length;
  const partialCount = Object.values(feeds).filter(
    (f) => f.partial && !f.stale && f.status !== "unavailable",
  ).length;
  const retryCount = Object.values(feeds).filter(f => f.stale || f.status === "unavailable").length;
  const connectionIssues = [
    partialCount ? `${partialCount} partial` : "",
    retryCount ? `${retryCount} retrying` : "",
  ].filter(Boolean).join(" · ");
  const downCount = partialCount + retryCount;
  const connectionLabel = paused ? "Paused" : !online ? "Offline" : loading ? "Connecting" :
    `${liveCount} ${liveCount === 1 ? "feed" : "feeds"}${compactLayout ? "" : " connected"}`;
  useEffect(() => {
    const sync = () => setCameraExtras(read("cameras", []));
    window.addEventListener("tw-cameras-changed", sync);
    return () => window.removeEventListener("tw-cameras-changed", sync);
  }, []);
  const atlasPreferences = useMemo<AtlasOptions>(() => ({
    globe, autoScan, cameraRegion, cameraFilter, flightFilter, freshOnly,
    showFlightCoverage, compactFlightOpen, explorerSorts, explorerSaved,
  }), [globe, autoScan, cameraRegion, cameraFilter, flightFilter, freshOnly,
    showFlightCoverage, compactFlightOpen, explorerSorts, explorerSaved]);
  const previousSettings = useRef<Record<string, unknown> | undefined>(undefined);
  useEffect(() => {
    if (restored.current) return;
    const current = {
      layers: enabled, clarityVersion: 2, basemap, clearMapStyle: basemap,
      performanceMode, atlasOptions: atlasPreferences,
    };
    const previous = previousSettings.current;
    try {
      // Only initialize missing values. Keep existing settings (including
      // future formats we cannot yet read) until the user changes them.
      const changes = Object.fromEntries(Object.entries(current).filter(([key, value]) =>
        previous ? previous[key] !== value : localStorage.getItem("turboworld." + key) === null));
      if (Object.keys(changes).length) writeWorkspace(localStorage, changes);
      previousSettings.current = current;
    } catch { notify("Map settings could not be saved on this device."); }
  }, [enabled, basemap, performanceMode, atlasPreferences]);
  const previousWatchlist = useRef({watchIds,watchRecords});
  const watchError = useRef("");
  function writeWatchlist(ids: string[], records: Record<string, Observation>, extra = {}) {
    checkWorkspaceEdit(localStorage, previousWatchlist.current);
    const values = {watchIds:ids, watchRecords:records};
    writeWorkspace(localStorage, {...extra, ...values});
    previousWatchlist.current = values;
    watchError.current = "";
  }
  useEffect(() => {
    if (restored.current || (watchIds === previousWatchlist.current.watchIds &&
        watchRecords === previousWatchlist.current.watchRecords)) return;
    try {
      writeWatchlist(watchIds, watchRecords);
    } catch (cause) {
      const message = cause instanceof WorkspaceChanged ? cause.message :
        "Watchlist changes are only in memory. Check available storage.";
      if (watchError.current !== message) notify(message);
      watchError.current = message;
    }
  }, [watchIds, watchRecords]);
  useEffect(() => {
    if (!fences.length || paused || restored.current) return;
    const now = Date.now();
    const candidates = [currentFlightFeed, feeds.iss, feeds.events, feeds.earthquakes, feeds.ships]
      .flatMap(f => f?.status === "live" && !f.stale ? f.items : [])
      .filter(item => {
        if (!["flights", "iss", "ships"].includes(item.kind)) return true;
        const age = now - new Date(item.time ?? 0).getTime();
        return age >= -FLIGHT_REPORT_FUTURE_MS && age <= (item.kind === "flights" ? FLIGHT_REPORT_FRESH_MS : item.kind === "ships" ? 900_000 : 90_000);
      });
    const match = evaluateAlerts(candidates, fences, seenMatches.ids);
    if (!match.alerts.length) return;
    const fresh = match.alerts.map(a => ({...a, receivedAt:now, read:false}));
    seenMatches.ids = match.seenIds.slice(-100000);
    setAlerts(previous => [...fresh, ...previous].slice(0,250));
    notify(`${fresh.length} new match${fresh.length === 1 ? "" : "es"} in your watch zones`);
    if (typeof Notification !== "undefined" && Notification.permission === "granted" && !quietNow()) {
      try {
        new Notification("TurboWorld area match", {
          body: `${fresh[0].title} · ${fresh[0].fenceName}${fresh.length > 1 ? " and " + (fresh.length - 1) + " more" : ""}`,
        });
      } catch { /* Some mobile browsers require service-worker notifications. In-app alerts stay available. */ }
    }
  }, [fences, currentFlightFeed, feeds.iss, feeds.events, feeds.earthquakes, feeds.ships, paused, seenMatches]);
  const savedAlerts = useRef({alerts, seenAlerts:seenMatches.ids});
  function changeZones(next: Fence[]) {
    if (next.length > 500) throw new Error("Remove a zone to make room for another.");
    try {
      const seen = writeZones(localStorage, fences, next, savedAlerts.current.seenAlerts);
      seenMatches.ids = seen;
      savedAlerts.current.seenAlerts = seen;
      setFences(next);
    } catch (cause) {
      if (cause instanceof WorkspaceChanged) throw cause;
      throw new Error("Could not save watch zones. Check available storage.");
    }
  }
  function quickZone(item: Observation) {
    try {
      const zone = validateFence({
        id: createId(),
        name: `Around ${item.title.slice(0, 38)}`,
        lat: item.lat,
        lon: item.lon,
        radiusKm: 100,
      }) as Fence;
      changeZones([...fences, zone]);
      notify("100 km watch zone created");
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : "Could not save watch zones.");
    }
  }
  useEffect(() => {
    if (savedAlerts.current.alerts === alerts || restored.current) return;
    try {
      checkWorkspaceEdit(localStorage, {...savedAlerts.current, fences});
      const value = {alerts, seenAlerts:seenMatches.ids};
      writeWorkspace(localStorage, value);
      savedAlerts.current = value;
    } catch (cause) {
      notify(cause instanceof WorkspaceChanged ? cause.message : "Alert history could not be saved in this browser.");
    }
  }, [alerts, seenMatches, fences]);
  useEffect(() => {
    // Adopt edits made by another tab before the next live refresh. The
    // comparison at write time also guards the interval before this event.
    const receive = ({key}: StorageEvent) => {
      if (restored.current) return;
      let valid = true;
      const invalid = () => { valid = false; };
      if (key === null || key === "turboworld.watchIds" || key === "turboworld.watchRecords") {
        const ids = read<string[]>("watchIds", [], invalid);
        const records = read<Record<string,Observation>>("watchRecords", {}, invalid);
        if (valid) {
          previousWatchlist.current = {watchIds:ids, watchRecords:records};
          watchError.current = "";
          setWatchIds(ids);
          setWatchRecords(records);
        }
      }
      if (key === null || ["turboworld.fences", "turboworld.alerts", "turboworld.seenAlerts"].includes(key)) {
        const zones = read<Fence[]>("fences", [], invalid);
        const reports = read<ZoneAlert[]>("alerts", [], invalid);
        const ids = read<string[]>("seenAlerts", [], invalid);
        if (valid) {
          savedAlerts.current = {alerts:reports,seenAlerts:ids};
          seenMatches.ids = ids;
          setFences(zones);
          setAlerts(reports);
        }
      }
      if (!valid) notify("Could not read a workspace change made in another tab.");
    };
    window.addEventListener("storage", receive);
    return () => window.removeEventListener("storage", receive);
  }, [notify, seenMatches]);
  useEffect(() => {
    if (alertOpen && unread) setAlerts(previous => previous.map(alert => ({...alert,read:true})));
  },[alertOpen, unread, alerts]);
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.defaultPrevented || extension || immersive) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setToolsOpen(false);
        setDrawer(null);
        searchRef.current?.focus();
        setSearchOpen(true);
      }
      if (e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.isComposing &&
          !(e.target instanceof HTMLElement && e.target.closest("input,select,textarea,[contenteditable]"))) {
        e.preventDefault();
        setSideTab("layers");
        setDrawer("layers");
        setToolsOpen(false);
        requestAnimationFrame(() => document.querySelector<HTMLInputElement>(".layer-search input")?.focus());
      }
      if (e.key !== "Escape") return;
      if (toolsOpen) {
        setToolsOpen(false);
        document.querySelector<HTMLButtonElement>('[aria-controls="unified-tools"]')?.focus();
      }
      else if (alertOpen) setAlertOpen(false);
      else if (styleMenu) setStyleMenu(false);
      else if (searchOpen) { setSearchOpen(false); searchRef.current?.blur(); }
      else if (drawer) dismissDrawer();
      else if (measure) setMeasure(false);
      else if (routeView && selected) returnToAircraft(selected);
      else if (selected && !cameraRecording) { setSelected(null); setFollowId(null); }
      else if (fullscreen.active) fullscreen.exit();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [extension, immersive, toolsOpen, alertOpen, drawer, styleMenu, searchOpen, measure, cameraRecording, selected, routeView, fullscreen.active, fullscreen.exit]);
  useEffect(() => {
    // Activating the first result with Enter leaves focus on the input.
    // Dismiss the mobile keyboard so a later tap can reopen the same search.
    if (!searchOpen) {
      searchRef.current?.blur();
      return;
    }
    function dismiss(event: PointerEvent) {
      if (event.target instanceof Node &&
          !searchRef.current?.closest(".map-search-wrap")?.contains(event.target))
        setSearchOpen(false);
    }
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [searchOpen]);
  useEffect(() => {
    if (!mapReady || mapMode !== "flights" || !pendingFlightFocus.current)
      return;
    pendingFlightFocus.current = false;
    map.current?.flyTo(flightCenter.lon, flightCenter.lat, flightOverviewZoom);
  }, [flightCenter, flightOverviewZoom, mapMode, mapReady]);
  useEffect(() => {
    if (latestReport) setSelected(previous => newestSelection(previous, latestReport));
  }, [latestReport, selected?.id]);
  const followedReport = followId && online && !paused && !staleFlights &&
    currentFlightFeed?.status === "live" && (selected?.id !== followId || selectionAvailable)
    ? currentFlightFeed.items.find(item => item.id === followId) : undefined;
  useEffect(() => {
    if (!followId) {
      lastFollowed.current = null;
      return;
    }
    const last = lastFollowed.current?.id === followId ? lastFollowed.current : followedReport;
    const action = last ? followContinuity(last, followedReport) : "release";
    function release(report: Observation | undefined, now: number) {
      setFollowId(id => id === followId ? null : id);
      if (!report) return;
      const time = sourceReportTime(report.time);
      const reason = time && now - time > followGraceMs
        ? "Position updates stopped for over a minute."
        : "The next report didn't match this flight.";
      notify(`Stopped following ${report.title}. ${reason}`);
    }
    if (!last || action === "release") {
      release(last, Date.now());
      return;
    }
    if (action === "track" && followedReport) {
      lastFollowed.current = followedReport;
      map.current?.trackTo(followedReport.lon, followedReport.lat,
        selected?.id === followId ? atlasFocusOffset(mapArea.current) : undefined);
    }
    // Also expire when the network is offline or still returning one old fix.
    // Use the existing visible clock, without repainting the app each second.
    const anchor = lastFollowed.current || last;
    return subscribeVisibleTime(now => {
      if (followContinuity(anchor, undefined, now) === "release") release(anchor, now);
    });
  }, [followedReport, followId, selected?.id, notify]);
  useEffect(() => {
    if (!focusTarget || !mapReady || immersive) return;
    const { item, zoom } = focusTarget;
    if (selected?.id === item.id && !(item.kind === "cameras" && beyondAtlas(item.lat))) {
      const offset = atlasFocusOffset(mapArea.current);
      if (zoom !== undefined) map.current?.flyTo(item.lon, item.lat, zoom, offset);
      else if (item.kind === "flights" || item.kind === "history") map.current?.trackTo(item.lon, item.lat, offset);
      else map.current?.uncover(item.lon, item.lat, offset);
    }
    setFocusTarget(null);
  }, [focusTarget, selected?.id, mapReady, immersive]);

  // Rotation, the analyst desk and sidebar changes resize the usable map.
  const latestSelection = useRef(selected);
  latestSelection.current = selected;
  useEffect(() => {
    const area = mapArea.current;
    if (!area || immersive || routeView || !mapReady ||
      (selected?.kind !== "flights" && selected?.kind !== "history")) return;
    let width = area.clientWidth;
    let height = area.clientHeight;
    const card = area.querySelector(".history-card");
    let cardHeight = card?.clientHeight;
    const observer = new ResizeObserver(() => {
      if (width === area.clientWidth && height === area.clientHeight && cardHeight === card?.clientHeight) return;
      width = area.clientWidth;
      height = area.clientHeight;
      cardHeight = card?.clientHeight;
      const item = latestSelection.current;
      if ((item?.kind === "flights" || item?.kind === "history") && width && height)
        map.current?.trackTo(item.lon, item.lat, atlasFocusOffset(area));
    });
    observer.observe(area);
    if (card) observer.observe(card);
    return () => observer.disconnect();
  }, [selected?.kind, mapReady, immersive, routeView]);
  // Focusing an existing report can place the map centre hundreds of km
  // from the scan centre. A new scan would briefly discard the very feed
  // that enables Follow. A user pan or a missing report still allows a scan.
  const focusedInScan = selected?.kind === "flights" &&
    selected.id === position.focusId && Boolean(latestReport);
  useEffect(() => {
    if (
      immersive ||
      !mapReady ||
      !autoScan ||
      paused ||
      position.zoom < 4 ||
      routeView ||
      followId ||
      focusedInScan ||
      mapMode !== "flights"
    )
      return;
    const lon = ((((position.lon + 180) % 360) + 360) % 360) - 180;
    const lat = Math.max(-89, Math.min(89, position.lat));
    if (haversineKm(lat, lon, flightCenter.lat, flightCenter.lon) < 100) return;
    const t = setTimeout(() => {
      // Drag inertia may emit its moveend just as Recenter starts. Only
      // scan the view that actually settled, even on a slow renderer.
      const view = map.current?.getView();
      if (!view || map.current?.isMoving() || view.zoom < 4 ||
          haversineKm(view.lat, view.lon, position.lat, lon) > 0.01) return;
      const center = {
        lat: Math.round(lat * 10) / 10,
        lon: Math.round(lon * 10) / 10,
      };
      setFlightCenter(center);
      void refresh(false, center);
    }, 1400);
    return () => clearTimeout(t);
  }, [
    position.lat,
    position.lon,
    position.zoom,
    autoScan,
    paused,
    routeView,
    followId,
    focusedInScan,
    mapMode,
    immersive,
    mapReady,
  ]);
  // Detaching a player discards MediaRecorder's last chunk. Keep the selected
  // source mounted until the browser has finished saving the recording.
  function mayChangeSelection() {
    if (!cameraRecording) return true;
    notify("Stop and download the camera recording before changing views.");
    return false;
  }
  function toggleMeasure() {
    if (!mayChangeSelection()) return;
    setDistanceKm(undefined);
    setMeasure(value => !value);
    if (!measure) {
      setMapMode("world");
      setSelected(null);
      setFollowId(null);
      setDrawer(null);
      pendingFlightFocus.current = false;
    }
  }
  function viewCoverage(lon: number, lat: number, zoom: number) {
    if (!mayChangeSelection()) return;
    setMeasure(false);
    setDrawer(null);
    setSelected(null);
    setFollowId(null);
    setMapMode("world");
    pendingFlightFocus.current = false;
    map.current?.flyTo(lon, lat, zoom);
  }
  function resetView() {
    if (!mayChangeSelection()) return;
    pendingFlightFocus.current = false;
    setFollowId(null);
    setSelected(null);
    setMeasure(false);
    setMapMode("world");
    map.current?.reset();
  }
  function showLiveCameras() {
    if (!mayChangeSelection()) return;
    setMeasure(false);
    if (pulseRef.current) pulseRef.current.scrollTop = 0;
    setSelected(null);
    setSearchOpen(false);
    setMapMode("world");
    pendingFlightFocus.current = false;
    setEnabled((v) => ({ ...v, cameras: true }));
    setRightTab("cameras");
    setDrawer("pulse");
    setFollowId(null);
  }
  function showLiveFlights(region?: FlightArea, keepMap = false) {
    if (!mayChangeSelection()) return;
    setFlightListHidden(false);
    setMeasure(false);
    if (pulseRef.current) pulseRef.current.scrollTop = 0;
    setDrawer(null);
    setToolsOpen(false);
    setMapMode("flights");
    setRightTab("flights");
    setFollowId(null);
    setSelected(null);
    setSearchOpen(false);
    setEnabled((previous) => ({ ...previous, flights: true }));
    pendingFlightFocus.current = !mapReady;
    const area = region ?? flightCenter;
    if (region) {
      setFlightCenter(area);
      void refresh(false, area);
    }
    if (!keepMap) {
      if (showFlightCoverage)
        map.current?.fitFlightCoverage(area.lon, area.lat);
      else map.current?.flyTo(area.lon, area.lat, flightOverviewZoom);
    }
  }
  function toggleFlightCoverage() {
    const next = !showFlightCoverage;
    setShowFlightCoverage(next);
    if (next)
      map.current?.fitFlightCoverage(flightCenter.lon, flightCenter.lat);
  }
  function scanAircraftAt(lat: number, lon: number, name?: string) {
    const center = {
      lat: Math.max(-89, Math.min(89, lat)),
      lon: ((((lon + 180) % 360) + 360) % 360) - 180,
      name,
    };
    showLiveFlights(center, !name);
  }
  function addToWall() {
    if (!selected) return;
    const ids = read<string[]>("wallIds", []);
    if (ids.length >= 16 && !ids.includes(selected.id)) {
      setExtension("cameras");
      notify("Your wall has 16 sources. Remove one to make room.");
      return;
    }
    if (!save("wallIds", [selected.id, ...ids.filter(id => id !== selected.id)])) {
      notify("Could not save this wall in your browser.");
      return;
    }
    window.dispatchEvent(new CustomEvent("tw-wall-changed"));
    setExtension("cameras");
    notify(selected.details?.mediaType === "external"
      ? "Camera link saved to your wall" : "Camera added to your video wall");
  }
  function toggleWatch(id: string, record?: Observation) {
    const remove = watchIds.includes(id);
    const records = { ...watchRecords };
    const ids = remove ? watchIds.filter(value => value !== id) : [...watchIds, id];
    if (remove) delete records[id];
    else {
      const item = record || observations.find((o) => o.id === id) || selected;
      if (item?.id === id) records[id] = item;
    }
    try {
      writeWatchlist(ids, records);
      setWatchIds(ids);
      setWatchRecords(records);
      notify(remove ? "Removed from your watchlist" : "Saved to your watchlist");
    } catch (cause) {
      notify(cause instanceof WorkspaceChanged ? cause.message : "Could not save your watchlist. Check available storage.");
    }
  }
  function inspectHistory({ reports, index }: PositionReview, zoom?: number) {
    const report = reports[index];
    if (!report || !mayChangeSelection()) return;
    // Never let a matching live feed, follow target or route replace the recorded pin.
    const pin = { ...report, id: `history:${report.kind}:${report.id}`, kind: "history", review: { reports, index } };
    setRoutePreview(undefined);
    setMeasure(false);
    setFollowId(null);
    pendingFlightFocus.current = false;
    setMapMode("world");
    setSearchOpen(false);
    setDrawer(null);
    setExtension(null);
    setSelected(pin);
    setFocusTarget({ item: pin, zoom });
  }
  function select(o: Observation, fly = true) {
    if (!mayChangeSelection()) return;
    setRoutePreview(undefined);
    setMeasure(false);
    if (o.kind === "flights") {
      setMapMode("flights");
      pendingFlightFocus.current = false;
    } else {
      setMapMode("world");
      pendingFlightFocus.current = false;
    }
    setFollowId((current) => (current === o.id ? current : null));
    if (!Number.isFinite(o.lat) || !Number.isFinite(o.lon)) {
      if (["news", "quotes"].includes(o.kind)) {
        setSelected(o);
        setSearchOpen(false);
        setDrawer(null);
        return;
      }
      const u = safeUrl(o.url);
      if (u) window.open(u, "_blank", "noopener,noreferrer");
      return;
    }
    if (o.kind === "cameras") {
      if (cameraRegion !== "all" && cameraRegion !== o.details?.region)
        setCameraRegion(String(o.details?.region || "all"));
      if (!matchesCameraFilter(o, cameraFilter))
        setCameraFilter(
          isVerifiedLiveCamera(o) ? "live" : matchesCameraFilter(o, "youtube") ? "youtube"
            : matchesCameraFilter(o, "clips") ? "clips"
            : matchesCameraFilter(o, "snapshots") ? "snapshots"
            : matchesCameraFilter(o, "streams") ? "streams" : "all",
        );
    }
    if (["weather", "places", "airports"].includes(o.kind)) setWeatherPlace(o);
    setSelected(o);
    // A single reference pick should not enable a world layer or the
    // separate curated list of major airports.
    if (!o.details?.catalog) setEnabled((old) => ({ ...old, [o.kind]: true }));
    setSearchOpen(false);
    setDrawer(null);
    if (fly || !["cameras", "countries"].includes(o.kind)) {
      const zoom = !fly ? undefined :
        o.kind === "cameras" ? 12 : o.kind === "ships" ? 11 :
        o.kind === "countries" || o.kind === "conflict" ? 3 :
        o.kind === "airports" ? 11 : o.kind === "places" ? 9 :
        o.kind === "flights" ? 9 : 5;
      setFocusTarget({ item: o, zoom });
    }
  }
  function openGlobe(item?: Observation) {
    if (!mayChangeSelection()) return;
    setMeasure(false);
    setDrawer(null);
    setSearchOpen(false);
    setToolsOpen(false);
    setStyleMenu(false);
    if (fullscreen.active) fullscreen.exit();
    const atlasView = item ? undefined : map.current?.getView();
    setGlobeEntry(item);
    setSharedGlobeView(
      atlasView
        ? {
            view: globeOverAtlas(atlasView, atlasView.height),
            area: {
              ...flightCenter,
              name: flightCenter.name || "Flight scan area",
            },
          }
        : undefined,
    );
    setSharedCameraId(undefined);
    setImmersive(true);
    setGraphicsLost("");
    setMapReady(false);
    setAtlasEntry(undefined);
    save("viewMode", "3d");
    if (
      item?.kind === "flights" &&
      haversineKm(item.lat, item.lon, flightCenter.lat, flightCenter.lon) > 400
    ) {
      setFlightCenter({
        lat: Number(item.lat.toFixed(4)),
        lon: Number(item.lon.toFixed(4)),
        name: `${item.title} report area`,
      });
    }
  }
  function openAtlas(item?: Observation, view?: AtlasView) {
    setImmersive(false);
    setGlobeEntry(undefined);
    save("viewMode", "atlas");
    if (!item || !Number.isFinite(item.lat) || !Number.isFinite(item.lon)) {
      setAtlasEntry(view);
      if (view) {
        setSelected(null);
        setFollowId(null);
      }
      pendingFlightFocus.current = !view && mapMode === "flights";
      return;
    }
    select(item, false);
    setRightTab(
      item.kind === "flights"
        ? "flights"
        : item.kind === "cameras"
          ? "cameras"
          : "events",
    );
    // A polar camera has no valid point in this projection. Retain the
    // previous Atlas viewport and open its player with a 3D handoff.
    setAtlasEntry(item.kind === "cameras" && beyondAtlas(item.lat) ? position : {
      lat: item.lat,
      lon: item.lon,
      zoom: item.kind === "cameras" ? 11 : item.kind === "flights" ? 8 : 6,
    });
  }
  function location(lat: number, lon: number, title?: string) {
    if (!mayChangeSelection()) return;
    setMeasure(false);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90) return;
    lon = ((((lon + 180) % 360) + 360) % 360) - 180;
    pendingFlightFocus.current = false;
    setMapMode("world");
    setFollowId(null);
    setSearchOpen(false);
    setDrawer(null);
    const place = {
      id: `weather-${+lat.toFixed(3)}-${+lon.toFixed(3)}`,
      kind: "weather", lat, lon,
      title: title || `${lat.toFixed(3)}°, ${lon.toFixed(3)}°`,
      description: "", source: "Open-Meteo",
    };
    setWeatherPlace(place);
    setSelected(place);
    if (title) setFocusTarget({ item: place, zoom: 7 });
  }
  function ask(e?: FormEvent, q = question) {
    e?.preventDefault();
    if (!q.trim()) return;
    setQuestion(q);
    const response = answerQuestion(q, observations);
    setAnswer(response as { text: string; items: Observation[] });
  }
  const matchingObservations = useMemo(() => searchOpen && search.trim().length >= 2
    ? exploreItems(observations, {query:search}).slice(0,8) : [], [search,observations,searchOpen]);
  const { items:searchMatches, online:remotePlaces, catalog:references, loading:searchingPlaces, message:searchMessage } =
    usePlaceSearch(search,!immersive && searchOpen,"atlas",matchingObservations);
  const prioritizedFlights = useMemo(() => {
    if (immersive || !board || rightTab !== "flights") return [];
    const all = currentFlightFeed?.items || [];
    const fresh = new Set(board.freshMovingFlights(all));
    // One distance per record, not two trigonometric calculations per
    // comparison. Preserve the existing priority and stable ordering.
    return all.map(item => ({
      item,
      fresh: fresh.has(item),
      distance: haversineKm(item.lat,item.lon,flightCenter.lat,flightCenter.lon),
    })).sort((a, b) => Number(b.fresh) - Number(a.fresh) || a.distance - b.distance)
      .map(row => row.item);
  }, [immersive, board, rightTab, currentFlightFeed, flightCenter.lat, flightCenter.lon]);
  const feedPool =
    rightTab === "cameras"
      ? cameraCandidates
      : rightTab === "markets"
        ? feeds.quotes?.items || []
        : rightTab === "news"
          ? feeds.news?.items || []
          : rightTab === "flights"
            ? prioritizedFlights
            : events;
  const explorerQuery = explorerQueries[rightTab] || "";
  const explorerSort = explorerSorts[rightTab] || "default";
  // Panning only changes the order of distance-sorted results.
  const feedCenter = explorerSort === "nearest" ? position : undefined;
  const matchingFeed = useMemo(
    () => immersive ? [] :
      exploreItems(
        feedPool,
        {
          query: explorerQuery,
          sort: explorerSort,
          onlyFresh: rightTab === "flights" && freshOnly,
          onlySaved:
            ["flights", "cameras", "events"].includes(rightTab) && savedOnly,
          watchIds,
          center: feedCenter,
          now: freshOnly ? explorerNow : Date.now(),
        },
      ),
    [
      immersive,
      feedPool,
      rightTab,
      explorerQuery,
      explorerSort,
      freshOnly,
      explorerNow,
      savedOnly,
      watchIds,
      feedCenter?.lat,
      feedCenter?.lon,
    ],
  );
  const filteredFeed = useMemo(
    () => rightTab === "flights" && flightFilter !== "all"
      ? matchingFeed.filter((item) => matchesFlightFilter(item, flightFilter))
      : matchingFeed,
    [rightTab, matchingFeed, flightFilter],
  );
  const hiddenAircraft = rightTab === "flights" && !filteredFeed.length && matchingFeed.length > 0;
  const broadenCameraSearch = rightTab === "cameras" && explorerQuery.trim().length > 0 &&
    !savedOnly && (cameraFilter !== "all" || cameraRegion !== "all");
  const feedList = filteredFeed.slice(0, explorerLimit);
  const activityKeys = activitySourceKeys(rightTab, cameraFilter, cameraRegion);
  const sourcePending = !feedPool.length && ((!paused && activityKeys.some(key => !feeds[key])) ||
    (rightTab === "cameras" && loadingCoverage));
  const failedSources = activityKeys.filter(key =>
    feeds[key]?.status === "unavailable" || feeds[key]?.stale || feeds[key]?.partial);
  const failureDetails = failedSources.map(key => {
    const feed = feeds[key];
    const partial = partialFeedNote(feed);
    return (
      <div key={key}>
        <strong>{partial ? "Partial data" : feed.items.length ? "Showing last received data" : "Source temporarily unavailable"}</strong>
        <p>{feed.source} · {feed.error || partial || (paused ? "Updates paused." : "Retrying automatically.")}</p>
        {feed.items.length > 0 && Number.isFinite(Date.parse(feed.updatedAt)) && (
          <p>Last received <time dateTime={feed.updatedAt}>{new Date(feed.updatedAt).toLocaleString()}</time></p>
        )}
      </div>
    );
  });
  const retryActivity = () => void refreshSources(failedSources.length ? failedSources : activityKeys);
  useEffect(
    () => setExplorerLimit(50),
    [
      rightTab,
      explorerQuery,
      explorerSort,
      freshOnly,
      savedOnly,
      flightFilter,
      cameraFilter,
      cameraRegion,
    ],
  );
  function clearExplorer() {
    setExplorerQueries((value) => ({ ...value, [rightTab]: "" }));
    setExplorerSorts((value) => ({ ...value, [rightTab]: "default" }));
    if (rightTab === "flights") setFreshOnly(false);
    setSavedOnly(false);
    if (rightTab === "flights") setFlightFilter("airborne");
    if (rightTab === "cameras") {
      setCameraRegion("all");
      setCameraFilter("live");
    }
  }
  if (immersive) {
    return (
      <WorkspaceBoundary key="globe" view="3D globe" switchView={() => openAtlas()}>
      <RegionalMedia.Provider value={regionalMedia}>
      <Suspense
        fallback={
          <div className="map-renderer-loading" role="status">
            Opening TurboWorld 3D…
          </div>
        }
      >
        <ImmersiveWorkspace
          flights={currentFlightFeed?.items || []}
          flightHistory={trackSamples}
          onSelectedFlight={noteGlobeSelection}
          station={feeds.iss}
          onStationLayerChange={setGlobeStation}
          onRefreshStation={() => refreshSources(["iss"])}
          cameras={regionalCameras}
          loadingCoverage={loadingCoverage}
          coverageNotice={coverageNotice}
          waitingForSharedIndex={publicLink && !coverage.module}
          onLoadCameraCatalogs={loadCameraCatalogs}
          onCameraLayerChange={setGlobeCameras}
          cameraCatalogs={[feeds.cameraLondon, feeds.cameraCalifornia]}
          sharedView={sharedGlobeView?.view}
          sharedCameraId={sharedCameraId}
          entryItem={globeEntry}
          watchIds={watchIds}
          savedFlightRecords={savedFlightRecords}
          onToggleSaved={(flight) => toggleWatch(flight.id, flight)}
          feed={currentFlightFeed}
          area={flightCenter}
          paused={paused}
          onPaused={setPaused}
          refreshing={refreshing}
          onRefresh={() => void refresh(false)}
          radarEnabled={Boolean(enabled.radar)}
          onRadarEnabled={(radar) =>
            setEnabled((layers) => ({ ...layers, radar }))
          }
          onRegion={(area) => {
            setFlightCenter(area);
            void refresh(false, area);
          }}
          onExit={openAtlas}
        />
      </Suspense>
      </RegionalMedia.Provider>
      </WorkspaceBoundary>
    );
  }
  if (!board) return atlasFailed
    ? <WorkspaceRecovery view="Atlas" switchView={() => openGlobe()} />
    : <div className="map-renderer-loading" role="status">Opening Atlas…</div>;
  const { AnalystDesk, DetailCard, HistoryCard, SourceDetailCard, ExplorerControls, CameraNavigator,
    AlertPanel, countryObservations, AtlasMapControls, UtcClock, MotionReadout, NearestFlight,
    LiveFlightPanel, layerGroups, colorByKind, featuredStreams } = board;
  const notice = toast && (
    <div className="toast" role="status">
      <Info size={16} aria-hidden="true" />
      <span>{toast}</span>
      <button aria-label="Dismiss notification" onClick={() => setToast("")}>
        <X size={16} />
      </button>
    </div>
  );
  return (
    <WorkspaceBoundary key="atlas" view="Atlas" switchView={() => openGlobe()}>
    <RegionalMedia.Provider value={regionalMedia}>
    <div className={`app-shell ${mapMode}-mode${fullscreen.active ? " atlas-fullscreen" : ""}`}>
      <header className="topbar">
        <a className="brand" href="/" title="TurboWorld home">
          <span className="sr-only">TurboWorld home</span>
          <span className="brand-mark" aria-hidden="true">T</span>
          <div>
            <strong aria-hidden="true">TURBOWORLD</strong>
            <small aria-hidden="true">THE WORLD, IN VIEW.</small>
          </div>
        </a>
        <nav className="primary-feature-nav" aria-label="TurboWorld sections">
          <button onClick={() => openGlobe(
            selected?.kind === "flights" || selected?.kind === "cameras" ? selected : undefined,
          )}>
            <Globe2 size={18} /> 3D
          </button>
          <button
            className={
              mapMode === "flights" && rightTab === "flights" && !extension
                ? "selected"
                : ""
            }
            onClick={() => {
              setExtension(null);
              showLiveFlights();
            }}
          >
            <Plane size={18} /> Flights
          </button>
          <button
            className={rightTab === "cameras" && !extension ? "selected" : ""}
            onClick={() => {
              setToolsOpen(false);
              setExtension(null);
              showLiveCameras();
            }}
          >
            <CameraIcon size={18} /> Cameras
          </button>
          <button
            className={rightTab === "events" && !extension ? "selected" : ""}
            onClick={() => {
              if (!mayChangeSelection()) return;
              setToolsOpen(false);
              setExtension(null);
              setSelected(null);
              setFollowId(null);
              pendingFlightFocus.current = false;
              setMapMode("world");
              setRightTab("events");
              setEnabled((value) => ({
                ...value,
                earthquakes: true,
                events: true,
              }));
              setDrawer("pulse");
              setMeasure(false);
              map.current?.reset();
            }}
          >
            <Activity size={18} /> Events
          </button>
          <div className="tools-menu-wrap">
            <button
              className={
                toolsOpen || extension || ["news", "markets"].includes(rightTab)
                  ? "selected"
                  : ""
              }
              aria-expanded={toolsOpen}
              aria-controls="unified-tools"
              onKeyDown={event => {
                if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                  event.preventDefault();
                  setToolsOpen(true);
                  const last = event.key === "ArrowUp";
                  requestAnimationFrame(() =>
                    document.querySelector<HTMLButtonElement>("#unified-tools > button:" + (last ? "last-child" : "first-child"))?.focus()
                  );
                }
              }}
              onClick={() => setToolsOpen(open => !open)}
            >
              <SquareStack size={18} /> Tools <ChevronDown size={13} />
            </button>
            {toolsOpen && (
              <>
                <button
                  className="tools-menu-backdrop"
                  tabIndex={-1}
                  aria-label="Close tools menu"
                  onClick={() => setToolsOpen(false)}
                />
                <nav
                  className="tools-menu"
                  id="unified-tools"
                  aria-label="All TurboWorld tools"
                  onKeyDown={event => {
                    if (!["ArrowUp","ArrowDown","Home","End"].includes(event.key)) return;
                    event.preventDefault();
                    const options = Array.from(event.currentTarget.querySelectorAll("button"));
                    const i = options.indexOf(document.activeElement as HTMLButtonElement);
                    const next = event.key === "Home" ? 0 : event.key === "End" ? options.length - 1
                      : (i + options.length + (event.key === "ArrowDown" ? 1 : -1)) % options.length;
                    options[next]?.focus();
                  }}
                >
                  <button
                    onClick={() => {
                      setToolsOpen(false);
                      setExtension("workspace");
                    }}
                  >
                    Notebook & workspace
                  </button>
                  <button
                    onClick={() => {
                      setToolsOpen(false);
                      setExtension("cameras");
                    }}
                  >
                    Camera wall
                  </button>
                  <button
                    onClick={() => {
                      setToolsOpen(false);
                      setSideTab("layers");
                      setDrawer("layers");
                    }}
                  >
                    Map layers & map style
                  </button>
                  <button
                    onClick={() => {
                      setToolsOpen(false);
                      setSideTab("watchlist");
                      setDrawer("layers");
                    }}
                  >
                    Watchlist
                  </button>
                  <button
                    onClick={() => {
                      setToolsOpen(false);
                      setDrawer("assistant");
                    }}
                  >
                    Local data assistant
                  </button>
                  <button
                    onClick={() => {
                      setToolsOpen(false);
                      setRightTab("news");
                      setDrawer("pulse");
                    }}
                  >
                    World news
                  </button>
                  <button
                    onClick={() => {
                      setToolsOpen(false);
                      setRightTab("markets");
                      setDrawer("pulse");
                    }}
                  >
                    Live markets
                  </button>
                  <button
                    onClick={() => {
                      setToolsOpen(false);
                      setExtension("sources");
                    }}
                  >
                    Data & connection status
                  </button>
                  <button
                    onClick={() => {
                      setToolsOpen(false);
                      setAlertOpen(true);
                    }}
                  >
                    Area alerts
                  </button>
                  <button
                    onClick={() => {
                      setToolsOpen(false);
                      setExtension("extensions");
                    }}
                  >
                    History, geofences & exports
                  </button>
                  <button
                    onClick={() => {
                      setToolsOpen(false);
                      setExtension("settings");
                    }}
                  >
                    Preferences
                  </button>
                </nav>
              </>
            )}
          </div>
        </nav>
        <div className="header-actions">
          <span className="free-badge">
            <Sparkles size={12} /> ALL ACCESS · FREE
          </span>
          <button
            className="source-button"
            title={!online ? "Offline. Last known data will refresh when connected." :
              paused || loading ? connectionLabel : [connectionLabel, connectionIssues].filter(Boolean).join(" · ")}
            onClick={() => setExtension("sources")}
          >
            <span className={`status-dot ${downCount || loading || paused || !online ? "warning" : ""}`} />
            {connectionLabel}
            {online && !loading && !paused && downCount > 0 && (
              <small className="partial-feed-count">
                {" "}
                · {partialCount && retryCount ? `${downCount} issues` : connectionIssues}
              </small>
            )}
          </button>
          <UtcClock />
          <button
            className={`icon-button alerts-button ${unread ? "has-alerts" : ""}`}
            aria-label="Area alerts" aria-expanded={alertOpen}
            onClick={() => setAlertOpen(!alertOpen)}
          >
            <Bell size={18} />
            {unread && <i />}
          </button>
          <button
            className="avatar"
            aria-label="Open workspace settings"
            onClick={() => setExtension("settings")}
          >
            <Settings2 size={19} />
          </button>
        </div>
      </header>
      <div className="workspace-body">
        <nav className="nav-rail" aria-label="Workspace navigation">
          <div className="rail-top">
            <button
              className="rail-button active"
              title="Live atlas"
              aria-label="Live atlas"
              onClick={() => {
                if (!mayChangeSelection()) return;
                setExtension(null);
                setDrawer(null);
                setFollowId(null);
                setSelected(null);
              }}
            >
              <Globe2 size={22} />
              <span>Atlas</span>
            </button>
            <button
              className="rail-button"
              title="Analyst workspace"
              aria-label="Desk · Analyst workspace"
              onClick={() => setExtension("workspace")}
            >
              <LayoutDashboard size={21} />
              <span>Desk</span>
            </button>
            <button
              className="rail-button"
              title="Camera wall"
              aria-label="Camera wall"
              onClick={() => setExtension("cameras")}
            >
              <CameraIcon size={21} />
              <span>Wall</span>
            </button>
            <button
              className="rail-button"
              title="Watchlist"
              aria-label="Saved · Watchlist"
              onClick={() => {
                setSideTab("watchlist");
                setDrawer("layers");
              }}
            >
              <Bookmark size={21} />
              <span>Saved</span>
            </button>
            <div className="rail-divider" />
            <button
              className="rail-button"
              title="Free extensions"
              aria-label="Tools · Free extensions"
              onClick={() => setExtension("extensions")}
            >
              <SquareStack size={21} />
              <span>Tools</span>
            </button>
            <button
              className={`rail-button ${assistant ? "active" : ""}`}
              title="Local data assistant"
              aria-label="Ask the local data assistant"
              onClick={() => setDrawer(assistant ? null : "assistant")}
            >
              <Sparkles size={21} />
              <span>Ask</span>
            </button>
          </div>
          <div className="rail-bottom">
            <button
              className="rail-button"
              aria-label="Data sources"
              onClick={() => setExtension("sources")}
            >
              <Database size={20} />
            </button>
            <button
              className="rail-button"
              aria-label="Settings"
              onClick={() => setExtension("settings")}
            >
              <Settings2 size={20} />
            </button>
            <span className="version">v1.0</span>
          </div>
        </nav>
        <aside
          className={`layer-sidebar ${showMobileLayers ? "mobile-open" : ""}`}
          aria-label="Map layers"
        >
          <div className="sidebar-heading">
            <h2>Your atlas</h2>
            <button
              className="icon-button sidebar-close"
              aria-label="Close layers"
              onClick={dismissDrawer}
            >
              <X size={17} />
            </button>
            <button
              className="icon-button"
              aria-label="Open extension tools"
              onClick={() => setExtension("extensions")}
            >
              <MoreHorizontal size={18} />
            </button>
          </div>
          <div className="sidebar-tabs">
            <button
              className={sideTab === "layers" ? "selected" : ""}
              aria-pressed={sideTab === "layers"}
              onClick={() => setSideTab("layers")}
            >
              Layers <span>{activeCount}</span>
            </button>
            <button
              className={sideTab === "watchlist" ? "selected" : ""}
              aria-pressed={sideTab === "watchlist"}
              onClick={() => setSideTab("watchlist")}
            >
              Watchlist <span>{watchIds.length}</span>
            </button>
            <button className="jump-settings" onClick={() => {
              setSideTab("layers");
              requestAnimationFrame(() => {
                const section = document.querySelector<HTMLElement>(".atlas-layer-controls");
                section?.scrollIntoView({ block: "start" });
                section?.querySelector("select")?.focus({ preventScroll: true });
              });
            }}>
              Options <ChevronDown size={14} />
            </button>
          </div>
          {sideTab === "layers" ? (
            <>
              <label className="layer-search">
                <Search size={14} />
                <input
                  aria-label="Find a layer" aria-keyshortcuts="/"
                  placeholder="Find a layer…"
                  value={layerQuery}
                  onChange={(e) => setLayerQuery(e.target.value)}
                />
                <span aria-hidden="true">/</span>
              </label>
              <div className="layer-groups">
                <p className="no-layer-results" role="status">No matching layer. Try a different name.</p>
                <section className="layer-group global-catalog-layers">
                  <h3>GLOBAL REFERENCE CATALOG</h3>
                  {[
                    {
                      id: "places",
                      label: "Populated places",
                      count: catalogMeta?.counts.places,
                      Icon: MapPin,
                    },
                    {
                      id: "catalogAirports",
                      label: "Airfield records",
                      count: catalogMeta?.counts.airports,
                      Icon: Plane,
                    },
                  ]
                    .filter(
                      ({ label }) =>
                        label
                          .toLowerCase()
                          .includes(layerQuery.toLowerCase()) ||
                        "global catalog reference".includes(
                          layerQuery.toLowerCase(),
                        ),
                    )
                    .map(({ id, label, count, Icon }) => (
                      <button
                        key={id}
                        className={`layer-row ${enabled[id] ? "enabled" : ""}`}
                        aria-pressed={!!enabled[id]}
                        title="Reference snapshot loaded as clustered tiles, separate from live telemetry."
                        onClick={() =>
                          setEnabled((v) => ({ ...v, [id]: !v[id] }))
                        }
                      >
                        <span className="layer-icon">
                          <Icon size={15} />
                        </span>
                        <span className="layer-name">
                          {label}
                          <small>REF</small>
                        </span>
                        <span className="layer-count">
                          {count ? n(count) : "…"}
                        </span>
                        <span className={`switch ${enabled[id] ? "on" : ""}`}>
                          <i />
                        </span>
                      </button>
                    ))}
                  <p>Zoom in for individual records.</p>
                </section>

                {layerGroups.map((group) => {
                  const list = group.layers.filter((l) =>
                    l.label.toLowerCase().includes(layerQuery.toLowerCase()),
                  );
                  return (
                    list.length > 0 && (
                      <section className="layer-group" key={group.id}>
                        <h3>
                          {group.label}
                          <ChevronDown size={11} />
                        </h3>
                        {list.map((layer) => (
                          <Fragment key={layer.id}>
                          <button
                            aria-pressed={!!enabled[layer.id]}
                            className={`layer-row ${enabled[layer.id] ? "enabled" : ""}`}
                            title={layer.description}
                            onClick={() => {
                              if (layer.id === "weather") {
                                if (!enabled.weather && !mayChangeSelection()) return;
                                setEnabled(v => ({ ...v, weather: !v.weather }));
                                if (!enabled.weather) location(position.lat, position.lon);
                                else if (selected?.kind === "weather") setSelected(null);
                                return;
                              }
                              if (enabled[layer.id] && selected?.kind === layer.id) {
                                if (!mayChangeSelection()) return;
                                setFollowId(null);
                                setSelected(null);
                              }
                              setEnabled((v) => ({
                                ...v,
                                [layer.id]: !v[layer.id],
                              }));
                            }}
                          >
                            <span
                              className="layer-icon"
                              style={{ color: layer.color }}
                            >
                              <SignalIcon kind={layer.id} size={16} />
                            </span>
                            <span className="layer-name">
                              {layer.label}
                              {layer.mode === "reference" && <small>REF</small>}
                            </span>
                            <span className="layer-count">
                                  {group.id === "connections" && !enabled[layer.id] ? "—"
                                    : layer.id === "ships" && !feeds.ships ? "…"
                                    : (layer.id === "cables" && !cables.data) || (layer.id === "conflict" && !conflict.data)
                                      ? (layer.id === "cables" ? cables.error : conflict.error) ? "!" : "…"
                                    : layer.id === "radar"
                                    ? "RADAR"
                                    : layer.id === "flightTrails"
                                      ? "ADS-B"
                                      : layer.id === "cameras"
                                        ? n(
                                            cameras.filter(
                                              (camera) =>
                                                matchesCameraFilter(
                                                  camera,
                                                  cameraFilter,
                                                ) &&
                                                (cameraRegion === "all" ||
                                                  camera.details?.region ===
                                                    cameraRegion),
                                            ).length,
                                          )
                                        : n(
                                            observations.filter(
                                              (o) => o.kind === layer.id,
                                            ).length,
                                          )}
                                </span>
                                <span
                                  className={`switch ${enabled[layer.id] ? "on" : ""}`}
                                  aria-hidden="true"
                                >
                                  <i />
                                </span>
                          </button>
                          {group.id === "connections" && enabled[layer.id] && (
                            <LayerCoverage
                              id={layer.id} vessels={feeds.ships} paused={paused}
                              cables={cables} conflict={conflict} onView={viewCoverage}
                              refresh={() => void refreshSources(["ships"])} refreshing={refreshing}
                            />
                          )}
                          </Fragment>
                        ))}
                      </section>
                    )
                  );
                })}
                {imported.length > 0 && "imported points".includes(layerQuery.toLowerCase()) && (
                  <section className="layer-group">
                    <h3>YOUR DATA</h3>
                    <button
                      className={`layer-row ${enabled.custom ? "enabled" : ""}`}
                      aria-pressed={!!enabled.custom}
                      onClick={() => setEnabled(v => ({ ...v, custom: !v.custom }))}
                    >
                      <span className="layer-icon"><MapPin size={16} /></span>
                      <span className="layer-name">Imported points</span>
                      <span className="layer-count">{n(imported.length)}</span>
                      <span className={`switch ${enabled.custom ? "on" : ""}`} aria-hidden="true"><i /></span>
                    </button>
                  </section>
                )}
              </div>
            </>
          ) : (
            <div className="watchlist-items">
              {watchlist.length ? (
                watchlist.map((item) => (
                  <button
                    className="watchlist-row"
                    key={item.id}
                    onClick={() => select(item)}
                  >
                    <span style={{ color: colorByKind[item.kind] }}>
                      <SignalIcon kind={item.kind} />
                    </span>
                    <div>
                      <b>{item.title}</b>
                      <small>{item.source}</small>
                    </div>
                    <ChevronRight size={13} />
                  </button>
                ))
              ) : (
                <div className="empty-state">
                  <Bookmark size={27} />
                  <h3>A world worth following</h3>
                  <p>
                    Select an observation and save it here. Your watchlist stays
                    in this browser.
                  </p>
                </div>
              )}
            </div>
          )}
          <div className="atlas-layer-controls">
            <label>
              MAP STYLE
              <select
                aria-label="Map style"
                value={basemap}
                onChange={(event) => setBasemap(event.target.value)}
              >
                <option value="dark">Clear dark map</option>
                <option value="light">Light map</option>
                <option value="satellite">Satellite imagery</option>
              </select>
            </label>
            <label>
              VIEW
              <select
                aria-label="Map projection"
                disabled={Boolean(routeView)}
                value={globe && !routeView ? "globe" : "map"}
                onChange={(event) => setGlobe(event.target.value === "globe")}
              >
                <option value="map">2D map</option>
                <option value="globe">3D globe</option>
              </select>
            </label>
            <label>
              RENDERING
              <select
                aria-label="Rendering quality"
                value={performanceMode}
                onChange={(event) =>
                  setPerformanceMode(
                    event.target.value as "auto" | "quality" | "performance",
                  )
                }
              >
                <option value="auto">Adaptive</option>
                <option value="performance">Speed</option>
                <option value="quality">Detail</option>
              </select>
            </label>
            <label>
              CAMERA NETWORK
              <select
                aria-label="Camera network"
                value={cameraRegion}
                onChange={(e) => {
                  setCameraRegion(e.target.value);
                  setEnabled((v) => ({ ...v, cameras: true }));
                }}
              >
                <option value="all">Worldwide · all regions</option>
                <option value="london">London · TfL</option>
                <option value="california">California · Caltrans</option>
                {cameraRegions
                  .filter(
                    (region) => !["london", "california"].includes(region),
                  )
                  .map((region) => (
                    <option value={region} key={region}>
                      {cameraRegionName(region)}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              CAMERA TYPE
              <select
                aria-label="Camera type"
                value={cameraFilter}
                onChange={(event) => {
                  setCameraFilter(event.target.value as CameraFilter);
                  setEnabled((v) => ({ ...v, cameras: true }));
                }}
              >
                {cameraFilters.map(({ id, full }) => <option key={id} value={id}>{full}</option>)}
              </select>
            </label>
            <label>
              AIRCRAFT FILTER
              <select
                aria-label="Aircraft filter"
                value={flightFilter}
                onChange={(e) => setFlightFilter(e.target.value)}
              >
                <option value="airborne">Moving aircraft</option>
                <option value="all">All observed aircraft</option>
                <option value="military">Military flagged</option>
                <option value="emergency">Reported emergencies</option>
                <option value="jets">Business jet types</option>
              </select>
            </label>
            <label className="auto-scan-control">
              <input type="checkbox" checked={!paused}
                onChange={event => setPaused(!event.target.checked)} />
              Automatic feed updates
            </label>
            <label className="auto-scan-control">
              <input
                type="checkbox"
                checked={autoScan}
                onChange={(e) => setAutoScan(e.target.checked)}
              />
              Auto-scan aircraft as I explore
            </label>
          </div>
          <div className="sidebar-footer">
            <div>
              <span className="status-dot" />
              {activeCount} layers enabled
              <button onClick={() => {
                if (!mayChangeSelection()) return;
                setEnabled(old => Object.fromEntries(Object.keys(old).map(id => [id, false])));
                setSelected(null);
                setFollowId(null);
              }}>Clear all</button>
            </div>
            <button
              className="extensions-banner"
              onClick={() => setExtension("extensions")}
            >
              <span className="extension-symbol">
                <SquareStack size={19} />
              </span>
              <span>
                <b>More ways to see</b>
                <small>Explore your free extensions</small>
              </span>
              <ArrowUpRight size={17} />
            </button>
          </div>
        </aside>
        <main className="atlas-main">
          <div
            ref={mapArea}
            className={`map-area ${mapMode === "flights" ? "flight-view" : "world-view"} ${selected ? "has-selection" : ""}`}
          >
            <Suspense
              fallback={
                <div className="map-renderer-loading" role="status">
                  Loading Atlas map…
                </div>
              }
            >
              <WorldMap
                key={atlasRevision}
                ref={map}
                initialView={
                  atlasEntry ||
                  (mapMode === "flights"
                    ? { ...flightCenter, zoom: flightOverviewZoom }
                    : undefined)
                }
                items={visible}
                fences={fences}
                selectedId={selected?.id}
                selectedLocation={selected && (["weather", "cables", "ships", "places", "airports", "history"].includes(selected.kind) ||
                  (selected.kind === "flights" && !latestReport)) ? selected : undefined}
                followedId={followId ?? undefined}
                routeView={routeView}
                onManualPan={() => setFollowId(null)}
                globe={globe}
                basemap={basemap}
                measure={measure}
                onMeasurement={setDistanceKm}
                paused={paused}
                covered={Boolean(extension) || toolsOpen}
                flightCoverage={
                  enabled.flights && mapMode === "flights" && showFlightCoverage && !routeView
                    ? flightCenter
                    : undefined
                }
                performanceMode={performanceMode}
                catalog={catalogKinds.length > 0}
                catalogKinds={catalogKinds}
                onCatalogSelect={(o) => select(o, false)}
                onMotionStatus={handleMotionStatus}
                countries={!!enabled.countries}
                radar={!!enabled.radar}
                cables={cables.data?.paths}
                ships={enabled.ships ? feeds.ships?.items : undefined}
                staleShips={!!feeds.ships?.stale || paused}
                staleFlights={staleFlights}
                onCountry={(id) => {
                  const o = countryObservations.find((o) => o.id === id);
                  if (o) select(o, false);
                }}
                showFlightTrails={Boolean(enabled.flightTrails)}
                track={
                  enabled.flightTrails || selected?.kind === "flights"
                    ? trackSamples
                    : undefined
                }
                historyReports={selected?.review?.reports}
                onSelect={(o) => select(o, false)}
                onLocation={location}
                onMove={(lat, lon, zoom, focusId) => setPosition({ lat, lon, zoom, focusId })}
                onReady={() => setMapReady(true)}
                onContextLost={view => {
                  setMapReady(false);
                  setGraphicsLost(view ? "The graphics connection was lost." :
                    "WebGL is unavailable. You can still use lists and workspace tools.");
                  if (view) setAtlasEntry(view);
                }}
                onContextRestored={restartAtlas}
                onMapError={setMapError}
              />
            </Suspense>
            <div className="map-vignette" />
            {hideList && (
              <button className="restore-flight-list" aria-controls="activity-sidebar"
                aria-label="Show flight list" aria-expanded={false} onClick={() => toggleFlightList(false)}>
                <PanelRightOpen size={17} /> Flights
              </button>
            )}
            <div className="map-search-wrap"
              onKeyDown={event => resultNavigation(event, ".map-search input", ".search-results > button")}
              onBlur={event => {
                if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget))
                  setSearchOpen(false);
              }}>
              <div className={`map-search ${searchOpen ? "focused" : ""}`}>
                <Search size={18} />
                <input
                  ref={searchRef}
                  aria-label="Search the world"
                  enterKeyHint="search"
                  autoCorrect="off"
                  spellCheck={false}
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setSearchOpen(true);
                  }}
                  onFocus={() => setSearchOpen(true)}
                  onClick={() => setSearchOpen(true)}
                  maxLength={100}
                  placeholder={compactLayout ? "Search places & flights" : "Places, flights or coordinates"}
                  aria-description="Enter a name, airport code, callsign or decimal latitude and longitude."
                  aria-keyshortcuts="Control+k Meta+k ArrowDown ArrowUp Enter"
                />
                <kbd>⌘ K</kbd>
                {search && (
                  <button
                    className="icon-button"
                    aria-label="Clear search"
                    onClick={() => {
                      setSearch("");
                      setDrawer(null);
                      searchRef.current?.focus();
                    }}
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
              {searchOpen && (
                <div className="search-results">
                  {search.trim().length < 2 ? (
                    <>
                      <span className="micro-label">EXPLORE THE WORLD</span>
                      {[
                        ["New York", 40.7, -74],
                        ["London", 51.51, -0.12],
                        ["Tokyo", 35.68, 139.69],
                        ["Singapore", 1.35, 103.82],
                      ].map(([label, lat, lon]) => (
                        <button
                          key={String(label)}
                          onClick={() => {
                            void location(
                              Number(lat),
                              Number(lon),
                              String(label),
                            );
                          }}
                        >
                          <MapPin size={15} />
                          <span>{label}</span>
                          <ArrowUpRight size={13} />
                        </button>
                      ))}
                    </>
                  ) : (
                    <>
                      <span className="micro-label" role="status">
                        {!searchingPlaces ? "OBSERVATIONS & PLACES"
                          : references.loading && remotePlaces.loading ? "SEARCHING PLACES"
                          : references.loading ? "SEARCHING CATALOGUE" : "SEARCHING ONLINE"}
                      </span>
                      {searchMessage && <p role="status">{searchMessage}</p>}
                      {references.error && (
                        <div className="search-provider-error" role="status">
                          <span>{references.error}</span>
                          <button onClick={references.retry}>Retry catalogue</button>
                        </div>
                      )}
                      {remotePlaces.error && (
                        <div className="search-provider-error" role="status">
                          <span>{remotePlaces.error}</span>
                          <button onClick={remotePlaces.retry}>Retry place search</button>
                        </div>
                      )}
                      {searchMatches.map((o) => (
                        <button key={searchResultKey(o)} onClick={() => {
                          if (o.kind === "search") {
                            location(o.lat, o.lon, o.title);
                          } else select(o);
                        }}>
                          {o.kind === "search" ? <MapPin size={15} /> : <SignalIcon kind={o.kind} />}
                          <span>
                            {o.title}
                            <small>{placeDescription(o, searchMatches)}</small>
                          </span>
                          <ArrowUpRight size={13} />
                        </button>
                      ))}
                      {!searchingPlaces &&
                        !searchMessage &&
                        !references.error &&
                        !searchMatches.length &&
                        !remotePlaces.error && (
                          <p>
                            No results. Try a city, airport code, callsign or coordinates.
                          </p>
                        )}
                    </>
                  )}
                </div>
              )}
            </div>
            {mapMode === "flights" ? (
              compactLayout && enabled.flights ? (
                <LiveFlightPanel
                  feed={currentFlightFeed}
                  center={flightCenter}
                  paused={paused}
                  showCoverage={showFlightCoverage}
                  onCoverage={toggleFlightCoverage}
                  onRegion={showLiveFlights}
                  onRefresh={() => void refresh(false)}
                  collapsed={!compactFlightOpen}
                  onToggle={() => setCompactFlightOpen(open => !open)}
                  onScan={() => scanAircraftAt(position.lat, position.lon)}
                />
              ) : null
            ) : (
              <div
                className={`catalog-summary ${cameraFilter === "live" ? "live-catalog-summary" : ""}`}
                data-total-records={catalogMeta?.totalRecords || 0}
                data-continuous-cameras={liveCameras.length}
              >
                <span>
                  {cameraFilter === "live"
                    ? "PLAYBACK-VERIFIED WEBCAMS"
                    : "GLOBAL REFERENCE CATALOG"}
                </span>
                <strong>
                  {cameraFilter === "live"
                    ? n(liveCameras.length)
                    : catalogMeta
                      ? n(catalogMeta.totalRecords)
                      : "Loading…"}
                </strong>
                <small>
                  {cameraFilter === "live"
                    ? `decoded live streams · ${liveCameraCountries} countries`
                    : "real places & airfields · clustered by zoom"}
                </small>
                <em>
                  {cameraFilter === "live"
                    ? "Green rings · select a camera to watch"
                    : "Separate from live camera and flight feeds"}
                </em>
                {cameraFilter === "live" && (
                  <button onClick={showLiveCameras}>
                    <Radio size={11} /> Browse live cameras
                  </button>
                )}
              </div>
            )}
            <MotionReadout paused={paused} />
            {outsideView && mapReady && mapMode === "flights" && enabled.flights &&
              !selected && !drawer && !extension && !searchOpen && !measure && !loading &&
              !paused && online && !staleFlights && currentFlightFeed?.status === "live" && (
                <NearestFlight reports={currentFlightFeed.items} center={position} filter={flightFilter}
                  onPick={flight => {
                    if (!map.current?.isMoving()) select(flight, position.zoom > 10);
                  }} />
              )}
            <div className="map-heading">
              <span className="eyebrow">TURBOWORLD / GLOBAL</span>
              <h1>
                {mapMode === "flights"
                  ? "Flights, in motion"
                  : "The world, right now"}
                <span>.</span>
              </h1>
              <p>
                {mapMode === "flights"
                  ? "Actual ADS-B reports. Select a plane to follow."
                  : "Live cameras. Real signals. One world."}
              </p>
            </div>
            <div className="atlas-journeys">
              <button
                className={`flight-live-shortcut ${mapMode === "flights" ? "active" : ""}`}
                onClick={() => showLiveFlights()}
              >
                <Plane size={13} />
                <span>Live flights</span>
                <b>{feeds.flights?.items.length || "…"}</b>
              </button>
              <button className="world-live-shortcut" onClick={showLiveCameras}>
                <Radio size={13} />
                <span>Live webcams</span>
                <b>{liveCameras.length}</b>
              </button>
              <button
                onClick={() => {
                  if (!mayChangeSelection()) return;
                  setMapMode("world");
                  pendingFlightFocus.current = false;
                  setFollowId(null);
                  setSelected(null);
                  map.current?.reset();
                }}
              >
                <Globe2 size={13} />
                <span>World view</span>
              </button>
              <button
                onClick={() => {
                  const o = featuredStreams[0];
                  if (o) select(o);
                }}
              >
                <Radio size={13} />
                <span>Live TV</span>
                <span className="status-dot" />
              </button>
            </div>
            {followId && (
              <button
                className="following-chip"
                onClick={() => setFollowId(null)}
              >
                <Target size={12} />
                {followedReport ? "Following " : "Waiting · "}
                {followedReport?.title || (selected?.id === followId ? selected.title : followId)}
                <X size={12} />
              </button>
            )}
            <AtlasMapControls
              map={map} compact={compactLayout} full={fullscreen.active} measure={measure}
              onMeasure={toggleMeasure} onReset={resetView} onFullscreen={fullscreen.toggle}
              onWeather={() => {
                const center = map.current?.getView() || position;
                location(center.lat, center.lon);
              }}
              onFence={() => setExtension("fences")}
            />
            <div className="map-bottom-controls">
              <label
                className="rendering-control"
                title="Adaptive reduces map resolution on software renderers; controls stay sharp."
              >
                <select
                  aria-label="Map rendering quality"
                  value={performanceMode}
                  onChange={(e) =>
                    setPerformanceMode(e.target.value as typeof performanceMode)
                  }
                >
                  <option value="auto">Adaptive</option>
                  <option value="performance">Speed</option>
                  <option value="quality">Detail</option>
                </select>
              </label>
              {!routeView && <div className="view-switch">
                <button
                  className={!globe ? "active" : ""}
                  aria-pressed={!globe} title="Flat Atlas projection"
                  onClick={() => setGlobe(false)}
                >
                  <Layers3 size={13} />
                  2D MAP
                </button>
                <button
                  className={globe ? "active" : ""}
                  aria-pressed={globe} title="Globe projection in Atlas"
                  onClick={() => setGlobe(true)}
                >
                  <Globe2 size={14} />
                  3D GLOBE
                </button>
              </div>}
              <div className="basemap-control">
                <button
                  className="basemap-button"
                  aria-expanded={styleMenu} aria-controls="atlas-style-list"
                  onClick={() => setStyleMenu(!styleMenu)}
                >
                  <span className={`basemap-thumb ${basemap}`} />
                  {basemap === "dark"
                    ? "Dark atlas"
                    : basemap === "satellite"
                      ? "Satellite"
                      : "Light atlas"}
                  <ChevronDown size={12} />
                </button>
                {styleMenu && (
                  <div className="style-menu" id="atlas-style-list">
                    {["dark", "satellite", "light"].map((s) => (
                      <button
                        key={s}
                        onClick={() => {
                          setBasemap(s);
                          setStyleMenu(false);
                          setMapError("");
                        }}
                      >
                        {s === "dark"
                          ? "Dark atlas"
                          : s === "satellite"
                            ? "Satellite imagery"
                            : "Light atlas"}
                        {basemap === s && <Check size={14} />}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <button
                className="scan-button"
                onClick={() => scanAircraftAt(position.lat, position.lon)}
              >
                <Radio size={13} />
                Scan aircraft here
              </button>
            </div>
            {loading && (
              <div className="connection-status">
                <span className="spinner" />
                Connecting public observation feeds…
              </div>
            )}
            {graphicsLost ? (
              <div className="map-error map-lost" role="status">
                {graphicsLost}
                <button type="button" onClick={restartAtlas}>Retry map</button>
              </div>
            ) : mapError && (
              <div className="map-error" role="status">
                <CloudSun size={14} />
                {mapError}
                <button
                  onClick={() => setMapError("")}
                  aria-label="Dismiss map message"
                >
                  <X size={12} />
                </button>
              </div>
            )}
            {measure && (
              <div className="measure-guide">
                <Ruler size={14} />
                <output>{distanceKm === undefined ? "Choose two points" : distanceKm === null
                  ? "Choose the second point" : distanceKm < 1
                    ? `${Math.round(distanceKm * 1000).toLocaleString()} m · great circle`
                    : `${distanceKm.toLocaleString(undefined, { maximumFractionDigits: 1 })} km · great circle`}</output>
                <button onClick={() => setMeasure(false)}>Done</button>
              </div>
            )}
            {selected && detailItem &&
              (selected.review ? (
                <HistoryCard
                  review={selected.review}
                  onStep={inspectHistory}
                  onAircraft={currentAircraft ? () => select(currentAircraft) : undefined}
                  onClose={() => setSelected(null)}
                  onBack={() => setExtension("history")}
                />
              ) : ["news", "quotes"].includes(selected.kind) ? (
                <SourceDetailCard
                  item={selected}
                  notice={selectionNotice}
                  onClose={() => setSelected(null)}
                />
              ) : (
                <DetailCard
                  key={selected.id}
                  item={detailItem}
                  history={trackSamples}
                  onReview={inspectHistory}
                  routeLookup={routeLookup}
                  onRecenter={() => setFocusTarget({ item: selected, zoom: Math.max(8, position.zoom) })}
                  onFindAircraft={selected.kind === "flights" && online && !paused &&
                    !selectionAvailable && !routeView ? (report) => {
                      const area = { lat:Number(report.lat.toFixed(3)), lon:Number(report.lon.toFixed(3)),
                        name:`${report.title} report area` };
                      select(report);
                      setFlightCenter(area);
                      void refresh(false, area);
                    } : undefined}
                  viewingRoute={Boolean(routeView)}
                  onViewRoute={() => {
                    if (routeView) returnToAircraft(selected);
                    else if (routeLookup.route) {
                      pendingFlightFocus.current = false;
                      setMapMode("flights");
                      setFollowId(null);
                      setRoutePreview({ route: routeLookup.route, report: selected,
                        following: followId === selected.id,
                        zoom: map.current?.getView()?.zoom ?? position.zoom });
                    }
                  }}
                  compact={compactLayout}
                  onResizeSheet={() => { if (!routeView) setFocusTarget({item:selected}); }}
                  notice={selectionNotice}
                  flightHold={selected.kind === "flights" ? holdReason : undefined}
                  paused={paused}
                  weather={weather}
                  air={air}
                  items={observations}
                  watched={watchIds.includes(selected.id)}
                  following={followId === selected.id}
                  onWatch={() => toggleWatch(selected.id, detailItem)}
                  onFollow={() => {
                    returnToAircraft(selected);
                    setFollowId((id) =>
                      id === selected.id ? null : selected.id,
                    );
                  }}
                  onClose={() => {
                    if (routeView) map.current?.flyTo(selected.lon, selected.lat, routeView.zoom);
                    setSelected(null);
                  }}
                  onSelect={(o) => select(o)}
                  onScanFlights={
                    ["weather", "places", "airports", "countries"].includes(
                      selected.kind,
                    ) &&
                    Number.isFinite(selected.lat) &&
                    Number.isFinite(selected.lon)
                      ? () =>
                          scanAircraftAt(
                            selected.lat,
                            selected.lon,
                            selected.title,
                          )
                      : undefined
                  }
                  onOpen3D={
                    (selected.kind === "flights" ||
                      selected.kind === "cameras") &&
                    !cameraRecording &&
                    Number.isFinite(selected.lat) &&
                    Number.isFinite(selected.lon)
                      ? () => openGlobe(selected)
                      : undefined
                  }
                  cameraNavigation={
                    selected.kind === "cameras" ? (
                      <CameraNavigator
                        current={selected}
                        directory={cameras}
                        cameras={
                          rightTab === "cameras"
                            ? (filteredFeed as Camera[])
                            : cameraCandidates
                        }
                        disabled={cameraRecording}
                        onSelect={(camera) => select(camera, !camera.details?.site ||
                          camera.details.site !== selected.details?.site)}
                      />
                    ) : undefined
                  }
                  cameraRecording={cameraRecording}
                  onCameraRecordingChange={setCameraRecording}
                  onWall={addToWall}
                  onFence={() => quickZone(selected)}
                />
              ))}
            {assistant && (
              <section className="assistant-panel" aria-label="Local data assistant">
                <header>
                  <span>
                    <Sparkles size={16} />
                    Ask TurboWorld
                  </span>
                  <button
                    className="icon-button"
                    aria-label="Close data assistant"
                    onClick={dismissDrawer}
                  >
                    <X size={16} />
                  </button>
                </header>
                <div className="assistant-content" aria-live="polite">
                  <div className="assistant-intro">
                    <span className="assistant-spark">
                      <Sparkles size={21} />
                    </span>
                    <h3>A little more perspective.</h3>
                    <p>
                      Find patterns and observations in your connected data.
                    </p>
                  </div>
                  {!answer ? (
                    <div className="suggestions">
                      {[
                        "Strongest earthquake",
                        "How many aircraft?",
                        "Find airports",
                      ].map((q) => (
                        <button key={q} onClick={() => ask(undefined, q)}>
                          {q}
                          <ArrowUpRight size={12} />
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="assistant-answer">
                      <p>{answer.text}</p>
                      {answer.items?.slice(0, 5).map((o) => (
                        <button key={o.id} onClick={() => select(o)}>
                          <SignalIcon kind={o.kind} size={13} />
                          {o.title}
                          <ArrowUpRight size={12} />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <form onSubmit={ask}>
                  <input
                    aria-label="Ask about your observations"
                    value={question}
                    onChange={(e) => setQuestion(e.target.value)}
                    placeholder="Ask about the data…"
                  />
                  <button aria-label="Send question" type="submit">
                    <Send size={16} />
                  </button>
                </form>
                <small className="assistant-disclosure">
                  Searches observations in this browser
                </small>
              </section>
            )}
            <button
              className="mobile-layer-toggle"
              aria-description={`${activeCount} active layers`} aria-expanded={showMobileLayers}
              onClick={() => setDrawer("layers")}
            >
              <Layers3 size={16} />
              Layers <span aria-hidden="true">{activeCount}</span>
            </button>
            <button
              className="mobile-pulse-toggle"
              aria-expanded={showMobilePulse}
              onClick={() => setDrawer("pulse")}
            >
              <Activity size={16} />
              Activity
            </button>
          </div>
          <AnalystDesk
            air={air}
            weather={weather}
            place={target?.title}
            paused={paused}
            items={observations}
            watchlist={watchlist}
            feeds={feeds}
            onSelect={(o) => select(o)}
            onOpen={setExtension}
            onNotify={notify}
          />
        </main>
        <aside
          ref={pulseRef}
          id="activity-sidebar"
          hidden={hideList}
          data-flights={rightTab === "flights" || undefined}
          onKeyDown={event => resultNavigation(event, ".explorer-search input", ".activity-list > button.activity-item")}
          className={`pulse-sidebar ${showMobilePulse ? "mobile-open" : ""}`}
          aria-label="World pulse"
        >
          <div className="pulse-title">
            <h2>
              {activityKeys.length > 0 && (
                <span className={`status-dot ${paused || failedSources.length || sourcePending ? "warning" : ""}`} />
              )}
              {rightTab === "flights"
                ? "Live flights"
                : rightTab === "cameras"
                  ? "Cameras"
                  : rightTab === "news"
                    ? "World news"
                    : rightTab === "markets"
                      ? "Markets"
                      : "World events"}
            </h2>
            <button
              className="icon-button"
              aria-label="Refresh live feeds"
              title="Refresh live feeds"
              disabled={refreshing}
              onClick={() => void refresh()}
            >
              <RefreshCw size={15} className={refreshing ? "spinning" : ""} />
            </button>
            {canHideFlightList && (
              <button className="icon-button hide-flight-list" aria-label="Hide flight list"
                aria-expanded={!hideList} aria-controls="activity-sidebar"
                title="Hide flight list" onClick={() => toggleFlightList(true)}>
                <PanelRightClose size={19} />
              </button>
            )}
            <button
              className="icon-button sidebar-close"
              aria-label="Close world pulse"
              onClick={dismissDrawer}
            >
              <X size={16} />
            </button>
          </div>
          {!compactLayout && rightTab === "flights" && (
            <LiveFlightPanel
              feed={currentFlightFeed}
              center={flightCenter}
              paused={paused}
              showCoverage={showFlightCoverage}
              onCoverage={() => {
                setMapMode("flights");
                toggleFlightCoverage();
              }}
              onRegion={showLiveFlights}
              onRefresh={() => void refresh(false)}
            />
          )}
          <p className="pulse-subtitle">A wider lens on a changing world.</p>
          <div className="pulse-stats">
            <button onClick={() => showLiveFlights()}>
              <Plane size={15} />
              <strong>{n(feeds.flights?.items.length || 0)}</strong>
              <small>AIRCRAFT IN AREA</small>
            </button>
            <button onClick={showLiveCameras}>
              <CameraIcon size={15} />
              <strong>{n(liveCameras.length)}</strong>
              <small>LIVE CAMERA SOURCES</small>
            </button>
          </div>
          <div className="activity-tabs">
            {[
              ["events", "Events"],
              ["cameras", "Cameras"],
              ["flights", "Aircraft"],
              ["news", "News"],
              ["markets", "Markets"],
            ].map(([id, label]) => (
              <button
                key={id}
                className={rightTab === id ? "selected" : ""}
                onClick={() => {
                  setRightTab(id);
                  if (id === "flights") {
                    setMapMode("flights");
                    setEnabled((value) => ({ ...value, flights: true }));
                  }
                  if (id === "cameras") {
                    setMapMode("world");
                    pendingFlightFocus.current = false;
                    setFollowId(null);
                    setEnabled((value) => ({ ...value, cameras: true }));
                  }
                }}
              >
                {label}
              </button>
            ))}
          </div>
          {rightTab === "cameras" && (
            <div className="camera-feed-controls">
              {coverageNotice}
              <div
                className="camera-feed-types"
                role="group"
                aria-label="Camera feed types"
              >
                {cameraFilters.map(({ id, tab, full }) => (
                  <button
                    key={id}
                    title={full}
                    className={cameraFilter === id ? "selected" : ""}
                    aria-pressed={cameraFilter === id}
                    onClick={() => {
                      setCameraFilter(id);
                      setEnabled((v) => ({ ...v, cameras: true }));
                    }}
                  >
                    {id === "live" && <span className="status-dot" />}
                    {tab}
                  </button>
                ))}
              </div>
              <p>{cameraFilters.find(({ id }) => id === cameraFilter)?.note}</p>
            </div>
          )}
          {(rightTab !== "flights" || compactLayout) && <div className="feed-heading">
            <span>
              {rightTab === "cameras"
                ? cameraRegion !== "all"
                  ? cameraRegion.replaceAll("-", " ").toUpperCase() + " · CAMERAS"
                  : cameraFilter === "live" ? "WORLDWIDE · SELECT TO WATCH LIVE" : "CAMERA SOURCES"
                : rightTab === "markets"
                  ? "COINBASE · LATEST ACTUAL TRADES"
                  : rightTab === "news"
                    ? "BBC WORLD · NOT GEOLOCATED"
                    : rightTab === "flights"
                      ? "ADS-B · 250 NM COVERAGE"
                      : "LATEST OBSERVATIONS"}
            </span>
            <span>{filteredFeed.length.toLocaleString()}</span>
          </div>}
          {failedSources.length > 0 && (
            <div className="source-state-banner" role="status">
              {rightTab === "cameras" ? (
                <details>
                  <summary>
                    {failedSources.map(key => {
                      const feed = feeds[key];
                      const name = key === "cameraLondon" ? "London" : "California";
                      const state = !feed.items.length ? "unavailable" : feed.stale ? "last known" : "partial";
                      return <span key={key}>{name} · {state}</span>;
                    })}
                  </summary>
                  {failureDetails}
                </details>
              ) : failureDetails}
              <button disabled={refreshing} onClick={retryActivity}>
                {failedSources.length > 1 ? "Retry sources" : "Retry source"}
              </button>
            </div>
          )}
          <ExplorerControls
            mode={rightTab}
            searchRef={feedSearchRef}
            query={explorerQuery}
            onQuery={(value) =>
              setExplorerQueries((previous) => ({
                ...previous,
                [rightTab]: value,
              }))
            }
            sort={explorerSort}
            onSort={(value) =>
              setExplorerSorts((previous) => ({
                ...previous,
                [rightTab]: value,
              }))
            }
            flightFilter={flightFilter}
            onFlightFilter={setFlightFilter}
            onlyFresh={rightTab === "flights" && freshOnly}
            onFresh={setFreshOnly}
            onlySaved={savedOnly}
            onSaved={setSavedOnly}
            shown={feedList.length}
            matched={filteredFeed.length}
            total={feedPool.length}
            onClear={clearExplorer}
          />
          <div className="activity-list">
            {sourcePending ? (
              <div className="activity-loading">
                <span className="spinner" />
                {rightTab === "flights"
                  ? "Connecting to the selected flight region…"
                  : "Connecting to this source…"}
              </div>
            ) : !feedList.length ? (
              <div className="empty-state explorer-empty">
                <Radio size={25} />
                <p>
                  {hiddenAircraft
                    ? "The aircraft filter hides matching reports."
                    : feedPool.length
                    ? "No observations match these filters."
                    : failedSources.length
                      ? "Waiting for this source to recover."
                      : rightTab === "cameras"
                        ? "No camera sources match these filters."
                        : "No observations are available in this area yet."}
                </p>
                {hiddenAircraft ? (
                  <button type="button" onClick={() => setFlightFilter("all")}>
                    {explorerQuery.trim() || savedOnly || freshOnly ? "Show matching aircraft" : "Show all aircraft"}
                  </button>
                ) : feedPool.length > 0 && (
                  <button onClick={clearExplorer}>Clear filters</button>
                )}
                {broadenCameraSearch ? (
                  <button type="button" onClick={() => {
                    setCameraRegion("all");
                    setCameraFilter("all");
                    feedSearchRef.current?.focus({ preventScroll: true });
                  }}>
                    Search all cameras
                  </button>
                ) : rightTab === "cameras" && (
                  <button onClick={() => {
                    if (!mayChangeSelection()) return;
                    clearExplorer();
                    showLiveCameras();
                  }}>
                    Show worldwide live cameras
                  </button>
                )}
                {!feedPool.length && !failedSources.length && activityKeys.length > 0 && (
                  <button disabled={refreshing} onClick={retryActivity}>{paused ? "Load reports" : "Try again"}</button>
                )}
              </div>
            ) : (
              feedList.map((o) => (
                o.kind === "flights" ? (
                  <button
                    key={o.id}
                    className="activity-item flight-row"
                    aria-pressed={selected?.id === o.id}
                    onClick={() => select(o)}
                  >
                    <FlightRow item={o} paused={paused || staleFlights} />
                  </button>
                ) : (
                <button
                  key={o.id}
                  className="activity-item"
                  onClick={() => {
                    select(o);
                  }}
                >
                  <span
                    className={`activity-symbol ${o.kind}`}
                    style={{ color: colorByKind[o.kind] || "#8bb5c2" }}
                  >
                    {/* Don't fetch an operator's full-resolution frame for a list icon. */}
                    {o.kind === "cameras" && o.details?.mediaType === "snapshot" ? (
                      <ImageIcon size={17} aria-hidden="true" />
                    ) : o.kind === "cameras" && o.details?.mediaType === "clip" ? (
                      <Play size={17} aria-hidden="true" />
                    ) : o.kind === "earthquakes" ? (
                      <strong>{Number(o.details?.magnitude).toFixed(1)}</strong>
                    ) : (
                      <SignalIcon kind={o.kind} size={16} />
                    )}
                  </span>
                  <div className="activity-text">
                    <div>
                      <span>
                        {o.kind === "earthquakes"
                          ? "EARTHQUAKE"
                          : o.kind === "news"
                            ? "WORLD NEWS"
                            : o.kind === "cameras"
                              ? cameraSourceLabel(o)
                              : o.kind === "quotes"
                                ? "CRYPTO QUOTE"
                                : String(
                                    o.details?.categoryTitle ||
                                      "NATURAL EVENT",
                                  ).toUpperCase()}
                      </span>
                      <time>
                        {o.kind === "cameras"
                          ? isContinuousWebcam(o)
                            ? "OPEN TO WATCH"
                            : o.details?.mediaType === "external" ? "LINK" : "OPERATOR FEED"
                          : elapsed(o.time)}
                      </time>
                    </div>
                    <h3>
                      {o.kind === "earthquakes"
                        ? String(o.details?.place || o.title)
                        : o.title}
                    </h3>
                    <p>
                      {o.kind === "earthquakes"
                        ? Number.isFinite(o.details?.depth) ? `Depth ${Number(o.details?.depth).toFixed(1)} km · USGS` : "Depth unreported · USGS"
                        : o.description}
                    </p>
                    <span className="activity-source">
                      {o.source}
                      <ArrowUpRight size={10} />
                    </span>
                  </div>
                </button>
                )
              ))
            )}
            {filteredFeed.length > explorerLimit && (
              <button
                className="activity-load-more"
                onClick={() => setExplorerLimit((value) => value + 50)}
              >
                Show 50 more ({Math.min(explorerLimit, filteredFeed.length)} of{" "}
                {filteredFeed.length})
              </button>
            )}
          </div>
          <div className="pulse-footer">
            <ShieldCheck size={13} />
            <span>Open sources. Clear provenance.</span>
            <button
              aria-label="View source details"
              onClick={() => setExtension("sources")}
            >
              <ArrowUpRight size={12} />
            </button>
          </div>
        </aside>
      </div>
      <footer className="system-bar">
        <span className="coordinate-readout" aria-label="Map centre">
              <Crosshair size={11} /> {Math.abs(position.lat).toFixed(3)}°{" "}
              {position.lat >= 0 ? "N" : "S"} <span>/</span>{" "}
              {Math.abs(position.lon).toFixed(3)}°{" "}
              {position.lon >= 0 ? "E" : "W"}{" "}
              <span>· Z {position.zoom.toFixed(1)}</span>
        </span>
        {(paused || loading || downCount > 0) && (
          <span>
            <i className="status-dot warning" />
            {paused ? "AUTO REFRESH PAUSED" : loading ? "CONNECTING" : connectionIssues.toUpperCase()}
          </span>
        )}
        <span className="system-right">
          <span>{fences.length} GEOFENCES</span>
          <span>{watchIds.length} FOLLOWING</span>
          <button onClick={() => setExtension("sources")}>
            DATA ATTRIBUTION
            <ArrowUpRight size={10} />
          </button>
        </span>
      </footer>
      {!extension && notice}
      {alertOpen && (
        <AlertPanel
          alerts={alerts}
          onClose={() => setAlertOpen(false)}
          onSelect={alert => {
            const current = observations.find(o => o.id === alert.itemId);
            if (current) select(current);
            else map.current?.flyTo(alert.lon, alert.lat, 7);
            setAlertOpen(false);
          }}
          onManage={() => { setAlertOpen(false); setExtension("fences"); }}
          onChange={setAlerts}
        />
      )}
      {extension && !Extensions && <OpeningTools {...openingTools} onDismiss={() => setExtension(null)} />}
      {extension && Extensions && (
          <Extensions
            mode={extension}
            notice={notice}
            cameraRecording={cameraRecording}
            feeds={feeds} paused={paused} refreshing={refreshing} onCheck={() => void refresh()}
            items={observations}
            cameras={wallSources}
            onCameraWallChange={setCameraWallOpen}
            coverageNotice={coverageNotice}
            loadingCoverage={loadingCoverage}
            saved={watchlist}
            history={observedHistory}
            onInspectHistory={review => inspectHistory(review, review.reports[review.index].kind === "iss" ? 4 : 9)}
            onClearHistory={() => {
              clearHistory();
              if (selected?.review) setSelected(null);
            }}
            onRestored={() => {
              restored.current = true;
              cancelHistorySave();
              window.location.reload();
            }}
            onDeleteCamera={(id, cameras, wallIds) => {
              if (selected?.id === id && cameraRecording) throw new Error("Stop recording this camera before deleting it.");
              const records = {...watchRecords};
              delete records[id];
              const ids = watchIds.filter(value => value !== id);
              writeWatchlist(ids,records,{cameras,wallIds});
              setCameraExtras(cameras);
              setWatchIds(ids);
              setWatchRecords(records);
              if (selected?.id === id) setSelected(null);
            }}
            fences={fences}
            onFencesChange={changeZones}
            watchIds={watchIds}
            onToggleWatch={toggleWatch}
            onSelect={(o) => {
              select(o);
              setExtension(null);
            }}
            onClose={() => setExtension(null)}
            onNotify={notify}
            imported={imported}
            onRemoveImport={id => {
              const next = id ? imported.filter(item => item.id !== id) : [];
              writeImports(localStorage, imported, next);
              setImported(next);
              if (selected?.details?.imported && (!id || selected.id === id)) setSelected(null);
              notify(id ? "Imported point removed" : "Imported points cleared");
            }}
            onImport={(items) => {
              const unique = new Map(imported.map(item => [item.id, item]));
              for (const item of items) if (!unique.has(item.id)) unique.set(item.id, asImportedPoint(item));
              const next = [...unique.values()];
              if (next.length > 5000) throw new Error("Your workspace supports up to 5,000 imported points.");
              writeImports(localStorage, imported, next);
              setImported(next);
              if (next.length) setEnabled(v => ({ ...v, custom:true }));
              const added = next.length - imported.length;
              const duplicates = items.length - added;
              notify(!items.length ? "No points in this file." : [
                `${added.toLocaleString()} new ${added === 1 ? "point" : "points"} imported`,
                duplicates ? `${duplicates.toLocaleString()} already present` : "",
              ].filter(Boolean).join(" · "));
            }}
          />
      )}
    </div>
    </RegionalMedia.Provider>
    </WorkspaceBoundary>
  );
}
