import { useVisibleTime } from "./useVisibleTime";
import { useOnline } from "./useOnline";
import { flightSourceState, newestFlightReport, formatReportAge } from "./flightSourceState.js";
import { ChevronDown, LocateFixed, Radar, RefreshCw } from "lucide-react";
import type { FeedResult, Observation } from "./types";
import { flightRegions, regionGroups } from "./flightRegions";

export type FlightArea = { lat: number; lon: number; name?: string };

export function freshMovingFlights(items: Observation[], now = Date.now()) {
  return items.filter((item) => {
    const time = new Date(item.time || 0).getTime();
    return (
      item.kind === "flights" &&
      Number.isFinite(item.lat) &&
      Number.isFinite(item.lon) &&
      time > now - 15000 &&
      time <= now + 5000 &&
      Number(item.details?.speed) > 80
    );
  });
}

export default function LiveFlightPanel({
  feed,
  center,
  paused,
  showCoverage,
  onCoverage,
  onRegion,
  onRefresh,
  onScan,
  collapsed,
  onToggle,
}: {
  feed?: FeedResult;
  center: FlightArea;
  paused: boolean;
  showCoverage: boolean;
  onCoverage: () => void;
  onRegion: (region: FlightArea) => void;
  onRefresh: () => void;
  onScan?: () => void;
  collapsed?: boolean;
  onToggle?: () => void;
}) {
  const items = feed?.items || [];
  const latestTime = newestFlightReport(items);
  const now = useVisibleTime(true, latestTime);
  const fresh = freshMovingFlights(items, now).length;
  const age = latestTime
    ? Math.max(0, Math.floor((now - latestTime) / 1000))
    : null;
  // Ground traffic can be the only coverage near a small airfield. Use
  // source age for availability, independent of the fast-aircraft filter.
  const source = flightSourceState(feed, paused, latestTime ? now - latestTime : Infinity);
  const online = useOnline();
  const live = online && source === "live";
  const moving = live && fresh > 0;
  const region = flightRegions.find(
    (r) =>
      Math.abs(r.lat - center.lat) < 0.01 &&
      Math.abs(r.lon - center.lon) < 0.01,
  );
  const status = !online && !paused ? (items.length ? "Last known" : "Offline") : {
    paused:"Paused", retained:"Last known", live:"Live ADS-B", unavailable:"Retrying source",
    waiting:"Waiting for reports", empty:"No reports", connecting:"Connecting",
  }[source];
  const count = moving ? fresh : items.length;
  const countLabel = moving ? "Aircraft reporting over 80 kt in the last 15 seconds" : "Regional reports";
  const label = region?.name || center.name || "Map area";
  const sourceUrl = feed?.sourceUrl?.startsWith("https://")
    ? feed.sourceUrl
    : "https://adsb.fi/";
  return (
    <section
      className={`live-flight-panel flight-coverage-panel ${live ? "receiving" : "waiting"}`}
      aria-label="Live flight feed"
      data-fresh-aircraft={fresh}
    >
      {onToggle ? (
        <button type="button" className="flight-coverage-disclosure"
          aria-description={countLabel}
          aria-expanded={!collapsed} onClick={onToggle}>
          <span className="sr-only">{collapsed ? "Show flight controls" : "Hide flight controls"}</span>
          <span className="flight-coverage-count">
            <strong>{count.toLocaleString()}</strong>
            <span>{label}</span>
          </span>
          <span className="flight-feed-status"><i />{status}</span>
          <ChevronDown size={16} aria-hidden="true" />
        </button>
      ) : (
      <div className="flight-coverage-status" title={age !== null ? `${countLabel} · Newest report ${formatReportAge(age)}` : undefined}>
        <span className="flight-feed-status">
          <i />
          {moving ? <>{count.toLocaleString()} moving <span className="sr-only">aircraft on live ADS-B over 80 kt in the last 15 seconds</span></> : status}
        </span>
        <span>250 nm</span>
        {feed && <a href={sourceUrl} target="_blank" rel="noreferrer" title={feed.source}>
          {feed.source?.startsWith("adsb.fi") ? "adsb.fi" : feed.source}
        </a>}
      </div>
      )}
      {!collapsed && <>
      <div className="flight-coverage-controls">
        <select
          aria-label="Live flight region"
          value={region?.id || "custom"}
          onChange={(event) => {
            const selected = flightRegions.find(
              (r) => r.id === event.target.value,
            );
            if (selected) onRegion(selected);
          }}
        >
          {!region && (
            <option value="custom">{center.name || "Current map area"}</option>
          )}
          {regionGroups.map(({ label, regions }) => (
            <optgroup key={label} label={label}>
              {regions.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <button
          aria-label="Show 250 nautical mile coverage on map"
          aria-pressed={showCoverage}
          title="250 nautical mile scan boundary"
          onClick={onCoverage}
        >
          <Radar size={18} />
        </button>
        <button
          onClick={onRefresh}
          disabled={!online}
          aria-label="Refresh flight source"
          title="Refresh flight source"
        >
          <RefreshCw size={16} />
        </button>
        {onScan && (
          <button
            onClick={onScan}
            aria-label="Scan aircraft here"
            title="Scan aircraft here"
          >
            <LocateFixed size={17} />
          </button>
        )}
      </div>
      {onToggle && <footer>
        <span>250 nm radius{age !== null ? ` · Newest ${formatReportAge(age)}` : ""}</span>
        {feed && (
          <a href={sourceUrl} target="_blank" rel="noreferrer">
            {feed.source?.startsWith("adsb.fi") ? "adsb.fi" : feed.source}
          </a>
        )}
      </footer>}
      </>}
    </section>
  );
}
