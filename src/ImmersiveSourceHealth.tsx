import { useVisibleTime } from "./useVisibleTime";
import { useOnline } from "./useOnline";
import ScreenAwake from "./ScreenAwake";
import { useMemo } from "react";
import { Activity, ArrowUpRight, Camera, Plane, RefreshCw } from "lucide-react";
import { flightSourceState, newestFlightReport } from "./flightSourceState.js";
import type { FlightArea } from "./LiveFlightPanel";
import type { FeedResult } from "./types";
import "./immersive-source-health.css";

type CameraCatalog = FeedResult & { partial?: boolean };
type Status = { label: string; tone: "working" | "waiting" | "problem" };

const flightStatuses: Record<ReturnType<typeof flightSourceState>, Status> = {
  paused: { label: "Paused", tone: "waiting" },
  connecting: { label: "Connecting", tone: "waiting" },
  retained: { label: "Last known reports", tone: "problem" },
  unavailable: { label: "Unavailable", tone: "problem" },
  empty: { label: "Area checked", tone: "working" },
  live: { label: "Receiving reports", tone: "working" },
  waiting: { label: "Waiting for fresh reports", tone: "waiting" },
};

const cameraOperators = [
  {
    label: "London",
    name: "Transport for London",
    url: "https://tfl.gov.uk/traffic/status/",
  },
  {
    label: "California",
    name: "Caltrans QuickMap",
    url: "https://quickmap.dot.ca.gov/",
  },
];

function relativeAge(timestamp: number, now: number) {
  const seconds = Math.max(0, Math.floor((now - timestamp) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h ago` : `${Math.floor(hours / 24)}d ago`;
}

function timeValue(time: string | number | undefined) {
  return typeof time === "number"
    ? new Date(time).getTime()
    : Date.parse(time || "");
}

function catalogStatus(
  feed: CameraCatalog | undefined,
  loading: boolean,
): Status {
  if (!feed)
    return { label: loading ? "Loading" : "Not loaded", tone: "waiting" };
  if (feed.stale && feed.items.length)
    return { label: "Last known listings", tone: "problem" };
  if (feed.status === "unavailable")
    return { label: "Unavailable", tone: "problem" };
  if (feed.partial) return { label: "Partially loaded", tone: "waiting" };
  return { label: "Loaded", tone: "working" };
}

function StatusBadge({ label, tone }: Status) {
  return (
    <span className={`cinema-health-badge ${tone}`} role="status">
      <i />
      {label}
    </span>
  );
}

function OperatorLink({ name, url }: { name: string; url?: string }) {
  return url?.startsWith("https://") ? (
    <a
      className="cinema-health-operator"
      href={url}
      target="_blank"
      rel="noreferrer"
    >
      <span>{name}</span>
      <ArrowUpRight size={13} aria-hidden="true" />
    </a>
  ) : (
    <span className="cinema-health-operator">{name}</span>
  );
}

export default function ImmersiveSourceHealth({
  feed,
  area,
  paused,
  refreshing,
  onRefresh,
  cameraCatalogs = [],
  cameraCatalogLoading = false,
  onLoadCameraCatalogs,
}: {
  feed?: FeedResult;
  area: FlightArea;
  paused: boolean;
  refreshing: boolean;
  onRefresh: () => void;
  cameraCatalogs?: readonly (CameraCatalog | undefined)[];
  cameraCatalogLoading?: boolean;
  onLoadCameraCatalogs?: () => void;
}) {
  const now = useVisibleTime();
  const online = useOnline();

  const newestReport = useMemo(() => newestFlightReport(feed?.items), [feed?.items]);
  const sourceStatus = flightStatuses[
    flightSourceState(feed, paused, newestReport ? now - newestReport : Infinity)
  ];
  const center =
    area.name || `${area.lat.toFixed(2)}°, ${area.lon.toFixed(2)}°`;
  const lastCheck = timeValue(feed?.lastAttemptAt || feed?.updatedAt);
  const count = feed?.items.length ?? 0;

  return (
    <div className="cinema-source-health">
      <div className="cinema-panel-heading">
        <span>
          <Activity size={17} aria-hidden="true" /> Source status
        </span>
      </div>
      <section className="cinema-health-section" aria-label="Flight source">
        <div className="cinema-health-header">
          <h3>
            <Plane size={16} aria-hidden="true" /> Aircraft
          </h3>
          <StatusBadge {...sourceStatus} {...(!online && { label: "Offline", tone: "problem" as const })} />
        </div>
        <p className="cinema-health-area">{center} · 250 nm radius</p>
        {feed && (
          <dl className="cinema-health-details">
            <div>
              <dt>Aircraft reports</dt>
              <dd>{count.toLocaleString()}</dd>
            </div>
            {newestReport > 0 && (
              <div>
                <dt>Newest position</dt>
                <dd>
                  <time dateTime={new Date(newestReport).toISOString()}>
                    {relativeAge(newestReport, now)}
                  </time>
                </dd>
              </div>
            )}
            {Number.isFinite(lastCheck) && (
              <div>
                <dt>Last checked</dt>
                <dd>
                  <time dateTime={new Date(lastCheck).toISOString()}>
                    {relativeAge(lastCheck, now)}
                  </time>
                </dd>
              </div>
            )}
          </dl>
        )}
        {feed?.source && feed.source !== "flights" && (
          <OperatorLink name={feed.source} url={feed.sourceUrl} />
        )}
        <button
          type="button"
          className="cinema-health-refresh"
          disabled={!online || refreshing}
          onClick={onRefresh}
        >
          <RefreshCw size={15} aria-hidden="true" />{" "}
          {refreshing ? "Checking flights…" : "Refresh flight source"}
        </button>
      </section>
      <section
        className="cinema-health-section"
        aria-label="Traffic camera sources"
      >
        <div className="cinema-health-header">
          <h3>
            <Camera size={16} aria-hidden="true" /> Traffic camera listings
          </h3>
        </div>
        <ul className="cinema-health-catalogs">
          {cameraOperators.map(({ label, name, url }, index) => {
            const catalog = cameraCatalogs[index];
            return (
              <li key={label}>
                <div>
                  <strong>{label}</strong>
                  <StatusBadge
                    {...catalogStatus(catalog, cameraCatalogLoading)}
                  />
                </div>
                <OperatorLink name={name} url={url} />
                {Boolean(catalog?.items.length) && (
                  <small>
                    {catalog?.items.length.toLocaleString()} listings
                  </small>
                )}
              </li>
            );
          })}
        </ul>
        <p className="cinema-health-note">
          Each camera shows its own playback status.
        </p>
        {onLoadCameraCatalogs && (
          <button
            type="button"
            className="cinema-health-refresh"
            disabled={cameraCatalogLoading || !online}
            onClick={onLoadCameraCatalogs}
          >
            <RefreshCw size={15} aria-hidden="true" />{" "}
            {cameraCatalogLoading
              ? "Checking listings…"
              : cameraCatalogs.some(Boolean)
                ? "Refresh camera listings"
                : "Load camera listings"}
          </button>
        )}
      </section>
      <ScreenAwake />
    </div>
  );
}
