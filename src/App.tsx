import {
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
  Compass,
  Crosshair,
  Database,
  Expand,
  ExternalLink,
  Flame,
  Globe2,
  Layers3,
  LayoutDashboard,
  LocateFixed,
  MapPin,
  Maximize2,
  Minus,
  MoreHorizontal,
  Pause,
  Plane,
  Play,
  Plus,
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
import DetailCard from "./DetailCard";
import SourceDetailCard from "./SourceDetailCard";
import ExplorerControls from "./ExplorerControls";
import CameraNavigator from "./CameraNavigator";
import { exploreItems, matchesFlightFilter } from "./explorer.js";
import { useLiveFeeds } from "./useLiveFeeds";
import { UtcClock, MotionReadout, type MotionStatus } from "./LiveIndicators";
import AnalystDesk from "./AnalystDesk";
import { countryObservations } from "./countries";
import { featuredCameras, featuredStreams } from "./featuredCameras";
import LiveFlightPanel, {
  freshMovingFlights,
  type FlightArea,
} from "./LiveFlightPanel";
import { requestFeed } from "./feedRequest.js";
import { readSharedCameraId, readSharedGlobeView } from "./sharedGlobeView.js";
import { globeOverAtlas, type AtlasView } from "./mapViewHandoff.js";
import {
  cameraSourceLabel,
  isContinuousWebcam,
  isVerifiedLiveCamera,
  matchesCameraFilter,
  type CameraFilter,
} from "./cameras";
const Extensions = lazy(() => import("./Extensions"));
const ImmersiveWorkspace = lazy(() => import("./ImmersiveWorkspace"));
const WorldMap = lazy(() => import("./WorldMap"));
import {
  layerGroups,
  layers,
  staticObservations,
  starterCameras,
} from "./catalog";
import {
  answerQuestion,
  evaluateAlerts,
  trackHistory,
  haversineKm,
} from "./workspace.js";
import type {
  Camera,
  ExtensionMode,
  Fence,
  FeedResult,
  Observation,
} from "./types";

function read<T>(key: string, fallback: T): T {
  try {
    const v = JSON.parse(localStorage.getItem(`turboworld.${key}`) || "null");
    return v ?? fallback;
  } catch {
    return fallback;
  }
}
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
  } catch {
    /* Storage may be full or unavailable. Session state still works. */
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
  power: Zap,
  markets: Activity,
  weather: CloudSun,
  countries: Globe2,
  radar: CloudSun,
  broadcasts: Radio,
};
const colorByKind: Record<string, string> = Object.fromEntries(
  layers.map((l) => [l.id, l.color]),
);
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
async function feed(
  kind: string,
  params: Record<string, string | number> = {},
): Promise<FeedResult> {
  const q = new URLSearchParams({
    kind,
    ...Object.fromEntries(
      Object.entries(params).map(([k, v]) => [k, String(v)]),
    ),
  });
  const { result } = await requestFeed(`/api/feed?${q}`);
  return result;
}

