import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  ArrowDown,
  ArrowLeft,
  ArrowUpRight,
  ArrowUp,
  Bookmark,
  Camera,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  CloudLightning,
  Crosshair,
  Download,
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
  GlobeTraffic,
  GlobeView,
  ImmersiveGlobeHandle,
} from "./ImmersiveGlobe";
import SatelliteTimeline from "./SatelliteTimeline";
import ImmersiveFlightPanel from "./ImmersiveFlightPanel";
import FlightSourceStatus from "./FlightSourceStatus";
import ImmersiveCameraPanel from "./ImmersiveCameraPanel";
import ImmersiveSourceHealth from "./ImmersiveSourceHealth";
import ImmersiveLocalWeather from "./ImmersiveLocalWeather";
import ImmersiveRadar from "./ImmersiveRadar";
import { radarFrameTime } from "./radarFrames.js";
import { useRadarFrames } from "./useRadarFrames";
import { atlasUnderGlobe, type AtlasView } from "./mapViewHandoff.js";
import ImmersiveEarthquakePanel from "./ImmersiveEarthquakePanel";
import ImmersiveFlightDetails from "./ImmersiveFlightDetails";
import SatellitePanel from "./SatellitePanel";
import { useSatelliteTracking } from "./useSatelliteTracking";
import GlobeLoader from "./GlobeLoader";
import { fetchStorms, type StormSnapshot } from "./storms";
import { createId } from "./id";
import { validSatelliteDate } from "./satelliteImagery";
import {
  defaultSceneDuration,
  directorSceneLimit,
  normalizeDirectorScenes,
  serializeDirectorScenes,
  type DirectorScene,
} from "./directorScenes.js";
import DirectorDurationInput from "./DirectorDurationInput";
import { observedFlightSegments } from "./observedFlightTrail.js";
import { sharedCameraUrl, sharedGlobeViewUrl } from "./sharedGlobeView.js";
import { hasCameraPlayer, isContinuousWebcam } from "./cameras";
import type { BasemapStatus } from "./globeBasemap";
import {
  automaticScanIntervalMs,
  suggestAutomaticScan,
} from "./automaticFlightScan.js";
import "./immersive-workspace.css";
import "./immersive-local-weather.css";

