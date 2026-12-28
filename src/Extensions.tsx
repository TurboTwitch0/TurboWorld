import ImportedPoints from "./ImportedPoints";
import AtlasSourceHealth from "./AtlasSourceHealth";
import WorkspaceBackup from "./WorkspaceBackup";
import {readSetting, writeWorkspace, noteLimit, backupLimit, checkWorkspaceEdit, WorkspaceChanged} from "./workspaceBackup.js";
import { download } from "./download";
import { useEffect, useLayoutEffect, useRef, useState, useMemo } from "react";
import type { FormEvent } from "react";
import CameraPlayer from "./CameraPlayer";
import type { CameraPlaybackStatus } from "./CameraPlayer";
import { createId } from "./id";
import { isContinuousWebcam, isVerifiedLiveCamera } from "./cameras";
import { directCameras } from "./directCameras";
import { nearestPreviewRoad } from "./previewRoads.js";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Bell,
  Camera as CameraIcon,
  Check,
  ChevronDown,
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
  Minimize2,
  Scan,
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
import type { Camera, ExtensionMode, Fence, FeedResult, Observation } from "./types";
import { parseGeoJSON, toCSV, toGeoJSON, validateFence } from "./workspace.js";
import "./extensions.css";
import "./wall-stage.css";

type Props = {
  mode: ExtensionMode;
  notice: React.ReactNode;
  feeds: Record<string, FeedResult>;
  paused: boolean;
  refreshing: boolean;
  onCheck: () => void;
  items: Observation[];
  cameras: Camera[];
  fences: Fence[];
  onFencesChange: (f: Fence[]) => void;
  watchIds: string[];
  saved: Observation[];
  history: () => Observation[];
  onClearHistory: () => void;
  onRestored: () => void;
  cameraRecording: boolean;
  onDeleteCamera: (id: string, cameras: Camera[], wallIds: string[]) => void;
  onToggleWatch: (id: string) => void;
  onSelect: (o: Observation) => void;
  onClose: () => void;
  onNotify: (text: string) => void;
  imported: Observation[];
  onRemoveImport: (id?: string) => void;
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
    title: "Workspace tools",
    description: "Choose a tool to manage cameras, track an area or work with your data.",
  },
  workspace: {
    title: "Saved items and notes",
    description:
      "Saved observations and a private notebook, stored in this browser.",
  },
  cameras: {
    title: "Camera wall",
    description: "Build a wall of up to 16 public or personal camera sources.",
  },
  fences: {
    title: "Watch zones",
    description:
      "Get an in-app alert when new observations appear inside your zones.",
  },
  history: {
    title: "Observation history",
    description:
      "Recorded positions and events from the time you spent in TurboWorld.",
  },
  export: {
    title: "Import and export",
    description: "Download observations or bring your own points to the map.",
  },
  sources: {
    title: "Data sources",
    description:
      "Open data, clearly attributed. Availability and coverage vary by provider.",
  },
  settings: {
    title: "Preferences",
    description: "Control local notifications and your saved browser data.",
  },
};
function load<T>(key: string, fallback: T): T {
  return readSetting(key.replace(/^turboworld\./, ""), fallback);
}
const zoneKinds: Record<string,string> = {flights:"Aircraft", earthquakes:"Earthquakes",events:"Natural events",iss:"ISS reports",ships:"AIS vessels"};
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
const tileLabels: Record<CameraPlaybackStatus, string> = {
  idle: "Ready", connecting: "Starting", live: "Live", clip: "Clip",
  video: "Video", paused: "Paused", snapshot: "Snapshot",
  unavailable: "Unavailable", external: "Operator",
};

function CameraTile({
  camera,
  stageStatus,
  onRemove,
  direct = false,
  children,
  onStatus,
  onRecordingChange,
}: {
  camera: Camera;
  stageStatus?: CameraPlaybackStatus;
  onRemove?: () => void;
  direct?: boolean;
  children?: React.ReactNode;
  onStatus?: (status: CameraPlaybackStatus) => void;
  onRecordingChange?: (recording: boolean) => void;
}) {
  const [recording, setRecording] = useState(false);
  const [offerAlternative, setOfferAlternative] = useState(false);
  const [showTools, setShowTools] = useState(false);
  const expanded = showTools || recording;
  return (
    <article className={`tw-camera-tile${stageStatus && !expanded ? " tw-tile-compact" : ""}`}
      tabIndex={direct ? -1 : undefined}
      aria-label={direct || stageStatus ? camera.title : undefined}>
      {stageStatus && (
        <button type="button" className="tw-tile-caption"
          aria-label={`Controls for ${camera.title}, ${recording ? "Recording" : tileLabels[stageStatus]}`}
          title={camera.title} aria-expanded={expanded} disabled={recording}
          onClick={() => setShowTools(value => !value)}>
          <strong>{camera.title}</strong>
          <span className={recording ? "recording" : stageStatus}>
            {recording ? "Recording" : tileLabels[stageStatus]}
          </span>
          <ChevronDown size={14} aria-hidden="true" />
        </button>
      )}
      <div className="tw-camera-meta">
        <span>
          <strong>{camera.title}</strong>
          <small>
            {camera.source}
            {direct && camera.details?.location
              ? ` · ${camera.details.location}`
              : camera.details?.region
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
          !direct &&
          camera.details?.region === "california" &&
          Boolean(camera.details?.snapshotUrl) &&
          camera.details?.verifiedPlayback !== true
        }
        onStatus={status => {
          if (direct) setOfferAlternative(status === "snapshot" || status === "unavailable");
          onStatus?.(status);
        }}
        onRecordingChange={(value) => {
          setRecording(value);
          onRecordingChange?.(value);
        }}
      />
      {offerAlternative && children}
    </article>
  );
}

