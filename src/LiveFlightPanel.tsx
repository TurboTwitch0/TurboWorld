import { useVisibleTime } from "./useVisibleTime";
import { useOnline } from "./useOnline";
import { flightSourceState, newestFlightReport, formatReportAge } from "./flightSourceState.js";
import { ChevronDown, LocateFixed, Radar, RefreshCw } from "lucide-react";
import type { FeedResult, Observation } from "./types";

const regionGroups = [
  {
    label: "Americas",
    regions: [
      { id: "new-york", name: "New York", lat: 40.7, lon: -74 },
      { id: "los-angeles", name: "Los Angeles", lat: 34.05, lon: -118.24 },
      { id: "vancouver", name: "Vancouver", lat: 49.28, lon: -123.12 },
      { id: "dallas", name: "Dallas", lat: 32.78, lon: -96.8 },
      { id: "mexico-city", name: "Mexico City", lat: 19.43, lon: -99.13 },
      { id: "sao-paulo", name: "São Paulo", lat: -23.55, lon: -46.63 },
      { id: "buenos-aires", name: "Buenos Aires", lat: -34.604, lon: -58.382 },
      { id: "bogota", name: "Bogotá", lat: 4.71, lon: -74.07 },
    ],
  },
  {
    label: "Europe, Middle East and Africa",
    regions: [
      { id: "london", name: "London", lat: 51.5, lon: -0.12 },
      { id: "paris", name: "Paris", lat: 48.86, lon: 2.35 },
      { id: "frankfurt", name: "Frankfurt", lat: 50.11, lon: 8.68 },
      { id: "dubai", name: "Dubai", lat: 25.2, lon: 55.27 },
      { id: "johannesburg", name: "Johannesburg", lat: -26.2, lon: 28.04 },
      { id: "nairobi", name: "Nairobi", lat: -1.292, lon: 36.822 },
    ],
  },
  {
    label: "Asia and Oceania",
    regions: [
      { id: "delhi", name: "Delhi", lat: 28.61, lon: 77.21 },
      { id: "hong-kong", name: "Hong Kong", lat: 22.32, lon: 114.17 },
      { id: "singapore", name: "Singapore", lat: 1.35, lon: 103.82 },
      { id: "seoul", name: "Seoul", lat: 37.57, lon: 126.98 },
      { id: "tokyo", name: "Tokyo", lat: 35.68, lon: 139.76 },
      { id: "sydney", name: "Sydney", lat: -33.87, lon: 151.21 },
      { id: "auckland", name: "Auckland", lat: -36.85, lon: 174.76 },
    ],
  },
];

export const flightRegions = regionGroups.flatMap(({ regions }) => regions);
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