export default function App() {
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
    ...(read("clarityVersion", 0) < 2
      ? { places: false, catalogAirports: false }
      : {}),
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
    read("imported", []),
  );
  const [fences, setFences] = useState<Fence[]>(() => read("fences", []));
  const [watchIds, setWatchIds] = useState<string[]>(() =>
    read("watchIds", []),
  );
  const [watchRecords, setWatchRecords] = useState<Record<string, Observation>>(
    () => read("watchRecords", {}),
  );
  const [selected, setSelected] = useState<Observation | null>(null);
  const [extension, setExtension] = useState<ExtensionMode | null>(null);
  const [rightTab, setRightTab] = useState("flights");
  const [mapMode, setMapMode] = useState<"flights" | "world">("flights");
  const pendingFlightFocus = useRef(false);
  const [atlasEntry, setAtlasEntry] = useState<AtlasView>();
  const [globeEntry, setGlobeEntry] = useState<Observation>();
  const [sideTab, setSideTab] = useState("layers");
  const [layerQuery, setLayerQuery] = useState("");
  const [search, setSearch] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [cities, setCities] = useState<Observation[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [searchRetry, setSearchRetry] = useState(0);
  const [explorerQueries, setExplorerQueries] = useState<
    Record<string, string>
  >({});
  const [explorerSorts, setExplorerSorts] = useState<Record<string, string>>(
    {},
  );
  const [freshOnly, setFreshOnly] = useState(false);
  const [explorerNow, setExplorerNow] = useState(Date.now());
  useEffect(() => {
    if (rightTab !== "flights" || !freshOnly) return;
    setExplorerNow(Date.now());
    const timer = window.setInterval(() => setExplorerNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [rightTab, freshOnly]);
  const [explorerSaved, setExplorerSaved] = useState<Record<string, boolean>>(
    {},
  );
  const savedOnly = Boolean(explorerSaved[rightTab]);
  const setSavedOnly = (value: boolean) =>
    setExplorerSaved((previous) => ({ ...previous, [rightTab]: value }));
  const [explorerLimit, setExplorerLimit] = useState(50);
  const [cameraRecording, setCameraRecording] = useState(false);
  const [globe, setGlobe] = useState(false);
  const [performanceMode, setPerformanceMode] = useState<
    "auto" | "quality" | "performance"
  >(() => read("performanceMode", "auto"));
  const [basemap, setBasemap] = useState(() => read("clearMapStyle", "dark"));
  const [toolsOpen, setToolsOpen] = useState(false);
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
  useEffect(() => {
    if (!toolsOpen) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape") setToolsOpen(false);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [toolsOpen]);
  const [cameraRegion, setCameraRegion] = useState("all");
  const [cameraFilter, setCameraFilter] = useState<CameraFilter>("live");
  const [autoScan, setAutoScan] = useState(true);
  const [flightFilter, setFlightFilter] = useState("airborne");
  const [followId, setFollowId] = useState<string | null>(null);
  const [trackSamples, setTrackSamples] = useState<Observation[]>(() =>
    read("history", []),
  );
  const [radarTime, setRadarTime] = useState("");
  const [styleMenu, setStyleMenu] = useState(false);
  const [measure, setMeasure] = useState(false);
  const [mapReady, setMapReady] = useState(false);
  const [mapError, setMapError] = useState("");
  const [paused, setPaused] = useState(false);
  const [toast, setToast] = useState("");
  const [assistant, setAssistant] = useState(false);
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<{
    text: string;
    items: Observation[];
  } | null>(null);
  const [position, setPosition] = useState({ lat: 28, lon: -22, zoom: 1.65 });
  const [flightCenter, setFlightCenter] = useState<FlightArea>(
    sharedGlobeView?.area || {
      lat: 40.7,
      lon: -74,
    },
  );
  const [showFlightCoverage, setShowFlightCoverage] = useState(false);
  const flightOverviewZoom = compactLayout ? 6 : 6.5;
  const [showMobileLayers, setShowMobileLayers] = useState(false);
  const [showMobilePulse, setShowMobilePulse] = useState(false);
  const [alertOpen, setAlertOpen] = useState(false);
  const [alerts, setAlerts] = useState<any[]>(() => read("alerts", []));
  const historyBuffer = useRef(trackSamples);
  const historySaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flushHistory = useCallback(() => {
    if (historySaveTimer.current) {
      clearTimeout(historySaveTimer.current);
      historySaveTimer.current = null;
    }
    save("history", historyBuffer.current);
  }, []);
  const map = useRef<MapHandle>(null);
  const selectionSequence = useRef(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const pulseRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (pulseRef.current) pulseRef.current.scrollTop = 0;
  }, [rightTab, showMobilePulse]);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const notify = (message: string) => {
    setToast(message);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), 4500);
  };
  const {
    feeds,
    loading,
    refreshing,
    refresh,
    updateFeed,
    loadCameraCatalogs,
  } = useLiveFeeds(flightCenter, paused, !immersive);
  const currentFlightFeed = useMemo(() => {
    const current = feeds.flights;
    if (
      current?.center &&
      haversineKm(
        current.center.lat,
        current.center.lon,
        flightCenter.lat,
        flightCenter.lon,
      ) > 1
    )
      return undefined;
    return current;
  }, [feeds.flights, flightCenter.lat, flightCenter.lon]);
  const savedFlightRecords = useMemo(
    () =>
      watchIds
        .map((id) => watchRecords[id])
        .filter((item) => item?.kind === "flights"),
    [watchIds, watchRecords],
  );
  useEffect(() => {
    if (currentFlightFeed?.status !== "live" || !watchIds.length) return;
    const saved = new Set(watchIds);
    const matching = currentFlightFeed.items.filter((item) =>
      saved.has(item.id),
    );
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
  }, [currentFlightFeed, watchIds]);
  useEffect(() => setCameraRecording(false), [selected?.id]);
  const handleMotionStatus = useCallback((status: MotionStatus) => {
    window.dispatchEvent(
      new CustomEvent("tw-motion-status", {
        detail: { ...status, diagnostics: map.current?.getDiagnostics() },
      }),
    );
  }, []);
  useEffect(() => {
    const c = new AbortController();
    fetch("/catalog-metadata.json", { signal: c.signal })
      .then((r) => {
        if (!r.ok) throw new Error("Catalogue metadata unavailable");
        return r.json();
      })
      .then((meta) => {
        if (
          Number.isInteger(meta.totalRecords) &&
          meta.totalRecords > 0 &&
          meta.counts &&
          Number.isInteger(meta.counts.places) &&
          Number.isInteger(meta.counts.airports)
        )
          setCatalogMeta(meta);
      })
      .catch(() => {});
    return () => c.abort();
  }, []);
  const cameras = useMemo(
    () =>
      [
        ...featuredCameras,
        ...(feeds.cameraLondon?.items || []),
        ...(feeds.cameraCalifornia?.items || []),
        ...cameraExtras,
        ...starterCameras,
      ] as Camera[],
    [cameraExtras, feeds.cameraLondon, feeds.cameraCalifornia],
  );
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
  const observations = useMemo(
    () => [
      ...Object.entries(feeds)
        .flatMap(([key, f]) =>
          key === "flights" ? currentFlightFeed?.items || [] : f.items || [],
        )
        .filter(
          (o) => !["news", "search", "quotes", "cameras"].includes(o.kind),
        ),
      ...staticObservations,
      ...countryObservations,
      ...featuredStreams,
      ...cameras,
      ...imported,
      ...Object.values(watchRecords).filter(
        (o) =>
          ["places", "airports"].includes(o.kind) &&
          !staticObservations.some((r) => r.id === o.id),
      ),
    ],
    [feeds, currentFlightFeed, cameras, imported, watchRecords],
  );
  const visible = useMemo(
    () =>
      observations.filter(
        (o) =>
          enabled[o.kind] &&
          Number.isFinite(o.lat) &&
          Number.isFinite(o.lon) &&
          (o.kind !== "cameras" ||
            (matchesCameraFilter(o, cameraFilter) &&
              (cameraRegion === "all" ||
                o.details?.region === cameraRegion))) &&
          matchesFlightFilter(o, flightFilter),
      ),
    [observations, enabled, cameraRegion, cameraFilter, flightFilter],
  );
  const watchlist = watchIds
    .map((id) => observations.find((o) => o.id === id) || watchRecords[id])
    .filter(Boolean);
  const events = useMemo(
    () =>
      [
        ...(feeds.earthquakes?.items || []).filter(
          (o) => Number(o.details?.magnitude) >= 3,
        ),
        ...(feeds.events?.items || []),
      ].sort(
        (a, b) =>
          new Date(b.time || 0).getTime() - new Date(a.time || 0).getTime(),
      ),
    [feeds],
  );
  const activeCount = Object.entries(enabled).filter(
    ([id, on]) =>
      on && (id !== "custom" || imported.some((o) => o.kind === "custom")),
  ).length;
  const liveCount = Object.values(feeds).filter(
    (f) => f.status === "live",
  ).length;
  const downCount = Object.values(feeds).filter(
    (f) => f.status === "unavailable",
  ).length;
  useEffect(() => {
    const sync = () => setCameraExtras(read("cameras", []));
    window.addEventListener("tw-cameras-changed", sync);
    return () => window.removeEventListener("tw-cameras-changed", sync);
  }, []);
  useEffect(() => {
    save("layers", enabled);
    save("clarityVersion", 2);
    save("basemap", basemap);
    save("clearMapStyle", basemap);
    save("performanceMode", performanceMode);
  }, [enabled, basemap, performanceMode]);
  useEffect(() => {
    save("fences", fences);
  }, [fences]);
  useEffect(() => {
    save("watchIds", watchIds);
    save("watchRecords", watchRecords);
  }, [watchIds, watchRecords]);
  useEffect(() => {
    const live = Object.values(feeds)
      .flatMap((f) => (f.status === "live" ? f.items : []))
      .filter((o) => ["flights", "iss"].includes(o.kind) && !o.details?.modelBased);
    if (live.length) {
      const next = trackHistory(historyBuffer.current, live);
      historyBuffer.current = next;
      setTrackSamples(next);
      if (!historySaveTimer.current)
        historySaveTimer.current = setTimeout(flushHistory, 20000);
    }
  }, [feeds.flights, feeds.iss, flushHistory]);
  useEffect(() => {
    window.addEventListener("pagehide", flushHistory);
    window.addEventListener("tw-history-flush", flushHistory);
    return () => {
      window.removeEventListener("pagehide", flushHistory);
      window.removeEventListener("tw-history-flush", flushHistory);
      flushHistory();
    };
  }, [flushHistory]);
  useEffect(() => {
    if (extension) flushHistory();
  }, [extension, flushHistory]);
  useEffect(() => {
    if (!fences.length) return;
    try {
      const match = evaluateAlerts(
        Object.values(feeds)
          .filter((f) => f.status === "live")
          .flatMap((f) => f.items)
          .filter((o) => o.kind !== "news"),
        fences,
        read("seenAlerts", []),
      );
      if (match.alerts.length) {
        save("seenAlerts", match.seenIds);
        setAlerts((previous) => {
          const next = [...match.alerts, ...previous].slice(0, 250);
          save("alerts", next);
          return next;
        });
        notify(
          `${match.alerts.length} new match${match.alerts.length === 1 ? "" : "es"} in your geofences`,
        );
        if (
          typeof Notification !== "undefined" &&
          Notification.permission === "granted" &&
          !quietNow()
        ) {
          new Notification("TurboWorld area match", {
            body: `${match.alerts[0].title} · ${match.alerts[0].fenceName}`,
          });
        }
      }
    } catch {
      /* Ignore malformed previously saved fences. */
    }
  }, [fences, feeds]);
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        searchRef.current?.focus();
        setSearchOpen(true);
      }
      if (e.key === "Escape") {
        setExtension(null);
        setSelected(null);
        setSearchOpen(false);
        setAssistant(false);
        setStyleMenu(false);
        setAlertOpen(false);
        setShowMobileLayers(false);
        setShowMobilePulse(false);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);
  useEffect(() => {
    if (search.trim().length < 2) {
      setCities([]);
      setSearching(false);
      setSearchError("");
      return;
    }
    const controller = new AbortController();
    setCities([]);
    setSearchError("");
    setSearching(true);
    const timer = setTimeout(async () => {
      try {
        const { result } = await requestFeed(
          `/api/feed?kind=search&q=${encodeURIComponent(search.trim())}`,
          { signal: controller.signal },
        );
        if (!controller.signal.aborted) {
          setCities(result.items || []);
          if (result.status === "unavailable")
            setSearchError(
              result.error || "Place search is temporarily unavailable.",
            );
        }
      } catch (error) {
        if (!controller.signal.aborted)
          setSearchError(
            error instanceof Error
              ? error.message
              : "Place search is temporarily unavailable.",
          );
      } finally {
        if (!controller.signal.aborted) setSearching(false);
      }
    }, 450);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [search, searchRetry]);
  useEffect(() => {
    if (!mapReady || mapMode !== "flights" || !pendingFlightFocus.current)
      return;
    pendingFlightFocus.current = false;
    map.current?.flyTo(flightCenter.lon, flightCenter.lat, flightOverviewZoom);
  }, [flightCenter, flightOverviewZoom, mapMode, mapReady]);
  useEffect(() => {
    if (selected?.kind !== "flights") return;
    const current = currentFlightFeed?.items.find((o) => o.id === selected.id);
    if (current) {
      setSelected((previous) =>
        previous?.id === current.id ? current : previous,
      );
    }
  }, [currentFlightFeed, selected?.id, selected?.kind]);
  useEffect(() => {
    if (!followId) return;
    const current = currentFlightFeed?.items.find((o) => o.id === followId);
    if (current) {
      map.current?.trackTo(
        current.lon,
        current.lat,
        selected?.id === followId
          ? window.innerWidth <= 900
            ? [0, -180]
            : [-170, 0]
          : undefined,
      );
    }
  }, [currentFlightFeed, followId, selected?.id]);
  useEffect(() => {
    if (
      immersive ||
      !mapReady ||
      !autoScan ||
      paused ||
      position.zoom < 4 ||
      followId ||
      mapMode !== "flights"
    )
      return;
    const lon = ((((position.lon + 180) % 360) + 360) % 360) - 180;
    const lat = Math.max(-89, Math.min(89, position.lat));
    if (haversineKm(lat, lon, flightCenter.lat, flightCenter.lon) < 100) return;
    const t = setTimeout(() => {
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
    followId,
    mapMode,
    immersive,
    mapReady,
  ]);
  function cameraJourney(region: string) {
    setMapMode("world");
    pendingFlightFocus.current = false;
    setEnabled((v) => ({ ...v, cameras: true }));
    setCameraRegion(region);
    setCameraFilter(region === "london" ? "clips" : "all");
    setRightTab("cameras");
    map.current?.flyTo(
      region === "london" ? -0.12 : -118.24,
      region === "london" ? 51.51 : 34.05,
      region === "london" ? 11 : 8,
    );
  }
  function showLiveCameras() {
    if (pulseRef.current) pulseRef.current.scrollTop = 0;
    setSelected(null);
    setSearchOpen(false);
    setMapMode("world");
    pendingFlightFocus.current = false;
    setEnabled((v) => ({ ...v, cameras: true }));
    setCameraRegion("all");
    setCameraFilter("live");
    setRightTab("cameras");
    setShowMobilePulse(true);
    setFollowId(null);
    map.current?.reset();
  }
  function showLiveFlights(region?: FlightArea, keepMap = false) {
    if (pulseRef.current) pulseRef.current.scrollTop = 0;
    setShowMobilePulse(false);
    setToolsOpen(false);
    setMapMode("flights");
    setRightTab("flights");
    setPaused(false);
    setFollowId(null);
    setSelected(null);
    setSearchOpen(false);
    selectionSequence.current++;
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
    save(
      "wallIds",
      [selected.id, ...ids.filter((id) => id !== selected.id)].slice(0, 16),
    );
    window.dispatchEvent(new CustomEvent("tw-wall-changed"));
    setExtension("cameras");
    notify("Camera added to your video wall");
  }
  useEffect(() => {
    if (selected?.kind !== "flights" || followId) return;
    const next = feeds.flights?.items.find((i) => i.id === selected.id);
    if (next) setSelected(next);
  }, [feeds.flights, selected?.id]);
  function toggleWatch(id: string, record?: Observation) {
    if (watchIds.includes(id)) {
      setWatchIds((v) => v.filter((i) => i !== id));
      setWatchRecords((records) => {
        const next = { ...records };
        delete next[id];
        return next;
      });
      notify("Removed from your watchlist");
    } else {
      const item = record || observations.find((o) => o.id === id) || selected;
      if (item) setWatchRecords((v) => ({ ...v, [id]: item }));
      setWatchIds((v) => [...v, id]);
      notify("Saved to your watchlist");
    }
  }
  function select(o: Observation, fly = true) {
    if (o.kind === "flights") {
      setMapMode("flights");
      pendingFlightFocus.current = false;
    } else {
      setMapMode("world");
      pendingFlightFocus.current = false;
    }
    selectionSequence.current++;
    setFollowId((current) => (current === o.id ? current : null));
    if (!Number.isFinite(o.lat) || !Number.isFinite(o.lon)) {
      if (["news", "quotes"].includes(o.kind)) {
        setSelected(o);
        setSearchOpen(false);
        setShowMobilePulse(false);
        return;
      }
      const u = safeUrl(o.url);
      if (u) window.open(u, "_blank", "noopener,noreferrer");
      return;
    }
    if (o.kind === "cameras") {
      if (cameraRegion !== "all" && o.details?.region)
        setCameraRegion(String(o.details.region));
      if (!matchesCameraFilter(o, cameraFilter))
        setCameraFilter(
          isContinuousWebcam(o)
            ? "live"
            : o.details?.mediaType === "clip"
              ? "clips"
              : "all",
        );
    }
    setSelected(o);
    setEnabled((old) => ({ ...old, [o.kind]: true }));
    setSearchOpen(false);
    setShowMobilePulse(false);
    if (fly)
      map.current?.flyTo(
        o.lon,
        o.lat,
        o.kind === "cameras"
          ? 12
          : o.kind === "countries"
            ? 3
            : o.kind === "flights"
              ? 9
              : 5,
        o.kind === "flights"
          ? window.innerWidth <= 900
            ? [0, -180]
            : [-170, 0]
          : undefined,
      );
  }
  function openGlobe(item?: Observation) {
    if (cameraRecording) return;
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
    setMapReady(false);
    setAtlasEntry(undefined);
    setPaused(false);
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
        selectionSequence.current++;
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
    setAtlasEntry({
      lat: item.lat,
      lon: item.lon,
      zoom: item.kind === "cameras" ? 11 : item.kind === "flights" ? 8 : 6,
    });
  }
  useEffect(() => {
    if (selected?.kind !== "quotes") return;
    const current = feeds.quotes?.items.find((item) => item.id === selected.id);
    if (current) setSelected(current);
  }, [feeds.quotes, selected?.id]);
  async function location(lat: number, lon: number, title?: string) {
    const requestId = ++selectionSequence.current;
    pendingFlightFocus.current = false;
    setFollowId(null);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90)
      return;
    lon = ((((lon + 180) % 360) + 360) % 360) - 180;
    setSearchOpen(false);
    setSelected({
      id: "selected-location",
      kind: "weather",
      lat,
      lon,
      title: title || "Selected location",
      description: "Loading weather conditions…",
      source: "Open-Meteo",
    });
    try {
      const r = await feed("weather", { lat, lon });
      updateFeed("weather", r);
      if (selectionSequence.current !== requestId) return;
      if (r.items[0])
        setSelected({
          ...r.items[0],
          title: title || `${lat.toFixed(3)}°, ${lon.toFixed(3)}°`,
        });
      else notify(r.error || "Weather is unavailable");
    } catch {
      if (selectionSequence.current === requestId)
        notify("Weather could not be loaded");
    }
  }
  function ask(e?: FormEvent, q = question) {
    e?.preventDefault();
    if (!q.trim()) return;
    setQuestion(q);
    const response = answerQuestion(q, observations);
    setAnswer(response as { text: string; items: Observation[] });
  }
  const searchMatches = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q.length < 2
      ? []
      : observations
          .filter((o) =>
            `${o.title} ${o.description}`.toLowerCase().includes(q),
          )
          .sort((a, b) => {
            const score = (o: Observation) => {
              const t = o.title.toLowerCase();
              return t === q ? 0 : t.startsWith(q) ? 1 : t.includes(q) ? 2 : 3;
            };
            return score(a) - score(b);
          })
          .slice(0, 8);
  }, [observations, search]);
  const prioritizedFlights = useMemo(() => {
    const all = currentFlightFeed?.items || [];
    const fresh = new Set(freshMovingFlights(all).map((item) => item.id));
    return [...all].sort(
      (a, b) =>
        Number(fresh.has(b.id)) - Number(fresh.has(a.id)) ||
        haversineKm(a.lat, a.lon, flightCenter.lat, flightCenter.lon) -
          haversineKm(b.lat, b.lon, flightCenter.lat, flightCenter.lon),
    );
  }, [currentFlightFeed, flightCenter.lat, flightCenter.lon]);
  const cameraCandidates = useMemo(
    () =>
      cameras.filter(
        (camera) =>
          matchesCameraFilter(camera, cameraFilter) &&
          (cameraRegion === "all" || camera.details?.region === cameraRegion),
      ),
    [cameras, cameraFilter, cameraRegion],
  );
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
  const filteredFeed = useMemo(
    () =>
      exploreItems(
        rightTab === "flights"
          ? feedPool.filter((item) => matchesFlightFilter(item, flightFilter))
          : feedPool,
        {
          query: explorerQuery,
          sort: explorerSort,
          onlyFresh: rightTab === "flights" && freshOnly,
          onlySaved:
            ["flights", "cameras", "events"].includes(rightTab) && savedOnly,
          watchIds,
          center: position,
          now: freshOnly ? explorerNow : Date.now(),
        },
      ),
    [
      feedPool,
      rightTab,
      flightFilter,
      explorerQuery,
      explorerSort,
      freshOnly,
      explorerNow,
      savedOnly,
      watchIds,
      position.lat,
      position.lon,
    ],
  );
  const feedList = filteredFeed.slice(0, explorerLimit);
  const activeFeed =
    rightTab === "flights"
      ? currentFlightFeed
      : rightTab === "news"
        ? feeds.news
        : rightTab === "markets"
          ? feeds.quotes
          : rightTab === "events"
            ? feeds.earthquakes || feeds.events
            : undefined;
  const sourcePending = rightTab !== "cameras" && !activeFeed;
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
          cameras={cameras}
          onLoadCameraCatalogs={loadCameraCatalogs}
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
    );
  }
  return (
    <div className={`app-shell ${mapMode}-mode`}>
      <header className="topbar">
        <a className="brand" href="/" aria-label="TurboWorld home">
          <span className="brand-mark">T</span>
          <div>
            <strong>TURBOWORLD</strong>
            <small>THE WORLD, IN VIEW.</small>
          </div>
        </a>
        <nav className="primary-feature-nav" aria-label="TurboWorld sections">
          <button onClick={() => openGlobe()}>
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
              setShowMobilePulse(true);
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
              onClick={() => setToolsOpen(!toolsOpen)}
            >
              <SquareStack size={18} /> Tools <ChevronDown size={13} />
            </button>
            {toolsOpen && (
              <>
                <button
                  className="tools-menu-backdrop"
                  aria-label="Close tools menu"
                  onClick={() => setToolsOpen(false)}
                />
                <nav
                  className="tools-menu"
                  id="unified-tools"
                  aria-label="All TurboWorld tools"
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
                      setShowMobileLayers(true);
                    }}
                  >
                    Map layers & map style
                  </button>
                  <button
                    onClick={() => {
                      setToolsOpen(false);
                      setSideTab("watchlist");
                      setShowMobileLayers(true);
                    }}
                  >
                    Watchlist
                  </button>
                  <button
                    onClick={() => {
                      setToolsOpen(false);
                      setAssistant(true);
                    }}
                  >
                    Local data assistant
                  </button>
                  <button
                    onClick={() => {
                      setToolsOpen(false);
                      setRightTab("news");
                      setShowMobilePulse(true);
                    }}
                  >
                    World news
                  </button>
                  <button
                    onClick={() => {
                      setToolsOpen(false);
                      setRightTab("markets");
                      setShowMobilePulse(true);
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
            onClick={() => setExtension("sources")}
          >
            <span className={`status-dot ${downCount ? "warning" : ""}`} />
            {loading ? "Connecting" : `${liveCount} feeds connected`}
            {!loading && downCount > 0 && (
              <small className="partial-feed-count">
                {" "}
                · {downCount} retrying
              </small>
            )}
          </button>
          <UtcClock />
          <button
            className={`icon-button alerts-button ${alerts.length ? "has-alerts" : ""}`}
            aria-label="Area alerts"
            onClick={() => setAlertOpen(!alertOpen)}
          >
            <Bell size={18} />
            {alerts.length > 0 && <i />}
          </button>
          <button
            className="avatar"
            aria-label="Open workspace settings"
            onClick={() => setExtension("settings")}
          >
            TW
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
                setExtension(null);
                setSelected(null);
              }}
            >
              <Globe2 size={22} />
              <span>Atlas</span>
            </button>
            <button
              className="rail-button"
              title="Analyst workspace"
              aria-label="Analyst workspace"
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
              aria-label="Watchlist"
              onClick={() => {
                setSideTab("watchlist");
                setShowMobileLayers(true);
              }}
            >
              <Bookmark size={21} />
              <span>Saved</span>
            </button>
            <div className="rail-divider" />
            <button
              className="rail-button"
              title="Free extensions"
              aria-label="Free extensions"
              onClick={() => setExtension("extensions")}
            >
              <SquareStack size={21} />
              <span>Tools</span>
            </button>
            <button
              className={`rail-button ${assistant ? "active" : ""}`}
              title="Local data assistant"
              aria-label="Local data assistant"
              onClick={() => setAssistant(!assistant)}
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
              onClick={() => setShowMobileLayers(false)}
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
              onClick={() => setSideTab("layers")}
            >
              <Layers3 size={14} />
              Layers <span>{layers.length}</span>
            </button>
            <button
              className={sideTab === "watchlist" ? "selected" : ""}
              onClick={() => setSideTab("watchlist")}
            >
              <Bookmark size={13} />
              Watchlist <span>{watchIds.length}</span>
            </button>
          </div>
          {sideTab === "layers" ? (
            <>
              <label className="layer-search">
                <Search size={14} />
                <input
                  placeholder="Find a layer…"
                  value={layerQuery}
                  onChange={(e) => setLayerQuery(e.target.value)}
                />
                <span>/</span>
              </label>
              <div className="layer-groups">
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
                          <button
                            key={layer.id}
                            aria-pressed={!!enabled[layer.id]}
                            className={`layer-row ${enabled[layer.id] ? "enabled" : ""} ${layer.mode === "requires-provider" ? "needs-provider" : ""}`}
                            title={layer.description}
                            onClick={() => {
                              if (layer.mode === "requires-provider") {
                                setExtension("sources");
                                return;
                              }
                              if (layer.id === "weather") {
                                setEnabled((v) => ({
                                  ...v,
                                  weather: !v.weather,
                                }));
                                void location(position.lat, position.lon);
                                return;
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
                            {layer.mode === "requires-provider" ? (
                              <span className="connect-label">
                                Connect
                                <ArrowUpRight size={10} />
                              </span>
                            ) : (
                              <>
                                <span className="layer-count">
                                  {layer.id === "radar"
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
                              </>
                            )}
                          </button>
                        ))}
                      </section>
                    )
                  );
                })}
                {imported.length > 0 && (
                  <section className="layer-group">
                    <h3>YOUR DATA</h3>
                    <button
                      className="layer-row enabled"
                      onClick={() => setExtension("export")}
                    >
                      <MapPin size={16} />
                      <span>Imported points</span>
                      <span className="layer-count">{imported.length}</span>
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
                value={globe ? "globe" : "map"}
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
                      {region.replaceAll("-", " ")}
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
                <option value="live">Playback-verified live streams</option>
                <option value="youtube">YouTube alternatives</option>
                <option value="clips">Recent traffic clips</option>
                <option value="snapshots">Updating snapshots</option>
                <option value="all">All camera sources</option>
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
              <button onClick={() => setEnabled({ custom: true })}>
                Clear all
              </button>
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
                followedId={followId ?? undefined}
                globe={globe}
                basemap={basemap}
                measure={measure}
                paused={paused}
                flightCoverage={
                  mapMode === "flights" && showFlightCoverage
                    ? flightCenter
                    : undefined
                }
                performanceMode={performanceMode}
                catalog={catalogKinds.length > 0}
                catalogKinds={catalogKinds}
                onCatalogSelect={(o) => {
                  selectionSequence.current++;
                  setFollowId(null);
                  setSelected(o);
                  setSearchOpen(false);
                }}
                onMotionStatus={handleMotionStatus}
                countries={!!enabled.countries}
                radar={!!enabled.radar}
                onCountry={(id) => {
                  const o = countryObservations.find((o) => o.id === id);
                  if (o) select(o, false);
                }}
                onRadarInfo={setRadarTime}
                showFlightTrails={Boolean(enabled.flightTrails)}
                track={
                  enabled.flightTrails || selected?.kind === "flights"
                    ? trackSamples
                    : undefined
                }
                onSelect={(o) => select(o, false)}
                onLocation={location}
                onMove={(lat, lon, zoom) => setPosition({ lat, lon, zoom })}
                onReady={() => setMapReady(true)}
                onMapError={setMapError}
              />
            </Suspense>
            <div className="map-vignette" />
            <div className="map-search-wrap">
              <div className={`map-search ${searchOpen ? "focused" : ""}`}>
                <Search size={18} />
                <input
                  ref={searchRef}
                  aria-label="Search the world"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setSearchOpen(true);
                  }}
                  onFocus={() => setSearchOpen(true)}
                  placeholder="Search a place, aircraft, or event…"
                />
                <kbd>⌘ K</kbd>
                {search && (
                  <button
                    className="icon-button"
                    aria-label="Clear search"
                    onClick={() => {
                      setSearch("");
                      setCities([]);
                    }}
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
              {searchOpen && (
                <div className="search-results">
                  {search.length < 2 ? (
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
                            map.current?.flyTo(Number(lon), Number(lat), 7);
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
                      {searchMatches.length > 0 && (
                        <span className="micro-label">IN YOUR ATLAS</span>
                      )}
                      {searchMatches.map((o) => (
                        <button key={o.id} onClick={() => select(o)}>
                          <SignalIcon kind={o.kind} />
                          <span>
                            {o.title}
                            <small>{o.source}</small>
                          </span>
                          <ArrowUpRight size={13} />
                        </button>
                      ))}
                      <span className="micro-label">
                        PLACES {searching && "· SEARCHING"}
                      </span>
                      {cities.map((o) => (
                        <button
                          key={o.id}
                          onClick={() => {
                            map.current?.flyTo(o.lon, o.lat, 7);
                            void location(o.lat, o.lon, o.title);
                          }}
                        >
                          <MapPin size={15} />
                          <span>
                            {o.title}
                            <small>{o.description}</small>
                          </span>
                          <ArrowUpRight size={13} />
                        </button>
                      ))}
                      {!searching &&
                        !cities.length &&
                        !searchMatches.length &&
                        !searchError && (
                          <p>
                            No results. Try a city name or an observed callsign.
                          </p>
                        )}
                    </>
                  )}
                  {searchError && (
                    <div className="search-provider-error" role="status">
                      <span>{searchError}</span>
                      <button
                        onClick={() => setSearchRetry((value) => value + 1)}
                      >
                        Retry place search
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
            <div className="map-top-right">
              <button
                className={`live-chip ${paused ? "paused" : ""}`}
                onClick={() => setPaused(!paused)}
                title="Toggle automatic refresh"
              >
                {paused ? <Pause size={11} /> : <span className="status-dot" />}
                {paused
                  ? "PAUSED"
                  : mapMode === "flights"
                    ? feeds.flights?.status === "live"
                      ? "LIVE FLIGHTS"
                      : "CONNECTING FLIGHTS"
                    : liveCount
                      ? "LIVE DATA"
                      : "CONNECTING"}
                <span className="chip-divider" />
                {mapMode === "flights"
                  ? `${n(feeds.flights?.items.length || 0)} REGIONAL REPORTS`
                  : `${n(visible.length)} OBSERVATIONS`}
              </button>
            </div>
            {mapMode === "flights" ? (
              compactLayout ? (
                <LiveFlightPanel
                  feed={currentFlightFeed}
                  center={flightCenter}
                  paused={paused}
                  showCoverage={showFlightCoverage}
                  onCoverage={toggleFlightCoverage}
                  onRegion={showLiveFlights}
                  onRefresh={() => void refresh(false)}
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
            {enabled.radar && radarTime && (
              <div className="radar-timestamp">
                <CloudSun size={12} />
                RADAR · {new Date(radarTime)
                  .toISOString()
                  .slice(11, 16)} UTC <span>RainViewer</span>
              </div>
            )}
            {followId && (
              <button
                className="following-chip"
                onClick={() => setFollowId(null)}
              >
                <Target size={12} />
                Following{" "}
                {feeds.flights?.items.find((o) => o.id === followId)?.title ||
                  followId}
                <X size={12} />
              </button>
            )}
            <div className="map-tools">
              <button
                aria-label="Zoom in"
                title="Zoom in"
                onClick={() => map.current?.zoomIn()}
              >
                <Plus size={19} />
              </button>
              <button
                aria-label="Zoom out"
                title="Zoom out"
                onClick={() => map.current?.zoomOut()}
              >
                <Minus size={19} />
              </button>
              <span />
              <button
                aria-label="Reset world view"
                title="Reset world view"
                onClick={() => map.current?.reset()}
              >
                <Compass size={19} />
              </button>
              <button
                aria-label="Weather at map centre"
                title="Weather at map centre"
                onClick={() => void location(position.lat, position.lon)}
              >
                <LocateFixed size={19} />
              </button>
              <button
                className={measure ? "selected" : ""}
                aria-label="Measure a distance"
                title="Measure a distance"
                onClick={() => {
                  setMeasure(!measure);
                  if (!measure)
                    notify(
                      "Click two points on the map to measure their distance",
                    );
                }}
              >
                <Ruler size={19} />
              </button>
              <button
                aria-label="Create a geofence"
                title="Create a geofence"
                onClick={() => setExtension("fences")}
              >
                <Target size={19} />
              </button>
              <button
                aria-label="Fullscreen map"
                title="Fullscreen map"
                onClick={() => {
                  if (document.fullscreenElement) document.exitFullscreen();
                  else document.querySelector(".map-area")?.requestFullscreen();
                }}
              >
                <Expand size={18} />
              </button>
            </div>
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
              <div className="view-switch">
                <button
                  className={!globe ? "active" : ""}
                  onClick={() => setGlobe(false)}
                >
                  <Layers3 size={13} />
                  2D MAP
                </button>
                <button
                  className={globe ? "active" : ""}
                  onClick={() => setGlobe(true)}
                >
                  <Globe2 size={14} />
                  3D GLOBE
                </button>
              </div>
              <div className="basemap-control">
                <button
                  className="basemap-button"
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
                  <div className="style-menu">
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
            <div className="coordinate-readout">
              <Crosshair size={11} /> {Math.abs(position.lat).toFixed(3)}°{" "}
              {position.lat >= 0 ? "N" : "S"} <span>/</span>{" "}
              {Math.abs(position.lon).toFixed(3)}°{" "}
              {position.lon >= 0 ? "E" : "W"}{" "}
              <span>· Z {position.zoom.toFixed(1)}</span>
            </div>
            {loading && (
              <div className="connection-status">
                <span className="spinner" />
                Connecting public observation feeds…
              </div>
            )}
            {mapError && (
              <div className="map-error">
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
                Click two points to measure
                <button onClick={() => setMeasure(false)}>Done</button>
              </div>
            )}
            {selected &&
              (["news", "quotes"].includes(selected.kind) ? (
                <SourceDetailCard
                  item={selected}
                  onClose={() => setSelected(null)}
                />
              ) : (
                <DetailCard
                  item={selected}
                  items={observations}
                  watched={watchIds.includes(selected.id)}
                  following={followId === selected.id}
                  onWatch={() => toggleWatch(selected.id)}
                  onFollow={() =>
                    setFollowId((id) =>
                      id === selected.id ? null : selected.id,
                    )
                  }
                  onClose={() => setSelected(null)}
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
                        cameraId={selected.id}
                        cameras={
                          rightTab === "cameras"
                            ? (filteredFeed as Camera[])
                            : cameraCandidates
                        }
                        disabled={cameraRecording}
                        onSelect={(camera) => select(camera)}
                      />
                    ) : undefined
                  }
                  onCameraRecordingChange={setCameraRecording}
                  onWall={addToWall}
                  onFence={() => {
                    setFences((v) => [
                      ...v,
                      {
                        id: createId(),
                        name: `Around ${selected.title.slice(0, 38)}`,
                        lat: selected.lat,
                        lon: selected.lon,
                        radiusKm: 100,
                      },
                    ]);
                    notify("100 km watch zone created");
                  }}
                />
              ))}
            {assistant && (
              <section className="assistant-panel">
                <header>
                  <span>
                    <Sparkles size={16} />
                    Ask TurboWorld
                  </span>
                  <button
                    className="icon-button"
                    aria-label="Close data assistant"
                    onClick={() => setAssistant(false)}
                  >
                    <X size={16} />
                  </button>
                </header>
                <div className="assistant-content">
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
                  Local data search · no AI model connected
                </small>
              </section>
            )}
            <button
              className="mobile-layer-toggle"
              onClick={() => setShowMobileLayers(true)}
            >
              <Layers3 size={16} />
              Layers <span>{activeCount}</span>
            </button>
            <button
              className="mobile-pulse-toggle"
              onClick={() => setShowMobilePulse(true)}
            >
              <Activity size={16} />
              Activity
            </button>
          </div>
          <AnalystDesk
            items={observations}
            watchIds={watchIds}
            feeds={feeds}
            onSelect={(o) => select(o)}
            onOpen={setExtension}
            onNotify={notify}
          />
        </main>
        <aside
          ref={pulseRef}
          className={`pulse-sidebar ${showMobilePulse ? "mobile-open" : ""}`}
          aria-label="World pulse"
        >
          <div className="pulse-title">
            <h2>
              <span className="status-dot" />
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
              disabled={refreshing}
              onClick={() => void refresh()}
            >
              <RefreshCw size={15} className={refreshing ? "spinning" : ""} />
            </button>
            <button
              className="icon-button sidebar-close"
              aria-label="Close world pulse"
              onClick={() => setShowMobilePulse(false)}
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
              <div
                className="camera-feed-types"
                role="group"
                aria-label="Camera feed types"
              >
                {(
                  [
                    ["live", "Live"],
                    ["youtube", "YouTube"],
                    ["clips", "Clips"],
                    ["snapshots", "Images"],
                    ["all", "All"],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    className={cameraFilter === id ? "selected" : ""}
                    aria-pressed={cameraFilter === id}
                    onClick={() => {
                      setCameraFilter(id);
                      setEnabled((v) => ({ ...v, cameras: true }));
                      if (id === "live") setCameraRegion("all");
                    }}
                  >
                    {id === "live" && <span className="status-dot" />}
                    {label}
                  </button>
                ))}
              </div>
              <p>
                {cameraFilter === "live"
                  ? "Live streams checked for video playback. Select a camera to watch."
                  : cameraFilter === "youtube"
                    ? "Official YouTube streams. Playback depends on your connection."
                    : cameraFilter === "clips"
                      ? "Operator clip catalogue; availability can lag. These are not continuous live streams."
                      : cameraFilter === "snapshots"
                        ? "Updating still images, not continuous video."
                        : "All source types. Check each camera’s playback label."}
              </p>
            </div>
          )}
          <div className="feed-heading">
            <span>
              {rightTab === "cameras"
                ? cameraFilter === "live"
                  ? "WORLDWIDE · SELECT TO WATCH LIVE"
                  : "CAMERA SOURCES · SELECT TO WATCH"
                : rightTab === "markets"
                  ? "COINBASE · LATEST ACTUAL TRADES"
                  : rightTab === "news"
                    ? "BBC WORLD · NOT GEOLOCATED"
                    : rightTab === "flights"
                      ? "ADS-B · 250 NM COVERAGE"
                      : "LATEST OBSERVATIONS"}
            </span>
            <span>{filteredFeed.length.toLocaleString()}</span>
          </div>
          {activeFeed?.status === "unavailable" && (
            <div className="source-state-banner" role="status">
              <strong>
                {activeFeed.items.length
                  ? "Showing last received data"
                  : "Source temporarily unavailable"}
              </strong>
              <p>
                {activeFeed.error ||
                  `${activeFeed.source} is retrying automatically.`}
              </p>
              {activeFeed.items.length > 0 && (
                <p>
                  Last received:{" "}
                  {new Date(activeFeed.updatedAt).toLocaleTimeString()}
                </p>
              )}
              <button onClick={() => void refresh(rightTab !== "flights")}>
                Retry source
              </button>
            </div>
          )}
          <ExplorerControls
            mode={rightTab}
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
                  {feedPool.length
                    ? "No observations match these filters."
                    : activeFeed?.status === "unavailable"
                      ? "Waiting for this source to recover."
                      : rightTab === "cameras"
                        ? "No camera sources match these filters."
                        : "No observations are available in this area yet."}
                </p>
                {feedPool.length > 0 && (
                  <button onClick={clearExplorer}>Clear filters</button>
                )}
                {rightTab === "cameras" && (
                  <button onClick={showLiveCameras}>
                    Show worldwide live cameras
                  </button>
                )}
                {!feedPool.length && (
                  <button onClick={() => void refresh()}>Try again</button>
                )}
              </div>
            ) : (
              feedList.map((o) => (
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
                    {o.kind === "cameras" &&
                    (o.details?.snapshotUrl ||
                      o.details?.mediaType === "snapshot") ? (
                      <img
                        className="activity-camera-thumb"
                        src={safeUrl(
                          String(
                            o.details?.snapshotUrl || o.details?.streamUrl,
                          ),
                        )}
                        alt=""
                        loading="lazy"
                        onError={(e) => {
                          e.currentTarget.style.display = "none";
                        }}
                      />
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
                                : o.kind === "flights"
                                  ? "AIRCRAFT"
                                  : String(
                                      o.details?.categoryTitle ||
                                        "NATURAL EVENT",
                                    ).toUpperCase()}
                      </span>
                      <time>
                        {o.kind === "cameras"
                          ? isContinuousWebcam(o)
                            ? "OPEN TO WATCH"
                            : "OPERATOR FEED"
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
                        ? `Depth ${Number(o.details?.depth).toFixed(1)} km · USGS`
                        : o.description}
                    </p>
                    <span className="activity-source">
                      {o.source}
                      <ArrowUpRight size={10} />
                    </span>
                  </div>
                </button>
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
        <span>
          <i className="status-dot" />
          {paused
            ? "AUTO REFRESH PAUSED"
            : loading
              ? "CONNECTING"
              : downCount
                ? `${liveCount} FEEDS CONNECTED · ${downCount} RETRYING`
                : "SYSTEM OPERATIONAL"}
        </span>
        <span>
          OPEN DATA · PUBLIC SOURCES<span className="system-separator">/</span>
          NO SUBSCRIPTION
        </span>
        <span className="system-right">
          <span>{fences.length} GEOFENCES</span>
          <span>{watchIds.length} FOLLOWING</span>
          <button onClick={() => setExtension("sources")}>
            DATA ATTRIBUTION
            <ArrowUpRight size={10} />
          </button>
        </span>
      </footer>
      {toast && (
        <div className="toast" role="status">
          <Check size={16} />
          {toast}
          <button
            aria-label="Dismiss notification"
            onClick={() => setToast("")}
          >
            <X size={13} />
          </button>
        </div>
      )}
      {alertOpen && (
        <section className="alerts-popover">
          <header>
            <h3>Area observations</h3>
            <button
              className="icon-button"
              aria-label="Close alerts"
              onClick={() => setAlertOpen(false)}
            >
              <X size={16} />
            </button>
          </header>
          <p>Matches to your geofences while TurboWorld is open.</p>
          {alerts.length ? (
            alerts.slice(0, 12).map((a) => (
              <button
                key={a.id}
                onClick={() => {
                  const o = observations.find((o) => o.id === a.itemId);
                  if (o) select(o);
                  else map.current?.flyTo(a.lon, a.lat, 7);
                  setAlertOpen(false);
                }}
              >
                <Target size={15} />
                <div>
                  <b>{a.title}</b>
                  <small>
                    {a.fenceName} · {elapsed(a.time)}
                  </small>
                </div>
                <ArrowUpRight size={12} />
              </button>
            ))
          ) : (
            <div className="empty-state">
              <Bell size={24} />
              <p>Create a geofence to watch for matching observations.</p>
            </div>
          )}
          <footer>
            <button
              onClick={() => {
                setAlertOpen(false);
                setExtension("fences");
              }}
            >
              Manage geofences
              <ArrowRight size={13} />
            </button>
            <button
              onClick={() => {
                setAlerts([]);
                save("alerts", []);
              }}
            >
              Clear
            </button>
          </footer>
        </section>
      )}
      {extension && (
        <Suspense
          fallback={
            <div className="lazy-dialog-loader" role="status">
              <span className="spinner" />
              Opening workspace tools…
            </div>
          }
        >
          <Extensions
            mode={extension}
            items={observations}
            cameras={[...featuredStreams, ...cameras]}
            fences={fences}
            onFencesChange={setFences}
            watchIds={watchIds}
            onToggleWatch={toggleWatch}
            onSelect={(o) => {
              select(o);
              setExtension(null);
            }}
            onClose={() => setExtension(null)}
            onNotify={notify}
            onImport={(items) => {
              const next = [...imported, ...items].filter(
                (o, i, a) => a.findIndex((x) => x.id === o.id) === i,
              );
              setImported(next);
              save("imported", next);
              setEnabled((v) => ({
                ...v,
                custom: true,
                ...Object.fromEntries(items.map((o) => [o.kind, true])),
              }));
              notify(`${items.length} points imported into your atlas`);
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
