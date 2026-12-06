import { lazy, Suspense, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  Bookmark,
  ChevronRight,
  LocateFixed,
  MapPin,
  Plane,
  Radar,
  RefreshCw,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { exploreItems, matchesFlightFilter } from "./explorer.js";
import { requestFeed } from "./feedRequest.js";
import FlightSourceStatus from "./FlightSourceStatus";
import {
  flightRegions,
  type FlightArea,
} from "./LiveFlightPanel";
import type { FeedResult, Observation } from "./types";
import { haversineKm } from "./workspace.js";
import "./immersive-flight-panel.css";

const pageSize = 30;
const preferenceKey = "turboworld.flightListOptions";
const NearbyAirfields = lazy(() => import("./NearbyAirfields"));
const searchTypes = [
  { mode: "aircraft", label: "Aircraft" },
  { mode: "places", label: "Places" },
  { mode: "airfields", label: "Airfields" },
] as const;
type FlightSearchMode = (typeof searchTypes)[number]["mode"];
type FlightListOptions = {
  traffic: "airborne" | "all";
  sort: "default" | "nearest" | "recent" | "speed";
  onlySaved: boolean;
  onlyFresh: boolean;
  mapMatches: boolean;
};
const defaultOptions: FlightListOptions = {
  traffic: "airborne",
  sort: "default",
  onlySaved: false,
  onlyFresh: false,
  mapMatches: false,
};

function readFlightListOptions(): FlightListOptions {
  try {
    const saved = JSON.parse(localStorage.getItem(preferenceKey) || "null");
    if (!saved) return defaultOptions;
    return {
      traffic: saved.traffic === "all" ? "all" : "airborne",
      sort:
        saved.sort === "nearest" ||
        saved.sort === "recent" ||
        saved.sort === "speed"
          ? saved.sort
          : "default",
      onlySaved: saved.onlySaved === true,
      onlyFresh: saved.onlyFresh === true,
      mapMatches: saved.mapMatches === true,
    };
  } catch {
    return defaultOptions;
  }
}

function formatAircraftMeasure(
  flight: Observation,
  sort: FlightListOptions["sort"],
  center?: FlightArea,
) {
  const speed = flight.details?.speed;
  const altitude = flight.details?.altitude;
  if (sort === "recent") {
    const report = flight.time ? new Date(flight.time) : undefined;
    return report && Number.isFinite(report.getTime())
      ? `Report ${report.toISOString().slice(11, 19)} UTC`
      : "Report time unknown";
  }
  if (sort === "speed") {
    return typeof speed === "number" && Number.isFinite(speed)
      ? `${Math.round(speed).toLocaleString()} kt`
      : "Speed unreported";
  }
  if (sort === "nearest" && center) {
    try {
      const km = haversineKm(center.lat, center.lon, flight.lat, flight.lon);
      return `${Math.round(km / 1.852).toLocaleString()} nm from scan center`;
    } catch {
      return "Distance unavailable";
    }
  }
  if (altitude === "ground") return "On ground";
  return typeof altitude === "number" && Number.isFinite(altitude)
    ? `${altitude.toLocaleString()} ft`
    : "Altitude unreported";
}

export default function ImmersiveFlightPanel({
  visible,
  flights,
  feed,
  area,
  paused,
  refreshing,
  selectedId,
  ready,
  watchIds,
  savedFlightRecords = [],
  showCoverage = false,
  autoScan = false,
  onToggleSaved,
  onToggleCoverage,
  onToggleAutoScan,
  onFlight,
  onLookupFlight,
  onPlace,
  onScan,
  onRefresh,
  onMapMatches,
}: {
  visible: boolean;
  flights: Observation[];
  feed?: FeedResult;
  area: FlightArea;
  paused: boolean;
  refreshing: boolean;
  selectedId?: string;
  ready: boolean;
  watchIds: readonly string[];
  savedFlightRecords?: Observation[];
  showCoverage?: boolean;
  autoScan?: boolean;
  onToggleSaved: (flight: Observation) => void;
  onToggleCoverage?: () => void;
  onToggleAutoScan?: () => void;
  onFlight: (flight: Observation) => void;
  onLookupFlight: (flight: Observation) => void;
  onPlace: (place: FlightArea & { title?: string }, closeUp: boolean) => void;
  onScan: () => void;
  onRefresh: () => void;
  onMapMatches: (ids: ReadonlySet<string> | undefined) => void;
}) {
  const [searchMode, setSearchMode] = useState<FlightSearchMode>("aircraft");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(pageSize);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [options, setOptions] = useState(readFlightListOptions);
  const [freshTime, setFreshTime] = useState(Date.now);
  const filtersId = useId();
  const [places, setPlaces] = useState<Observation[]>([]);
  const [searchBusy, setSearchBusy] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [searchAttempt, setSearchAttempt] = useState(0);
  const [lookup, setLookup] = useState<FeedResult>();
  const [lookupBusy, setLookupBusy] = useState(false);
  const lookupController = useRef<AbortController | undefined>(undefined);
  const searchInput = useRef<HTMLInputElement>(null);
  const savedFilterButton = useRef<HTMLButtonElement>(null);
  const regionSelect = useRef<HTMLSelectElement>(null);
  const terms = query.trim();
  const callsign = terms.toUpperCase();
  const validCallsign = /^[A-Za-z0-9]{2,8}$/.test(terms);
  useEffect(() => () => lookupController.current?.abort(), []);
  const currentRegion = flightRegions.find(
    (region) =>
      Math.abs(region.lat - area.lat) < 0.01 &&
      Math.abs(region.lon - area.lon) < 0.01,
  );
  const savedIds = useMemo(() => new Set(watchIds), [watchIds]);
  const hasSavedFlights =
    savedFlightRecords.length > 0 ||
    (savedIds.size > 0 && flights.some((flight) => savedIds.has(flight.id)));
  const exactIds = useMemo(() => {
    if (searchMode !== "aircraft" || !callsign) return new Set<string>();
    return new Set(
      flights
        .filter((flight) =>
          [flight.title, flight.details?.callsign, flight.details?.registration].some(
            (identity) =>
              typeof identity === "string" &&
              identity.trim().toUpperCase() === callsign,
          ),
        )
        .map((flight) => flight.id),
    );
  }, [callsign, flights, searchMode]);
  const canLookup =
    searchMode === "aircraft" && validCallsign && !exactIds.size;
  const now = options.onlyFresh ? freshTime : undefined;
  const matchedFlights = useMemo(() => {
    if (!options.mapMatches && (!visible || searchMode !== "aircraft"))
      return [];
    const matches = exploreItems(
      flights.filter((flight) => matchesFlightFilter(flight, options.traffic)),
      {
        query: searchMode === "aircraft" ? query : "",
        sort: options.sort,
        onlySaved: options.onlySaved,
        onlyFresh: options.onlyFresh,
        watchIds,
        center: { lat: area.lat, lon: area.lon },
        now,
      },
    );
    if (!exactIds.size) return matches;
    return matches.sort(
      (first, second) =>
        Number(exactIds.has(second.id)) - Number(exactIds.has(first.id)),
    );
  }, [
    area.lat,
    area.lon,
    exactIds,
    flights,
    now,
    options,
    query,
    searchMode,
    visible,
    watchIds,
  ]);
  const visibleExactFlights = useMemo(
    () => matchedFlights.filter((flight) => exactIds.has(flight.id)),
    [exactIds, matchedFlights],
  );
  const activeFilters =
    Number(options.traffic === "all") +
    Number(options.sort !== "default") +
    Number(options.onlySaved) +
    Number(options.onlyFresh) +
    Number(options.mapMatches);
  const outsideScan = useMemo(() => {
    if (
      !visible ||
      !options.onlySaved ||
      options.onlyFresh ||
      searchMode !== "aircraft"
    )
      return [];
    const currentIds = new Set(flights.map((item) => item.id));
    return exploreItems(
      savedFlightRecords.filter(
        (item) =>
          !currentIds.has(item.id) &&
          Number.isFinite(item.lat) &&
          Number.isFinite(item.lon),
      ),
      { query, sort: "recent" },
    );
  }, [
    flights,
    options.onlySaved,
    options.onlyFresh,
    query,
    savedFlightRecords,
    searchMode,
    visible,
  ]);

  useEffect(() => {
    if ((!visible && !options.mapMatches) || !options.onlyFresh) return;
    const timer = window.setInterval(() => setFreshTime(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [options.onlyFresh, options.mapMatches, visible]);
  useEffect(() => {
    onMapMatches(
      options.mapMatches
        ? new Set(matchedFlights.map((flight) => flight.id))
        : undefined,
    );
  }, [matchedFlights, onMapMatches, options.mapMatches]);

  function updateOptions(change: Partial<FlightListOptions>) {
    const next = { ...options, ...change };
    setOptions(next);
    setLimit(pageSize);
    if (next.onlyFresh) setFreshTime(Date.now());
    try {
      localStorage.setItem(preferenceKey, JSON.stringify(next));
    } catch {
      // Filtering still works when the browser blocks storage.
    }
  }

  function toggleSavedFlight(flight: Observation) {
    if (options.onlySaved && savedIds.has(flight.id)) {
      savedFilterButton.current?.focus({ preventScroll: true });
    }
    onToggleSaved(flight);
  }

  useEffect(() => {
    const terms = query.trim();
    if (!visible || searchMode !== "places" || terms.length < 2) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const { result } = await requestFeed(
          `/api/feed?kind=search&q=${encodeURIComponent(terms)}`,
          {
            signal: controller.signal,
          },
        );
        if (controller.signal.aborted) return;
        if (result.status === "unavailable") {
          setSearchError(result.error || "Place search is unavailable.");
        } else {
          setPlaces(result.items);
        }
      } catch {
        if (!controller.signal.aborted)
          setSearchError("Place search could not connect.");
      } finally {
        if (!controller.signal.aborted) setSearchBusy(false);
      }
    }, 350);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, searchMode, searchAttempt, visible]);

  function updateQuery(value: string, mode = searchMode) {
    lookupController.current?.abort();
    setLookupBusy(false);
    setLookup(undefined);
    setQuery(value);
    setLimit(pageSize);
    setPlaces([]);
    setSearchError("");
    setSearchBusy(mode === "places" && value.trim().length >= 2);
  }
  async function searchCallsign() {
    if (!canLookup || lookupBusy) return;
    const controller = new AbortController();
    lookupController.current?.abort();
    lookupController.current = controller;
    setLookup(undefined);
    setLookupBusy(true);
    try {
      const { result } = await requestFeed(
        `/api/feed?kind=flightLookup&q=${encodeURIComponent(callsign)}`,
        { signal: controller.signal },
      );
      if (!controller.signal.aborted) setLookup(result);
    } catch {
      if (!controller.signal.aborted)
        setLookup({
          items: [],
          status: "unavailable",
          source: "Public ADS-B",
          updatedAt: new Date().toISOString(),
          error: "Could not reach the flight lookup. Try again.",
        });
    } finally {
      if (!controller.signal.aborted) setLookupBusy(false);
    }
  }
  function goToPlace(place: FlightArea & { title?: string }, closeUp: boolean) {
    onPlace(place, closeUp);
    setSearchMode("aircraft");
    updateQuery("", "aircraft");
    regionSelect.current?.focus({ preventScroll: true });
  }

  return (
    <>
      <div className="cinema-panel-heading">
        <span>
          <Plane size={17} /> AIR TRAFFIC
        </span>
        <strong>{flights.length.toLocaleString()}</strong>
      </div>
      <div
        className={`cinema-area-row${onToggleCoverage ? " cinema-area-row-coverage" : ""}`}
      >
        <select
          ref={regionSelect}
          aria-label="3D flight region"
          value={currentRegion?.id || "custom"}
          onChange={(event) => {
            const region = flightRegions.find(
              (place) => place.id === event.target.value,
            );
            if (region) goToPlace(region, false);
          }}
        >
          {!currentRegion && (
            <option value="custom">{area.name || "Current map area"}</option>
          )}
          {flightRegions.map((region) => (
            <option key={region.id} value={region.id}>
              {region.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          aria-label="Scan aircraft at map center"
          title="Scan aircraft at map center"
          disabled={!ready}
          onClick={onScan}
        >
          <LocateFixed size={18} />
        </button>
        {onToggleCoverage && (
          <button
            type="button"
            aria-label="Show 250 nautical mile scan boundary"
            aria-pressed={showCoverage}
            title="Show 250 nautical mile scan boundary"
            onClick={onToggleCoverage}
          >
            <Radar size={17} />
          </button>
        )}
        <button
          type="button"
          aria-label="Refresh 3D flights"
          title="Refresh 3D flights"
          disabled={refreshing}
          onClick={onRefresh}
        >
          <RefreshCw
            size={17}
            className={refreshing ? "cinema-retrying" : undefined}
          />
        </button>
      </div>
      <FlightSourceStatus
        feed={feed}
        paused={paused}
        visible={visible}
        variant="panel"
      />
      <div
        className="cinema-segmented cinema-flight-search-tabs"
        role="group"
        aria-label="Search type"
      >
        {searchTypes.map(({ mode, label }) => (
          <button
            key={mode}
            type="button"
            aria-pressed={mode === searchMode}
            className={mode === searchMode ? "active" : ""}
            onClick={() => {
              if (mode === searchMode) return;
              setSearchMode(mode);
              if (mode === "aircraft" && options.onlyFresh)
                setFreshTime(Date.now());
              updateQuery("", mode);
            }}
          >
            {label}
          </button>
        ))}
      </div>
      {searchMode !== "airfields" && (
        <label className="cinema-search">
          <Search size={17} />
          <input
            ref={searchInput}
            aria-label={
              searchMode === "aircraft" ? "Find aircraft" : "Find a place"
            }
            placeholder={
              searchMode === "aircraft"
                ? "Callsign, registration, type"
                : "City, airport, country"
            }
            value={query}
            onChange={(event) => updateQuery(event.target.value)}
            onKeyDown={(event) => {
              if (
                event.key !== "Enter" ||
                event.nativeEvent.isComposing ||
                searchMode !== "aircraft"
              )
                return;
              if (visibleExactFlights.length === 1) {
                event.preventDefault();
                onFlight(visibleExactFlights[0]);
              } else if (canLookup && !matchedFlights.length) {
                event.preventDefault();
                void searchCallsign();
              }
            }}
          />
          {query && (
            <button
              type="button"
              onClick={() => updateQuery("")}
              aria-label="Clear 3D search"
            >
              <X size={16} />
            </button>
          )}
        </label>
      )}
      {visible && searchMode === "airfields" && (
        <Suspense
          fallback={
            <p className="cinema-muted" role="status">Opening airfield search…</p>
          }
        >
          <NearbyAirfields area={area} onPlace={(place) => goToPlace(place, true)} />
        </Suspense>
      )}
      {exactIds.size > 0 && !visibleExactFlights.length && (
        <div className="cinema-notice cinema-search-retry" role="status">
          <span>An exact match is hidden by aircraft filters.</span>
          <button
            type="button"
            onClick={() => {
              updateOptions({ traffic: "all", onlyFresh: false, onlySaved: false });
              searchInput.current?.focus({ preventScroll: true });
            }}
          >
            Show matches
          </button>
        </div>
      )}
      {canLookup && (
        <div className="cinema-callsign-lookup">
          <button
            type="button"
            className="cinema-primary"
            disabled={lookupBusy}
            onClick={() => void searchCallsign()}
          >
            <Search size={16} />{" "}
            {lookupBusy
              ? `Looking up ${callsign}…`
              : `Look up callsign ${callsign}`}
          </button>
          {lookup?.status === "unavailable" && (
            <p className="cinema-notice" role="status">
              {lookup.error || "Callsign lookup is unavailable. Try again."}
            </p>
          )}
          {lookup?.status === "live" && lookup.items.length === 0 && (
            <p className="cinema-muted" role="status">
              No aircraft currently reports this callsign in the source’s
              coverage.
            </p>
          )}
          {lookup?.items.length ? (
            <div className="cinema-flight-list">
              {lookup.items.map((flight) => (
                <div className="cinema-flight-row" key={flight.id}>
                  <button
                    type="button"
                    className="cinema-flight-row-select"
                    aria-label={`Scan near ${flight.title}`}
                    onClick={() => onLookupFlight(flight)}
                  >
                    <LocateFixed size={16} />
                    <span>
                      <strong>{flight.title}</strong>
                      <small>{formatAircraftMeasure(flight, "recent")}</small>
                    </span>
                    <ChevronRight size={15} />
                  </button>
                  <button
                    type="button"
                    className="cinema-flight-bookmark"
                    aria-label={`Save lookup aircraft ${flight.title}`}
                    aria-pressed={savedIds.has(flight.id)}
                    onClick={() => toggleSavedFlight(flight)}
                  >
                    <Bookmark
                      size={17}
                      fill={savedIds.has(flight.id) ? "currentColor" : "none"}
                    />
                  </button>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      )}
      {searchMode === "places" && searchBusy && (
        <p className="cinema-muted" role="status">
          Finding places…
        </p>
      )}
      {searchMode === "places" && searchError && (
        <div className="cinema-notice cinema-search-retry" role="status">
          <span>{searchError}</span>
          <button
            type="button"
            onClick={() => {
              setSearchError("");
              setSearchBusy(true);
              setSearchAttempt((attempt) => attempt + 1);
            }}
          >
            Retry
          </button>
        </div>
      )}
      {searchMode === "places" && places.length > 0 && (
        <div className="cinema-places">
          {places.map((place) => (
            <button
              key={place.id}
              type="button"
              onClick={() => goToPlace(place, true)}
            >
              <MapPin size={15} />
              <span>
                {place.title}
                <small>{place.description}</small>
              </span>
              <ChevronRight size={14} />
            </button>
          ))}
        </div>
      )}
      {searchMode === "places" &&
        query.trim().length >= 2 &&
        !searchBusy &&
        !searchError &&
        !places.length && (
          <p className="cinema-muted" role="status">
            No matching places.
          </p>
        )}
      {searchMode === "aircraft" && (
        <>
          <div className="cinema-flight-results">
            <div className="cinema-flight-count">
              <strong>
                {matchedFlights.length.toLocaleString()}{" "}
                {options.traffic === "airborne" ? "airborne" : "aircraft"}
              </strong>
              <small>
                {options.onlySaved ? "Saved · " : ""}
                {options.onlyFresh ? "Fresh · " : ""}250 nm scan
                {autoScan ? " · Auto" : ""}
              </small>
            </div>
            <div className="cinema-flight-result-actions">
              {(hasSavedFlights || options.onlySaved) && (
                <button
                  ref={savedFilterButton}
                  type="button"
                  aria-label="Saved only"
                  aria-pressed={options.onlySaved}
                  onClick={() => updateOptions({ onlySaved: !options.onlySaved })}
                >
                  <Bookmark size={15} /> Saved
                </button>
              )}
              <button
                type="button"
                aria-expanded={filtersOpen}
                aria-controls={filtersId}
                onClick={() => setFiltersOpen((open) => !open)}
              >
                <SlidersHorizontal size={15} /> Filters
                {activeFilters > 0 ? ` (${activeFilters})` : ""}
              </button>
            </div>
          </div>
          <div
            id={filtersId}
            className="cinema-flight-filters"
            hidden={!filtersOpen}
          >
            <label>
              Aircraft shown
              <select
                value={options.traffic}
                onChange={(event) =>
                  updateOptions({
                    traffic: event.target.value as FlightListOptions["traffic"],
                  })
                }
              >
                <option value="airborne">Airborne</option>
                <option value="all">All aircraft</option>
              </select>
            </label>
            <label>
              Sort aircraft
              <select
                value={options.sort}
                onChange={(event) =>
                  updateOptions({
                    sort: event.target.value as FlightListOptions["sort"],
                  })
                }
              >
                <option value="default">Feed order</option>
                <option value="nearest">Nearest scan center</option>
                <option value="recent">Newest report</option>
                <option value="speed">Fastest</option>
              </select>
            </label>
            <button
              type="button"
              aria-pressed={options.onlyFresh}
              onClick={() => updateOptions({ onlyFresh: !options.onlyFresh })}
            >
              Fresh ≤15s
            </button>
            {onToggleAutoScan && (
              <button
                type="button"
                className="cinema-auto-scan"
                aria-pressed={autoScan}
                onClick={onToggleAutoScan}
              >
                <LocateFixed size={15} /> Scan as you pan
              </button>
            )}
            <button
              type="button"
              className="cinema-auto-scan"
              aria-pressed={options.mapMatches}
              onClick={() => updateOptions({ mapMatches: !options.mapMatches })}
            >
              <Radar size={15} /> Apply filters to map
            </button>
          </div>
          <div className="cinema-flight-list">
            {matchedFlights.slice(0, limit).map((flight) => {
              const saved = savedIds.has(flight.id);
              return (
                <div className="cinema-flight-row" key={flight.id}>
                  <button
                    type="button"
                    onClick={() => onFlight(flight)}
                    className={`cinema-flight-row-select${selectedId === flight.id ? " active" : ""}`}
                  >
                    <Plane size={16} />
                    <span>
                      <strong>{flight.title}</strong>
                      <small>
                        {String(flight.details?.aircraftType || "Aircraft")} ·{" "}
                        {formatAircraftMeasure(flight, options.sort, area)}
                      </small>
                    </span>
                    <ChevronRight size={15} />
                  </button>
                  <button
                    type="button"
                    className="cinema-flight-bookmark"
                    aria-label={`Save aircraft ${flight.title}`}
                    aria-pressed={saved}
                    title={
                      saved ? "Remove from watchlist" : "Save to watchlist"
                    }
                    onClick={() => toggleSavedFlight(flight)}
                  >
                    <Bookmark
                      size={17}
                      fill={saved ? "currentColor" : "none"}
                    />
                  </button>
                </div>
              );
            })}
          </div>
          {!matchedFlights.length && !lookup?.items.length && (
            <p className="cinema-muted">
              {!flights.length && feed?.status === "unavailable"
                ? "The flight source is retrying. You can refresh or scan a different area."
                : !feed
                  ? "Waiting for the first aircraft reports."
                  : options.onlySaved
                    ? "No saved aircraft match this scan."
                    : query.trim() || options.onlyFresh
                      ? "No matching aircraft in this scan."
                      : options.traffic === "airborne"
                        ? "No airborne reports in this area."
                        : "No aircraft were reported in this area."}
            </p>
          )}
          {matchedFlights.length > limit && (
            <button
              className="cinema-primary cinema-load-flights"
              type="button"
              onClick={() => setLimit((count) => count + pageSize)}
            >
              Show more aircraft
            </button>
          )}
          {outsideScan.length > 0 && (
            <details className="cinema-outside-scan">
              <summary>
                Saved reports outside this scan ({outsideScan.length})
              </summary>
              <div className="cinema-flight-list">
                {outsideScan.slice(0, limit).map((item) => {
                  const date = new Date(item.time || 0);
                  const time =
                    Number.isFinite(date.getTime()) && date.getTime() > 0
                      ? `${date.toISOString().slice(0, 10)} ${date.toISOString().slice(11, 16)} UTC`
                      : "Report time unknown";
                  return (
                    <div className="cinema-flight-row" key={item.id}>
                      <button
                        type="button"
                        className="cinema-flight-row-select"
                        aria-label={`Scan near last report for ${item.title}`}
                        onClick={() =>
                          goToPlace(
                            { ...item, name: `Last report · ${item.title}` },
                            false,
                          )
                        }
                      >
                        <LocateFixed size={17} />
                        <span>
                          <strong>{item.title}</strong>
                          <small>{time}</small>
                        </span>
                        <ChevronRight size={15} />
                      </button>
                      <button
                        type="button"
                        className="cinema-flight-bookmark"
                        aria-label={`Remove saved aircraft ${item.title}`}
                        aria-pressed="true"
                        onClick={() => toggleSavedFlight(item)}
                      >
                        <Bookmark size={17} fill="currentColor" />
                      </button>
                    </div>
                  );
                })}
              </div>
              {outsideScan.length > limit && (
                <button
                  type="button"
                  className="cinema-primary cinema-load-flights"
                  onClick={() => setLimit((count) => count + pageSize)}
                >
                  Show more saved reports
                </button>
              )}
            </details>
          )}
        </>
      )}
    </>
  );
}
