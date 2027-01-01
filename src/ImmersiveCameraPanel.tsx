import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Bookmark,
  Camera as CameraIcon,
  ChevronRight,
  Globe2,
  Image,
  LocateFixed,
  MapPin,
  Search,
  Video,
  X,
} from "lucide-react";
import {
  cameraRegionName,
  cameraTrafficSource,
  isVerifiedLiveCamera,
  matchesCameraFilter,
  type CameraFilter,
  type CameraLayer,
} from "./cameras";
import { activitySourceKeys, exploreItems } from "./explorer.js";
import { cameraFilters, playbackCheckDate } from "./cameraFilters.js";
import { haversineKm } from "./workspace.js";
import type { Camera, FeedResult } from "./types";
import "./immersive-camera-panel.css";

const pageSize = 24;
const noSavedCameras: readonly string[] = [];

type CameraCenter = { lat: number; lon: number };

function located({ lat, lon }: CameraCenter) {
  return (
    Number.isFinite(lat) &&
    Math.abs(lat) <= 90 &&
    Number.isFinite(lon) &&
    Math.abs(lon) <= 180
  );
}

function cameraDistance(km: number) {
  if (km < 1) return `${Math.round(km * 1000).toLocaleString()} m`;
  return `${Math.round(km).toLocaleString()} km`;
}

