import { newestSelection } from "./feed-state.js";
import { cameraMarkers, viewsAtSite } from "./cameraSites.js";
import CameraSitePicker from "./CameraSitePicker";
import FindAircraft from "./FindAircraft";
import { useVisibleTime } from "./useVisibleTime";
import { resultNavigation } from "./resultNavigation";
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  ArrowDown,
  ArrowLeft,
  ArrowUpRight,
  ArrowUp,
  Bookmark,
  Camera,
  Circle,
  Square,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clapperboard,
  CloudLightning,
  Crosshair,
  Download,
  ExternalLink,
  Film,
  Globe2,
  Layers3,
  Minus,
  Pause,
  Plane,
  Play,
  Plus,
  Radar,
  Route,
  Satellite,
  Server,
  Share2,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import type { Camera as CameraSource, FeedResult, Observation } from "./types";
import type { FlightArea } from "./LiveFlightPanel";
import type {
  GlobeQuality,
  GlobeView,
  ImmersiveGlobeHandle,
} from "./ImmersiveGlobe";
import SatelliteTimeline from "./SatelliteTimeline";
import ImmersiveTraffic from "./ImmersiveTraffic";
import ImmersiveFlightPanel from "./ImmersiveFlightPanel";
import FlightSourceStatus from "./FlightSourceStatus";
import ImmersiveCameraPanel from "./ImmersiveCameraPanel";
import ImmersiveSourceHealth from "./ImmersiveSourceHealth";
import ImmersiveLocalWeather from "./ImmersiveLocalWeather";
import ImmersiveRadar from "./ImmersiveRadar";
import { radarFrameTime, radarScanLabel } from "./radarFrames.js";
import { useRadarFrames } from "./useRadarFrames";
import { atlasUnderGlobe, type AtlasView } from "./mapViewHandoff.js";
import ImmersiveEarthquakePanel from "./ImmersiveEarthquakePanel";
import ImmersiveFlightDetails from "./ImmersiveFlightDetails";
import FlightGlyph from "./FlightGlyph";
import { routeNearReport, type FlightRoute } from "./flightRoutes.js";
import { flightReadings, flightTracking } from "./flightReadings.js";
import { formatReportAge } from "./flightSourceState.js";
import { supportsEstimate } from "./motion.js";
import { useReducedMotion } from "./useReducedMotion";
import SatellitePanel from "./SatellitePanel";
import { useSatelliteTracking } from "./useSatelliteTracking";
import GlobeLoader from "./GlobeLoader";
import type { StormSnapshot } from "./storms";
import { useReport } from "./useReport";
import { SpaceWeatherPanel } from "./EnvironmentPanels";
import { createId } from "./id";
import { validSatelliteDate } from "./satelliteImagery";
import {
  defaultSceneDuration,
  directorSceneLimit,
  normalizeDirectorScenes,
  serializeDirectorScenes,
  type DirectorScene,
} from "./directorScenes.js";
import { useGlobeRecording } from "./useGlobeRecording";
import { validGlobeView } from "./globeVisibility.js";
import DirectorDurationInput from "./DirectorDurationInput";
import { observedFlightSegments } from "./observedFlightTrail.js";
import { sharedCameraUrl, sharedGlobeViewUrl } from "./sharedGlobeView.js";
import { cameraTrafficSource, isContinuousWebcam, matchesCameraFilter, type CameraLayer } from "./cameras";
import { useOptionalModule } from "./WorkspaceLoader";
import type { BasemapStatus, PolarReference } from "./globeBasemap";
import { cameraViewHeight } from "./polarCoverage.js";
import type { ArchiveStatus } from "./globeArchive";
import {
  automaticScanIntervalMs,
  suggestAutomaticScan,
} from "./automaticFlightScan.js";
import "./immersive-workspace.css";
import "./immersive-local-weather.css";

import PlayerLoader from "./PlayerLoader";
const loadCameraDirectory = () => import("./featuredCameras");

type Panel =
  | "flights"
  | "imagery"
  | "weather"
  | "space"
  | "director"
  | "cameras"
  | "sources";
const worldView = {
  lon: -28,
  lat: 25,
  height: 21000000,
  heading: 0,
  pitch: -90,
};
const regionalHeight = 1050000;
const compactFlightWidth = 900;
const compactCamera = "(max-width: 1080px), (max-height: 500px)";

function cameraView(item: CameraSource) {
  return { lon: item.lon, lat: item.lat, height: cameraViewHeight(item.lat), heading: 0, pitch: -90 };
}

