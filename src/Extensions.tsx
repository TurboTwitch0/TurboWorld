import { useEffect, useRef, useState, useMemo } from "react";
import type { FormEvent } from "react";
import CameraPlayer from "./CameraPlayer";
import type { CameraPlaybackStatus } from "./CameraPlayer";
import { createId } from "./id";
import { isContinuousWebcam, isVerifiedLiveCamera } from "./cameras";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Bell,
  Camera as CameraIcon,
  Check,
  ChevronRight,
  CircleHelp,
  Clock3,
  ExternalLink,
  FileJson,
  FolderOpen,
  Globe2,
  Grid2X2,
  Layers3,
  MapPin,
  Maximize2,
  Plus,
  Radio,
  RefreshCw,
  Play,
  Pause,
  ChevronLeft,
  ListFilter,
  LayoutDashboard,
  Save,
  Settings2,
  ShieldCheck,
  Sparkles,
  Star,
  Trash2,
  X,
} from "lucide-react";
import type { Camera, ExtensionMode, Fence, Observation } from "./types";
import { parseGeoJSON, toCSV, toGeoJSON, validateFence } from "./workspace.js";
import "./extensions.css";

type Props = {
  mode: ExtensionMode;
  items: Observation[];
  cameras: Camera[];
  fences: Fence[];
  onFencesChange: (f: Fence[]) => void;
  watchIds: string[];
  onToggleWatch: (id: string) => void;
  onSelect: (o: Observation) => void;
  onClose: () => void;
  onNotify: (text: string) => void;
  onImport: (items: Observation[]) => void;
};
const tabs: { id: ExtensionMode; name: string; icon: typeof Globe2 }[] = [
  { id: "extensions", name: "Extensions", icon: Layers3 },
  { id: "workspace", name: "My workspace", icon: FolderOpen },
  { id: "cameras", name: "Camera wall", icon: Grid2X2 },
  { id: "fences", name: "Geofences", icon: MapPin },
  { id: "history", name: "Observed history", icon: Clock3 },
  { id: "export", name: "Import & export", icon: FileJson },
  { id: "sources", name: "Data sources", icon: Radio },
  { id: "settings", name: "Preferences", icon: Settings2 },
];
const titles: Record<ExtensionMode, { title: string; description: string }> = {
  extensions: {
    title: "More perspective. No paywall.",
    description: "Your observation tools, together in one free workspace.",
  },
  workspace: {
    title: "Your world, organised.",
    description:
      "Saved observations and a private notebook, stored in this browser.",
  },
  cameras: {
    title: "A window on the world.",
    description: "Build a wall of up to 16 public or personal camera sources.",
  },
  fences: {
    title: "Keep an eye on an area.",
    description:
      "Get an in-app alert when new observations appear inside your zones.",
  },
  history: {
    title: "The trail you observed.",
    description:
      "Positions and events collected while TurboWorld is open. No estimated tracks.",
  },
  export: {
    title: "Take your data further.",
    description: "Download observations or bring your own points to the map.",
  },
  sources: {
    title: "Every point has a source.",
    description:
      "Open data, clearly attributed. Availability and coverage vary by provider.",
  },
  settings: {
    title: "Make it your workspace.",
    description: "Control local notifications and your saved browser data.",
  },
};
function load<T>(key: string, fallback: T): T {
  try {
    const value = localStorage.getItem(key);
    return value ? JSON.parse(value) : fallback;
  } catch {
    return fallback;
  }
}
function safeLink(value?: string) {
  if (!value) return "";
  try {
    const u = new URL(value);
    return ["https:", "http:"].includes(u.protocol) &&
      !u.username &&
      !u.password
      ? u.href
      : "";
  } catch {
    return "";
  }
}
function formatTime(value: unknown) {
  const d = new Date(
    typeof value === "number" || typeof value === "string" ? value : 0,
  );
  return d.getTime()
    ? d.toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "Time unavailable";
}
function download(name: string, contents: string, mime: string) {
  const u = URL.createObjectURL(new Blob([contents], { type: mime }));
  const a = document.createElement("a");
  a.href = u;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(u), 1000);
}
function CameraTile({
  camera,
  onRemove,
  onStatus,
  onRecordingChange,
}: {
  camera: Camera;
  onRemove?: () => void;
  onStatus?: (status: CameraPlaybackStatus) => void;
  onRecordingChange?: (recording: boolean) => void;
}) {
  const [recording, setRecording] = useState(false);
  return (
    <article className="tw-camera-tile">
      <div className="tw-camera-meta">
        <span>
          <strong>{camera.title}</strong>
          <small>
            {camera.source}
            {camera.details?.region
              ? ` · ${String(camera.details.region)}`
              : ""}
          </small>
        </span>
        {onRemove && (
          <button
            className="tw-ext-icon"
            aria-label={`Remove ${camera.title} from wall`}
            disabled={recording}
            onClick={onRemove}
          >
            <X size={14} />
          </button>
        )}
      </div>
      <CameraPlayer
        camera={camera}
        compact
        preferSnapshot={
          camera.details?.region === "california" &&
          Boolean(camera.details?.snapshotUrl) &&
          camera.details?.verifiedPlayback !== true
        }
        onStatus={onStatus}
        onRecordingChange={(value) => {
          setRecording(value);
          onRecordingChange?.(value);
        }}
      />
    </article>
  );
}