function cameraArea(camera: Camera) {
  const region = camera.details?.region;
  if (region === "us-parks" || region === "california" || region === "london")
    return cameraRegionName(region);
  const country = camera.details?.country;
  if (typeof country === "string" && country.trim()) return country.trim();
  if (typeof region !== "string" || !region.trim()) return "Other places";
  return region
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function cameraMedia(camera: Camera) {
  if (camera.details?.mediaType === "external")
    return { label: "Operator page", icon: CameraIcon, tone: "video" };
  if (isVerifiedLiveCamera(camera)) {
    const checked = playbackCheckDate(camera);
    return { label: checked ? "Tested " + checked : "Playback tested", icon: Video, tone: "live" };
  }
  if (matchesCameraFilter(camera, "youtube"))
    return { label: "YouTube", icon: Video, tone: "video" };
  if (matchesCameraFilter(camera, "clips"))
    return { label: "Recent clip", icon: Video, tone: "video" };
  if (matchesCameraFilter(camera, "snapshots"))
    return { label: "Snapshot", icon: Image, tone: "snapshot" };
  if (camera.details?.mediaType === "hls")
    return { label: "Streaming video", icon: Video, tone: "video" };
  return { label: "Camera source", icon: CameraIcon, tone: "video" };
}

export default function ImmersiveCameraPanel({
  cameras,
  selectedId,
  catalogPending = false,
  trafficFeeds,
  trafficPending,
  onLayerChange,
  onRetry,
  online,
  paused,
  watchIds = noSavedCameras,
  onSelect,
  onToggleSaved,
  onVisibleCameras,
  getNearbyCenter,
}: {
  cameras: Camera[];
  selectedId?: string;
  catalogPending?: boolean;
  trafficFeeds: (FeedResult | undefined)[];
  trafficPending: boolean;
  onLayerChange: (layer: CameraLayer) => void;
  onRetry: (layer: CameraLayer) => void;
  online: boolean;
  paused: boolean;
  watchIds?: readonly string[];
  onSelect: (camera: Camera) => void;
  onToggleSaved?: (camera: Camera) => void;
  onVisibleCameras?: (cameras: Camera[]) => void;
  getNearbyCenter?: () => CameraCenter | undefined;
}) {
  const [type, setType] = useState<CameraFilter>("live");
  const [area, setArea] = useState("");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(pageSize);
  const [onlySaved, setOnlySaved] = useState(false);
  const [nearbyCenter, setNearbyCenter] = useState<CameraCenter>();
  const [centerMissing, setCenterMissing] = useState(false);
  const searchInput = useRef<HTMLInputElement>(null);
  const resultSummary = useRef<HTMLParagraphElement>(null);
  const cameraList = useRef<HTMLDivElement>(null);
  const focusResultIndex = useRef<number | undefined>(undefined);
  const savedIds = useMemo(() => new Set(watchIds), [watchIds]);
  const savedFilter = onlySaved ? savedIds : undefined;
  const selectedType = onlySaved ? "all" : type;
  const eligible = useMemo(() => {
    const found = new Set<string>();
    return cameras.filter((camera) => {
      if (
        found.has(camera.id) ||
        (savedFilter && !savedFilter.has(camera.id)) ||
        !matchesCameraFilter(camera, selectedType)
      )
        return false;
      found.add(camera.id);
      return true;
    });
  }, [cameras, savedFilter, selectedType]);
  const areas = useMemo(
    () =>
      [...new Set(eligible.map(cameraArea))].sort((a, b) => a.localeCompare(b)),
    [eligible],
  );
  const selectedArea = !onlySaved && areas.includes(area) ? area : "";
  const { matches, distances } = useMemo(() => {
    const matches = exploreItems(
      selectedArea
        ? eligible.filter((camera) => cameraArea(camera) === selectedArea)
        : eligible,
      { query },
    );
    const distances = new Map<string, number>();
    if (nearbyCenter) {
      for (const camera of matches) {
        if (located(camera)) {
          distances.set(
            camera.id,
            haversineKm(
              nearbyCenter.lat,
              nearbyCenter.lon,
              camera.lat,
              camera.lon,
            ),
          );
        }
      }
      matches.sort(
        (a, b) =>
          (distances.get(a.id) ?? Number.MAX_VALUE) -
          (distances.get(b.id) ?? Number.MAX_VALUE),
      );
    }
    return { matches, distances };
  }, [eligible, nearbyCenter, query, selectedArea]);
  useEffect(() => onVisibleCameras?.(matches), [matches, onVisibleCameras]);
  useLayoutEffect(() => {
    const index = focusResultIndex.current;
    if (index === undefined) return;
    focusResultIndex.current = undefined;
    const rows = cameraList.current?.querySelectorAll<HTMLButtonElement>(
      ".cinema-camera-row-select",
    );
    if (rows?.length) rows[Math.min(index, rows.length - 1)].focus();
    else resultSummary.current?.focus({ preventScroll: true });
  }, [limit, matches]);

  function clearSearch() {
    setQuery("");
    setLimit(pageSize);
  }

  function browseAll() {
    setType("all");
    setArea("");
    setLimit(pageSize);
    resultSummary.current?.focus({ preventScroll: true });
  }

  function sortNearCenter() {
    const center = getNearbyCenter?.();
    if (!center || !located(center)) {
      setCenterMissing(true);
      return;
    }
    setNearbyCenter({ lat: center.lat, lon: center.lon });
    setCenterMissing(false);
    setLimit(pageSize);
  }

  const sources = activitySourceKeys("cameras", selectedType, selectedArea.toLowerCase() || "all");
  const traffic = [
    { key: "cameraLondon", name: "London", feed: trafficFeeds[0] },
    { key: "cameraCalifornia", name: "California", feed: trafficFeeds[1] },
  ].filter(({ key }) => sources.includes(key) &&
    (!onlySaved || watchIds.some(id => cameraTrafficSource(id) === key)));
  const layer: CameraLayer = traffic.length === 2 ? "both"
    : !traffic.length ? "local" : traffic[0].key === "cameraLondon" ? "cameraLondon" : "cameraCalifornia";
  // Keep the scheduler in sync with the visible selection even if the
  // phone is suspended immediately after changing this filter.
  useLayoutEffect(() => onLayerChange(layer), [layer, onLayerChange]);
  const loadingTraffic = traffic.length > 0 && (trafficPending ||
    (online && !paused && traffic.some(({ feed }) => !feed)));
  const waitingForCatalog = catalogPending || loadingTraffic;
  const loadingLabel = loadingTraffic ? "Loading traffic camera directories…" : "Loading camera directory…";
  const warnings = traffic.flatMap(({ name, feed }) => {
    if (!feed) return online && !paused ? [] : [name + (online ? " · paused" : " · offline")];
    if (feed.status !== "unavailable" && !feed.stale && !feed.partial) return [];
    return [name + (!feed.items.length ? " · unavailable" : feed.stale ? " · last known" : " · partial")];
  });
  const showing = Math.min(limit, matches.length);
  const canBroaden = Boolean(
    !onlySaved && (type !== "all" || selectedArea) && query.trim(),
  );

  return (
    <div className="cinema-camera-discovery">
      <div className="cinema-panel-heading">
        <span>
          <CameraIcon size={17} /> CAMERAS
        </span>
      </div>
      <div className="cinema-camera-filters" hidden={onlySaved}>
        <label>
          <span>Type</span>
          <select
            aria-label="3D camera type"
            value={type}
            onChange={(event) => {
              setType(event.target.value as CameraFilter);
              setArea("");
              setLimit(pageSize);
            }}
          >
            {cameraFilters.map(({ id, label }) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Area</span>
          <select
            aria-label="3D camera area"
            value={selectedArea}
            onChange={(event) => {
              setArea(event.target.value);
              setLimit(pageSize);
            }}
          >
            <option value="">All locations</option>
            {areas.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="cinema-search cinema-camera-search">
        <Search size={17} aria-hidden="true" />
        <input
          type="search"
          ref={searchInput}
          aria-label="Find a camera"
          placeholder="Place, camera, or operator"
          autoComplete="off"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setLimit(pageSize);
          }}
        />
        {query && (
          <button
            type="button"
            onClick={() => {
              clearSearch();
              searchInput.current?.focus({ preventScroll: true });
            }}
            aria-label="Clear camera search"
          >
            <X size={16} />
          </button>
        )}
      </div>
      {waitingForCatalog && matches.length > 0 && (
        <p className="cinema-camera-count" role="status">
          {loadingLabel}
        </p>
      )}
      <div className="cinema-camera-results">
        <p
          className="cinema-camera-count"
          role="status"
          ref={resultSummary}
          tabIndex={-1}
        >
          {waitingForCatalog && matches.length === 0 ? (
            loadingLabel
          ) : (
            <>
              {showing < matches.length &&
                `Showing ${showing.toLocaleString()} of `}
              {matches.length.toLocaleString()} {onlySaved && "saved "}
              {matches.length === 1 ? "camera" : "cameras"}
            </>
          )}
        </p>
        <div className="cinema-camera-result-actions">
          {getNearbyCenter && (
            <button
              className="cinema-camera-saved-filter"
              type="button"
              aria-pressed={Boolean(nearbyCenter)}
              onClick={() => {
                if (nearbyCenter) {
                  setNearbyCenter(undefined);
                  setCenterMissing(false);
                  setLimit(pageSize);
                } else sortNearCenter();
              }}
            >
              <MapPin size={15} aria-hidden="true" /> Nearby
            </button>
          )}
          {!onlySaved && (type !== "all" || selectedArea) && (
            <button
              className="cinema-camera-saved-filter"
              type="button"
              onClick={browseAll}
            >
              <Globe2 size={15} aria-hidden="true" /> Browse all
            </button>
          )}
          {onToggleSaved && (
            <button
              className="cinema-camera-saved-filter"
              type="button"
              aria-label="Saved only"
              aria-pressed={onlySaved}
              onClick={() => {
                setOnlySaved((saved) => !saved);
                setLimit(pageSize);
              }}
            >
              <Bookmark size={15} aria-hidden="true" />
              <span>Saved</span>
            </button>
          )}
        </div>
      </div>
      {nearbyCenter && (
        <div className="cinema-camera-distance-controls">
          <span>Distance from the selected map center</span>
          <button
            className="cinema-camera-saved-filter"
            type="button"
            aria-label="Use current map center"
            title="Use current map center"
            onClick={sortNearCenter}
          >
            <LocateFixed size={16} aria-hidden="true" />
          </button>
        </div>
      )}
      {centerMissing && (
        <p className="cinema-muted" role="status">
          Center the globe on land or water, then try again.
        </p>
      )}
      {matches.length > 0 && (
        <>
          <div className="cinema-camera-list" ref={cameraList}>
            {matches.slice(0, limit).map((item, index) => {
              const { icon: Icon, label, tone } = cameraMedia(item);
              const operator = item.details?.operator;
              const distance = distances.get(item.id);
              const area = cameraArea(item);
              const location = distance === undefined ? "" : cameraDistance(distance);
              const credit = typeof operator === "string" ? operator : "";
              // The filter already names a selected country. In Nearby,
              // put the distance and area ahead of the operator name.
              const provider = credit.split(" · ")[0];
              const subtitle = [location, area, credit].filter(Boolean).join(" · ");
              const summary = [
                location,
                selectedArea && provider ? "" : area,
                !selectedArea && (location || provider === area) ? "" : provider,
              ].filter(Boolean).join(" · ");
              const saved = savedIds.has(item.id);
              return (
                <div className="cinema-camera-row" key={item.id}>
                  <button
                    type="button"
                    className={`cinema-camera-row-select${selectedId === item.id ? " active" : ""}`}
                    aria-pressed={selectedId === item.id}
                    onClick={() => onSelect(item)}
                  >
                    <Icon
                      size={18}
                      className={`cinema-camera-media ${tone}`}
                      aria-hidden="true"
                    />
                    <span>
                      <strong>{item.title}</strong>
                      <span className="cinema-camera-row-meta">
                        <small className={`cinema-camera-media ${tone}`}>
                          {label}
                          {item.details?.status === "offline" && " · Offline"}
                        </small>
                        <small title={subtitle}>{summary}</small>
                      </span>
                    </span>
                    <ChevronRight size={16} aria-hidden="true" />
                  </button>
                  {onToggleSaved && (
                    <button
                      className="cinema-camera-bookmark"
                      type="button"
                      aria-label={`Save camera ${item.title}`}
                      aria-pressed={saved}
                      title={
                        saved ? "Remove from watchlist" : "Save to watchlist"
                      }
                      onClick={() => {
                        if (onlySaved) focusResultIndex.current = index;
                        onToggleSaved(item);
                      }}
                    >
                      <Bookmark
                        size={17}
                        aria-hidden="true"
                        fill={saved ? "currentColor" : "none"}
                      />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
          {showing < matches.length && (
            <button
              className="cinema-primary cinema-camera-more"
              type="button"
              onClick={() => {
                focusResultIndex.current = showing;
                setLimit((count) => count + pageSize);
              }}
            >
              Show more cameras
            </button>
          )}
        </>
      )}
      {!trafficPending && warnings.length > 0 && (
        <div className="cinema-traffic-status cinema-notice cinema-search-retry" role="status">
          <span>{warnings.join(" / ")}</span>
          <button type="button" onClick={() => onRetry(layer)} disabled={!online}>
            {paused && traffic.some(({ feed }) => !feed) ? "Load" : "Retry"}
          </button>
        </div>
      )}
      {matches.length === 0 && !waitingForCatalog && (
        <div className="cinema-camera-empty">
          <p className="cinema-muted" role="status">
            {onlySaved
              ? eligible.length
                ? "No saved cameras match your search."
                : "No saved cameras yet. Save a camera with its bookmark button."
              : eligible.length
                ? "No cameras match these filters."
                : "No cameras of this type are available."}
          </p>
          <div className="cinema-camera-empty-actions">
            {canBroaden && (
              <button type="button" onClick={browseAll}>
                Search all cameras
              </button>
            )}
            {(query || selectedArea) && (
              <button
                type="button"
                onClick={() => {
                  clearSearch();
                  setArea("");
                  resultSummary.current?.focus({ preventScroll: true });
                }}
              >
                {onlySaved ? "Clear search" : "Clear filters"}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