function savedShots(): DirectorScene[] {
  try {
    return normalizeDirectorScenes(
      JSON.parse(localStorage.getItem("turboworld.director") || "[]"),
      validSatelliteDate,
    );
  } catch {
    return [];
  }
}
function downloadShots(shots: DirectorScene[]) {
  const url = URL.createObjectURL(
    new Blob([serializeDirectorScenes(shots)], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = "turboworld-scenes.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function telemetry(value: unknown, unit: string) {
  return typeof value === "number" && Number.isFinite(value)
    ? `${Math.round(value).toLocaleString()} ${unit}`
    : "Unreported";
}
export default function ImmersiveWorkspace({
  flights,
  flightHistory,
  onSelectedFlight,
  station,
  onStationLayerChange,
  onRefreshStation,
  cameras: regionalCameras,
  coverageNotice,
  loadingCoverage,
  waitingForSharedIndex,
  cameraCatalogs,
  onLoadCameraCatalogs,
  onCameraLayerChange,
  sharedView,
  sharedCameraId,
  entryItem,
  watchIds,
  savedFlightRecords,
  onToggleSaved,
  feed,
  area,
  paused,
  onPaused,
  refreshing,
  radarEnabled,
  onRadarEnabled,
  onRefresh,
  onRegion,
  onExit,
}: {
  flights: Observation[];
  flightHistory: Observation[];
  onSelectedFlight: (id?: string, following?: boolean) => void;
  station?: FeedResult;
  onStationLayerChange: (active: boolean) => void;
  onRefreshStation: () => Promise<unknown>;
  cameras: CameraSource[];
  coverageNotice: React.ReactNode;
  loadingCoverage: boolean;
  waitingForSharedIndex: boolean;
  cameraCatalogs: (FeedResult | undefined)[];
  onLoadCameraCatalogs: (layer?: CameraLayer) => Promise<unknown>;
  onCameraLayerChange: (layer: CameraLayer) => void;
  sharedView?: GlobeView;
  sharedCameraId?: string;
  entryItem?: Observation;
  watchIds: readonly string[];
  savedFlightRecords: Observation[];
  onToggleSaved: (flight: Observation) => void;
  feed?: FeedResult;
  area: FlightArea;
  paused: boolean;
  onPaused: (paused: boolean) => void;
  refreshing: boolean;
  radarEnabled: boolean;
  onRadarEnabled: (enabled: boolean) => void;
  onRefresh: () => void;
  onRegion: (area: FlightArea) => void;
  onExit: (item?: Observation, view?: AtlasView) => void;
}) {
  const globe = useRef<ImmersiveGlobeHandle>(null);
  const globeCredits = useRef<HTMLDivElement>(null);
  const toolButtons = useRef<Partial<Record<Panel, HTMLButtonElement>>>({});
  const mapDivider = useRef<HTMLInputElement>(null);
  const shareButton = useRef<HTMLButtonElement>(null);
  const shareClose = useRef<HTMLButtonElement>(null);
  const cameraClose = useRef<HTMLButtonElement>(null);
  const quakeClose = useRef<HTMLButtonElement>(null);
  const flightClose = useRef<HTMLButtonElement>(null);
  const hudRef = useRef<HTMLElement>(null);
  const routeWasOpen = useRef(false);
  const trafficButton = useRef<HTMLButtonElement>(null);
  const viewBeforeSelection = useRef<GlobeView | undefined>(undefined);
  const [panel, setPanel] = useState<Panel>("flights");
  const [panelOpen, setPanelOpen] = useState(
    () => !window.matchMedia("(max-width: 700px), (max-height: 500px)").matches,
  );
  const [trafficOpen, setTrafficOpen] = useState(false);
  const [ready, setReady] = useState(false);
  const [quality, setQuality] = useState<GlobeQuality>(() => {
    try {
      const saved = JSON.parse(
        localStorage.getItem("turboworld.renderQuality") || '"auto"',
      );
      return ["4k", "native", "speed", "auto"].includes(saved) ? saved : "auto";
    } catch {
      return "auto";
    }
  });
  const [globeError, setGlobeError] = useState("");
  const [cameraRetrySlot, setCameraRetrySlot] = useState<HTMLDivElement | null>(null);
  const recoveryView = useRef<GlobeView | undefined>(undefined);
  const [basemapStatus, setBasemapStatus] = useState<BasemapStatus>("loading");
  const [polarView, setPolarView] = useState<PolarReference>("");
  const [selectedId, setSelectedId] = useState<string>();
  // A new target means an explicit selection. Incoming reports must not
  // keep moving the camera after the user starts exploring in Free view.
  const [freeTarget, setFreeTarget] = useState<{ id: string; lat: number; lon: number }>();
  const [showTrack, setShowTrack] = useState(true);
  const [compactHud, setCompactHud] = useState(false);
  const [selectedSnapshot, setSelectedSnapshot] = useState<Observation>();
  const [mode, setMode] = useState<"orbit" | "follow" | "cockpit">("orbit");
  useLayoutEffect(() => {
    onSelectedFlight(selectedId, mode === "follow" || mode === "cockpit");
    return () => onSelectedFlight(undefined);
  }, [selectedId, mode, onSelectedFlight]);
  const [routePreview, setRoutePreview] = useState<{
    id: string; route: FlightRoute; mode: typeof mode; view?: GlobeView; panelOpen: boolean;
  }>();
  const [showCoverage, setShowCoverage] = useState(false);
  const [autoScan, setAutoScan] = useState(() => {
    try {
      return localStorage.getItem("turboworld.globeAutoScan") === "true";
    } catch {
      return false;
    }
  });
  const lastAutoScan = useRef(0);
  const queuedScan = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const [shareLink, setShareLink] = useState("");
  const [shareKind, setShareKind] = useState<"view" | "camera">("view");
  const [linkCopied, setLinkCopied] = useState(false);
  const [scanError, setScanError] = useState("");
  const [date, setDate] = useState<string>();
  const [compareDate, setCompareDate] = useState(() =>
    new Date(Date.now() - 9 * 86400000).toISOString().slice(0, 10),
  );
  const [comparison, setComparison] = useState(false);
  const [archive, setArchive] = useState<ArchiveStatus>({});
  const archiveDays = date ? (comparison && compareDate !== date ? [date, compareDate] : [date]) : [];
  const missingDays = archiveDays.filter(day => archive[day] === "unavailable" || archive[day] === "partial");
  const archiveWarning = missingDays.length
    ? archiveDays.every(day => archive[day] === "unavailable") ? "No NASA tiles" : "Archive gaps"
    : undefined;
  const [split, setSplit] = useState(0.5);
  const [stormMode, setStormMode] = useState<"active" | "archive">("active");
  const [weatherVisible, setWeatherVisible] = useState(false);
  const [weatherVisited, setWeatherVisited] = useState(false);
  const [spaceVisited, setSpaceVisited] = useState(false);
  const satellite = useSatelliteTracking(spaceVisited, paused, station, onRefreshStation);
  useEffect(() => {
    onStationLayerChange(spaceVisited && satellite.enabled);
    return () => onStationLayerChange(false);
  }, [spaceVisited, satellite.enabled, onStationLayerChange]);
  const [radarTime, setRadarTime] = useState<number>();
  const [radarOpacity, setRadarOpacity] = useState(0.62);
  const [radarAttempt, setRadarAttempt] = useState(0);
  const [radarTileError, setRadarTileError] = useState(false);
  const radar = useRadarFrames(radarEnabled && !date, radarAttempt, paused);
  const radarFrame =
    radar.frames.find((frame) => frame.time === radarTime) || radar.frames.at(-1);
  const visibleRadar = radarEnabled && !date ? radarFrame : undefined;
  const [weatherTab, setWeatherTab] = useState<"conditions" | "earthquakes">(
    "conditions",
  );
  const [earthquakesVisited, setEarthquakesVisited] = useState(false);
  const [visibleQuakes, setVisibleQuakes] = useState<Observation[]>([]);
  const [flightMapIds, setFlightMapIds] = useState<ReadonlySet<string>>();
  const [selectedQuake, setSelectedQuake] = useState<Observation>();
  const quakeMode = panel === "weather" && weatherTab === "earthquakes";
  const { data: storms, loading: stormLoading, error: stormError, retryAt: stormRetryAt, refresh: retryStorms } =
    useReport<StormSnapshot>(weatherVisited ? `/api/storms?mode=${stormMode}` : undefined,
      { paused, interval: stormMode === "archive" ? 3_600_000 : 300_000 });
  const spaceWeather = useReport(
    panel === "space" && panelOpen ? "/api/feed?kind=spaceWeather" : undefined, { paused },
  );
  const [camera, setCamera] = useState<CameraSource>();
  const [cameraRecording, setCameraRecording] = useState(false);
  const [cameraPanelVisited, setCameraPanelVisited] = useState(false);
  const directory = useOptionalModule(loadCameraDirectory,
    cameraPanelVisited || !!sharedCameraId || entryItem?.kind === "cameras", "directory");
  const cameras = useMemo(() => directory.module?.cameraDirectory(regionalCameras) ?? regionalCameras,
    [directory.module, regionalCameras]);
  const siteViews = useMemo(() => viewsAtSite(cameras, camera), [cameras, camera]);
  const [sharedCameraMissing, setSharedCameraMissing] = useState(false);
  const handledCameraLink = useRef(false);
  const sharedCoverageNotified = useRef(false);
  const requestedCameraLinkCatalogs = useRef(false);
  const openedEntryItem = useRef(false);
  const [cameraCatalogLoading, setCameraCatalogLoading] = useState(false);
  const [cameraLayer, setCameraLayer] = useState<CameraLayer>("local");
  const [visibleCameras, setVisibleCameras] = useState<CameraSource[]>([]);
  const sharedTraffic = cameraTrafficSource(sharedCameraId);
  const linkedCatalog = sharedTraffic === "cameraLondon" ? cameraCatalogs[0] : cameraCatalogs[1];
  // Keep the operator directory current while its markers are on the map,
  // even if the drawer is folded. Other 3D scenes need no traffic listings.
  const watchCatalogs = panel === "cameras" ? (cameraTrafficSource(camera?.id) ?? cameraLayer)
    : panel === "sources" && panelOpen && cameraCatalogs.some(Boolean) ? "both" : "off";
  useLayoutEffect(() => {
    onCameraLayerChange(watchCatalogs);
    return () => onCameraLayerChange("off");
  }, [watchCatalogs, onCameraLayerChange]);
  const cameraIndex = camera
    ? visibleCameras.findIndex((item) => item.id === camera.id)
    : -1;
  const pendingSharedCamera = useMemo(
    () =>
      sharedCameraId
        ? cameras.find(
            (item) => item.id === sharedCameraId && matchesCameraFilter(item, "all"),
          )
        : undefined,
    [cameras, sharedCameraId],
  );
  const [shots, setShots] = useState<DirectorScene[]>(savedShots);
  const lastSavedShots = useRef(shots);
  const [incoming, setIncoming] = useState<DirectorScene[]>();
  const latestImport = useRef(0);
  const clip = useGlobeRecording(globe, [
    date ? archiveWarning ?? "NASA GIBS" : basemapStatus === "ready" ? "Esri World Imagery" : "Esri / Natural Earth",
    polarView && polarView + " beyond 85°",
    visibleRadar && "RainViewer", weatherVisible && "NOAA", quakeMode && "USGS",
    panel === "cameras" || quakeMode ? undefined : "ADS-B · adsb.fi / adsb.lol",
  ].filter(Boolean).join(" · "));
  const recordingGlobe = clip.state !== "idle";
  const [shotName, setShotName] = useState("");
  const [playing, setPlaying] = useState(false);
  const [shotIndex, setShotIndex] = useState(0);
  const [message, setMessage] = useState("");
  const upload = useRef<HTMLInputElement>(null);
  const isCameraOpen = Boolean(camera);
  const isShareOpen = Boolean(shareLink);
  const isQuakeOpen = Boolean(selectedQuake);
  const showFooterFlightStatus =
    panel === "flights" && !panelOpen && !playing && mode !== "cockpit";
  const selectedReport = selectedId ? flights.find(flight => flight.id === selectedId) : undefined;
  const selected: Observation | undefined = selectedSnapshot && selectedSnapshot.id === selectedId
    ? newestSelection(selectedSnapshot, selectedReport)
    : selectedReport;
  const routeView = useMemo(() => routePreview && selected && selected.id === routePreview.id &&
    mode === "orbit" && !playing && !camera && !quakeMode && routeNearReport(routePreview.route, selected)
      ? routePreview : undefined, [selected, mode, routePreview, playing, camera, quakeMode]);
  useEffect(() => {
    if (routePreview && !routeView) setRoutePreview(undefined);
  }, [routePreview, routeView]);
  // Route view replaces the Route button with the Aircraft button. Move
  // keyboard focus with it, and back to the details summary on return.
  useLayoutEffect(() => {
    const wasOpen = routeWasOpen.current;
    routeWasOpen.current = Boolean(routeView);
    const activeElement = document.activeElement;
    if (routeView && !wasOpen) {
      hudRef.current
        ?.querySelector<HTMLElement>(".route-action")
        ?.focus({ preventScroll: true });
    } else if (
      !routeView &&
      wasOpen &&
      (!activeElement ||
        activeElement === document.body ||
        hudRef.current?.contains(activeElement))
    ) {
      hudRef.current
        ?.querySelector<HTMLElement>(".cinema-flight-details > summary")
        ?.focus({ preventScroll: true });
    }
  }, [routeView]);
  const selectedTrack = useMemo(
    () =>
      selectedId
        ? flightHistory.filter(
            (item) => item.kind === "flights" && item.id === selectedId,
          )
        : [],
    [flightHistory, selectedId],
  );
  const hasTrack = useMemo(
    () =>
      Boolean(
        selectedId && observedFlightSegments(selectedTrack, selectedId).length,
      ),
    [selectedId, selectedTrack],
  );
  const mappedCameras = useMemo(() => {
    if (panel !== "cameras") return [];
    const list = camera && !visibleCameras.some(item => item.id === camera.id)
      ? [...visibleCameras, camera] : visibleCameras;
    return cameraMarkers(list, camera?.id);
  }, [panel, visibleCameras, camera]);
  const globeItems = useMemo(() => {
    if (quakeMode) return visibleQuakes;
    if (panel === "cameras") return mappedCameras;
    const mapped = flightMapIds
      ? flights.filter((item) => flightMapIds.has(item.id))
      : flights;
    if (selected && selected !== selectedReport)
      return [...mapped.filter(flight => flight.id !== selected.id), selected];
    if (selected && flightMapIds && !flightMapIds.has(selected.id)) return [...mapped, selected];
    return mapped;
  }, [
    mappedCameras,
    flights,
    panel,
    selected,
    selectedReport,
    quakeMode,
    visibleQuakes,
    flightMapIds,
  ]);
  useEffect(() => {
    if (selected) setSelectedSnapshot(selected);
  }, [selected]);
  useEffect(() => {
    // A shared video or photo can open while Cesium is still downloading.
    // If the globe arrives later, onReady uses the current selection.
    if (!sharedCameraId || handledCameraLink.current) return;
    if (pendingSharedCamera) {
      handledCameraLink.current = true;
      setPanel("cameras");
      setCameraPanelVisited(true);
      chooseCamera(pendingSharedCamera);
      return;
    }
    // A local camera link should not depend on either road operator.
    // A failed download is not evidence that the camera was removed.
    if (!directory.module && !directory.failed) return;
    if (waitingForSharedIndex) {
      // Show a failed link once. Feed updates must not pull a visitor back
      // from another panel while the directory is offline.
      if (coverageNotice && !sharedCoverageNotified.current) {
        sharedCoverageNotified.current = true;
        setPanel("cameras");
        setPanelOpen(true);
        setCameraPanelVisited(true);
      }
      return;
    }
    if (sharedTraffic && !linkedCatalog && !requestedCameraLinkCatalogs.current) {
      requestedCameraLinkCatalogs.current = true;
      loadCameraCatalogs(sharedTraffic);
      return;
    }
    if (cameraCatalogLoading || (sharedTraffic && !linkedCatalog && directory.online)) return;
    if (directory.module) {
      handledCameraLink.current = true;
      setSharedCameraMissing(true);
    }
    setPanel("cameras");
    setPanelOpen(true);
    setCameraPanelVisited(true);
  }, [
    sharedCameraId,
    pendingSharedCamera,
    waitingForSharedIndex,
    coverageNotice,
    directory.module,
    directory.failed,
    cameraCatalogLoading,
    sharedTraffic,
    linkedCatalog,
    directory.online,
  ]);
  useEffect(() => {
    if (!entryItem || (!ready && entryItem.kind !== "cameras") || openedEntryItem.current) return;
    openedEntryItem.current = true;
    if (entryItem.kind === "flights") chooseFlight(entryItem);
    else if (entryItem.kind === "cameras" && matchesCameraFilter(entryItem, "all")) {
      setPanel("cameras");
      setCameraPanelVisited(true);
      chooseCamera(entryItem);
    }
  }, [entryItem, ready]);
  useEffect(() => {
    if (!isCameraOpen) return;
    const compact = window.matchMedia(compactCamera);
    if (!panelOpen || !compact.matches) cameraClose.current?.focus({ preventScroll: true });
    if (!panelOpen) return;
    const collapse = () => { if (compact.matches) setPanelOpen(false); };
    compact.addEventListener("change", collapse);
    return () => compact.removeEventListener("change", collapse);
  }, [isCameraOpen, panelOpen]);
  useEffect(() => {
    if (isShareOpen) shareClose.current?.focus({ preventScroll: true });
  }, [isShareOpen]);
  useEffect(() => {
    if (isQuakeOpen) quakeClose.current?.focus({ preventScroll: true });
  }, [isQuakeOpen]);
  useEffect(() => {
    if (selectedId && window.innerWidth <= compactFlightWidth)
      flightClose.current?.focus({ preventScroll: true });
  }, [selectedId]);
  useEffect(() => {
    if (!selectedId || panel !== "flights") return;
    const compact = window.matchMedia(`(max-width: ${compactFlightWidth}px)`);
    function enterCompact() {
      if (!compact.matches) return;
      setPanelOpen(false);
      flightClose.current?.focus({ preventScroll: true });
    }
    compact.addEventListener("change", enterCompact);
    return () => compact.removeEventListener("change", enterCompact);
  }, [selectedId, panel]);
  useEffect(() => {
    const closePanel = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.key !== "Escape") return;
      if (shareLink) {
        setShareLink("");
        shareButton.current?.focus({ preventScroll: true });
      } else if (trafficOpen) {
        setTrafficOpen(false);
        trafficButton.current?.focus({ preventScroll: true });
      } else if (panelOpen && (window.innerWidth <= 700 || (camera && window.matchMedia(compactCamera).matches))) {
        setPanelOpen(false);
        toolButtons.current[panel]?.focus({ preventScroll: true });
      } else if (selectedQuake) {
        setSelectedQuake(undefined);
        setPanelOpen(true);
        toolButtons.current.weather?.focus({ preventScroll: true });
      } else if (camera) {
        if (cameraRecording) return;
        setCamera(undefined);
        setPanelOpen(true);
        toolButtons.current.cameras?.focus({ preventScroll: true });
      } else if (routeView) {
        returnFromRoute();
      } else if (selectedId) {
        clearFlight();
      } else if (panelOpen) {
        setPanelOpen(false);
        toolButtons.current[panel]?.focus({ preventScroll: true });
      }
    };
    window.addEventListener("keydown", closePanel);
    return () => window.removeEventListener("keydown", closePanel);
  }, [
    camera,
    cameraRecording,
    selectedId,
    selectedQuake,
    routeView,
    panel,
    panelOpen,
    shareLink,
    trafficOpen,
  ]);
  useEffect(() => {
    return () => {
      if (queuedScan.current) clearTimeout(queuedScan.current);
      queuedScan.current = undefined;
    };
  }, [autoScan, mode, panel, paused, playing, area.lat, area.lon]);
  const reportNow = useVisibleTime(!!selectedId, selected?.time);
  const reading = selected ? flightReadings(selected) : undefined;
  const reducedMotion = useReducedMotion();
  const flightsHeld = paused || feed?.status === "unavailable" || !!feed?.stale;
  const retained = flightsHeld || selected !== selectedReport;
  const folded = compactHud && !routeView;
  const canSlideOnMap = panel === "imagery" && !selected && !playing && !recordingGlobe && !globeError;
  useEffect(() => setCompactHud(false), [selectedId]);
  const canOrient = reading?.bearing != null;
  const { age: reportAge, canTrack } = flightTracking(selected, reportNow);
  useEffect(() => {
    if (!selectedId || mode !== "orbit" || playing) setFreeTarget(undefined);
  }, [selectedId, mode, playing]);
  useEffect(() => {
    if (mode === "orbit") return;
    if (!canTrack) {
      // Dropping Follow can leave the marker offscreen after rotation.
      // Cockpit can leave it at the camera origin. Frame the last actual
      // position once, using the same interruptible view as a ground report.
      if (selected) setFreeTarget({ id:selected.id, lon:selected.lon, lat:selected.lat });
      setMode("orbit");
    } else if (mode === "cockpit" && !canOrient) setMode("follow");
  }, [mode, canTrack, canOrient, selected]);
  useEffect(() => {
    // Reading an unsupported or damaged legacy sequence must not erase it.
    if (lastSavedShots.current === shots) return;
    try {
      localStorage.setItem("turboworld.director", JSON.stringify(shots));
      lastSavedShots.current = shots;
    } catch {
      setMessage(
        "Your browser could not save scenes. Export them to keep a copy.",
      );
    }
  }, [shots]);
  useEffect(() => {
    if (!playing || !shots.length || !ready) return;
    const shot = shots[shotIndex];
    if (!shot) {
      setPlaying(false);
      return;
    }
    applySceneImagery(shot);
    setMode("orbit");
    globe.current?.flyTo({
      ...shot.view,
      duration: Math.min(4, shot.duration - 1),
    });
    const timer = setTimeout(() => {
      if (shotIndex + 1 >= shots.length) setPlaying(false);
      else setShotIndex(shotIndex + 1);
    }, shot.duration * 1000);
    return () => clearTimeout(timer);
  }, [playing, shotIndex, shots, ready]);
  function chooseFlight(
    flight: Observation,
    nextMode: "follow" | "cockpit" = "follow",
  ) {
    cancelAutomaticScan();
    if (!selectedId && mode === "orbit")
      viewBeforeSelection.current = globe.current?.getView();
    setTrafficOpen(false);
    setRoutePreview(undefined);
    setPlaying(false);
    setSelectedId(flight.id);
    setSelectedSnapshot(flight);
    const trackable = flightTracking(flight).canTrack;
    setMode(!trackable ? "orbit" : nextMode === "cockpit" && flightReadings(flight).bearing === null
      ? "follow" : nextMode);
    setFreeTarget(!trackable
      ? { id: flight.id, lon: flight.lon, lat: flight.lat } : undefined);
    setCamera(undefined);
    if (window.innerWidth <= compactFlightWidth) setPanelOpen(false);
  }
  function previewRoute(route: FlightRoute) {
    if (!selected || !ready) return;
    cancelAutomaticScan();
    setPlaying(false);
    setRoutePreview({ id: selected.id, route, mode, view: globe.current?.getView(), panelOpen });
    setPanelOpen(false);
    setMode("orbit");
  }
  function returnFromRoute() {
    if (!routeView) return;
    setRoutePreview(undefined);
    if (routeView.mode !== "orbit" && canTrack) setMode(routeView.mode);
    else if (routeView.view) globe.current?.flyTo({ ...routeView.view, duration: 0.8 });
    if (routeView.panelOpen && window.innerWidth > compactFlightWidth) setPanelOpen(true);
  }
  function restoreBeforeSelection() {
    const view = viewBeforeSelection.current;
    viewBeforeSelection.current = undefined;
    if (view) globe.current?.flyTo({ ...view, duration: 0.65 });
  }
  function clearFlight() {
    setMode("orbit");
    setSelectedId(undefined);
    restoreBeforeSelection();
    toolButtons.current.flights?.focus({ preventScroll: true });
  }
  function chooseLookupFlight(flight: Observation) {
    cancelAutomaticScan();
    onRegion({
      lat: Number(flight.lat.toFixed(3)),
      lon: Number(flight.lon.toFixed(3)),
      name: `${flight.title} report area`,
    });
    chooseFlight(flight);
    viewBeforeSelection.current = undefined;
  }
  function locateStation(position: Observation) {
    cancelAutomaticScan();
    setPlaying(false);
    setMode("orbit");
    setSelectedId(undefined);
    setSelectedQuake(undefined);
    setCamera(undefined);
    if (window.innerWidth <= compactFlightWidth) {
      setPanelOpen(false);
      toolButtons.current.space?.focus({ preventScroll: true });
    }
    globe.current?.flyTo({
      ...worldView,
      lat: position.lat,
      lon: position.lon,
      height: 5_500_000,
      duration: 1.25,
    });
  }
  function goToPlace(place: FlightArea & { title?: string }, closeUp: boolean) {
    setPlaying(false);
    setMode("orbit");
    setSelectedId(undefined);
    setCamera(undefined);
    setScanError("");
    globe.current?.flyTo({
      lon: place.lon,
      lat: place.lat,
      height: closeUp ? 15000 : regionalHeight,
      heading: 0,
      pitch: -90,
      duration: 0.7,
    });
    onRegion({
      lat: place.lat,
      lon: place.lon,
      name: place.name || place.title,
    });
  }
  function scanAircraftHere() {
    const center = globe.current?.getMapCenter();
    if (!center) {
      setScanError("Center the map on land or water, then scan again.");
      return;
    }
    setScanError("");
    setPlaying(false);
    setMode("orbit");
    setSelectedId(undefined);
    onRegion({
      lat: Number(center.lat.toFixed(4)),
      lon: Number(center.lon.toFixed(4)),
      name: "Map center",
    });
  }
  function cancelAutomaticScan() {
    if (queuedScan.current) clearTimeout(queuedScan.current);
    queuedScan.current = undefined;
  }
  function maybeScanAfterMove(view: GlobeView, aircraftInView = false) {
    cancelAutomaticScan();
    if (
      !autoScan || aircraftInView ||
      routeView ||
      paused ||
      playing ||
      panel !== "flights" ||
      mode !== "orbit" ||
      document.hidden
    )
      return;
    const next = suggestAutomaticScan(
      area,
      globe.current?.getMapCenter(),
      view.height,
    );
    if (!next) return;
    queuedScan.current = setTimeout(
      () => {
        queuedScan.current = undefined;
        if (document.hidden) return;
        lastAutoScan.current = Date.now();
        setSelectedId(undefined);
        onRegion(next);
      },
      Math.max(
        0,
        automaticScanIntervalMs - (Date.now() - lastAutoScan.current),
      ),
    );
  }
  function toggleAutoScan() {
    const next = !autoScan;
    setAutoScan(next);
    try {
      localStorage.setItem("turboworld.globeAutoScan", String(next));
    } catch {
      /* Keep the current session choice. */
    }
  }
  function toggleCoverage() {
    const next = !showCoverage;
    setShowCoverage(next);
    if (!next) return;
    setPlaying(false);
    setMode("orbit");
    setSelectedId(undefined);
    globe.current?.flyTo({
      ...worldView,
      lat: area.lat,
      lon: area.lon,
      height: window.innerWidth <= 700 ? 2200000 : 1750000,
      duration: 0.7,
    });
  }
  function shareView() {
    const view = globe.current?.getView();
    if (!view) return;
    setLinkCopied(false);
    setShareKind("view");
    setShareLink(sharedGlobeViewUrl(window.location.origin, view, area));
  }
  function openAtlasView() {
    const item = camera || selected || selectedQuake;
    const center = item ? undefined : globe.current?.getMapCenter() || recoveryView.current;
    const view = center ? globe.current?.getView() || recoveryView.current : undefined;
    onExit(
      item,
      view && center ? atlasUnderGlobe(view, center, window.innerHeight) : undefined,
    );
  }
  function shareCurrentCamera() {
    if (!camera) return;
    setLinkCopied(false);
    setShareKind("camera");
    setShareLink(sharedCameraUrl(window.location.origin, camera.id));
  }
  async function copyView() {
    try {
      await navigator.clipboard.writeText(shareLink);
      setLinkCopied(true);
    } catch {
      const input = document.getElementById("cinema-share-url");
      if (input instanceof HTMLInputElement) {
        input.focus();
        input.select();
      }
    }
  }
  function loadCameraCatalogs(layer: CameraLayer = "both") {
    setCameraCatalogLoading(true);
    void onLoadCameraCatalogs(layer).finally(() => setCameraCatalogLoading(false));
  }
  function chooseCamera(item: CameraSource) {
    if (cameraRecording || recordingGlobe) return;
    handledCameraLink.current = true;
    setSharedCameraMissing(false);
    setShareLink("");
    setCameraRecording(false);
    setCamera(item);
    setSelectedId(undefined);
    setMode("orbit");
    setPlaying(false);
    if (window.matchMedia(compactCamera).matches) setPanelOpen(false);
    if (camera?.details?.site && camera.details.site === item.details?.site) return;
    globe.current?.flyTo({ ...cameraView(item), duration: 0.7 });
  }
  function chooseQuake(item: Observation) {
    setSelectedQuake(item);
    setSelectedId(undefined);
    setMode("orbit");
    setPlaying(false);
    if (window.innerWidth <= compactFlightWidth) setPanelOpen(false);
    globe.current?.flyTo({
      ...worldView,
      lon: item.lon,
      lat: item.lat,
      height: 240000,
      duration: 0.7,
    });
  }
  function chooseWeatherTab(tab: typeof weatherTab) {
    if (tab === weatherTab) return;
    setWeatherTab(tab);
    setSelectedQuake(undefined);
    if (tab === "earthquakes") {
      setEarthquakesVisited(true);
      setSelectedId(undefined);
      setMode("orbit");
      setPlaying(false);
      globe.current?.flyTo({ ...worldView, duration: 0.7 });
    }
  }
  function applySceneImagery(shot: DirectorScene) {
    setDate(shot.date);
    setComparison(Boolean(shot.compareDate));
    if (shot.compareDate) setCompareDate(shot.compareDate);
    setSplit(shot.split ?? 0.5);
  }
  function frame() {
    const view = globe.current?.getView();
    if (!view || !validGlobeView(view) || view.height < 20) {
      setMessage("Wait for the camera to settle above the surface and try again.");
      return;
    }
    const compare = date && comparison && date !== compareDate;
    return { view, date, compareDate: compare ? compareDate : undefined,
      split: compare ? split : undefined };
  }
  function captureShot() {
    const current = frame();
    if (!current || shots.length >= directorSceneLimit) return;
    setPlaying(false);
    setShots((previous) => [
      ...previous,
      {
        id: createId(),
        title: shotName.trim() || `Scene ${previous.length + 1}`,
        duration: defaultSceneDuration,
        ...current,
      },
    ]);
    setShotName("");
    setMessage("Scene saved to this browser.");
  }
  function moveShot(index: number, step: number) {
    setPlaying(false);
    setShots((previous) => {
      const result = [...previous];
      [result[index], result[index + step]] = [
        result[index + step],
        result[index],
      ];
      return result;
    });
  }
  async function importShots(file?: File) {
    if (!file) return;
    const attempt = ++latestImport.current;
    setIncoming(undefined);
    setMessage("");
    try {
      if (file.size > 200000)
        throw new Error("Choose a scene file smaller than 200 KB.");
      const document = JSON.parse(await file.text());
      if (attempt !== latestImport.current) return;
      const imported = normalizeDirectorScenes(document, validSatelliteDate);
      if (!imported.length) throw new Error("The file contains no scenes.");
      setPlaying(false);
      setIncoming(imported);
    } catch (error) {
      if (attempt !== latestImport.current) return;
      setMessage(
        error instanceof Error ? error.message : "Could not read scenes.",
      );
    } finally {
      if (upload.current) upload.current.value = "";
    }
  }
  const tabs: { id: Panel; label: string; icon: typeof Plane }[] = [
    { id: "flights", label: "Flights", icon: Plane },
    { id: "imagery", label: "Imagery", icon: Layers3 },
    { id: "space", label: "Space", icon: Satellite },
    { id: "weather", label: "Weather", icon: CloudLightning },
    { id: "director", label: "Director", icon: Clapperboard },
    { id: "cameras", label: "Cameras", icon: Camera },
    { id: "sources", label: "Sources", icon: Server },
  ];
  const globeProblem = globeError && (
    <div className="cinema-error" role="status">
      <span>{globeError}</span>
      {camera && <div ref={setCameraRetrySlot} />}
      <button disabled={cameraRecording || recordingGlobe} onClick={openAtlasView}>Open Atlas</button>
    </div>
  );
  return (
    <main className="cinema-workspace" data-viewing-camera={isCameraOpen && !panelOpen || undefined}>
      <GlobeLoader
        ref={globe}
        retrySlot={cameraRetrySlot}
        keepCamera={!!camera || !!sharedCameraId || entryItem?.kind === "cameras"}
        creditContainer={globeCredits}
        items={globeItems}
        paused={flightsHeld}
        heldAircraftId={selected !== selectedReport ? selected?.id : undefined}
        freeTarget={mode === "orbit" && !routeView && !playing && selected?.id === freeTarget?.id
          ? freeTarget : undefined}
        satellitePosition={satellite.position}
        satelliteHeld={
          satellite.state === "held" || satellite.state === "paused"
        }
        orbitPath={satellite.orbitPath}
        selectedId={quakeMode ? selectedQuake?.id : panel === "cameras" ? camera?.id : selectedId}
        track={showTrack && mode !== "cockpit" ? selectedTrack : undefined}
        referenceRoute={routeView?.route}
        onSelect={(item) => {
          if (cameraRecording) return;
          if (item.kind === "flights") chooseFlight(item);
          if (item.kind === "cameras") chooseCamera(item);
          if (item.kind === "earthquakes") chooseQuake(item);
          if (item.kind === "iss") {
            setPanel("space");
            setPanelOpen(true);
            setSpaceVisited(true);
            setCamera(undefined);
            setSelectedQuake(undefined);
            setShareLink("");
          }
        }}
        mode={mode}
        quality={quality}
        coverageCenter={
          showCoverage && !routeView && panel !== "cameras" && !quakeMode ? area : undefined
        }
        onMoveStart={cancelAutomaticScan}
        onMoveEnd={maybeScanAfterMove}
        imageryDate={date}
        imageryCompareDate={comparison && date ? compareDate : undefined}
        imagerySplit={split}
        radarUrl={visibleRadar?.url}
        radarOpacity={radarOpacity}
        radarAttempt={radarAttempt}
        onRadarTileError={setRadarTileError}
        stormData={weatherVisible && !quakeMode ? storms?.geojson : undefined}
        onUnavailable={(message, view) => {
          if (view) recoveryView.current = view;
          cancelAutomaticScan();
          setReady(false);
          setPlaying(false);
          setPanelOpen(false);
          setTrafficOpen(false);
          setShareLink("");
          if (clip.state === "recording") clip.stop();
          setGlobeError(message);
        }}
        onReady={() => {
          setReady(true);
          const restore = recoveryView.current;
          recoveryView.current = undefined;
          globe.current?.flyTo({
            ...(restore || (camera && cameraView(camera)) || sharedView || {
              ...worldView,
              lat: area.lat,
              lon: area.lon,
              height: regionalHeight,
            }),
            duration: 0,
          });
        }}
        onError={setGlobeError}
        onBasemapStatus={setBasemapStatus}
        onPolarChange={setPolarView}
        onArchiveStatus={setArchive}
      />
      <header className="cinema-header">
        <button
          className="cinema-brand"
          disabled={cameraRecording}
          onClick={() => {
            setMode("orbit");
            setPlaying(false);
            setSelectedId(undefined);
            setCamera(undefined);
            setTrafficOpen(false);
            viewBeforeSelection.current = undefined;
            globe.current?.flyTo({ ...worldView, duration: 1 });
          }}
          title="TurboWorld globe overview"
        >
          <i className="sr-only">TurboWorld globe overview</i>
          <span aria-hidden="true">T</span>
          <strong aria-hidden="true">
            TURBOWORLD<small>GLOBAL OBSERVATION</small>
          </strong>
        </button>
        {!(panelOpen && panel === "flights") &&
          <FlightSourceStatus feed={feed} paused={paused} variant="header" />}
        <select
          className="cinema-quality"
          aria-label="Map rendering quality"
          value={quality}
          onChange={(event) => {
            const value = event.target.value as typeof quality;
            setQuality(value);
            try {
              localStorage.setItem(
                "turboworld.renderQuality",
                JSON.stringify(value),
              );
            } catch {
              /* Rendering quality still applies for this session. */
            }
          }}
        >
          <option value="auto">Adaptive</option>
          <option value="speed">Speed</option>
          <option value="native">Detail</option>
          <option value="4k">4K</option>
        </select>
        <button
          className="cinema-exit"
          aria-label="Atlas & tools"
          disabled={cameraRecording || recordingGlobe}
          onClick={openAtlasView}
        >
          <ArrowLeft size={16} />
          <span className="cinema-exit-full">Atlas & tools</span>
          <span className="cinema-exit-compact" aria-hidden="true">
            Atlas
          </span>
        </button>
      </header>
      {recordingGlobe && (panel !== "director" || !panelOpen) && (
        <button type="button" className="cinema-record cinema-record-stop"
          disabled={clip.state === "finishing"} onClick={clip.stop}>
          <Square size={14} /> {clip.state === "finishing" ? "Preparing clip…" : "Stop & download"}
        </button>
      )}
      {date && comparison && (
        <>
          <div
            className="cinema-compare-divider"
            style={{ left: `${split * 100}%` }}
            aria-hidden="true"
          />
          {canSlideOnMap && !panelOpen && (
            <input
              type="range"
              ref={mapDivider}
              className="cinema-map-divider"
              aria-label="Satellite comparison divider"
              aria-valuetext={`${date} on the left, ${Math.round(split * 100)}%, ${compareDate} on the right`}
              title="Drag to compare satellite dates"
              min="5"
              max="95"
              value={Math.round(split * 100)}
              onChange={event => setSplit(Number(event.target.value) / 100)}
              onKeyDown={event => {
                if (event.key !== "Escape") return;
                event.preventDefault();
                toolButtons.current.imagery?.focus({ preventScroll: true });
              }}
            />
          )}
          <span
            className="cinema-compare-dates"
            style={{ left: `clamp(var(--date-start), ${split * 100}%, var(--date-end))` }}
            aria-hidden="true"
          >
            {date} | {compareDate}
          </span>
        </>
      )}
      <nav className="cinema-nav" aria-label="3D workspace tools">
        {tabs.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            ref={(element) => {
              if (element) toolButtons.current[id] = element;
            }}
            disabled={cameraRecording || (recordingGlobe && id === "cameras")}
            className={panel === id && panelOpen ? "active" : ""}
            aria-pressed={panel === id && panelOpen}
            onClick={() => {
              handledCameraLink.current = true;
              setPanelOpen(panel !== id || !panelOpen);
              setPanel(id);
              setShareLink("");
              setTrafficOpen(false);
              if (id === "space") setSpaceVisited(true);
              if (id === "weather" && !weatherVisited) {
                setWeatherVisible(true);
                setWeatherVisited(true);
              }
              if (id !== "cameras") setCamera(undefined);
              if (id !== "weather") setSelectedQuake(undefined);
              if (id === "cameras") setCameraPanelVisited(true);
              if (id === "cameras" && panel !== "cameras") {
                setMode("orbit");
                setSelectedId(undefined);
                setPlaying(false);
                viewBeforeSelection.current = undefined;
              }
            }}
          >
            <Icon size={18} />
            <span>{label}</span>
          </button>
        ))}
      </nav>
      {panelOpen &&
        panel !== "cameras" &&
        panel !== "weather" &&
        panel !== "flights" && (
          <section
            className="cinema-panel"
            aria-label={`${tabs.find((tab) => tab.id === panel)?.label} controls`}
          >
            {panel === "space" && (
              <>
                <SatellitePanel tracking={satellite} onLocate={locateStation} />
                <SpaceWeatherPanel report={spaceWeather} />
              </>
            )}
            {panel === "imagery" && (
              <>
                <div className="cinema-panel-heading">
                  <span>
                    <Layers3 size={17} /> SATELLITE IMAGERY
                  </span>
                </div>
                {archiveWarning && (
                  <div className="cinema-notice cinema-search-retry" role="status">
                    <span>
                      NASA images failed to load for {missingDays.join(" and ")}.
                      Missing areas stay dark.
                    </span>
                    <button type="button" onClick={() => globe.current?.retryImagery()}>Retry archive</button>
                  </div>
                )}
                <SatelliteTimeline
                  date={date}
                  onDate={setDate}
                  compareDate={compareDate}
                  onCompareDate={setCompareDate}
                  comparison={comparison}
                  onComparison={setComparison}
                  split={split}
                  onSplit={setSplit}
                  onViewMap={canSlideOnMap ? () => {
                    setPanelOpen(false);
                    requestAnimationFrame(() => mapDivider.current?.focus({ preventScroll: true }));
                  } : undefined}
                />
                {!date &&
                  (basemapStatus === "partial" ||
                    basemapStatus === "unavailable") && (
                    <div
                      className="cinema-notice cinema-search-retry"
                      role="status"
                    >
                      <span>
                        Natural Earth fills in while some satellite imagery is
                        unavailable.
                      </span>
                      <button
                        type="button"
                        onClick={() => globe.current?.retryImagery()}
                      >
                        Retry imagery
                      </button>
                    </div>
                  )}
              </>
            )}
            {panel === "sources" && (
              <>
              <label className="cinema-check cinema-auto-refresh">
                <input type="checkbox" checked={!paused}
                  onChange={event => onPaused(!event.target.checked)} />
                Automatic feed updates
              </label>
              <ImmersiveSourceHealth
                feed={feed}
                area={area}
                paused={paused}
                refreshing={refreshing}
                onRefresh={onRefresh}
                cameraCatalogs={cameraCatalogs}
                cameraCatalogLoading={cameraCatalogLoading}
                onLoadCameraCatalogs={() => loadCameraCatalogs()}
              />
              <a className="tw-device-link" href="?check=device" target="_blank" rel="noopener noreferrer">
                Check map performance and video on this device <ExternalLink size={15} />
              </a>
              </>
            )}
            {panel === "director" && (
              <>
                <div className="cinema-panel-heading">
                  <span>
                    <Clapperboard size={17} /> DIRECTOR MODE
                  </span>
                  <Film size={18} />
                </div>
                <button className="cinema-record" type="button"
                  disabled={!ready || !clip.supported || clip.state === "finishing"}
                  onClick={recordingGlobe ? clip.stop : clip.start}>
                  {recordingGlobe ? <Square size={14} /> : <Circle size={14} />}
                  {clip.state === "finishing" ? "Preparing clip…" : recordingGlobe ? "Stop & download" : "Record globe"}
                </button>
                {(!clip.supported || clip.notice) && <p role="status" className="cinema-muted">
                  {clip.supported ? clip.notice : "This browser cannot record the globe. Scene export is still available."}
                </p>}
                <label className="cinema-field">
                  Scene name
                  <input
                    value={shotName}
                    onChange={(event) => setShotName(event.target.value)}
                    placeholder={`Scene ${shots.length + 1}`}
                    maxLength={70}
                  />
                </label>
                <button
                  className="cinema-primary"
                  disabled={!ready || shots.length >= directorSceneLimit}
                  onClick={captureShot}
                >
                  <Plus size={17} /> Capture current view
                </button>
                <div className="cinema-director-actions">
                  <button
                    disabled={!shots.length || !ready}
                    onClick={() => {
                      if (playing) {
                        setPlaying(false);
                        const view = globe.current?.getView();
                        if (view)
                          globe.current?.flyTo({ ...view, duration: 0 });
                      } else {
                        setMode("orbit");
                        setShotIndex(0);
                        setPlaying(true);
                      }
                    }}
                  >
                    {playing ? <Pause size={17} /> : <Play size={17} />}
                    {playing ? "Stop" : "Play sequence"}
                  </button>
                  <button
                    disabled={!shots.length}
                    onClick={() => downloadShots(shots)}
                    aria-label="Export Director scenes"
                    title="Export scenes"
                  >
                    <Download size={17} />
                  </button>
                  <button
                    onClick={() => upload.current?.click()}
                    aria-label="Import Director scenes"
                    title="Import scenes"
                  >
                    <Upload size={17} />
                  </button>
                </div>
                <input
                  hidden
                  ref={upload}
                  type="file"
                  accept=".json,application/json"
                  onChange={(event) =>
                    void importShots(event.target.files?.[0])
                  }
                />
                {incoming && (
                  <div className="cinema-import-confirm">
                    <p role="status">Import {incoming.length} scenes? {shots.length > 0 &&
                      "This replaces the current sequence. Export it first to keep a copy."}</p>
                    <button type="button" className="cinema-primary" onClick={() => {
                      setPlaying(false);
                      setShotIndex(0);
                      setShots(incoming);
                      setMessage(`${incoming.length} scenes imported.`);
                      setIncoming(undefined);
                    }}>Import sequence</button>
                    <button type="button" onClick={() => setIncoming(undefined)}>Cancel</button>
                  </div>
                )}
                {message && <p className="cinema-source" role="status">{message}</p>}
                {shots.map((shot, index) => (
                  <div
                    className={`cinema-shot ${playing && index === shotIndex ? "playing" : ""}`}
                    key={shot.id}
                  >
                    <button
                      className="cinema-shot-title"
                      onClick={() => {
                        setPlaying(false);
                        setMode("orbit");
                        applySceneImagery(shot);
                        globe.current?.flyTo({ ...shot.view, duration: 2 });
                      }}
                    >
                      <span>{String(index + 1).padStart(2, "0")}</span>
                      <strong>{shot.title}</strong>
                    </button>
                    <div>
                      <DirectorDurationInput
                        title={shot.title}
                        duration={shot.duration}
                        onCommit={(duration) => {
                          setPlaying(false);
                          setShots((previous) =>
                            previous.map((item) =>
                              item.id === shot.id
                                ? { ...item, duration }
                                : item,
                            ),
                          );
                        }}
                      />
                      <button
                        aria-label={`Move ${shot.title} up`}
                        disabled={index === 0 || playing}
                        onClick={() => moveShot(index, -1)}
                      >
                        <ArrowUp size={15} />
                      </button>
                      <button
                        aria-label={`Move ${shot.title} down`}
                        disabled={index === shots.length - 1 || playing}
                        onClick={() => moveShot(index, 1)}
                      >
                        <ArrowDown size={15} />
                      </button>
                      <button
                        aria-label={`Delete ${shot.title}`}
                        onClick={() => {
                          setPlaying(false);
                          setShots(shots.filter((item) => item.id !== shot.id));
                        }}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                    <details className="cinema-edit-shot">
                      <summary>Edit scene</summary>
                      <form onSubmit={(event) => {
                        event.preventDefault();
                        const title = String(new FormData(event.currentTarget).get("title") || "").trim();
                        if (!title) return;
                        setPlaying(false);
                        setShots(previous => previous.map(item => item.id === shot.id ? { ...item, title } : item));
                        event.currentTarget.closest("details")?.removeAttribute("open");
                        setMessage("Scene renamed.");
                      }}>
                        <input name="title" key={shot.title} defaultValue={shot.title}
                          aria-label={`Rename ${shot.title}`} required maxLength={70} pattern=".*[^ ].*" />
                        <button type="submit">Rename</button>
                      </form>
                      <button className="cinema-primary" type="button" disabled={!ready || playing}
                        onClick={() => {
                          const current = frame();
                          if (!current) return;
                          setShots(previous => previous.map(item => item.id === shot.id ? { ...item, ...current } : item));
                          setMessage("Updated the scene with the current view and imagery.");
                        }}>Use current view</button>
                    </details>
                  </div>
                ))}
                {!shots.length && (
                  <div className="cinema-director-empty">
                    <Clapperboard size={28} />
                    <p>Your saved views appear here.</p>
                  </div>
                )}

              </>
            )}
          </section>
        )}
      <section
        className="cinema-panel cinema-results-panel"
        aria-label="Flights controls"
        onKeyDown={event => resultNavigation(event, ".cinema-search input",
          ".cinema-places button, .cinema-flight-row-select, .cinema-airfield-results button")}
        hidden={panel !== "flights" || !panelOpen}
      >
        {scanError && (
          <p className="cinema-notice" role="status">
            {scanError}
          </p>
        )}
        <ImmersiveFlightPanel
          visible={panel === "flights" && panelOpen}
          onMapMatches={setFlightMapIds}
          flights={flights}
          feed={feed}
          area={area}
          paused={paused}
          refreshing={refreshing}
          ready={ready}
          selectedId={selectedId}
          onFlight={chooseFlight}
          onLookupFlight={chooseLookupFlight}
          onPlace={goToPlace}
          onCamera={chooseCamera}
          onScan={scanAircraftHere}
          onRefresh={onRefresh}
          watchIds={watchIds}
          savedFlightRecords={savedFlightRecords}
          onToggleSaved={onToggleSaved}
          showCoverage={showCoverage}
          onToggleCoverage={toggleCoverage}
          autoScan={autoScan}
          onToggleAutoScan={toggleAutoScan}
        />
      </section>
      {weatherVisited && (
        <section
          className="cinema-panel"
          aria-label="Weather controls"
          hidden={panel !== "weather" || !panelOpen}
        >
          <div
            className="cinema-segmented"
            aria-label="Weather layers"
            style={{ marginBottom: 12 }}
          >
            <button
              type="button"
              className={weatherTab === "conditions" ? "active" : ""}
              aria-pressed={weatherTab === "conditions"}
              onClick={() => chooseWeatherTab("conditions")}
            >
              Weather
            </button>
            <button
              type="button"
              className={weatherTab === "earthquakes" ? "active" : ""}
              aria-pressed={weatherTab === "earthquakes"}
              onClick={() => chooseWeatherTab("earthquakes")}
            >
              Earthquakes
            </button>
          </div>
          {panel === "weather" && panelOpen && weatherTab === "conditions" && (
            <>
              <ImmersiveLocalWeather
                key={`${area.lat},${area.lon}`}
                area={area}
                paused={paused}
                getCenter={() => globe.current?.getMapCenter()}
              />
              <ImmersiveRadar
                enabled={radarEnabled}
                onEnabled={onRadarEnabled}
                frames={radar.frames}
                frame={radarFrame}
                selectedTime={radarTime}
                onTime={setRadarTime}
                opacity={radarOpacity}
                onOpacity={setRadarOpacity}
                loading={radar.loading}
                unavailable={radar.unavailable}
                tileError={radarTileError}
                pausedForImagery={Boolean(date)}
                onRefresh={() => setRadarAttempt((attempt) => attempt + 1)}
              />
              <div className="cinema-panel-heading">
                <span>
                  <CloudLightning size={17} /> TROPICAL CYCLONES
                </span>
              </div>
              <div className="cinema-segmented">
                <button
                  className={stormMode === "active" ? "active" : ""}
                  aria-pressed={stormMode === "active"}
                  onClick={() => setStormMode("active")}
                >
                  Current
                </button>
                <button
                  className={stormMode === "archive" ? "active" : ""}
                  aria-pressed={stormMode === "archive"}
                  onClick={() => setStormMode("archive")}
                >
                  Archive example
                </button>
              </div>
              <label className="cinema-check">
                <input
                  type="checkbox"
                  checked={weatherVisible}
                  onChange={(event) => setWeatherVisible(event.target.checked)}
                />{" "}
                Show tracks & forecast cones
              </label>
              {stormLoading && (
                <p className="cinema-muted">Loading NOAA advisories…</p>
              )}
              {stormError && (
                <div
                  className="cinema-notice cinema-search-retry"
                  role="status"
                >
                  <span>{storms && "Showing the previous advisory. "}{stormError}</span>
                  <button
                    type="button"
                    disabled={stormLoading || !!stormRetryAt}
                    onClick={retryStorms}
                  >
                    Retry
                  </button>
                </div>
              )}
              {storms && (
                <>
                  <p className="cinema-source">
                    {storms.archived
                      ? "ARCHIVED ADVISORY"
                      : "LATEST NOAA ADVISORIES"}
                    {storms.observedAt && (
                      <small>{new Date(storms.observedAt).toUTCString()}</small>
                    )}
                    {storms.coverage && <small>{storms.coverage}</small>}
                  </p>
                  {!storms.storms.length && (
                    <p className="cinema-muted">
                      No active storms in this source’s coverage. Open the
                      archive to explore a recorded hurricane forecast.
                    </p>
                  )}
                  {storms.storms.map((storm) => (
                    <button
                      className="cinema-storm"
                      key={storm.id}
                      onClick={() => {
                        const [lon, lat] = storm.center;
                        setMode("orbit");
                        setPlaying(false);
                        setSelectedId(undefined);
                        setWeatherVisible(true);
                        globe.current?.flyTo({
                          lon,
                          lat,
                          height: 2200000,
                          heading: 0,
                          pitch: -90,
                          duration: 0.7,
                        });
                      }}
                    >
                      <CloudLightning size={21} />
                      <span>
                        <strong>{storm.name}</strong>
                        <small>
                          {[
                            storm.classification,
                            storm.windKnots !== null
                              ? `${storm.windKnots} kt reported winds`
                              : "",
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </small>
                        <small>
                          {new Date(storm.advisoryAt).toUTCString()}
                        </small>
                      </span>
                      <Crosshair size={18} />
                    </button>
                  ))}
                  <p className="cinema-muted">
                    Forecast cones show uncertainty in the storm center’s
                    predicted path.
                  </p>
                  <a
                    className="cinema-source-link"
                    href={storms.sourceUrl}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {storms.source} ↗
                  </a>
                </>
              )}
            </>
          )}
          {earthquakesVisited && (
            <div hidden={weatherTab !== "earthquakes"}>
              <ImmersiveEarthquakePanel
                active={quakeMode}
                paused={paused}
                selectedId={selectedQuake?.id}
                onSelect={chooseQuake}
                onVisibleEvents={setVisibleQuakes}
              />
            </div>
          )}
        </section>
      )}
      {cameraPanelVisited && (
        <section
          className="cinema-panel cinema-results-panel"
          aria-label="Cameras controls"
          onKeyDown={event => resultNavigation(event, ".cinema-camera-search input", ".cinema-camera-row-select")}
          hidden={panel !== "cameras" || !panelOpen}
        >
          {sharedCameraMissing && (
            <p className="cinema-notice" role="status">
              This shared camera isn’t in the available listings. Search below
              for another view.
            </p>
          )}
          {!directory.module && directory.failed && (
            <div className="cinema-notice cinema-search-retry" role="status">
              <span>{!directory.online ? "Offline. Waiting for the camera directory."
                : directory.retried ? "Camera directory unavailable. Save your work and reload to retry."
                : "Built-in camera directory unavailable."}</span>
              <button type="button" disabled={!directory.online} onClick={directory.retry}>Retry directory</button>
            </div>
          )}
          {coverageNotice}
          <ImmersiveCameraPanel
            cameras={cameras}
            watchIds={watchIds}
            onToggleSaved={onToggleSaved}
            selectedId={camera?.id}
            catalogPending={loadingCoverage || (!directory.module && !directory.failed)}
            trafficFeeds={cameraCatalogs}
            trafficPending={cameraCatalogLoading}
            onLayerChange={setCameraLayer}
            onRetry={loadCameraCatalogs}
            paused={paused}
            online={directory.online}
            onSelect={chooseCamera}
            onVisibleCameras={setVisibleCameras}
            getNearbyCenter={() => globe.current?.getMapCenter()}
          />
        </section>
      )}
      {ready && mode === "orbit" && !camera && !routeView && (
        <div className={`cinema-map-zoom${selected ? " cinema-flight-zoom" : ""}`} role="group" aria-label="Globe zoom">
          <button
            type="button"
            aria-label="Zoom in"
            title="Zoom in"
            onClick={() => globe.current?.zoomBy(1.5)}
          >
            <Plus size={19} />
          </button>
          <button
            type="button"
            aria-label="Zoom out"
            title="Zoom out"
            onClick={() => globe.current?.zoomBy(1 / 1.5)}
          >
            <Minus size={19} />
          </button>
          {!selected && <button
            type="button"
            aria-label="Share map view"
            ref={shareButton}
            title="Share map view"
            aria-expanded={Boolean(shareLink)}
            onClick={() => {
              setTrafficOpen(false);
              if (shareLink) setShareLink("");
              else shareView();
            }}
          >
            <Share2 size={17} />
          </button>}
        </div>
      )}
      {ready && !camera && !selected && panel === "flights" && flights.length > 0 && (
        <button
          type="button"
          className="cinema-map-key cinema-traffic-toggle"
          ref={trafficButton}
          aria-expanded={trafficOpen}
          onClick={() => {
            setShareLink("");
            setPanelOpen(false);
            setTrafficOpen((open) => !open);
          }}
        >
          <Plane size={16} aria-hidden="true" /> Planes in view
        </button>
      )}
      {trafficOpen && !selected && panel === "flights" && (
        <ImmersiveTraffic
          globe={globe}
          retained={paused || !!feed?.stale || feed?.status !== "live"}
          onClose={() => {
            setTrafficOpen(false);
            trafficButton.current?.focus({ preventScroll: true });
          }}
          onScan={() => {
            setTrafficOpen(false);
            setPanelOpen(true);
            scanAircraftHere();
            toolButtons.current.flights?.focus({ preventScroll: true });
          }}
          onSelect={chooseFlight}
        />
      )}
      {ready && !camera && panel === "cameras" && (
        <div className="cinema-map-key cinema-camera-key" aria-label="Camera map legend">
          <span><i /> Continuous live</span>
          <span><i /> Other cameras</span>
        </div>
      )}
      {shareLink && (
        <section
          className="cinema-share-panel"
          aria-label={
            shareKind === "camera" ? "Share camera link" : "Share map view link"
          }
        >
          <header>
            <strong>
              {shareKind === "camera"
                ? "Share this camera"
                : "Share this map view"}
            </strong>
            <button
              type="button"
              aria-label="Close share link"
              ref={shareClose}
              onClick={() => {
                setShareLink("");
                shareButton.current?.focus({ preventScroll: true });
              }}
            >
              <X size={18} />
            </button>
          </header>
          <input
            id="cinema-share-url"
            aria-label={
              shareKind === "camera" ? "Camera link" : "Map view link"
            }
            readOnly
            value={shareLink}
            onFocus={(event) => event.target.select()}
          />
          <button
            className="cinema-primary"
            type="button"
            onClick={() => void copyView()}
          >
            {linkCopied ? "Link copied" : "Copy link"}
          </button>
        </section>
      )}
      <div className={`cinema-view-controls${selected ? " has-aircraft" : ""}`} aria-label="3D camera controls">
        <button
          className={mode === "orbit" ? "active" : ""}
          aria-pressed={mode === "orbit"}
          onClick={() => {
            setRoutePreview(undefined);
            if (mode === "cockpit" && selected)
              setFreeTarget({ id: selected.id, lon: selected.lon, lat: selected.lat });
            setMode("orbit");
            setPlaying(false);
          }}
        >
          <Globe2 size={17} /> Free view
        </button>
        <button
          disabled={!canTrack}
          className={mode === "follow" ? "active" : ""}
          aria-pressed={mode === "follow"}
          onClick={() => {
            setMode("follow");
            setPlaying(false);
          }}
        >
          <Radar size={17} /> Follow
        </button>
        <button
          disabled={!canTrack || !canOrient}
          title={canTrack && !canOrient
            ? "Cockpit requires a reported heading or ground track" : "Cockpit"}
          className={mode === "cockpit" ? "active" : ""}
          aria-pressed={mode === "cockpit"}
          onClick={() => {
            setMode("cockpit");
            setPlaying(false);
          }}
        >
          <Plane size={17} /> Cockpit
        </button>
      </div>
      {selected && (
        <aside
          ref={hudRef}
          className={`cinema-flight-hud ${mode === "cockpit" ? "cockpit" : ""}`}
          data-route-view={routeView ? true : undefined}
          data-folded={folded || undefined}
          aria-label="Selected 3D flight"
        >
          <div>
            {routeView ? <>
              <FlightGlyph item={selected} size={20} />
              <strong>{selected.title}</strong>
            </> : (
              <button
                type="button"
                className="cinema-flight-fold"
                aria-label={`${folded ? "Expand" : "Collapse"} flight card for ${selected.title}`}
                aria-expanded={!folded}
                title={folded ? "Expand flight card" : "Collapse flight card"}
                onClick={() => setCompactHud(value => !value)}
              >
                <FlightGlyph item={selected} size={20} />
                <strong>{selected.title}</strong>
                {folded ? <ChevronUp size={17} /> : <ChevronDown size={17} />}
              </button>
            )}
            <button
              type="button"
              className="cinema-track-toggle"
              aria-label={
                watchIds.includes(selected.id)
                  ? "Remove selected flight from watchlist"
                  : "Save selected flight to watchlist"
              }
              aria-pressed={watchIds.includes(selected.id)}
              onClick={() => onToggleSaved(selected)}
            >
              <Bookmark size={17} />
            </button>
            {hasTrack && mode !== "cockpit" && (
              <button
                type="button"
                className="cinema-track-toggle"
                aria-label="Show reported flight trail"
                aria-pressed={showTrack}
                title="Reported flight trail"
                onClick={() => setShowTrack((visible) => !visible)}
              >
                <Route size={17} />
              </button>
            )}
            <button
              aria-label="Clear selected 3D aircraft"
              title="Back to map"
              ref={flightClose}
              onClick={clearFlight}
            >
              <X size={17} />
            </button>
          </div>
          <dl>
            <div>
              <dt>Altitude</dt>
              <dd>{selected.details?.altitude === "ground" ? "Ground" : telemetry(selected.details?.altitude, "ft")}</dd>
            </div>
            <div>
              <dt>Ground speed</dt>
              <dd>{telemetry(selected.details?.speed, "kt")}</dd>
            </div>
            <div>
              <dt title={reading?.bearingLabel}>{reading?.bearingLabel === "Ground track" ? "Track" : reading?.bearingLabel}</dt>
              <dd>{reading?.angle || "Unreported"}</dd>
            </div>
          </dl>
          <time>
            {selected.time
              ? new Date(selected.time).toUTCString()
              : "Source time unavailable"}
          </time>
          <small className={`cinema-report-age${reportAge === null || reportAge >= 15 || retained ? " cinema-report-held" : ""}`}>
            {paused ? "Updates paused" : retained
              ? "Last known report" : reportAge === null ? "Report time uncertain"
              : reportAge > 60 ? "Stale report" : reportAge >= 15 ? "Position held" : "Recent source report"}
            {reportAge !== null && ` · ${formatReportAge(reportAge)}`}
          </small>
          {retained && !paused && !routeView && reportAge !== null && (
            <FindAircraft key={`find-${selected.id}`} held={selected} onView={report => {
              chooseLookupFlight(report);
              flightClose.current?.focus({ preventScroll:true });
            }} />
          )}
          <ImmersiveFlightDetails
            key={selected.id}
            aircraft={selected}
            paused={paused}
            history={selectedTrack}
            preview={routeView?.route}
            onViewRoute={previewRoute}
            onReturn={returnFromRoute}
          />
          {!retained && !reducedMotion && reportAge !== null && reportAge < 15 &&
            supportsEstimate(selected.details) && <small>Between-report motion estimated for up to 15 seconds</small>}
        </aside>
      )}
      {quakeMode && selectedQuake && (
        <aside
          className="cinema-flight-hud cinema-quake-hud"
          aria-label="Selected earthquake"
        >
          <div>
            <Activity size={18} />
            <strong>{selectedQuake.title}</strong>
            <button
              type="button"
              aria-label="Close earthquake"
              ref={quakeClose}
              onClick={() => {
                setSelectedQuake(undefined);
                setPanelOpen(true);
                toolButtons.current.weather?.focus({ preventScroll: true });
              }}
            >
              <X size={17} />
            </button>
          </div>
          <p>{telemetry(selectedQuake.details?.depth, "km deep")}</p>
          {selectedQuake.time && (
            <time>{new Date(selectedQuake.time).toUTCString()}</time>
          )}
          {selectedQuake.url?.startsWith("https://earthquake.usgs.gov/") && (
            <a
              className="cinema-source-link"
              href={selectedQuake.url}
              target="_blank"
              rel="noreferrer"
            >
              USGS event <ArrowUpRight size={14} />
            </a>
          )}
        </aside>
      )}
      {camera && (
        <aside
          className="cinema-camera-player"
          aria-label={
            isContinuousWebcam(camera)
              ? "Geolocated live camera"
              : "Geolocated camera"
          }
        >
          <header>
            <strong>
              {camera.title.split("/").map((part, i) => (
                <Fragment key={i}>{i > 0 && <>/<wbr /></>}{part}</Fragment>
              ))}
            </strong>
            {camera.source !== "Your camera" && (
              <button
                type="button"
                ref={shareButton}
                aria-label="Share camera"
                aria-expanded={Boolean(shareLink)}
                onClick={
                  shareLink ? () => setShareLink("") : shareCurrentCamera
                }
              >
                <Share2 size={17} />
              </button>
            )}
            <button
              aria-label="Close 3D camera"
              ref={cameraClose}
              disabled={cameraRecording}
              onClick={() => {
                setCamera(undefined);
                setShareLink("");
                setPanelOpen(true);
                toolButtons.current.cameras?.focus({ preventScroll: true });
              }}
            >
              <X size={18} />
            </button>
          </header>
          {cameraIndex >= 0 && visibleCameras.length > 1 ? (
            <div className="cinema-camera-navigation">
              <button
                type="button"
                disabled={cameraRecording || cameraIndex === 0}
                aria-label="Previous camera"
                onClick={() => chooseCamera(visibleCameras[cameraIndex - 1])}
              >
                <ChevronLeft size={18} />
              </button>
              {siteViews.length ? <CameraSitePicker cameras={siteViews} current={camera}
                disabled={cameraRecording} onSelect={chooseCamera} /> : <span>
                {cameraIndex + 1} of {visibleCameras.length.toLocaleString()}
              </span>}
              <button
                type="button"
                disabled={
                  cameraRecording || cameraIndex === visibleCameras.length - 1
                }
                aria-label="Next camera"
                onClick={() => chooseCamera(visibleCameras[cameraIndex + 1])}
              >
                <ChevronRight size={18} />
              </button>
            </div>
          ) : <CameraSitePicker cameras={siteViews} current={camera}
            disabled={cameraRecording} onSelect={chooseCamera} />}
          <PlayerLoader
            camera={camera}
            onSelectAlternative={chooseCamera}
            onRecordingChange={setCameraRecording}
          />
          {globeProblem}
        </aside>
      )}
      {!camera && globeProblem}
      <footer className="cinema-footer">
        {archiveWarning ? (
          <span role="status" className="cinema-archive-warning">{archiveWarning}</span>
        ) : (
          <span className={`cinema-footer-view${showFooterFlightStatus ? " has-flight-status" : ""}`}>
            <span className="cinema-footer-view-label">
              {playing
                ? `DIRECTOR · ${shotIndex + 1} / ${shots.length}`
                : mode === "cockpit"
                  ? "COCKPIT VIEW"
                  : polarView ? "POLAR OVERVIEW"
                  : date && !comparison && panel === "imagery" ? `NASA · ${date}` : "3D SATELLITE GLOBE"}
            </span>
            {showFooterFlightStatus && (
              <FlightSourceStatus feed={feed} paused={paused} variant="footer" />
            )}
          </span>
        )}
        <span>
          {date
            ? `NASA GIBS · ${archiveDays.join(" / ")}${polarView ? " · " + polarView + " beyond 85°" : ""}`
            : polarView
              ? (basemapStatus === "ready" ? "ESRI · " : "") + polarView.toUpperCase()
              : basemapStatus === "ready"
              ? "ESRI WORLD IMAGERY"
              : basemapStatus === "partial"
                ? "ESRI · NATURAL EARTH"
                : "NATURAL EARTH PREVIEW"}
        </span>
        {visibleRadar && ready && (
          <span className="cinema-footer-radar" aria-label="Rain radar scan">
            <a href="https://www.rainviewer.com/" target="_blank" rel="noreferrer">RainViewer</a>
            <time dateTime={radarFrameTime(visibleRadar.time)}>
              {radar.unavailable ? "Last scan · " : radarTileError ? "Partial · " : ""}{radarScanLabel(visibleRadar.time)}
            </time>
          </span>
        )}
        <div className="cinema-credits" ref={globeCredits} />
      </footer>
    </main>
  );
}