function RoadAlternative({ camera, catalogue, used, disabled, onChoose }: {
  camera: Camera;
  catalogue: Camera[];
  used: Camera[];
  disabled: boolean;
  onChoose: (next: Camera) => void;
}) {
  const next = useMemo(() => nearestPreviewRoad(camera, catalogue, used), [camera, catalogue, used]);
  if (!next) return null;
  return (
    <button type="button" className="tw-road-alternative" disabled={disabled}
      onClick={() => onChoose(next.camera)}>
      Try another camera · {next.km < 1 ? "<1" : Math.round(next.km)} km away
      <strong>{next.camera.title}</strong>
    </button>
  );
}

function DirectCameraPreview({ cameras: initial, catalogue, onReturn, onRecordingChange, recording,
  inStage, onToggleStage }: {
  cameras: Camera[];
  catalogue: Camera[];
  onReturn: () => void;
  onRecordingChange: (id: string, value: boolean) => void;
  recording: boolean;
  inStage: boolean;
  onToggleStage: () => void;
}) {
  const [start, setStart] = useState(0);
  const [cameras, setCameras] = useState(initial);
  const [used, setUsed] = useState(initial);
  const [statuses, setStatuses] = useState<Record<string, CameraPlaybackStatus>>({});
  const grid = useRef<HTMLDivElement>(null);
  // Open one row by default. WebKit can suspend an offscreen
  // row before its first frame. Lock the size until the preview closes so
  // rotating a phone cannot interrupt a recording.
  const [pageSize] = useState(() => matchMedia("(max-width: 900px)").matches ? 1 : 2);
  const back = useRef<HTMLButtonElement>(null);
  const stageButton = useRef<HTMLButtonElement>(null);
  const wasInStage = useRef(false);
  useLayoutEffect(() => {
    const target = inStage || wasInStage.current ? stageButton : back;
    target.current?.focus();
    wasInStage.current = inStage;
  }, [inStage]);
  const visible = inStage ? cameras : cameras.slice(start, start + pageSize);
  const live = visible.filter(camera => statuses[camera.id] === "live").length;
  return (
    <section className="tw-direct-preview" aria-label="Direct camera preview">
      <div className="tw-wall-toolbar">
        <h3><span>Direct cameras</span>{inStage && <small>{live} of {visible.length} live</small>}</h3>
        <div className="tw-wall-actions">
          {pageSize > 1 && cameras.length > pageSize && (
            <button type="button" className="tw-ext-secondary tw-fit-grid" ref={stageButton}
              aria-pressed={inStage} disabled={recording} onClick={onToggleStage}>
              {inStage ? <Minimize2 size={16} /> : <Scan size={16} />}
              {inStage ? "View in pairs" : `Open all ${cameras.length} feeds`}
            </button>
          )}
          <button ref={back} className="tw-ext-primary tw-wall-edit" disabled={recording} onClick={onReturn}>
            <ChevronLeft size={16} /> Back to my wall
          </button>
        </div>
      </div>
      <p>Different locations, streamed by their operators. Your saved wall stays unchanged.
        {pageSize > 1 && cameras.length > pageSize && " Opening all feeds uses more data and may slow your device."}</p>
      <div className="tw-direct-pages">
        <button className="tw-ext-secondary" aria-label="Previous cameras"
          disabled={recording || !start} onClick={() => setStart(start - pageSize)}>
          <ChevronLeft size={17} />
        </button>
        <span role="status">{start + 1}{visible.length > 1 ? "–" + (start + visible.length) : ""} of {cameras.length}</span>
        <button className="tw-ext-secondary" aria-label="Next cameras"
          disabled={recording || start + pageSize >= cameras.length} onClick={() => setStart(start + pageSize)}>
          <ChevronRight size={17} />
        </button>
      </div>
      {recording && <p role="status">Stop recording before switching cameras or returning to your wall.</p>}
      <div className="tw-ext-wall wall-grid" ref={grid} data-columns={Math.ceil(Math.sqrt(visible.length))}>
        {visible.map((camera, index) => (
          <CameraTile key={camera.id} camera={camera} direct
            stageStatus={inStage ? statuses[camera.id] ?? "connecting" : undefined}
            onStatus={status => setStatuses(previous => previous[camera.id] === status
              ? previous : { ...previous, [camera.id]: status })}
            onRecordingChange={value => onRecordingChange(camera.id, value)}>
            <RoadAlternative camera={camera} catalogue={catalogue} used={used}
              disabled={recording} onChoose={next => {
                if (recording) return;
                setUsed(previous => [...previous, next]);
                setCameras(previous => previous.map(item => item.id === camera.id ? next : item));
                requestAnimationFrame(() => {
                  const tile = grid.current?.children.item(index);
                  if (tile instanceof HTMLElement) tile.focus();
                });
              }} />
          </CameraTile>
        ))}
      </div>
    </section>
  );
}