const CameraPlayer = lazy(() => import("./CameraPlayer"));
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
  cameras,
  cameraCatalogs,
  onLoadCameraCatalogs,
  sharedView,
  sharedCameraId,
  entryItem,
  watchIds,
  savedFlightRecords,
  onToggleSaved,
  feed,
  area,
  paused,
  refreshing,
  radarEnabled,
  onRadarEnabled,
  onRefresh,
  onRegion,
  onExit,
}: {
  flights: Observation[];
  flightHistory: Observation[];
  cameras: CameraSource[];
  cameraCatalogs: (FeedResult | undefined)[];
  onLoadCameraCatalogs: () => Promise<unknown>;
  sharedView?: GlobeView;
  sharedCameraId?: string;
  entryItem?: Observation;
  watchIds: readonly string[];
  savedFlightRecords: Observation[];
  onToggleSaved: (flight: Observation) => void;
  feed?: FeedResult;
  area: FlightArea;
  paused: boolean;
  refreshing: boolean;
  radarEnabled: boolean;
  onRadarEnabled: (enabled: boolean) => void;
  onRefresh: () => void;
  onRegion: (area: FlightArea) => void;
  onExit: (item?: Observation, view?: AtlasView) => void;
}) {
  const globe = useRef<ImmersiveGlobeHandle>(null);
  const toolButtons = useRef<Partial<Record<Panel, HTMLButtonElement>>>({});
  const shareButton = useRef<HTMLButtonElement>(null);
  const shareClose = useRef<HTMLButtonElement>(null);
  const cameraClose = useRef<HTMLButtonElement>(null);
  const quakeClose = useRef<HTMLButtonElement>(null);
  const flightClose = useRef<HTMLButtonElement>(null);
  const trafficButton = useRef<HTMLButtonElement>(null);
  const trafficClose = useRef<HTMLButtonElement>(null);
  const viewBeforeSelection = useRef<GlobeView | undefined>(undefined);
  const [panel, setPanel] = useState<Panel>("flights");
  const [panelOpen, setPanelOpen] = useState(
    () => !window.matchMedia("(max-width: 700px) and (orientation: portrait)").matches,
  );
  const [trafficOpen, setTrafficOpen] = useState(false);
  const [traffic, setTraffic] = useState<GlobeTraffic>();
  const [ready, setReady] = useState(false);
  const [quality, setQuality] = useState<GlobeQuality>(() => {
    try {
      const saved = JSON.parse(
        localStorage.getItem("turboworld.renderQuality") || '"4k"',
      );
      return ["4k", "native", "speed", "auto"].includes(saved) ? saved : "4k";
    } catch {
      return "4k";
    }
  });
  const [globeError, setGlobeError] = useState("");
  const [basemapStatus, setBasemapStatus] = useState<BasemapStatus>("loading");
  const [selectedId, setSelectedId] = useState<string>();
  const [showTrack, setShowTrack] = useState(true);
  const [selectedSnapshot, setSelectedSnapshot] = useState<Observation>();
  const [reportNow, setReportNow] = useState(Date.now);
  const [mode, setMode] = useState<"orbit" | "follow" | "cockpit">("orbit");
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
  const [split, setSplit] = useState(0.5);
  const [storms, setStorms] = useState<StormSnapshot>();
  const [stormMode, setStormMode] = useState<"active" | "archive">("active");
  const [weatherVisible, setWeatherVisible] = useState(false);
  const [weatherVisited, setWeatherVisited] = useState(false);
  const [spaceVisited, setSpaceVisited] = useState(false);
  const satellite = useSatelliteTracking(spaceVisited, paused);
  const [radarTime, setRadarTime] = useState<number>();
  const [radarOpacity, setRadarOpacity] = useState(0.62);
  const [radarAttempt, setRadarAttempt] = useState(0);
  const [radarTileError, setRadarTileError] = useState(false);
  const radar = useRadarFrames(radarEnabled && !date, radarAttempt);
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
  const [stormLoading, setStormLoading] = useState(false);
  const [stormError, setStormError] = useState("");
  const [stormAttempt, setStormAttempt] = useState(0);
  const [camera, setCamera] = useState<CameraSource>();
  const [cameraRecording, setCameraRecording] = useState(false);
  const [cameraPanelVisited, setCameraPanelVisited] = useState(false);
  const [sharedCameraMissing, setSharedCameraMissing] = useState(false);
  const handledCameraLink = useRef(false);
  const requestedCameraLinkCatalogs = useRef(false);
  const openedEntryItem = useRef(false);
  const [cameraCatalogLoading, setCameraCatalogLoading] = useState(false);
  const [visibleCameras, setVisibleCameras] = useState<CameraSource[]>([]);
  const cameraCatalogsResolved = cameraCatalogs.every(Boolean);
  const cameraIndex = camera
    ? visibleCameras.findIndex((item) => item.id === camera.id)
    : -1;
  const pendingSharedCamera = useMemo(
    () =>
      sharedCameraId
        ? cameras.find(
            (item) => item.id === sharedCameraId && hasCameraPlayer(item),
          )
        : undefined,
    [cameras, sharedCameraId],
  );
  const [shots, setShots] = useState<DirectorScene[]>(savedShots);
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
  const selected =
    flights.find((flight) => flight.id === selectedId) ||
    (selectedSnapshot?.id === selectedId ? selectedSnapshot : undefined);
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
  const globeItems = useMemo(() => {
    if (quakeMode) return visibleQuakes;
    if (panel === "cameras") {
      if (camera && !visibleCameras.some((item) => item.id === camera.id))
        return [...visibleCameras, camera];
      return visibleCameras;
    }
    const mapped = flightMapIds
      ? flights.filter((item) => flightMapIds.has(item.id))
      : flights;
    if (selected && !mapped.some((flight) => flight.id === selected.id))
      return [...mapped, selected];
    return mapped;
  }, [
    camera,
    visibleCameras,
    flights,
    panel,
    selected,
    quakeMode,
    visibleQuakes,
    flightMapIds,
  ]);
  useEffect(() => {
    if (!selectedId) return;
    const current = flights.find((flight) => flight.id === selectedId);
    if (current) setSelectedSnapshot(current);
  }, [flights, selectedId]);
  useEffect(() => {
    if (!selectedId) return;
    const timer = window.setInterval(() => setReportNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [selectedId]);
  useEffect(() => {
    if (!sharedCameraId || handledCameraLink.current || !ready) return;
    if (pendingSharedCamera) {
      handledCameraLink.current = true;
      setPanel("cameras");
      setCameraPanelVisited(true);
      chooseCamera(pendingSharedCamera);
      return;
    }
    if (!cameraCatalogsResolved && !requestedCameraLinkCatalogs.current) {
      requestedCameraLinkCatalogs.current = true;
      loadCameraCatalogs();
      return;
    }
    if (cameraCatalogLoading || !cameraCatalogsResolved) return;
    handledCameraLink.current = true;
    setSharedCameraMissing(true);
    setPanel("cameras");
    setPanelOpen(true);
    setCameraPanelVisited(true);
  }, [
    sharedCameraId,
    pendingSharedCamera,
    ready,
    cameraCatalogLoading,
    cameraCatalogsResolved,
  ]);
  useEffect(() => {
    if (!entryItem || !ready || openedEntryItem.current) return;
    openedEntryItem.current = true;
    if (entryItem.kind === "flights") chooseFlight(entryItem);
    else if (entryItem.kind === "cameras" && hasCameraPlayer(entryItem)) {
      setPanel("cameras");
      setCameraPanelVisited(true);
      chooseCamera(entryItem);
    }
  }, [entryItem, ready]);
  useEffect(() => {
    if (isCameraOpen) cameraClose.current?.focus({ preventScroll: true });
  }, [isCameraOpen]);
  useEffect(() => {
    if (isShareOpen) shareClose.current?.focus({ preventScroll: true });
  }, [isShareOpen]);
  useEffect(() => {
    if (isQuakeOpen) quakeClose.current?.focus({ preventScroll: true });
  }, [isQuakeOpen]);
  useEffect(() => {
    if (!trafficOpen) return;
    trafficClose.current?.focus({ preventScroll: true });
    const refreshTraffic = () => {
      const next = globe.current?.getTraffic();
      if (!next) return;
      setTraffic((prior) =>
        prior && prior.shown === next.shown && prior.inView === next.inView &&
        prior.nearest.length === next.nearest.length &&
        prior.nearest.every((plane, index) => plane === next.nearest[index])
          ? prior
          : next,
      );
    };
    refreshTraffic();
    const refreshTimer = window.setInterval(refreshTraffic, 1500);
    return () => window.clearInterval(refreshTimer);
  }, [trafficOpen]);
  useEffect(() => {
    if (selectedId && window.innerWidth <= compactFlightWidth)
      flightClose.current?.focus({ preventScroll: true });
  }, [selectedId]);
  useEffect(() => {
    const closePanel = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (shareLink) {
        setShareLink("");
        shareButton.current?.focus({ preventScroll: true });
      } else if (trafficOpen) {
        setTrafficOpen(false);
        trafficButton.current?.focus({ preventScroll: true });
      } else if (selectedQuake) {
        setSelectedQuake(undefined);
        setPanelOpen(true);
        toolButtons.current.weather?.focus({ preventScroll: true });
      } else if (camera) {
        if (cameraRecording) return;
        setCamera(undefined);
        setPanelOpen(true);
        if (!cameraCatalogLoading && !cameraCatalogsResolved)
          loadCameraCatalogs();
        toolButtons.current.cameras?.focus({ preventScroll: true });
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
    cameraCatalogLoading,
    cameraCatalogsResolved,
    selectedId,
    selectedQuake,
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
  const reportAge = selected?.time
    ? Math.max(
        0,
        Math.floor((reportNow - new Date(selected.time).getTime()) / 1000),
      )
    : null;
  const canTrack =
    typeof selected?.details?.altitude === "number" &&
    Number.isFinite(selected.details.altitude) &&
    selected.details.altitude > 0;
  useEffect(() => {
    try {
      localStorage.setItem("turboworld.director", JSON.stringify(shots));
    } catch {
      setMessage(
        "Your browser could not save scenes. Export them to keep a copy.",
      );
    }
  }, [shots]);
  useEffect(() => {
    if (!weatherVisited) return;
    const controller = new AbortController();
    setStormLoading(true);
    setStormError("");
    setStorms(undefined);
    fetchStorms(stormMode, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setStorms(result);
      })
      .catch((error) => {
        if (!controller.signal.aborted) setStormError(error.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setStormLoading(false);
      });
    return () => controller.abort();
  }, [weatherVisited, stormMode, stormAttempt]);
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
    if (!selectedId && mode === "orbit")
      viewBeforeSelection.current = globe.current?.getView();
    setTrafficOpen(false);
    setPlaying(false);
    setSelectedId(flight.id);
    setSelectedSnapshot(flight);
    setReportNow(Date.now());
    setMode(
      typeof flight.details?.altitude === "number" &&
        flight.details.altitude > 0
        ? nextMode
        : "orbit",
    );
    setCamera(undefined);
    if (window.innerWidth <= compactFlightWidth) setPanelOpen(false);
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
      lat: Number(flight.lat.toFixed(4)),
      lon: Number(flight.lon.toFixed(4)),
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
  function maybeScanAfterMove(view: GlobeView) {
    cancelAutomaticScan();
    if (
      !autoScan ||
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
    const center = item ? undefined : globe.current?.getMapCenter();
    const view = center ? globe.current?.getView() : undefined;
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
  function loadCameraCatalogs() {
    setCameraCatalogLoading(true);
    void onLoadCameraCatalogs().finally(() => setCameraCatalogLoading(false));
  }
  function chooseCamera(item: CameraSource) {
    if (cameraRecording) return;
    setShareLink("");
    setCameraRecording(false);
    setCamera(item);
    setSelectedId(undefined);
    setMode("orbit");
    setPlaying(false);
    if (window.innerWidth <= 700) setPanelOpen(false);
    globe.current?.flyTo({
      lon: item.lon,
      lat: item.lat,
      height: 8000,
      heading: 0,
      pitch: -90,
      duration: 0.7,
    });
  }
  function chooseQuake(item: Observation) {
    setSelectedQuake(item);
    setSelectedId(undefined);
    setMode("orbit");
    setPlaying(false);
    if (window.innerWidth <= 700) setPanelOpen(false);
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
  function captureShot() {
    const view = globe.current?.getView();
    if (!view || shots.length >= directorSceneLimit) return;
    setPlaying(false);
    setShots((previous) => [
      ...previous,
      {
        id: createId(),
        title: shotName.trim() || `Scene ${previous.length + 1}`,
        view,
        duration: defaultSceneDuration,
        date,
        ...(date &&
          comparison &&
          date !== compareDate && { compareDate, split }),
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
    try {
      if (file.size > 200000)
        throw new Error("Choose a scene file smaller than 200 KB.");
      const document = JSON.parse(await file.text());
      const imported = normalizeDirectorScenes(document, validSatelliteDate);
      setPlaying(false);
      setShots(imported);
      setShotIndex(0);
      setMessage(`${imported.length} scenes imported.`);
    } catch (error) {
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
  return (
    <main className="cinema-workspace">
      <GlobeLoader
        ref={globe}
        items={globeItems}
        satellitePosition={satellite.position}
        satelliteHeld={
          satellite.state === "held" || satellite.state === "paused"
        }
        orbitPath={satellite.orbitPath}
        selectedId={quakeMode ? selectedQuake?.id : panel === "cameras" ? camera?.id : selectedId}
        track={showTrack && mode !== "cockpit" ? selectedTrack : undefined}
        onSelect={(item) => {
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
          showCoverage && panel !== "cameras" && !quakeMode ? area : undefined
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
        onReady={() => {
          setReady(true);
          globe.current?.flyTo({
            ...(sharedView || {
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
          aria-label="TurboWorld globe overview"
        >
          <span>T</span>
          <strong>
            TURBOWORLD<small>GLOBAL OBSERVATION</small>
          </strong>
        </button>
        <FlightSourceStatus feed={feed} paused={paused} variant="header" />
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
          <option value="4k">4K</option>
          <option value="auto">Auto</option>
          <option value="native">Native</option>
          <option value="speed">Speed</option>
        </select>
        <button
          className="cinema-exit"
          aria-label="Atlas & tools"
          disabled={cameraRecording}
          onClick={openAtlasView}
        >
          <ArrowLeft size={16} />
          <span className="cinema-exit-full">Atlas & tools</span>
          <span className="cinema-exit-compact" aria-hidden="true">
            Atlas
          </span>
        </button>
      </header>
      {date && comparison && (
        <div
          className="cinema-compare-divider"
          style={{ left: `${split * 100}%` }}
          aria-hidden="true"
        >
          <span>
            {date} | {compareDate}
          </span>
        </div>
      )}
      <nav className="cinema-nav" aria-label="3D workspace tools">
        {tabs.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            ref={(element) => {
              if (element) toolButtons.current[id] = element;
            }}
            disabled={cameraRecording}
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
              if (id === "cameras") {
                setCameraPanelVisited(true);
                if (
                  !cameraCatalogLoading &&
                  cameraCatalogs.some(
                    (catalog) => !catalog || catalog.status === "unavailable",
                  )
                )
                  loadCameraCatalogs();
              }
              if (id === "cameras" && panel !== "cameras") {
                setMode("orbit");
                setSelectedId(undefined);
                setPlaying(false);
                if (selectedId) restoreBeforeSelection();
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
              <SatellitePanel tracking={satellite} onLocate={locateStation} />
            )}
            {panel === "imagery" && (
              <>
                <div className="cinema-panel-heading">
                  <span>
                    <Layers3 size={17} /> SATELLITE IMAGERY
                  </span>
                </div>
                <SatelliteTimeline
                  date={date}
                  onDate={setDate}
                  compareDate={compareDate}
                  onCompareDate={setCompareDate}
                  comparison={comparison}
                  onComparison={setComparison}
                  split={split}
                  onSplit={setSplit}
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
              <ImmersiveSourceHealth
                feed={feed}
                area={area}
                paused={paused}
                refreshing={refreshing}
                onRefresh={onRefresh}
                cameraCatalogs={cameraCatalogs}
                cameraCatalogLoading={cameraCatalogLoading}
                onLoadCameraCatalogs={loadCameraCatalogs}
              />
            )}
            {panel === "director" && (
              <>
                <div className="cinema-panel-heading">
                  <span>
                    <Clapperboard size={17} /> DIRECTOR MODE
                  </span>
                  <Film size={18} />
                </div>
                <p className="cinema-muted">
                  Frame the globe, capture a scene, then play your camera
                  sequence.
                </p>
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
                  </div>
                ))}
                {!shots.length && (
                  <div className="cinema-director-empty">
                    <Clapperboard size={28} />
                    <p>Your saved views appear here.</p>
                  </div>
                )}
                {message && (
                  <p className="cinema-source" role="status">
                    {message}
                  </p>
                )}
              </>
            )}
          </section>
        )}
      <section
        className="cinema-panel"
        aria-label="Flights controls"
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
                  <span>{stormError}</span>
                  <button
                    type="button"
                    onClick={() => setStormAttempt((number) => number + 1)}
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
          className="cinema-panel"
          aria-label="Cameras controls"
          hidden={panel !== "cameras" || !panelOpen}
        >
          {sharedCameraMissing && (
            <p className="cinema-notice" role="status">
              This shared camera isn’t in the available listings. Search below
              for another view.
            </p>
          )}
          <ImmersiveCameraPanel
            cameras={cameras}
            watchIds={watchIds}
            onToggleSaved={onToggleSaved}
            selectedId={camera?.id}
            catalogPending={cameraCatalogLoading}
            onSelect={chooseCamera}
            onVisibleCameras={setVisibleCameras}
            getNearbyCenter={() => globe.current?.getMapCenter()}
          />
          {!cameraCatalogLoading &&
            cameraCatalogs.some(
              (catalog) => catalog?.status === "unavailable",
            ) && (
              <div className="cinema-notice cinema-search-retry" role="status">
                <span>Some traffic camera listings are unavailable.</span>
                <button type="button" onClick={loadCameraCatalogs}>
                  Retry
                </button>
              </div>
            )}
        </section>
      )}
      {ready && mode === "orbit" && !camera && !selected && (
        <div className="cinema-map-zoom" role="group" aria-label="Globe zoom">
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
          <button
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
          </button>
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
        <section className="cinema-traffic-popup" aria-label="Planes in view">
          <header>
            <div>
              <strong>Planes in view</strong>
              {traffic && traffic.inView > 0 && (
                <p>{traffic.shown} shown · {traffic.inView} reports in view</p>
              )}
            </div>
            <button
              type="button"
              ref={trafficClose}
              aria-label="Close planes in view"
              onClick={() => {
                setTrafficOpen(false);
                trafficButton.current?.focus({ preventScroll: true });
              }}
            >
              <X size={17} />
            </button>
          </header>
          {traffic?.nearest.length ? (
            <ul>
              {traffic.nearest.map((plane) => (
                <li key={plane.id}>
                  <button type="button" onClick={() => chooseFlight(plane)}>
                    <Plane size={16} aria-hidden="true" />
                    <strong>{plane.title}</strong>
                    <small>{telemetry(plane.details?.altitude, "ft")}</small>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="cinema-muted">No flight reports in this view.</p>
          )}
          <button type="button" className="cinema-traffic-scan" onClick={() => {
            setTrafficOpen(false);
            setPanelOpen(true);
            scanAircraftHere();
            toolButtons.current.flights?.focus({ preventScroll: true });
          }}>
            <Crosshair size={16} aria-hidden="true" /> Scan this area
          </button>
        </section>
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
          disabled={!canTrack}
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
          className={`cinema-flight-hud ${mode === "cockpit" ? "cockpit" : ""}`}
          aria-label="Selected 3D flight"
        >
          <div>
            <Plane size={18} />
            <strong>{selected.title}</strong>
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
              <dd>{telemetry(selected.details?.altitude, "ft")}</dd>
            </div>
            <div>
              <dt>Ground speed</dt>
              <dd>{telemetry(selected.details?.speed, "kt")}</dd>
            </div>
            <div>
              <dt>Heading</dt>
              <dd>{telemetry(selected.details?.heading, "°")}</dd>
            </div>
          </dl>
          <time>
            {selected.time
              ? new Date(selected.time).toUTCString()
              : "Source time unavailable"}
          </time>
          {reportAge !== null && (
            <small className={reportAge > 15 ? "cinema-report-held" : ""}>
              {reportAge > 15 ? "Position held" : "Recent source report"} ·{" "}
              {reportAge}s ago
            </small>
          )}
          <ImmersiveFlightDetails
            key={selected.id}
            aircraft={selected}
            history={selectedTrack}
          />
          <small>Between-report motion estimated for up to 15 seconds</small>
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
            <strong>{camera.title}</strong>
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
                if (!cameraCatalogLoading && !cameraCatalogsResolved)
                  loadCameraCatalogs();
                toolButtons.current.cameras?.focus({ preventScroll: true });
              }}
            >
              <X size={18} />
            </button>
          </header>
          {cameraIndex >= 0 && visibleCameras.length > 1 && (
            <div className="cinema-camera-navigation">
              <button
                type="button"
                disabled={cameraRecording || cameraIndex === 0}
                aria-label="Previous camera"
                onClick={() => chooseCamera(visibleCameras[cameraIndex - 1])}
              >
                <ChevronLeft size={18} />
              </button>
              <span>
                {cameraIndex + 1} of {visibleCameras.length.toLocaleString()}
              </span>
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
          )}
          <Suspense fallback={<p>Opening camera…</p>}>
            <CameraPlayer
              key={camera.id}
              camera={camera}
              onRecordingChange={setCameraRecording}
            />
          </Suspense>
        </aside>
      )}
      {globeError && (
        <div className="cinema-error" role="status">
          <span>{globeError}</span>
          <button onClick={() => onExit()}>Open Atlas</button>
        </div>
      )}
      <footer className="cinema-footer">
        <span className={`cinema-footer-view${showFooterFlightStatus ? " has-flight-status" : ""}`}>
          <span className="cinema-footer-view-label">
            {playing
              ? `DIRECTOR · ${shotIndex + 1} / ${shots.length}`
              : mode === "cockpit"
                ? "COCKPIT VIEW"
                : "3D SATELLITE GLOBE"}
          </span>
          {showFooterFlightStatus && (
            <FlightSourceStatus feed={feed} paused={paused} variant="footer" />
          )}
        </span>
        <span>
          {date
            ? `NASA GIBS · ${date}`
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
              {radarFrameTime(visibleRadar.time).slice(11, 16)} UTC
            </time>
          </span>
        )}
      </footer>
    </main>
  );
}