export default function Extensions(props: Props) {
  const {
    items,
    cameras,
    fences,
    onFencesChange,
    watchIds,
    onToggleWatch,
    onSelect,
    onClose,
    onNotify,
    onImport,
  } = props;
  const [mode, setMode] = useState<ExtensionMode>(props.mode);
  const [formError, setFormError] = useState("");
  const [customCameras, setCustomCameras] = useState<Camera[]>(() =>
    load("turboworld.cameras", []),
  );
  const [wallIds, setWallIds] = useState<string[] | null>(() => {
    const value = load<unknown>("turboworld.wallIds", null);
    return Array.isArray(value)
      ? value.filter((id): id is string => typeof id === "string").slice(0, 16)
      : null;
  });
  const [wallLayout, setWallLayout] = useState<"grid" | "hero" | "rotate">(() =>
    load("turboworld.wallLayout", "grid"),
  );
  const [wallIndex, setWallIndex] = useState(0);
  const [rotating, setRotating] = useState(false);
  const [rotationSeconds, setRotationSeconds] = useState(15);
  const [cameraPicker, setCameraPicker] = useState(false);
  const [cameraQuery, setCameraQuery] = useState("");
  const [cameraRegion, setCameraRegion] = useState("all");
  const [wallStatuses, setWallStatuses] = useState<
    Record<string, CameraPlaybackStatus>
  >({});
  const [recordingIds, setRecordingIds] = useState<Record<string, boolean>>({});
  const [note, setNote] = useState<string>(
    () => localStorage.getItem("turboworld.note") || "",
  );
  const [savedNote, setSavedNote] = useState(false);
  const [historyRange, setHistoryRange] = useState("24");
  const [notificationStatus, setNotificationStatus] = useState(() =>
    typeof Notification === "undefined"
      ? "unsupported"
      : Notification.permission,
  );
  const [quietStart, setQuietStart] = useState(
    () =>
      load<{ start: string; end: string }>("turboworld.quietHours", {
        start: "22:00",
        end: "07:00",
      }).start,
  );
  const [quietEnd, setQuietEnd] = useState(
    () =>
      load<{ start: string; end: string }>("turboworld.quietHours", {
        start: "22:00",
        end: "07:00",
      }).end,
  );
  const [quietEnabled, setQuietEnabled] = useState(() =>
    load("turboworld.quietEnabled", false),
  );
  const [importing, setImporting] = useState(false);
  const [history, setHistory] = useState<Observation[]>(() =>
    load("turboworld.history", []),
  );
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const dialog = useRef<HTMLDivElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const importInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    setMode(props.mode);
  }, [props.mode]);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    closeButton.current?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
      }
      if (event.key === "Tab" && dialog.current) {
        const nodes = Array.from(
          dialog.current.querySelectorAll<HTMLElement>(
            'button:not(:disabled),a[href],input:not(:disabled),select,textarea,[tabindex="0"]',
          ),
        ).filter((n) => n.offsetParent !== null);
        if (nodes.length) {
          const first = nodes[0],
            last = nodes[nodes.length - 1];
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
          }
        }
      }
    };
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("keydown", key);
      before?.focus();
    };
  }, []);
  useEffect(() => {
    setFormError("");
    if (mode === "history") {
      window.dispatchEvent(new Event("tw-history-flush"));
      setHistory(load("turboworld.history", []));
    }
  }, [mode]);
  const saved = items.filter((i) => watchIds.includes(i.id));
  const mergedCameras = useMemo(
    () =>
      [...customCameras, ...cameras].filter(
        (camera, index, all) =>
          all.findIndex((other) => other.id === camera.id) === index,
      ),
    [customCameras, cameras],
  );
  const playableCameras = useMemo(
    () =>
      mergedCameras
        .filter((camera) => safeLink(String(camera.details?.streamUrl || "")))
        .sort((a, b) => {
          const priority = (camera: Camera) =>
            isVerifiedLiveCamera(camera)
              ? 0
              : camera.details?.mediaType === "hls" ||
                  /\.m3u8(?:$|[?#])/i.test(
                    String(camera.details?.streamUrl || ""),
                  )
                ? 1
                : camera.details?.mode === "video"
                  ? 2
                  : 3;
          return priority(a) - priority(b);
        }),
    [mergedCameras],
  );
  const defaultWallIds = useMemo(() => {
    const seenContinents = new Set<string>();
    const globalLive = playableCameras.filter((camera) => {
      if (!isVerifiedLiveCamera(camera)) return false;
      const region = String(
        camera.details?.continent || camera.details?.region || camera.id,
      );
      if (seenContinents.has(region)) return false;
      seenContinents.add(region);
      return true;
    });
    const candidates = [
      ...globalLive,
      ...playableCameras.filter(isContinuousWebcam),
      ...playableCameras
        .filter(
          (camera) =>
            camera.details?.region === "london" &&
            camera.details?.mediaType === "clip",
        )
        .slice(0, 2),
      ...playableCameras
        .filter(
          (camera) =>
            camera.details?.region === "california" &&
            (camera.details?.snapshotUrl || camera.details?.mode === "image"),
        )
        .slice(0, 2),
    ];
    const preferred = globalLive.length
      ? [...globalLive, ...playableCameras.filter(isVerifiedLiveCamera)]
      : [
          ...candidates,
          ...playableCameras.filter(
            (camera) => camera.details?.mediaType !== "hls",
          ),
          ...playableCameras,
        ];
    return preferred
      .filter(
        (camera, index, all) =>
          all.findIndex((other) => other.id === camera.id) === index,
      )
      .slice(0, 4)
      .map((camera) => camera.id);
  }, [playableCameras]);
  const selectedWallIds = wallIds || defaultWallIds;
  const wallCameras = selectedWallIds
    .map((id) => mergedCameras.find((camera) => camera.id === id))
    .filter((camera): camera is Camera => Boolean(camera));
  const activeIndex = wallCameras.length ? wallIndex % wallCameras.length : 0;
  const visibleCameras =
    wallLayout === "rotate"
      ? wallCameras.slice(activeIndex, activeIndex + 1)
      : wallLayout === "hero" && wallCameras.length
        ? [
            wallCameras[activeIndex],
            ...wallCameras.filter((_, index) => index !== activeIndex),
          ]
        : wallCameras;
  const visibleStatuses = visibleCameras.map(
    (camera) => wallStatuses[camera.id],
  );
  const playingCount = visibleStatuses.filter(
    (status) => status === "live" || status === "clip" || status === "video",
  ).length;
  const liveStreamCount = visibleStatuses.filter(
    (status) => status === "live",
  ).length;
  const providerPlayerCount = visibleStatuses.filter(
    (status) => status === "external",
  ).length;
  const isRecording = Object.values(recordingIds).some(Boolean);
  const matchingCameras = mergedCameras.filter((camera) => {
    const region = String(
      camera.details?.region ||
        (camera.source === "Your camera" ? "custom" : "other"),
    ).toLowerCase();
    return (
      (cameraRegion === "all" || region === cameraRegion) &&
      (!cameraQuery ||
        `${camera.title} ${camera.description} ${camera.source} ${region} ${camera.details?.route || ""}`
          .toLowerCase()
          .includes(cameraQuery.toLowerCase()))
    );
  });
  const regions = [
    ...new Set(
      mergedCameras.map((camera) =>
        String(
          camera.details?.region ||
            (camera.source === "Your camera" ? "custom" : "other"),
        ).toLowerCase(),
      ),
    ),
  ].sort();
  function saveWall(next: string[]) {
    const ids = [...new Set(next)].slice(0, 16);
    try {
      localStorage.setItem("turboworld.wallIds", JSON.stringify(ids));
      setWallIds(ids);
      window.dispatchEvent(new CustomEvent("tw-wall-changed"));
    } catch {
      setFormError("Your browser could not save this wall.");
    }
  }
  function toggleWall(id: string) {
    if (selectedWallIds.includes(id)) {
      saveWall(selectedWallIds.filter((value) => value !== id));
      return;
    }
    if (selectedWallIds.length >= 16) {
      onNotify("Your wall has 16 sources. Remove one before adding another.");
      return;
    }
    saveWall([...selectedWallIds, id]);
  }
  function changeLayout(layout: "grid" | "hero" | "rotate") {
    setWallLayout(layout);
    localStorage.setItem("turboworld.wallLayout", layout);
  }
  useEffect(() => {
    const sync = () => {
      const value = load<unknown>("turboworld.wallIds", []);
      if (Array.isArray(value))
        setWallIds(
          value
            .filter((id): id is string => typeof id === "string")
            .slice(0, 16),
        );
    };
    window.addEventListener("tw-wall-changed", sync);
    return () => window.removeEventListener("tw-wall-changed", sync);
  }, []);
  useEffect(() => {
    if (
      !rotating ||
      wallLayout !== "rotate" ||
      wallCameras.length < 2 ||
      isRecording ||
      mode !== "cameras"
    )
      return;
    const timer = window.setInterval(
      () => setWallIndex((index) => index + 1),
      rotationSeconds * 1000,
    );
    return () => window.clearInterval(timer);
  }, [
    rotating,
    wallLayout,
    wallCameras.length,
    rotationSeconds,
    isRecording,
    mode,
  ]);
  const current = titles[mode];
  function saveCameras(next: Camera[]) {
    try {
      localStorage.setItem("turboworld.cameras", JSON.stringify(next));
      setCustomCameras(next);
      window.dispatchEvent(new CustomEvent("tw-cameras-changed"));
      return true;
    } catch {
      setFormError(
        "Browser storage is full. Remove a saved camera and try again.",
      );
      return false;
    }
  }
  function addCamera(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    try {
      const title = String(data.get("name") || "").trim();
      const streamUrl = String(data.get("url") || "").trim();
      const url = new URL(streamUrl);
      if (url.protocol !== "https:" || url.username || url.password)
        throw new Error("Use a public HTTPS URL without embedded credentials.");
      if (customCameras.length >= 16)
        throw new Error(
          "Your wall supports 16 custom sources. Remove one to add another.",
        );
      if (!title) throw new Error("Give your camera a name.");
      const lat = Number(data.get("lat")),
        lon = Number(data.get("lon"));
      if (
        !Number.isFinite(lat) ||
        Math.abs(lat) > 90 ||
        !Number.isFinite(lon) ||
        Math.abs(lon) > 180
      )
        throw new Error(
          "Enter a latitude from −90 to 90 and longitude from −180 to 180.",
        );
      const cameraId = `camera-custom-${createId()}`;
      if (
        !saveCameras([
          ...customCameras,
          {
            id: cameraId,
            kind: "cameras",
            title: title.slice(0, 120),
            lat,
            lon,
            description: "Camera source added by you.",
            source: "Your camera",
            url: url.href,
            details: {
              mode: String(data.get("format")),
              streamUrl: url.href,
              providerUrl: url.href,
            },
          },
        ])
      )
        return;
      setFormError("");
      event.currentTarget.reset();
      if (selectedWallIds.length < 16) saveWall([...selectedWallIds, cameraId]);
      onNotify(
        selectedWallIds.length < 16
          ? "Camera added to your wall."
          : "Camera saved. Choose it after removing a wall source.",
      );
    } catch (e) {
      setFormError(
        e instanceof Error ? e.message : "Could not add this camera.",
      );
    }
  }
  function addFence(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    try {
      const fence: Fence = {
        id: createId(),
        name: String(data.get("name") || "").trim(),
        lat: Number(data.get("lat")),
        lon: Number(data.get("lon")),
        radiusKm: Number(data.get("radius")),
      };
      const valid = validateFence(fence) as Fence;
      onFencesChange([...fences, valid]);
      setFormError("");
      event.currentTarget.reset();
      onNotify(`${fence.name} is now being watched.`);
    } catch (e) {
      setFormError(
        e instanceof Error ? e.message : "Check your zone coordinates.",
      );
    }
  }
  function exportData(type: "csv" | "geojson") {
    const content =
      type === "csv" ? toCSV(items) : JSON.stringify(toGeoJSON(items), null, 2);
    download(
      `turboworld-${new Date().toISOString().slice(0, 10)}.${type}`,
      content,
      type === "csv" ? "text/csv;charset=utf-8" : "application/geo+json",
    );
    onNotify(`${items.length} observations exported.`);
  }
  async function importFile(file?: File) {
    if (!file) return;
    setImporting(true);
    setFormError("");
    try {
      if (file.size > 5_000_000)
        throw new Error("Choose a GeoJSON file smaller than 5 MB.");
      const result = parseGeoJSON(await file.text()) as Observation[];
      onImport(result);
      onNotify(`${result.length} points added to your map.`);
    } catch (e) {
      setFormError(
        e instanceof Error ? e.message : "Could not read this GeoJSON file.",
      );
    } finally {
      setImporting(false);
      if (importInput.current) importInput.current.value = "";
    }
  }
  const observed = history.filter(
    (
      row: Observation & {
        observedAt?: number | string;
        recordedAt?: number | string;
      },
    ) => {
      const time = row.observedAt ?? row.recordedAt ?? row.time;
      const millis = typeof time === "number" ? time : Date.parse(String(time));
      return (
        Number.isFinite(millis) &&
        millis >= Date.now() - Number(historyRange) * 3600000
      );
    },
  );
  return (
    <div
      className="tw-ext-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialog}
        className="tw-ext-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="TurboWorld extensions"
      >
        <header className="tw-ext-top">
          <div className="tw-ext-wordmark">
            <span className="tw-ext-mark">T</span>
            <span>
              TURBOWORLD <small>WORKSPACE</small>
            </span>
          </div>
          <div className="tw-ext-top-actions">
            <span className="tw-ext-free">
              <Check size={12} /> ALL TOOLS FREE
            </span>
            <button
              ref={closeButton}
              onClick={onClose}
              className="tw-ext-icon"
              aria-label="Close extensions"
            >
              <X size={19} />
            </button>
          </div>
        </header>
        <div className="tw-ext-layout">
          <nav className="tw-ext-nav" aria-label="Workspace tools">
            <span className="tw-ext-nav-label">YOUR TOOLKIT</span>
            {tabs.map((tab) => (
              <button
                key={tab.id}
                onClick={() => setMode(tab.id)}
                aria-current={mode === tab.id ? "page" : undefined}
                className={mode === tab.id ? "active" : ""}
              >
                <tab.icon size={17} />
                <span>{tab.name}</span>
                {mode === tab.id && <ChevronRight size={13} />}
              </button>
            ))}
            <div className="tw-ext-nav-note">
              <ShieldCheck size={18} />
              <strong>Yours, by default.</strong>
              <p>Your notes, zones and saved items stay in this browser.</p>
            </div>
          </nav>
          <main className="tw-ext-main">
            <div className="tw-ext-heading">
              <span className="tw-ext-eyebrow">
                {mode === "extensions"
                  ? "THE WHOLE TOOLKIT"
                  : "YOUR OBSERVATION WORKSPACE"}
              </span>
              <h2>{current.title}</h2>
              <p>{current.description}</p>
            </div>
            {formError && (
              <div className="tw-ext-error" role="alert">
                {formError}
              </div>
            )}
            {mode === "extensions" && (
              <>
                <div className="tw-ext-feature-grid">
                  {[
                    {
                      id: "cameras",
                      icon: Grid2X2,
                      title: "Camera wall",
                      tag: "UP TO 16 SOURCES",
                      text: "Put your favourite public streams and images side by side.",
                    },
                    {
                      id: "fences",
                      icon: MapPin,
                      title: "Geofences & alerts",
                      tag: "UNLIMITED LOCAL ZONES",
                      text: "Draw a watch area and spot new events within it.",
                    },
                    {
                      id: "history",
                      icon: Clock3,
                      title: "Observed history",
                      tag: "24-HOUR LOCAL TRAIL",
                      text: "Revisit the observations captured by your browser.",
                    },
                    {
                      id: "workspace",
                      icon: Star,
                      title: "Personal workspace",
                      tag: "SAVED IN YOUR BROWSER",
                      text: "Keep a watchlist and your own research notebook.",
                    },
                    {
                      id: "export",
                      icon: ArrowDownToLine,
                      title: "Your data, portable",
                      tag: "GEOJSON & CSV",
                      text: "Export what you see or add your own geolocated points.",
                    },
                    {
                      id: "sources",
                      icon: Globe2,
                      title: "Open-data connections",
                      tag: "TRANSPARENT SOURCES",
                      text: "Check where data comes from and what is connected.",
                    },
                  ].map((feature) => (
                    <button
                      key={feature.id}
                      className="tw-ext-feature"
                      onClick={() => setMode(feature.id as ExtensionMode)}
                    >
                      <div className="tw-ext-feature-icon">
                        <feature.icon size={22} />
                        <ChevronRight size={16} />
                      </div>
                      <span className="tw-ext-tag">{feature.tag}</span>
                      <h3>{feature.title}</h3>
                      <p>{feature.text}</p>
                      <span className="tw-ext-feature-open">
                        Open tool <ChevronRight size={13} />
                      </span>
                    </button>
                  ))}
                </div>
                <div className="tw-ext-callout">
                  <Sparkles size={20} />
                  <div>
                    <strong>Free tools. Honest coverage.</strong>
                    <p>
                      TurboWorld is an independent open-data workspace.
                      Commercial ship tracking, hosted recordings and AI models
                      need their own provider connections; they are not included
                      or represented as live.
                    </p>
                  </div>
                </div>
              </>
            )}
            {mode === "fences" && (
              <>
                <form className="tw-ext-form" onSubmit={addFence}>
                  <div className="tw-ext-section-title">
                    <h3>Create a watch zone</h3>
                    <span>Circle area</span>
                  </div>
                  <label className="tw-ext-wide">
                    Zone name
                    <input
                      name="name"
                      required
                      maxLength={80}
                      placeholder="e.g. West Coast watch"
                    />
                  </label>
                  <div className="tw-ext-form-row">
                    <label>
                      Latitude
                      <input
                        name="lat"
                        type="number"
                        min="-90"
                        max="90"
                        step="any"
                        required
                        placeholder="37.77"
                      />
                    </label>
                    <label>
                      Longitude
                      <input
                        name="lon"
                        type="number"
                        min="-180"
                        max="180"
                        step="any"
                        required
                        placeholder="−122.42"
                      />
                    </label>
                    <label>
                      Radius · km
                      <input
                        name="radius"
                        type="number"
                        min="1"
                        max="20000"
                        defaultValue="100"
                        required
                      />
                    </label>
                  </div>
                  <div className="tw-ext-form-footer">
                    <small>
                      Alerts run while this tab is open, on incoming feed
                      updates.
                    </small>
                    <button className="tw-ext-primary" type="submit">
                      <Plus size={15} /> Create zone
                    </button>
                  </div>
                </form>
                <div className="tw-ext-section-title">
                  <h3>Your watch zones</h3>
                  <span>{fences.length} active</span>
                </div>
                {fences.length ? (
                  <div className="tw-ext-list">
                    {fences.map((f) => (
                      <article key={f.id}>
                        <span className="tw-ext-list-icon">
                          <MapPin size={18} />
                        </span>
                        <div>
                          <strong>{f.name}</strong>
                          <small>
                            {f.lat.toFixed(3)}, {f.lon.toFixed(3)} ·{" "}
                            {f.radiusKm.toLocaleString()} km radius
                          </small>
                        </div>
                        <button
                          className="tw-ext-icon"
                          aria-label={`Delete ${f.name}`}
                          onClick={() => {
                            onFencesChange(fences.filter((x) => x.id !== f.id));
                            onNotify("Watch zone removed.");
                          }}
                        >
                          <Trash2 size={16} />
                        </button>
                      </article>
                    ))}
                  </div>
                ) : (
                  <div className="tw-ext-empty">
                    <MapPin size={30} />
                    <h3>No watch zones yet</h3>
                    <p>Create one above to start watching an area.</p>
                  </div>
                )}
                <div className="tw-ext-callout">
                  <Bell size={19} />
                  <p>
                    In-app alerts are enabled for your zones. Enable browser
                    notifications in{" "}
                    <button
                      className="tw-ext-link"
                      onClick={() => setMode("settings")}
                    >
                      Preferences
                    </button>{" "}
                    for notifications while this app remains open.
                  </p>
                </div>
              </>
            )}
            {mode === "cameras" && (
              <>
                <div className="tw-wall-toolbar">
                  <div>
                    <span className="tw-ext-tag">YOUR OBSERVATION WALL</span>
                    <h3>
                      {wallCameras.length} / 16 sources{" "}
                      <small>
                        {playingCount} playing · {liveStreamCount} live
                        {providerPlayerCount > 0 &&
                          ` · ${providerPlayerCount} operator ${providerPlayerCount === 1 ? "player" : "players"}`}
                      </small>
                    </h3>
                  </div>
                  <div className="tw-wall-actions">
                    <button className="tw-ext-primary" onClick={() => saveWall(defaultWallIds)}><Radio size={14} /> Use verified streams</button>
                    <button
                      className="tw-ext-secondary"
                      onClick={() => setCameraPicker((value) => !value)}
                      aria-expanded={cameraPicker}
                    >
                      <Plus size={14} />
                      {cameraPicker ? "Hide chooser" : "Choose cameras"}
                    </button>
                    <button
                      className="tw-ext-secondary"
                      onClick={() => {
                        if (document.fullscreenElement)
                          void document.exitFullscreen();
                        else
                          void dialog.current
                            ?.requestFullscreen()
                            .catch(() =>
                              onNotify(
                                "Full screen is unavailable in this browser.",
                              ),
                            );
                      }}
                      aria-label="Camera wall full screen"
                    >
                      <Maximize2 size={14} />
                    </button>
                  </div>
                </div>
                <div className="tw-wall-view-controls">
                  <div
                    className="tw-wall-layout-buttons"
                    role="group"
                    aria-label="Camera wall layout"
                  >
                    <button
                      className={wallLayout === "grid" ? "active" : ""}
                      aria-pressed={wallLayout === "grid"}
                      onClick={() => changeLayout("grid")}
                    >
                      <Grid2X2 size={13} />
                      Grid
                    </button>
                    <button
                      className={wallLayout === "hero" ? "active" : ""}
                      aria-pressed={wallLayout === "hero"}
                      onClick={() => changeLayout("hero")}
                    >
                      <LayoutDashboard size={13} />1 + rest
                    </button>
                    <button
                      className={wallLayout === "rotate" ? "active" : ""}
                      aria-pressed={wallLayout === "rotate"}
                      onClick={() => changeLayout("rotate")}
                    >
                      <CameraIcon size={13} />
                      One at a time
                    </button>
                  </div>
                  <span className="tw-wall-media-count">
                    {playableCameras.length.toLocaleString()} media sources in
                    catalog
                  </span>
                </div>
                {wallLayout === "rotate" && (
                  <div className="tw-wall-rotation">
                    <button
                      className="tw-ext-icon"
                      aria-label="Previous wall camera"
                      disabled={isRecording || wallCameras.length < 2}
                      onClick={() =>
                        setWallIndex(
                          (index) =>
                            (index - 1 + wallCameras.length) %
                            wallCameras.length,
                        )
                      }
                    >
                      <ChevronLeft size={16} />
                    </button>
                    <span>
                      {wallCameras.length ? activeIndex + 1 : 0} /{" "}
                      {wallCameras.length}
                    </span>
                    <button
                      className="tw-ext-icon"
                      aria-label="Next wall camera"
                      disabled={isRecording || wallCameras.length < 2}
                      onClick={() => setWallIndex((index) => index + 1)}
                    >
                      <ChevronRight size={16} />
                    </button>
                    <button
                      className="tw-ext-secondary"
                      onClick={() => setRotating((value) => !value)}
                      disabled={wallCameras.length < 2}
                    >
                      {rotating ? <Pause size={13} /> : <Play size={13} />}{" "}
                      {rotating ? "Pause rotation" : "Start rotation"}
                    </button>
                    <label>
                      Every
                      <select
                        aria-label="Camera rotation interval"
                        value={rotationSeconds}
                        onChange={(event) =>
                          setRotationSeconds(Number(event.target.value))
                        }
                      >
                        <option value="10">10 sec</option>
                        <option value="15">15 sec</option>
                        <option value="30">30 sec</option>
                        <option value="60">60 sec</option>
                      </select>
                    </label>
                    {isRecording && (
                      <small>Rotation paused for recording.</small>
                    )}
                  </div>
                )}
                {cameraPicker && (
                  <section
                    className="tw-wall-picker"
                    aria-label="Choose wall cameras"
                  >
                    <div className="tw-wall-picker-filters">
                      <label>
                        Find a camera
                        <input
                          value={cameraQuery}
                          onChange={(event) =>
                            setCameraQuery(event.target.value)
                          }
                          placeholder="Search road, location or operator"
                        />
                      </label>
                      <label>
                        Region
                        <select
                          value={cameraRegion}
                          onChange={(event) =>
                            setCameraRegion(event.target.value)
                          }
                        >
                          <option value="all">All regions</option>
                          {regions.map((region) => (
                            <option value={region} key={region}>
                              {region.charAt(0).toUpperCase() + region.slice(1)}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                    <div className="tw-wall-picker-count">
                      <span>
                        {matchingCameras.length.toLocaleString()} matching
                        sources · select up to 16
                      </span>
                      <button onClick={() => saveWall(defaultWallIds)}>
                        Load verified live wall
                      </button>
                    </div>
                    <div className="tw-wall-picker-list">
                      {matchingCameras.slice(0, 100).map((camera) => {
                        const chosen = selectedWallIds.includes(camera.id);
                        const mediaType = String(
                          camera.details?.mediaType ||
                            (camera.details?.mode === "video"
                              ? "video"
                              : camera.details?.streamUrl
                                ? "snapshot"
                                : "source page"),
                        );
                        return (
                          <button
                            key={camera.id}
                            className={chosen ? "selected" : ""}
                            onClick={() => toggleWall(camera.id)}
                            aria-pressed={chosen}
                            aria-label={`${chosen ? "Remove" : "Add"} ${camera.title} ${chosen ? "from" : "to"} wall`}
                          >
                            <span className="tw-wall-check">
                              {chosen ? (
                                <Check size={12} />
                              ) : (
                                <Plus size={12} />
                              )}
                            </span>
                            <span>
                              <strong>{camera.title}</strong>
                              <small>
                                {camera.source} ·{" "}
                                {String(
                                  camera.details?.region || "official source",
                                )}
                              </small>
                            </span>
                            <em>{mediaType}</em>
                          </button>
                        );
                      })}
                    </div>
                    {matchingCameras.length > 100 && (
                      <p>
                        Showing the first 100. Refine your search to find a
                        specific camera.
                      </p>
                    )}
                    <small>
                      Catalog availability is not playback confirmation. Stream
                      and clip status is shown after a source actually loads.
                    </small>
                  </section>
                )}
                <div className={`tw-ext-wall wall-${wallLayout}`}>
                  {visibleCameras.map((camera) => (
                    <CameraTile
                      key={camera.id}
                      camera={camera}
                      onRemove={() => toggleWall(camera.id)}
                      onStatus={(status) =>
                        setWallStatuses((previous) =>
                          previous[camera.id] === status
                            ? previous
                            : { ...previous, [camera.id]: status },
                        )
                      }
                      onRecordingChange={(recording) =>
                        setRecordingIds((previous) =>
                          previous[camera.id] === recording
                            ? previous
                            : { ...previous, [camera.id]: recording },
                        )
                      }
                    />
                  ))}
                </div>
                {!wallCameras.length && (
                  <div className="tw-ext-empty">
                    <CameraIcon size={30} />
                    <h3>Your wall starts here</h3>
                    <p>
                      Choose cameras from the source catalog or add your own
                      camera below.
                    </p>
                    <button
                      className="tw-ext-secondary"
                      onClick={() => setCameraPicker(true)}
                    >
                      <Plus size={14} /> Choose cameras
                    </button>
                  </div>
                )}
                {selectedWallIds.length > wallCameras.length && (
                  <p className="tw-ext-muted">
                    {selectedWallIds.length - wallCameras.length} saved
                    source(s) are not in the loaded catalog. Load their region
                    or use the chooser to reset your wall.
                  </p>
                )}
                <details className="tw-wall-custom">
                  <summary>
                    <Plus size={15} /> Add a custom camera source
                  </summary>
                  <form className="tw-ext-form" onSubmit={addCamera}>
                    <div className="tw-ext-section-title">
                      <h3>Add your camera</h3>
                      <span>HTTPS sources only</span>
                    </div>
                    <div className="tw-ext-form-row">
                      <label className="tw-ext-flex2">
                        Name
                        <input
                          name="name"
                          required
                          placeholder="Harbour camera"
                          maxLength={120}
                        />
                      </label>
                      <label>
                        Format
                        <select name="format">
                          <option value="image">Image / snapshot</option>
                          <option value="video">Video stream</option>
                        </select>
                      </label>
                    </div>
                    <label>
                      Public image or video URL
                      <input
                        name="url"
                        type="url"
                        required
                        placeholder="https://your-provider.example/camera.jpg"
                      />
                    </label>
                    <div className="tw-ext-form-row">
                      <label>
                        Latitude
                        <input
                          name="lat"
                          type="number"
                          min="-90"
                          max="90"
                          step="any"
                          placeholder="Enter coordinate"
                          required
                        />
                      </label>
                      <label>
                        Longitude
                        <input
                          name="lon"
                          type="number"
                          min="-180"
                          max="180"
                          step="any"
                          placeholder="Enter coordinate"
                          required
                        />
                      </label>
                      <div className="tw-ext-form-bottom">
                        <button className="tw-ext-primary" type="submit">
                          <Plus size={15} /> Add to wall
                        </button>
                      </div>
                    </div>
                    <small className="tw-ext-muted">
                      Use cameras you are permitted to view. The provider must
                      allow embedding; video playback depends on your browser.
                      Camera URLs stay in this browser.
                    </small>
                  </form>
                </details>
              </>
            )}
            {mode === "history" && (
              <>
                <div className="tw-ext-section-title">
                  <h3>Observed in this browser</h3>
                  <select
                    aria-label="History time range"
                    value={historyRange}
                    onChange={(e) => setHistoryRange(e.target.value)}
                  >
                    <option value="1">Last hour</option>
                    <option value="6">Last 6 hours</option>
                    <option value="24">Last 24 hours</option>
                  </select>
                </div>
                <div className="tw-ext-stats">
                  <div>
                    <strong>{observed.length.toLocaleString()}</strong>
                    <span>OBSERVED POSITIONS</span>
                  </div>
                  <div>
                    <strong>
                      {new Set(observed.map((i) => i.id)).size.toLocaleString()}
                    </strong>
                    <span>UNIQUE OBSERVATIONS</span>
                  </div>
                  <div>
                    <strong>24h</strong>
                    <span>LOCAL RETENTION</span>
                  </div>
                </div>
                {observed.length ? (
                  <div className="tw-ext-history-table">
                    <table>
                      <thead>
                        <tr>
                          <th>Observation</th>
                          <th>Position</th>
                          <th>Observed</th>
                          <th />
                        </tr>
                      </thead>
                      <tbody>
                        {observed
                          .slice()
                          .reverse()
                          .slice(0, 200)
                          .map(
                            (
                              row: Observation & {
                                observedAt?: number | string;
                                recordedAt?: number | string;
                              },
                              idx,
                            ) => (
                              <tr key={`${row.id}-${idx}`}>
                                <td>
                                  <strong>{row.title}</strong>
                                  <small>
                                    {row.kind} · {row.source}
                                  </small>
                                </td>
                                <td className="tw-ext-mono">
                                  {Number(row.lat).toFixed(3)},{" "}
                                  {Number(row.lon).toFixed(3)}
                                </td>
                                <td className="tw-ext-mono">
                                  {formatTime(
                                    row.observedAt ??
                                      row.recordedAt ??
                                      row.time,
                                  )}
                                </td>
                                <td>
                                  <button
                                    className="tw-ext-icon"
                                    aria-label={`Locate ${row.title}`}
                                    onClick={() => {
                                      onSelect(row);
                                      onClose();
                                    }}
                                  >
                                    <MapPin size={15} />
                                  </button>
                                </td>
                              </tr>
                            ),
                          )}
                      </tbody>
                    </table>
                    {observed.length > 200 && (
                      <p className="tw-ext-muted">
                        Showing the latest 200 positions. Export your browser
                        history below for the complete record.
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="tw-ext-empty">
                    <Clock3 size={30} />
                    <h3>A trail takes a little time</h3>
                    <p>
                      Keep the dashboard open to collect live observations.
                      History starts with your first successful feed update.
                    </p>
                  </div>
                )}
                <div className="tw-ext-actions">
                  <button
                    className="tw-ext-secondary"
                    disabled={!history.length}
                    onClick={() =>
                      download(
                        "turboworld-observed-history.json",
                        JSON.stringify(history, null, 2),
                        "application/json",
                      )
                    }
                  >
                    <ArrowDownToLine size={15} /> Export history
                  </button>
                  <button
                    className="tw-ext-text-button"
                    onClick={() => {
                      localStorage.removeItem("turboworld.history");
                      setHistory([]);
                      onNotify("Local observation history cleared.");
                    }}
                  >
                    Clear local history
                  </button>
                </div>
                <div className="tw-ext-callout">
                  <CircleHelp size={19} />
                  <p>
                    This is a record of positions your browser actually
                    received. It is not a full flight or vessel history service.
                    Data collection pauses when TurboWorld is closed.
                  </p>
                </div>
              </>
            )}
            {mode === "workspace" && (
              <>
                <div className="tw-ext-section-title">
                  <h3>Your watchlist</h3>
                  <span>{watchIds.length} saved</span>
                </div>
                {saved.length ? (
                  <div className="tw-ext-list">
                    {saved.map((item) => (
                      <article key={item.id}>
                        <span className="tw-ext-list-icon">
                          <Star size={17} />
                        </span>
                        <button
                          className="tw-ext-observation"
                          onClick={() => {
                            onSelect(item);
                            onClose();
                          }}
                        >
                          <strong>{item.title}</strong>
                          <small>
                            {item.kind} · {item.source}
                          </small>
                        </button>
                        <button
                          className="tw-ext-icon"
                          aria-label={`Unsave ${item.title}`}
                          onClick={() => onToggleWatch(item.id)}
                        >
                          <X size={16} />
                        </button>
                      </article>
                    ))}
                  </div>
                ) : (
                  <div className="tw-ext-empty">
                    <Star size={28} />
                    <h3>Save what matters to you</h3>
                    <p>
                      Open an observation on the map and select its star to add
                      it here.
                    </p>
                  </div>
                )}
                {watchIds.length > saved.length && (
                  <p className="tw-ext-muted">
                    {watchIds.length - saved.length} saved item(s) are outside
                    the current data window. They will reappear when available
                    in a feed.
                  </p>
                )}
                <div className="tw-ext-note">
                  <div className="tw-ext-section-title">
                    <h3>Research notebook</h3>
                    <span>PRIVATE · LOCAL</span>
                  </div>
                  <textarea
                    aria-label="Research notebook"
                    value={note}
                    maxLength={50000}
                    onChange={(e) => {
                      setNote(e.target.value);
                      setSavedNote(false);
                    }}
                    placeholder="Keep your observations, questions and research notes here…"
                  />
                  <div className="tw-ext-form-footer">
                    <small>
                      {note.length.toLocaleString()} / 50,000 characters · saved
                      on this device
                    </small>
                    <button
                      className="tw-ext-primary"
                      onClick={() => {
                        try {
                          localStorage.setItem("turboworld.note", note);
                          setSavedNote(true);
                          onNotify("Notebook saved in this browser.");
                        } catch {
                          setFormError(
                            "Your browser could not save the notebook. Try exporting or freeing storage.",
                          );
                        }
                      }}
                    >
                      {savedNote ? <Check size={15} /> : <Save size={15} />}{" "}
                      {savedNote ? "Saved" : "Save notebook"}
                    </button>
                  </div>
                </div>
              </>
            )}
            {mode === "export" && (
              <>
                <div className="tw-ext-stats">
                  <div>
                    <strong>{items.length.toLocaleString()}</strong>
                    <span>AVAILABLE OBSERVATIONS</span>
                  </div>
                  <div>
                    <strong>{new Set(items.map((i) => i.kind)).size}</strong>
                    <span>DATA CATEGORIES</span>
                  </div>
                </div>
                <div className="tw-ext-export-options">
                  <button
                    className="tw-ext-export-card"
                    onClick={() => exportData("geojson")}
                  >
                    <FileJson size={27} />
                    <h3>GeoJSON</h3>
                    <p>Geolocated observations for maps and analysis.</p>
                    <span>
                      Download .geojson <ArrowDownToLine size={15} />
                    </span>
                  </button>
                  <button
                    className="tw-ext-export-card"
                    onClick={() => exportData("csv")}
                  >
                    <ArrowDownToLine size={27} />
                    <h3>Spreadsheet</h3>
                    <p>Coordinates, timestamps and sources in a CSV.</p>
                    <span>
                      Download .csv <ArrowDownToLine size={15} />
                    </span>
                  </button>
                </div>
                <div className="tw-ext-import">
                  <ArrowUpFromLine size={28} />
                  <h3>Bring your own points</h3>
                  <p>
                    Import a GeoJSON FeatureCollection with Point geometry. Up
                    to 5,000 points, 5 MB. Your data stays in this browser.
                  </p>
                  <input
                    ref={importInput}
                    type="file"
                    accept=".json,.geojson,application/geo+json,application/json"
                    onChange={(e) => void importFile(e.target.files?.[0])}
                  />
                  <button
                    className="tw-ext-primary"
                    onClick={() => importInput.current?.click()}
                    disabled={importing}
                  >
                    <Plus size={15} />
                    {importing ? "Reading file…" : "Choose GeoJSON file"}
                  </button>
                </div>
                <p className="tw-ext-muted">
                  Exports include the currently available data and source
                  attribution. Respect each provider’s terms when sharing or
                  reusing it.
                </p>
              </>
            )}
            {mode === "sources" && (
              <>
                <div className="tw-ext-source-list">
                  {[
                    {
                      name: "Worldwide continuous webcams",
                      tag: "LIVE WEBCAM SOURCES",
                      text: "Continuous operator webcams across six continents, using official players and public HLS. Green map rings identify live sources; LIVE playback labels require the player to actually start. Streams may end or be blocked by a viewer’s network. Traffic clips and still images remain separate.",
                      url: "https://www.wlng.com/index.cfm?ref=10300",
                    },
                    {
                      name: "GeoNames and OurAirports global catalogue",
                      tag: "323,540 REFERENCE RECORDS",
                      text: "237,174 populated places and 86,366 airfield records, including heliports and closed facilities. Reference snapshots preserve original source coordinates and validated IDs. GeoNames CC BY 4.0; OurAirports public domain.",
                      url: "https://www.geonames.org/",
                    },
                    {
                      name: "Caltrans and Transport for London",
                      tag: "OFFICIAL CAMERA NETWORKS",
                      text: "2,527 catalogue cameras in the connected regions. TfL supplies recent looping clips; Caltrans supplies updating snapshots and operator-listed HLS. Individual playback and source timestamps are shown in the player.",
                      url: "https://quickmap.dot.ca.gov/",
                    },
                    {
                      name: "Deutsche Welle",
                      tag: "CONTINUOUS LIVE BROADCAST",
                      text: "Official public DW English HLS. The map pin is broadcaster headquarters, not the location pictured in the current programme.",
                      url: "https://www.dw.com/en/live-tv/channel-english",
                    },
                    {
                      name: "Natural Earth and World Bank",
                      tag: "COUNTRY REFERENCE & INDICATORS",
                      text: "177 generalised public-domain boundaries and national statistics. Every indicator shows its actual published year rather than a fabricated live value.",
                      url: "https://data.worldbank.org/",
                    },
                    {
                      name: "RainViewer",
                      tag: "PRECIPITATION RADAR",
                      text: "Latest available radar mosaic with frame observation time. Coverage and refresh intervals depend on the provider.",
                      url: "https://www.rainviewer.com/",
                    },
                    {
                      name: "Coinbase Exchange",
                      tag: "LIVE CRYPTO QUOTES",
                      text: "BTC, ETH and SOL trade prices and 24-hour statistics. Prices have provider trade timestamps and are not map locations.",
                      url: "https://www.coinbase.com/",
                    },
                    {
                      name: "USGS Earthquake Hazards Program",
                      tag: "PUBLIC FEED",
                      text: "Earthquakes published in the last day. Event updates and magnitude estimates can change.",
                      url: "https://earthquake.usgs.gov/earthquakes/feed/v1.0/geojson.php",
                    },
                    {
                      name: "NASA EONET",
                      tag: "PUBLIC FEED",
                      text: "Open natural events including wildfires, storms, volcanoes and sea ice. Not every event is real-time.",
                      url: "https://eonet.gsfc.nasa.gov/",
                    },
                    {
                      name: "adsb.fi and adsb.lol",
                      tag: "PUBLIC FEED",
                      text: "Actual regional ADS-B observations, with the responding provider credited on each flight. adsb.fi public data is for personal/noncommercial use with attribution and at most one request per second; a bounded independent adsb.lol fallback handles source outages. Receiver coverage varies.",
                      url: "https://adsb.fi/",
                    },
                    {
                      name: "Where the ISS at?",
                      tag: "PUBLIC FEED",
                      text: "The International Space Station’s current reported position.",
                      url: "https://wheretheiss.at/",
                    },
                    {
                      name: "Open-Meteo",
                      tag: "PUBLIC FEED",
                      text: "Location search and current weather from open forecasting models.",
                      url: "https://open-meteo.com/",
                    },
                    {
                      name: "BBC World",
                      tag: "PUBLIC FEED",
                      text: "World headlines linked to the original reporting. News is not automatically geolocated or AI-verified.",
                      url: "https://www.bbc.com/news/world",
                    },
                    {
                      name: "Esri basemaps and imagery",
                      tag: "BASEMAP",
                      text: "Map geography and map tiles. See the map attribution for data and tile-provider credits.",
                      url: "https://www.esri.com/en-us/legal/terms/full-master-agreement",
                    },
                  ].map((s) => (
                    <article key={s.name}>
                      <div>
                        <span className="tw-ext-tag">{s.tag}</span>
                        <h3>{s.name}</h3>
                        <p>{s.text}</p>
                      </div>
                      <a
                        className="tw-ext-icon"
                        href={s.url}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={`Visit ${s.name}`}
                      >
                        <ExternalLink size={17} />
                      </a>
                    </article>
                  ))}
                </div>
                <div className="tw-ext-connection-note">
                  <h3>Connections still needed</h3>
                  <p>
                    AIS vessel positions, sanctions matching, conflict
                    verification, GPS interference, commercial satellite
                    imagery, hosted camera recording, email or chat delivery,
                    and language-model analysis require separate data services
                    or backend integrations. TurboWorld does not unlock another
                    service’s subscriptions.
                  </p>
                  <p>
                    Reference airports, ports and power plants are curated
                    locations, not live operational status. Webcam links open
                    the source operator’s page when direct embedding is
                    unavailable.
                  </p>
                </div>
              </>
            )}
            {mode === "settings" && (
              <>
                <section className="tw-ext-settings-card">
                  <div className="tw-ext-setting-heading">
                    <span className="tw-ext-list-icon">
                      <Bell size={20} />
                    </span>
                    <div>
                      <h3>Browser notifications</h3>
                      <p>Receive zone alerts while this app remains open.</p>
                    </div>
                    <span className="tw-ext-status">{notificationStatus}</span>
                  </div>
                  <button
                    className="tw-ext-secondary"
                    disabled={
                      notificationStatus === "granted" ||
                      notificationStatus === "unsupported"
                    }
                    onClick={async () => {
                      try {
                        const result = await Notification.requestPermission();
                        setNotificationStatus(result);
                        onNotify(
                          result === "granted"
                            ? "Browser notifications enabled."
                            : "Notifications remain off. You can change this in browser settings.",
                        );
                      } catch {
                        setFormError(
                          "Your browser could not enable notifications. In-app alerts still work.",
                        );
                      }
                    }}
                  >
                    {notificationStatus === "granted" ? (
                      <Check size={15} />
                    ) : (
                      <Bell size={15} />
                    )}{" "}
                    {notificationStatus === "granted"
                      ? "Notifications enabled"
                      : "Enable notifications"}
                  </button>
                </section>
                <section className="tw-ext-settings-card">
                  <div className="tw-ext-section-title">
                    <h3>Quiet hours</h3>
                    <label className="tw-ext-toggle">
                      <input
                        type="checkbox"
                        checked={quietEnabled}
                        onChange={(e) => {
                          setQuietEnabled(e.target.checked);
                          localStorage.setItem(
                            "turboworld.quietEnabled",
                            JSON.stringify(e.target.checked),
                          );
                        }}
                      />
                      <span>{quietEnabled ? "On" : "Off"}</span>
                    </label>
                  </div>
                  <p>
                    Pause browser notifications on your local clock. In-app
                    alerts remain visible.
                  </p>
                  <div className="tw-ext-form-row">
                    <label>
                      From
                      <input
                        type="time"
                        value={quietStart}
                        onChange={(e) => setQuietStart(e.target.value)}
                      />
                    </label>
                    <label>
                      Until
                      <input
                        type="time"
                        value={quietEnd}
                        onChange={(e) => setQuietEnd(e.target.value)}
                      />
                    </label>
                    <div className="tw-ext-form-bottom">
                      <button
                        className="tw-ext-secondary"
                        onClick={() => {
                          localStorage.setItem(
                            "turboworld.quietHours",
                            JSON.stringify({
                              start: quietStart,
                              end: quietEnd,
                            }),
                          );
                          onNotify("Quiet hours saved.");
                        }}
                      >
                        Save hours
                      </button>
                    </div>
                  </div>
                </section>
                <section className="tw-ext-settings-card">
                  <div className="tw-ext-setting-heading">
                    <span className="tw-ext-list-icon">
                      <ShieldCheck size={20} />
                    </span>
                    <div>
                      <h3>Stored on your device</h3>
                      <p>
                        No account is required. Saved data is specific to this
                        browser.
                      </p>
                    </div>
                  </div>
                  <p className="tw-ext-muted">
                    Your watchlist, camera URLs, zones, notebook and observation
                    history use local browser storage. Clearing browser site
                    data removes them. Exports let you keep a separate copy.
                  </p>
                  <button
                    className="tw-ext-secondary"
                    onClick={() => setMode("export")}
                  >
                    <ArrowDownToLine size={15} /> Export observations
                  </button>
                </section>
              </>
            )}
          </main>
        </div>
        <footer className="tw-ext-footer">
          <span>
            <span className="tw-ext-status-dot" /> INDEPENDENT OPEN-DATA
            WORKSPACE
          </span>
          <span>TURBOWORLD · FREE ACCESS</span>
        </footer>
      </div>
    </div>
  );
}