const recordingWarning = "Stop and download the current recording before closing the wall.";
const pairsWarning = "Stop recording before returning to the two-camera view.";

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
  const [rotationSeconds, setRotationSeconds] = useState(() => readSetting("wallSeconds", 15));
  const [cameraLimit, setCameraLimit] = useState(100);
  const [cameraPicker, setCameraPicker] = useState(false);
  const [fitGrid, setFitGrid] = useState(false);
  const gridButton = useRef<HTMLButtonElement>(null);
  const [preview, setPreview] = useState<Camera[] | null>(null);
  const previewButton = useRef<HTMLButtonElement>(null);
  // The general directory includes custom and imported cameras. Direct
  // playback must only use the operator feed, even when IDs collide.
  const california = props.feeds.cameraCalifornia;
  const previewRoads = california && !california.stale && california.status !== "unavailable"
    ? california.items : [];
  const [cameraQuery, setCameraQuery] = useState("");
  const [cameraRegion, setCameraRegion] = useState("all");
  const [wallStatuses, setWallStatuses] = useState<
    Record<string, CameraPlaybackStatus>
  >({});
  const [recordingIds, setRecordingIds] = useState<Record<string, boolean>>({});
  const [note, setNote] = useState<string>(
    () => readSetting("note", ""),
  );
  const [savedNote, setSavedNote] = useState(false);
  const [dirtyNote, setDirtyNote] = useState(false);
  const storedNote = useRef(note);
  const restoring = useRef(false);
  useEffect(() => {
    if (!dirtyNote) return;
    const warn = (event: BeforeUnloadEvent) => {
      if (restoring.current) return;
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirtyNote]);
  const [historyRange, setHistoryRange] = useState("24");
  const [notificationStatus, setNotificationStatus] = useState(() =>
    typeof Notification === "undefined"
      ? "unsupported"
      : Notification.permission,
  );
  useEffect(() => {
    if (mode !== "settings" || typeof Notification === "undefined") return;
    function checkPermission() { setNotificationStatus(Notification.permission); }
    checkPermission();
    window.addEventListener("focus", checkPermission);
    return () => window.removeEventListener("focus", checkPermission);
  }, [mode]);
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
  const [history, setHistory] = useState<Observation[]>(props.history);
  function canClose() {
    if (isRecording) {
      setFormError(recordingWarning);
      return false;
    }
    return !dirtyNote || window.confirm("Discard your unsaved notebook changes?");
  }
  function closeDialog() {
    if (fitGrid) {
      if (preview && isRecording) {
        setFormError(pairsWarning);
        return;
      }
      setFitGrid(false);
      gridButton.current?.focus();
      return;
    }
    if (canClose()) onClose();
  }
  function locate(item: Observation) {
    if (canClose()) onSelect(item);
  }
  const onCloseRef = useRef(closeDialog);
  onCloseRef.current = closeDialog;
  const dialog = useRef<HTMLDivElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const importInput = useRef<HTMLInputElement>(null);
  // Sync the requested tab and focus before the first interaction. On
  // WebKit a deferred mount effect can overwrite an immediate selection.
  useLayoutEffect(() => {
    setMode(props.mode);
  }, [props.mode]);
  useLayoutEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    closeButton.current?.focus();
    const background = Array.from(document.querySelectorAll<HTMLElement>(
      ".app-shell > :is(.topbar, .workspace-body, .system-bar):not([inert])"
    ));
    for (const element of background) element.inert = true;
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
      }
      if (event.key === "Tab" && dialog.current) {
        const nodes = Array.from(
          dialog.current.querySelectorAll<HTMLElement>(
            'button:not(:disabled),a[href],input:not(:disabled),select:not(:disabled),textarea,iframe,[tabindex="0"]',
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
      for (const element of background) element.inert = false;
      const target = before?.isConnected && before !== document.body && before.offsetParent
        ? before : document.querySelector<HTMLElement>('[aria-controls="unified-tools"]');
      target?.focus({preventScroll:true});
    };
  }, []);
  useEffect(() => {
    setFormError("");
    setFitGrid(false);
    setPreview(null);
    setWallStatuses({});
    dialog.current?.querySelector(".tw-ext-main")?.scrollTo(0, 0);
    if (mode === "history") setHistory(props.history());
  }, [mode]);
  const saved = props.saved;
  const cameraById = useMemo(
    () => new Map((mode === "cameras" ? [...cameras, ...customCameras] : []).map(c => [c.id,c])),
    [customCameras, cameras, mode],
  );
  const mergedCameras = useMemo(() => [...cameraById.values()], [cameraById]);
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
    return [...new Set(preferred.map(camera => camera.id))].slice(0,4);
  }, [playableCameras]);
  const selectedWallIds = wallIds || defaultWallIds;
  const wallCameras = selectedWallIds
    .map((id) => cameraById.get(id))
    .filter((camera): camera is Camera => Boolean(camera));
  const activeIndex = wallCameras.length ? wallIndex % wallCameras.length : 0;
  const inStage = fitGrid && mode === "cameras" &&
    (preview ? preview.length > 0 : wallLayout === "grid" && wallCameras.length > 0);
  useLayoutEffect(() => {
    if (fitGrid && !inStage) setFitGrid(false);
    if (!inStage) return;
    const main = dialog.current?.querySelector(".tw-ext-main");
    if (!main) return;
    const before = main.scrollTop;
    main.scrollTop = 0;
    gridButton.current?.focus({ preventScroll: true });
    return () => { main.scrollTop = before; };
  }, [inStage, fitGrid]);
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
  useEffect(() => {
    if (!isRecording) setFormError(error => error === recordingWarning || error === pairsWarning ? "" : error);
  }, [isRecording]);
  function updateRecording(id: string, value: boolean) {
    setRecordingIds(previous =>
      Boolean(previous[id]) === value ? previous : { ...previous, [id]: value },
    );
  }
  useEffect(() => setCameraLimit(100), [cameraRegion, cameraQuery]);
  const matchingCameras = useMemo(() => !cameraPicker || mode !== "cameras" ? [] : mergedCameras.filter((camera) => {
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
  }), [cameraPicker, mode, mergedCameras, cameraRegion, cameraQuery]);
  const regions = useMemo(() => [
    ...new Set(
      mergedCameras.map((camera) =>
        String(
          camera.details?.region ||
            (camera.source === "Your camera" ? "custom" : "other"),
        ).toLowerCase(),
      ),
    ),
  ].sort(), [mergedCameras]);
  function saveSettings(changes: Record<string, unknown>) {
    try {
      writeWorkspace(localStorage, changes);
      setFormError("");
      return true;
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "Unable to save settings.");
      return false;
    }
  }
  function deleteCamera(camera:Camera) {
    if (isRecording) return;
    const next = customCameras.filter(item => item.id !== camera.id);
    const ids = selectedWallIds.filter(id => id !== camera.id);
    try {
      checkWorkspaceEdit(localStorage, {cameras:customCameras,wallIds});
      props.onDeleteCamera(camera.id, next, ids);
      setCustomCameras(next);
      setWallIds(ids);
      setFormError("");
      onNotify("Custom camera deleted.");
    } catch (cause) { setFormError(cause instanceof Error ? cause.message : "Could not remove this camera."); }
  }
  function saveWall(next: string[]) {
    const ids = [...new Set(next)];
    if (ids.length > 16 || Object.keys(recordingIds).some(id => recordingIds[id] && !ids.includes(id))) {
      setFormError("Stop recording before replacing a wall source. The wall supports 16 sources.");
      return;
    }
    try {
      checkWorkspaceEdit(localStorage, {wallIds});
      writeWorkspace(localStorage, {wallIds:ids});
      setWallIds(ids);
      setFormError("");
    } catch (error) {
      setFormError(error instanceof WorkspaceChanged ? error.message : "Your browser could not save this wall.");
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
    if (!isRecording && saveSettings({wallLayout: layout})) setWallLayout(layout);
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
      preview ||
      wallLayout !== "rotate" ||
      wallCameras.length < 2 ||
      isRecording ||
      mode !== "cameras"
    )
      return;
    const timer = window.setInterval(
      () => { if (!document.hidden) setWallIndex((index) => index + 1); },
      rotationSeconds * 1000,
    );
    return () => window.clearInterval(timer);
  }, [
    rotating,
    preview,
    wallLayout,
    wallCameras.length,
    rotationSeconds,
    isRecording,
    mode,
  ]);
  const current = titles[mode];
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
      const cameras: Camera[] = [...customCameras, {
        id: cameraId, kind: "cameras", title: title.slice(0, 120), lat, lon,
        description: "Camera source added by you.",
        source: "Your camera",
        url: url.href,
        details: {
          mode: String(data.get("format")),
          streamUrl: url.href,
          providerUrl: url.href,
        },
      }];
      const nextWall = selectedWallIds.length < 16 ? [...selectedWallIds, cameraId] : undefined;
      checkWorkspaceEdit(localStorage, {cameras:customCameras,wallIds});
      writeWorkspace(localStorage, nextWall ? {cameras,wallIds:nextWall} : {cameras});
      setCustomCameras(cameras);
      if (nextWall) setWallIds(nextWall);
      window.dispatchEvent(new CustomEvent("tw-cameras-changed"));
      setFormError("");
      event.currentTarget.reset();
      onNotify(
        nextWall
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
        kinds: data.getAll("kinds").map(String),
      };
      if (!fence.kinds?.length) throw new Error("Select at least one type of observation.");
      if (fences.length >= 500) throw new Error("Remove a zone to make room for another.");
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
    const rows = type === "csv" ? items : items.filter(item => Number.isFinite(item.lat) && Number.isFinite(item.lon));
    const content =
      type === "csv" ? toCSV(rows) : JSON.stringify(toGeoJSON(rows), null, 2);
    download(
      `turboworld-${new Date().toISOString().slice(0, 10)}.${type}`,
      content,
      type === "csv" ? "text/csv;charset=utf-8" : "application/geo+json",
    );
    onNotify(`${rows.length} observations exported.`);
  }
  async function importFile(file?: File) {
    if (!file) return;
    setImporting(true);
    setFormError("");
    try {
      if (file.size > backupLimit)
        throw new Error("Choose a GeoJSON file no larger than 10 MB.");
      const result = parseGeoJSON(await file.text()) as Observation[];
      onImport(result);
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
      className={`tw-ext-backdrop${inStage ? " tw-wall-stage" : ""}`}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) closeDialog();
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
          <select className="tw-ext-switcher" aria-label="Workspace tools" value={mode}
            disabled={isRecording} onChange={event => setMode(event.target.value as ExtensionMode)}>
            {tabs.map(tab => <option key={tab.id} value={tab.id}>{tab.name}</option>)}
          </select>
          <div className="tw-ext-top-actions">
            <span className="tw-ext-free">
              <Check size={12} /> ALL TOOLS FREE
            </span>
            <button
              ref={closeButton}
              onClick={closeDialog}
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
                disabled={isRecording && tab.id !== mode}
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
              <h2 aria-live="polite">{current.title}</h2>
              <p>{current.description}</p>
            </div>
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
                      tag: "UP TO 500 WATCH ZONES",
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
                    <strong>Keep a copy of your workspace</strong>
                    <p>Notes, saved cameras and alerts stay in this browser. Use Import &amp; export
                      to make a backup before clearing site data or switching devices.</p>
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
                  <fieldset className="tw-zone-kinds">
                    <legend>Alert me about</legend>
                    {Object.entries(zoneKinds).map(([key, name]) =>
                      <label key={key}><input type="checkbox" name="kinds" value={key} defaultChecked={key !== "ships"}/>{name}</label>
                    )}
                  </fieldset>
                  <div className="tw-ext-form-footer">
                    <small>
                      Matches use incoming reports while this tab is open. Aircraft follow your scan. For vessels, enable AIS vessels in Atlas for Baltic coverage.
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
                          <small>
                            {f.kinds?.length ? f.kinds.map(kind => zoneKinds[kind] || kind).join(" · ") : "All reports"}
                          </small>
                        </div>
                        <button
                          className="tw-ext-icon"
                          aria-label={`Delete ${f.name}`}
                          onClick={() => {
                            try {
                              onFencesChange(fences.filter((x) => x.id !== f.id));
                              onNotify("Watch zone removed.");
                            } catch (cause) { setFormError(cause instanceof Error ? cause.message : "Unable to save your watch zones."); }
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
            {mode === "cameras" && preview && (
              <DirectCameraPreview cameras={preview} catalogue={previewRoads} recording={isRecording}
                inStage={inStage} onToggleStage={() => setFitGrid(value => !value)}
                onRecordingChange={updateRecording}
                onReturn={() => {
                  setPreview(null);
                  requestAnimationFrame(() => previewButton.current?.focus());
                }} />
            )}
            {mode === "cameras" && !preview && (
              <>
                <div className="tw-wall-toolbar">
                  <div>
                    <h3>
                      <span>{wallCameras.length} / 16 sources</span>{" "}
                      <small>
                        {playingCount} playing · {liveStreamCount} live
                        {providerPlayerCount > 0 &&
                          ` · ${providerPlayerCount} operator ${providerPlayerCount === 1 ? "player" : "players"}`}
                      </small>
                    </h3>
                  </div>
                  <div className="tw-wall-actions">
                    {wallLayout === "grid" && wallCameras.length > 0 && (
                      <button type="button" className="tw-ext-secondary tw-fit-grid"
                        ref={gridButton} aria-pressed={inStage}
                        title={inStage ? "Return to the wall editor (Escape)" : "Use the whole window for cameras"}
                        onClick={() => setFitGrid(value => !value)}>
                        {inStage ? <Minimize2 size={16} /> : <Scan size={16} />}
                        {inStage ? "Edit wall" : "Fit grid"}
                      </button>
                    )}
                    <button className="tw-ext-primary tw-wall-edit" ref={previewButton} disabled={isRecording}
                      onClick={() => {
                        setWallStatuses({});
                        setPreview(directCameras(previewRoads));
                      }}>
                      <Radio size={14} /> Try direct cameras
                    </button>
                    <button
                      className="tw-ext-secondary tw-wall-edit"
                      onClick={() => setCameraPicker((value) => !value)}
                      aria-expanded={cameraPicker}
                    >
                      <Plus size={14} />
                      {cameraPicker ? "Hide chooser" : "Choose cameras"}
                    </button>
                    <button
                      className="tw-ext-secondary"
                      onClick={() => {
                        if (!dialog.current?.requestFullscreen || !document.fullscreenEnabled) {
                          onNotify("Full screen is unavailable in this browser.");
                        } else if (document.fullscreenElement)
                          void document.exitFullscreen().catch(() => onNotify("Could not leave full screen."));
                        else
                          void dialog.current.requestFullscreen()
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
                      disabled={isRecording}
                      onClick={() => changeLayout("grid")}
                    >
                      <Grid2X2 size={13} />
                      Grid
                    </button>
                    <button
                      className={wallLayout === "hero" ? "active" : ""}
                      aria-pressed={wallLayout === "hero"}
                      disabled={isRecording}
                      onClick={() => changeLayout("hero")}
                    >
                      <LayoutDashboard size={13} />1 + rest
                    </button>
                    <button
                      className={wallLayout === "rotate" ? "active" : ""}
                      aria-pressed={wallLayout === "rotate"}
                      disabled={isRecording}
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
                        onChange={(event) => {
                          const seconds = Number(event.target.value);
                          if (saveSettings({wallSeconds:seconds})) setRotationSeconds(seconds);
                        }}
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
                      <button disabled={isRecording} onClick={() => saveWall(defaultWallIds)}>
                        Load verified live wall
                      </button>
                    </div>
                    <div className="tw-wall-picker-list">
                      {matchingCameras.slice(0, cameraLimit).map((camera) => {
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
                    {matchingCameras.length > cameraLimit && (
                      <button className="tw-ext-secondary" onClick={() => setCameraLimit(n => n+100)}>Show more cameras</button>
                    )}
                    <small>
                      Catalog availability is not playback confirmation. Stream
                      and clip status is shown after a source actually loads.
                    </small>
                  </section>
                )}
                <div className={`tw-ext-wall wall-${wallLayout}`}
                  data-columns={Math.ceil(Math.sqrt(visibleCameras.length))}>
                  {visibleCameras.map((camera) => (
                    <CameraTile
                      key={camera.id}
                      camera={camera}
                      stageStatus={inStage ? wallStatuses[camera.id] ?? "idle" : undefined}
                      onRemove={() => toggleWall(camera.id)}
                      onStatus={(status) =>
                        setWallStatuses((previous) =>
                          previous[camera.id] === status
                            ? previous
                            : { ...previous, [camera.id]: status },
                        )
                      }
                      onRecordingChange={value => updateRecording(camera.id, value)}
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
                {customCameras.length > 0 && <section aria-label="Your custom cameras">
                  <div className="tw-ext-section-title"><h3>Custom cameras</h3><span>{customCameras.length} / 16</span></div>
                  <div className="tw-ext-list">{customCameras.map(camera => <article key={camera.id}>
                    <div><strong>{camera.title}</strong><small>{camera.details?.mode === "image" ? "Snapshot" : "Video"}</small></div>
                    <button className="tw-ext-text-button" disabled={isRecording} onClick={() => toggleWall(camera.id)}>
                      {selectedWallIds.includes(camera.id) ? "Remove from wall" : "Add to wall"}
                    </button>
                    <button className="tw-ext-icon delete" disabled={isRecording}
                      aria-label={`Delete custom camera ${camera.title}`} onClick={() => deleteCamera(camera)}>
                      <Trash2 size={16}/>
                    </button>
                  </article>)}</div>
                </section>}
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
                    <span>POSITIONS</span>
                  </div>
                  <div>
                    <strong>
                      {new Set(observed.map((i) => i.id)).size.toLocaleString()}
                    </strong>
                    <span>UNIQUE ITEMS</span>
                  </div>
                  <div>
                    <strong>24h</strong>
                    <span>RETENTION</span>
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
                                <td className="tw-ext-mono" data-name="Position">
                                  {Number(row.lat).toFixed(3)},{" "}
                                  {Number(row.lon).toFixed(3)}
                                </td>
                                <td className="tw-ext-mono" data-name="Observed">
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
                                    onClick={() => locate(row)}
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
                      try {
                        props.onClearHistory();
                        setHistory([]);
                        onNotify("Local observation history cleared.");
                      } catch { setFormError("Unable to clear browser history."); }
                    }}
                  >
                    Clear local history
                  </button>
                </div>
                <div className="tw-ext-callout">
                  <CircleHelp size={19} />
                  <p>
                    History contains positions your browser received in the last 24 hours.
                    Collection pauses when TurboWorld is closed.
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
                          onClick={() => locate(item)}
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
                      Open an observation and choose Save to watchlist to add it here.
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
                    maxLength={noteLimit}
                    onChange={(e) => {
                      setNote(e.target.value.slice(0, noteLimit));
                      setDirtyNote(true);
                      setSavedNote(false);
                    }}
                    placeholder="Keep your observations, questions and research notes here…"
                  />
                  <div className="tw-ext-form-footer">
                    <small>
                      {note.length.toLocaleString()} / 50,000 characters · {dirtyNote ? "Unsaved changes" : "On this device"}
                    </small>
                    <button
                      className="tw-ext-primary"
                      onClick={() => {
                        try {
                          checkWorkspaceEdit(localStorage, {note:storedNote.current});
                          writeWorkspace(localStorage, {note});
                          storedNote.current = note;
                          setSavedNote(true);
                          setDirtyNote(false);
                          setFormError("");
                          onNotify("Notebook saved in this browser.");
                        } catch (error) {
                          setFormError(error instanceof WorkspaceChanged
                            ? "Your notebook changed in another tab. Download a backup to keep this draft before reloading."
                            : "Your browser could not save the notebook. Try exporting or freeing storage.");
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
                <WorkspaceBackup note={note} history={props.history} onRestored={() => {
                  restoring.current = true;
                  props.onRestored();
                }}
                  recording={props.cameraRecording || isRecording}/>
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
                    to 5,000 points, 10 MB. Your data stays in this browser.
                  </p>
                  <input
                    ref={importInput}
                    aria-label="GeoJSON point file"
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
                <ImportedPoints points={props.imported} onRemove={props.onRemoveImport}
                  busy={importing} onSelect={locate} />
                <p className="tw-ext-muted">
                  Exports include the currently available data and source
                  attribution. Respect each provider’s terms when sharing or
                  reusing it.
                </p>
              </>
            )}
            {mode === "sources" && (
              <>
                <AtlasSourceHealth feeds={props.feeds} paused={props.paused}
                  refreshing={props.refreshing} onCheck={props.onCheck} />
                <a className="tw-device-link" href="?check=device" target="_blank" rel="noopener noreferrer">
                  Check map performance and video on this device <ExternalLink size={15} />
                </a>
                <div className="tw-ext-source-list">
                  {[
                    {
                      name: "Fintraffic / Digitraffic",
                      tag: "BALTIC VESSELS",
                      text: "AIS positions near Finland, filtered to reports received in the 15 minutes before retrieval. Names and callsigns come from vessel metadata when available. Coverage varies. Unsuitable for navigation.",
                      url: "https://www.digitraffic.fi/en/marine-traffic/",
                    },
                    {
                      name: "UCDP via World Bank",
                      tag: "ANNUAL COUNTRY ESTIMATES",
                      text: "Estimated battle-related deaths, indicator VC.BTL.DETH. The layer identifies countries using Natural Earth label points and omits missing values and regional totals.",
                      url: "https://data.worldbank.org/indicator/VC.BTL.DETH",
                    },
                    {
                      name: "EMODnet Human Activities",
                      tag: "REGIONAL CABLE OVERVIEW",
                      text: "This data was downloaded from the EMODnet Portal (https://emodnet.ec.europa.eu/en/). The data originator is Cogea Srl. TurboWorld generalizes routes on a quarter-degree grid. Short paths and duplicates are omitted.",
                      url: "https://emodnet.ec.europa.eu/en/human-activities",
                    },
                    {
                      name: "Fintraffic / Digitraffic weather cameras",
                      tag: "ROAD SNAPSHOTS",
                      text: "Selected traffic and weather views in Finland, licensed under CC BY 4.0. Photographs are displayed directly from the operator. Refreshes normally take about ten minutes.",
                      url: "https://www.digitraffic.fi/en/road-traffic/#weather-cameras",
                    },
                    {
                      name: "NOAA Global Monitoring Laboratory",
                      tag: "OBSERVATORY SNAPSHOTS",
                      text: "Hawaii, Alaska and South Pole observatories. Mauna Kea’s view of Mauna Loa is provided by the Smithsonian Astrophysical Observatory. Weather and satellite links can delay images.",
                      url: "https://gml.noaa.gov/obop/",
                    },
                    {
                      name: "Worldwide continuous webcams",
                      tag: "LIVE WEBCAM SOURCES",
                      text: "Glowing markers link to public camera operators. Playback depends on browser support, local network restrictions and the operator. Open a source to check the latest playback status.",
                      url: "https://www.wlng.com/index.cfm?ref=10300",
                    },
                    {
                      name: "GeoNames and OurAirports global catalogue",
                      tag: "323,540 REFERENCE RECORDS",
                      text: "237,174 populated places from GeoNames (CC BY 4.0) and 86,366 public-domain records from OurAirports, including heliports and closed facilities.",
                      url: "https://www.geonames.org/",
                    },
                    {
                      name: "Caltrans and Transport for London",
                      tag: "OFFICIAL CAMERA NETWORKS",
                      text: "TfL publishes recent looping clips. Caltrans supplies updating snapshots and HLS video. The player shows source timestamps when available.",
                      url: "https://quickmap.dot.ca.gov/",
                    },
                    {
                      name: "Deutsche Welle",
                      tag: "CONTINUOUS LIVE BROADCAST",
                      text: "DW English broadcasts via HLS. The map pin marks the broadcaster’s headquarters.",
                      url: "https://www.dw.com/en/live-tv/channel-english",
                    },
                    {
                      name: "Natural Earth and World Bank",
                      tag: "COUNTRY REFERENCE & INDICATORS",
                      text: "177 public-domain boundaries and national profiles. Each available indicator includes its publication year.",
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
                      text: "Regional ADS-B observations are credited on each flight. adsb.fi permits personal, noncommercial use with attribution and up to one request per second. adsb.lol supplies an independent fallback. Coverage varies by receiver.",
                      url: "https://adsb.fi/",
                    },
                    {
                      name: "Where the ISS at?",
                      tag: "PUBLIC FEED",
                      text: "The International Space Station’s current reported position.",
                      url: "https://wheretheiss.at/",
                    },
                    {
                      name: "CelesTrak",
                      tag: "ORBITAL ELEMENTS",
                      text: "ISS predictions use the published orbit epoch and satellite.js. A predicted track can differ from later position reports.",
                      url: "https://celestrak.org/NORAD/elements/",
                    },
                    {
                      name: "Open-Meteo",
                      tag: "MODEL FORECASTS",
                      text: "Location search, current weather and hourly and daily forecast models.",
                      url: "https://open-meteo.com/",
                    },
                    {
                      name: "Open-Meteo and CAMS",
                      tag: "MODELLED AIR QUALITY",
                      text: "US and European air quality indices, particle and gas concentrations and UV forecasts are model estimates for the chosen coordinates.",
                      url: "https://open-meteo.com/en/docs/air-quality-api",
                    },
                    {
                      name: "NOAA Space Weather Prediction Center",
                      tag: "SPACE WEATHER",
                      text: "Observed planetary Kp and three-hour predictions for geomagnetic conditions. Forecast peaks may change as new data arrives.",
                      url: "https://www.swpc.noaa.gov/products/planetary-k-index",
                    },
                    {
                      name: "NOAA National Hurricane Center",
                      tag: "TROPICAL CYCLONES",
                      text: "Published tracks and forecasts cover the North Atlantic and eastern North Pacific. Archived storms are shown separately.",
                      url: "https://www.nhc.noaa.gov/gis/",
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
                  <h3>Coverage limits</h3>
                  <p>Road weather snapshots, vessel reports, annual conflict estimates and submarine cable overviews use data under{" "}
                    <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>.
                    The regional layers are optional. Historical statistics do not locate current incidents.</p>
                  <p>Reference airports, ports and power plants show facility locations.
                    Their current operating status is outside the coverage of these datasets.</p>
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
                      notificationStatus !== "default"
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
                      : notificationStatus === "denied" ? "Notifications blocked"
                      : notificationStatus === "unsupported" ? "Notifications unavailable"
                      : "Enable notifications"}
                  </button>
                  {notificationStatus === "denied" && (
                    <p>Allow notifications for this site in browser settings to receive desktop alerts. In-app alerts remain available.</p>
                  )}
                </section>
                <section className="tw-ext-settings-card">
                  <div className="tw-ext-section-title">
                    <h3>Quiet hours</h3>
                    <label className="tw-ext-toggle">
                      <input
                        type="checkbox"
                        checked={quietEnabled}
                        onChange={(e) => {
                          if (saveSettings({quietEnabled:e.target.checked})) setQuietEnabled(e.target.checked);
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
                          if (saveSettings({quietHours:{start:quietStart,end:quietEnd}})) onNotify("Quiet hours saved.");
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
        {formError ? (
          <div className="tw-ext-error" role="alert">
            <span>{formError}</span>
            <button className="tw-ext-icon" aria-label="Dismiss error" onClick={() => {
              setFormError("");
              const stop = dialog.current?.querySelector<HTMLButtonElement>(".tw-camera-record-stop");
              const target = inStage ? stop ?? gridButton.current : closeButton.current;
              target?.focus();
            }}><X size={16} /></button>
          </div>
        ) : props.notice}
      </div>
    </div>
  );
}
