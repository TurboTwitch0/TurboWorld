import { ArrowUpRight, LocateFixed, RefreshCw, Satellite } from "lucide-react";
import { satellitePositionTime } from "./satellitePosition.js";
import { useOnline } from "./useOnline";
import type { Observation } from "./types";
import type { SatelliteTracking } from "./useSatelliteTracking";
import "./satellite-panel.css";

const labels: Record<SatelliteTracking["state"], string> = {
  idle: "Tracking off",
  paused: "Updates paused",
  loading: "Waiting for position",
  current: "Current position",
  estimate: "Orbit estimate",
  held: "Last position",
  unavailable: "Position unavailable",
};
const orbitLabels = {
  idle: "",
  paused: "Track updates paused",
  loading: "Loading orbit prediction",
  current: "Predicted from published orbital elements",
  held: "Showing the previous orbit prediction",
  unavailable: "Orbit prediction unavailable",
};

function DirectionalCoordinate({
  value,
  axis,
}: {
  value: number;
  axis: "latitude" | "longitude";
}) {
  const direction =
    axis === "latitude" ? (value < 0 ? "S" : "N") : value < 0 ? "W" : "E";
  return (
    <>
      {Math.abs(value).toFixed(2)}° {direction}
    </>
  );
}

const utc = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
  timeZone: "UTC",
  timeZoneName: "short",
});

function PositionTime({ timestamp }: { timestamp: number }) {
  const date = new Date(timestamp);
  return <time dateTime={date.toISOString()}>{utc.format(date)}</time>;
}

export default function SatellitePanel({
  tracking,
  onLocate,
}: {
  tracking: SatelliteTracking;
  onLocate?: (position: Observation) => void;
}) {
  const {
    enabled,
    setEnabled,
    position,
    sourceUrl,
    state,
    refreshing,
    refresh,
    orbitEnabled,
    setOrbitEnabled,
    orbitEpoch,
    orbitSourceUrl,
    orbitSourceName,
    orbitSupplemental,
    orbitRefreshFailed,
    orbitState,
  } = tracking;
  const online = useOnline();
  const modeled = position?.details?.modelBased === true;
  const epoch = position?.details?.elementsEpoch;
  const epochTime = typeof epoch === "string" ? Date.parse(epoch) : NaN;
  const altitude = position?.details?.altitude;
  const speed = position?.details?.velocity;
  const source = position?.source;

  return (
    <div className="cinema-satellite-panel">
      <div className="cinema-panel-heading">
        <span>
          <Satellite size={17} aria-hidden="true" /> SPACE TRACKING
        </span>
      </div>
      <h3>International Space Station</h3>
      <label className="cinema-check cinema-satellite-toggle">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(event) => setEnabled(event.target.checked)}
        />
        Show ISS on globe
      </label>
      <label className="cinema-check cinema-satellite-toggle">
        <input
          type="checkbox"
          checked={enabled && orbitEnabled}
          disabled={!enabled}
          onChange={(event) => setOrbitEnabled(event.target.checked)}
        />
        Predicted track · next 45 min
      </label>
      {orbitState !== "idle" && (
        <p className="cinema-satellite-orbit" role="status">
          {orbitLabels[orbitState]}
          {orbitEpoch !== undefined && (
            <span>
              {orbitSourceUrl?.startsWith("https://") ? (
                <a href={orbitSourceUrl} target="_blank" rel="noreferrer">
                  {orbitSourceName}
                </a>
              ) : (
                orbitSourceName
              )}{" "}
              {orbitSupplemental && "supplemental "}orbit epoch <PositionTime timestamp={orbitEpoch} />
              {orbitRefreshFailed && " · Using saved elements after a failed refresh"}
            </span>
          )}
        </p>
      )}
      <div className="cinema-satellite-actions">
        <button
          type="button"
          disabled={!position || !onLocate}
          onClick={() => position && onLocate?.(position)}
        >
          <LocateFixed size={16} aria-hidden="true" /> Locate ISS
        </button>
        <button
          type="button"
          disabled={!online || !enabled || state === "paused" || refreshing}
          onClick={refresh}
        >
          <RefreshCw size={16} aria-hidden="true" /> Refresh
        </button>
      </div>
      <p className={`cinema-satellite-status ${state}`} role="status">
        <i aria-hidden="true" />
        {labels[state]}
      </p>
      {position && (
        <>
          <dl className="cinema-satellite-details">
            <div>
              <dt>Latitude</dt>
              <dd>
                <DirectionalCoordinate value={position.lat} axis="latitude" />
              </dd>
            </div>
            <div>
              <dt>Longitude</dt>
              <dd>
                <DirectionalCoordinate value={position.lon} axis="longitude" />
              </dd>
            </div>
            {typeof altitude === "number" && Number.isFinite(altitude) && (
              <div>
                <dt>Altitude</dt>
                <dd>{Math.round(altitude).toLocaleString()} km</dd>
              </div>
            )}
            {typeof speed === "number" && Number.isFinite(speed) && (
              <div>
                <dt>Speed</dt>
                <dd>{Math.round(speed).toLocaleString()} km/h</dd>
              </div>
            )}
            <div className="cinema-satellite-time">
              <dt>{modeled ? "Estimate at" : "Position at"}</dt>
              <dd>
                <PositionTime timestamp={satellitePositionTime(position)} />
              </dd>
            </div>
            {Number.isFinite(epochTime) && (
              <div className="cinema-satellite-time">
                <dt>Orbit epoch</dt>
                <dd>
                  <PositionTime timestamp={epochTime} />
                </dd>
              </div>
            )}
          </dl>
          <p className="cinema-satellite-source">
            {sourceUrl?.startsWith("https://") ? (
              <a href={sourceUrl} target="_blank" rel="noreferrer">
                {source}
                <ArrowUpRight size={13} aria-hidden="true" />
              </a>
            ) : (
              source
            )}
            {modeled && position.details?.elementsRefreshFailed === true &&
              " · Using saved elements after a failed refresh"}
          </p>
        </>
      )}
    </div>
  );
}
