import { useCallback, useContext, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, X } from "lucide-react";
import type { Camera } from "./types";
import type { CameraPlaybackStatus } from "./CameraPlayer";
import { StageIcon } from "./PlayerLoader";
import { isPreviewRoad, nearestPreviewRoad } from "./previewRoads.js";
import { directCameras, nearbyDirect } from "./directCameras";
import { trafficPreview } from "./trafficPreview.js";
import { RegionalMedia } from "./RegionalStreams";
import CameraLicences from "./CameraLicences";
import { cameraRegionName } from "./cameras";

export { YouTubeWall } from "./YouTubePlayer";

type CameraComponent = typeof import("./CameraPlayer").default;

const tileLabels: Record<CameraPlaybackStatus, string> = {
  offline: "Offline",
  idle: "Ready", connecting: "Starting", live: "Live", clip: "Clip",
  video: "Video", paused: "Paused", snapshot: "Snapshot", staleSnapshot: "Last image",
  unavailable: "Unavailable", external: "Operator",
};

export function CameraTile({
  Player,
  camera: savedCamera,
  temporary,
  onSwap,
  occupied,
  stageStatus,
  tileCredits,
  lastListing,
  onRemove,
  direct = false,
  children,
  onStatus,
  onRecordingChange,
}: {
  Player: CameraComponent;
  camera: Camera;
  temporary?: Camera;
  onSwap?: (alternative?: Camera) => void;
  occupied?: ReadonlySet<string>;
  stageStatus?: CameraPlaybackStatus;
  tileCredits?: boolean;
  lastListing?: boolean;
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
  const camera = temporary ?? savedCamera;
  const network = String(camera.details?.network ?? "");
  const namedInTitle = network && camera.title.toLowerCase().startsWith(network.toLowerCase() + " · ");
  const place = direct && typeof camera.details?.location === "string" && camera.details.location.trim()
    ? camera.details.location.trim()
    : cameraRegionName(camera.details?.region);
  const tile = useRef<HTMLElement>(null);
  const changed = useRef(false);
  function swap(alternative?: Camera) {
    if (!onSwap || recording) return;
    changed.current = true;
    onSwap(alternative);
  }
  // The privacy player can't show Play until its ResizeObserver confirms
  // there is room for an embed. Restore focus when the button actually mounts.
  const focusAfterSwap = useCallback((button: HTMLButtonElement | null) => {
    if (!button || !changed.current) return;
    changed.current = false;
    if (document.activeElement === document.body) button.focus();
  }, []);
  useLayoutEffect(() => {
    if (!changed.current || temporary || camera.details?.mediaType === "youtube") return;
    changed.current = false;
    if (document.activeElement === document.body) tile.current?.focus();
  }, [camera, temporary]);
  return (
    <article ref={tile} className={`tw-camera-tile${stageStatus && !expanded ? " tw-tile-compact" : ""}`}
      tabIndex={direct || onSwap ? -1 : undefined}
      aria-label={direct || stageStatus || onSwap ? camera.title : undefined}>
      {stageStatus && (
        <button type="button" className="tw-tile-caption"
          aria-label={`Controls for ${camera.title}, ${recording ? "Recording" : tileLabels[stageStatus]}`}
          title={lastListing ? `${camera.title} · Last known listing` :
            camera.details?.network ? `${camera.title} · ${camera.source} · Open controls for credit and terms` : camera.title}
          aria-expanded={expanded} disabled={recording}
          onClick={() => setShowTools(value => !value)}>
          <strong>
            {temporary && "Temporary · "}
            {camera.details?.network === "calgary" ? "City of " :
              camera.details?.network === "arso" ? "Vir: ARSO · " :
              camera.details?.network === "ismar" ? "CNR-ISMAR · CC BY 4.0 · " :
              camera.details?.network === "eso" ? "ESO · CC BY 4.0 · " :
              network === "meteoswiss" ? "MeteoSwiss · " :
              network === "chmi" ? "ČHMÚ · " : network === "metno" ? "MET Norway · " :
              network && network !== "fweu" && !namedInTitle ? network.toUpperCase() + " · " : ""}
            {camera.title}
          </strong>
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
            {lastListing ? " · Last known listing" : place && !camera.source.includes(place) ? ` · ${place}` : ""}
          </small>
        </span>
        {onRemove && !temporary && (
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
      {temporary && <button key={`restore-${camera.id}`} ref={focusAfterSwap} type="button" className="tw-wall-restore"
        onClick={() => swap()} disabled={recording}>
        Temporary camera
        <strong>Return to {savedCamera.title}</strong>
      </button>}
      <Player
        key={camera.id}
        camera={camera}
        compact
        expandedTile={!!stageStatus && expanded}
        occupied={occupied}
        startButtonRef={focusAfterSwap}
        onSelectAlternative={onSwap && (!temporary || camera.details?.mediaType === "snapshot") ? swap : undefined}
        preferSnapshot={
          !direct &&
          camera.details?.region === "california" &&
          Boolean(camera.details?.snapshotUrl) &&
          camera.details?.verifiedPlayback !== true
        }
        onStatus={status => {
          if (direct) setOfferAlternative(status === "snapshot" || status === "staleSnapshot" || status === "unavailable");
          onStatus?.(status);
        }}
        onRecordingChange={(value) => {
          setRecording(value);
          onRecordingChange?.(value);
        }}
      />
      {tileCredits && stageStatus && !expanded && <CameraLicences wall cameras={[camera]} />}
      {offerAlternative && children}
    </article>
  );
}

function DirectAlternatives({ camera, catalogue, used, disabled, onChoose }: {
  camera: Camera;
  catalogue: Camera[];
  used: Camera[];
  disabled: boolean;
  onChoose: (next: Camera) => void;
}) {
  const next = useMemo(() => nearestPreviewRoad(camera, catalogue, used), [camera, catalogue, used]);
  const { streams: regional } = useContext(RegionalMedia);
  const other = useMemo(() => {
    const occupied = new Set(used.map(item => item.id));
    // Keep built-in spares first. When the remaining ones are all from the
    // failed provider, use the already-loaded directory. Iowa DOT uses two
    // different credit lines in these catalogues but the same region.
    const different = ({ camera: next }: { camera: Camera }) =>
      next.details?.operator !== camera.details?.operator &&
      (!camera.details?.region || next.details?.region !== camera.details.region);
    return nearbyDirect(camera, occupied).find(different) ??
      nearbyDirect(camera, occupied, regional).find(different);
  }, [camera, used, regional]);
  return (
    <>
      {next && <button type="button" className="tw-road-alternative" disabled={disabled}
        onClick={() => onChoose(next.camera)}>
        Try another camera · {next.km < 1 ? "<1" : Math.round(next.km)} km away
        <strong>{next.camera.title}</strong>
      </button>}
      {other && <button type="button" className="tw-other-operator" disabled={disabled}
        onClick={() => onChoose(other.camera)}>
        Try {other.camera.source} · {Math.round(other.distance).toLocaleString()} km away
        <strong>{other.camera.title}</strong>
      </button>}
    </>
  );
}

export function DirectCameraPreview({ Player, cameras: initial, catalogue, onReturn, onRecordingChange, recording,
  inStage, onToggleStage }: {
  Player: CameraComponent;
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
  const { streams } = useContext(RegionalMedia);
  const traffic = useMemo(() => trafficPreview(streams), [streams]);
  const [lowResolution, setLowResolution] = useState(false);
  const [withRoads, setWithRoads] = useState(false);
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
  const regionOption = !lowResolution && (withRoads || catalogue.some(isPreviewRoad));
  const roadIndex = withRoads ? cameras.findIndex(isPreviewRoad) : -1;
  const live = visible.filter(camera => statuses[camera.id] === "live").length;
  function focusTile(index: number) {
    requestAnimationFrame(() => {
      const tile = grid.current?.children.item(index);
      if (tile instanceof HTMLElement) tile.focus();
    });
  }
  function changeMix(roads: boolean, lower: boolean) {
    const next = lower ? traffic : roads ? directCameras(catalogue) : initial;
    if (!next || recording) return;
    const offset = lower === lowResolution ? start : 0;
    setStart(offset);
    setLowResolution(lower);
    setWithRoads(roads);
    setCameras(next);
    setUsed(next);
    // Keep evidence only from players that stay mounted.
    setStatuses(previous => Object.fromEntries(visible
      .filter((item, i) => next[offset + i]?.id === item.id && previous[item.id])
      .map(item => [item.id, previous[item.id]])));
  }
  return (
    <section className="tw-direct-preview" data-page-size={pageSize} aria-label="Direct camera preview">
      <div className="tw-wall-toolbar">
        <h3><span>{lowResolution ? "Traffic cameras" : "Direct cameras"}</span>{inStage && <small>{live} of {visible.length} live</small>}</h3>
        <div className="tw-wall-actions">
          {pageSize > 1 && cameras.length > pageSize && (
            <button type="button" className="tw-ext-secondary tw-fit-grid" ref={stageButton}
              aria-pressed={inStage} disabled={recording} onClick={onToggleStage}>
              <StageIcon active={inStage} />
              {inStage ? "View in pairs" : `Open all ${cameras.length} feeds`}
            </button>
          )}
          <button ref={back} className="tw-ext-primary tw-wall-edit" disabled={recording} onClick={onReturn}>
            <ChevronLeft size={16} /> Back to my wall
          </button>
        </div>
      </div>
      <p>{lowResolution && "Iowa, Maryland and Norway. "}Saved wall unchanged.
        {pageSize > 1 && cameras.length > pageSize && " Opening all feeds uses more data and may slow your device."}</p>
      {!inStage && (traffic || regionOption) && (
        <div className="tw-direct-options">
          {traffic && (
            <label className="tw-direct-region">
              <input type="checkbox" checked={lowResolution} disabled={recording}
                onChange={event => changeMix(false, event.target.checked)} />
              Lower-resolution traffic
            </label>
          )}
          {regionOption && (
            <label className="tw-direct-region">
              <input type="checkbox" checked={withRoads} disabled={recording}
                onChange={event => changeMix(event.target.checked, false)} />
              Include California traffic cameras
            </label>
          )}
        </div>
      )}
      <div className="tw-direct-pages">
        <button className="tw-ext-secondary" aria-label="Previous cameras"
          disabled={recording || !start} onClick={() => setStart(start - pageSize)}>
          <ChevronLeft size={17} />
        </button>
        <span role="status">{start + 1}{visible.length > 1 ? "–" + (start + visible.length) : ""} of {cameras.length}</span>
        {roadIndex >= 0 && !visible.some(isPreviewRoad) && (
          <button type="button" className="tw-ext-secondary tw-direct-jump" disabled={recording} onClick={() => {
            const slot = roadIndex % pageSize;
            setStart(roadIndex - slot);
            focusTile(slot);
          }}>
            Go to camera {roadIndex + 1} <ChevronRight size={16} />
          </button>
        )}
        <button className="tw-ext-secondary" aria-label="Next cameras"
          disabled={recording || start + pageSize >= cameras.length} onClick={() => setStart(start + pageSize)}>
          <ChevronRight size={17} />
        </button>
      </div>
      {recording && <p role="status">Stop recording before switching cameras or returning to your wall.</p>}
      <div className="tw-ext-wall wall-grid" ref={grid} data-columns={Math.ceil(Math.sqrt(visible.length))}>
        {visible.map((camera, index) => (
          <CameraTile key={camera.id} Player={Player} camera={camera} direct
            stageStatus={inStage ? statuses[camera.id] ?? "connecting" : undefined}
            onStatus={status => setStatuses(previous => previous[camera.id] === status
              ? previous : { ...previous, [camera.id]: status })}
            onRecordingChange={value => onRecordingChange(camera.id, value)}>
            <DirectAlternatives camera={camera} catalogue={catalogue} used={used}
              disabled={recording} onChoose={next => {
                if (recording) return;
                setUsed(previous => [...previous, next]);
                setCameras(previous => previous.map(item => item.id === camera.id ? next : item));
                focusTile(index);
              }} />
          </CameraTile>
        ))}
      </div>
    </section>
  );
}
