import { useEffect, useMemo, useState } from "react";
import {
  Bookmark,
  Camera as CameraIcon,
  ChevronRight,
  Image,
  Search,
  Video,
  X,
} from "lucide-react";
import {
  isVerifiedLiveCamera,
  matchesCameraFilter,
  type CameraFilter,
} from "./cameras";
import { exploreItems } from "./explorer.js";
import type { Camera } from "./types";
import "./immersive-camera-panel.css";

const pageSize = 24;
const noSavedCameras: readonly string[] = [];
const cameraTypes: { id: CameraFilter; label: string }[] = [
  { id: "live", label: "Verified live" },
  { id: "youtube", label: "YouTube live" },
  { id: "snapshots", label: "Snapshots" },
  { id: "clips", label: "Recent clips" },
  { id: "all", label: "All cameras" },
];

function cameraArea(camera: Camera) {
  const region = camera.details?.region;
  if (region === "california") return "California";
  if (region === "london") return "London";
  const country = camera.details?.country;
  if (typeof country === "string" && country.trim()) return country.trim();
  if (typeof region !== "string" || !region.trim()) return "Other places";
  return region
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function cameraMedia(camera: Camera) {
  if (isVerifiedLiveCamera(camera))
    return { label: "Verified live", icon: Video, tone: "live" };
  if (matchesCameraFilter(camera, "youtube"))
    return { label: "YouTube live", icon: Video, tone: "video" };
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
  watchIds = noSavedCameras,
  onSelect,
  onToggleSaved,
  onVisibleCameras,
}: {
  cameras: Camera[];
  selectedId?: string;
  catalogPending?: boolean;
  watchIds?: readonly string[];
  onSelect: (camera: Camera) => void;
  onToggleSaved?: (camera: Camera) => void;
  onVisibleCameras?: (cameras: Camera[]) => void;
}) {
  const [type, setType] = useState<CameraFilter>("live");
  const [area, setArea] = useState("");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(pageSize);
  const [onlySaved, setOnlySaved] = useState(false);
  const savedIds = useMemo(() => new Set(watchIds), [watchIds]);
  const eligible = useMemo(() => {
    const found = new Set<string>();
    return cameras.filter((camera) => {
      if (found.has(camera.id) || !matchesCameraFilter(camera, type))
        return false;
      found.add(camera.id);
      return true;
    });
  }, [cameras, type]);
  const areas = useMemo(
    () =>
      [...new Set(eligible.map(cameraArea))].sort((a, b) => a.localeCompare(b)),
    [eligible],
  );
  const selectedArea = areas.includes(area) ? area : "";
  const savedFilter = onlySaved ? savedIds : undefined;
  const matches = useMemo(
    () =>
      exploreItems(
        eligible.filter(
          (camera) =>
            (!selectedArea || cameraArea(camera) === selectedArea) &&
            (!savedFilter || savedFilter.has(camera.id)),
        ),
        { query },
      ),
    [eligible, query, savedFilter, selectedArea],
  );
  useEffect(() => onVisibleCameras?.(matches), [matches, onVisibleCameras]);

  function clearSearch() {
    setQuery("");
    setLimit(pageSize);
  }

  const waitingForCatalog =
    catalogPending && ["clips", "snapshots", "all"].includes(type);
  const showing = Math.min(limit, matches.length);

  return (
    <div className="cinema-camera-discovery">
      <div className="cinema-panel-heading">
        <span>
          <CameraIcon size={17} /> CAMERAS
        </span>
      </div>
      <div className="cinema-camera-filters">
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
            {cameraTypes.map(({ id, label }) => (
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
            onClick={clearSearch}
            aria-label="Clear camera search"
          >
            <X size={16} />
          </button>
        )}
      </div>
      {waitingForCatalog && (
        <p className="cinema-camera-count" role="status">
          Loading traffic camera directories…
        </p>
      )}
      <div className="cinema-camera-results">
        <p className="cinema-camera-count" role="status">
          {showing < matches.length
            ? `Showing ${showing.toLocaleString()} of `
            : ""}
          {matches.length.toLocaleString()}{" "}
          {matches.length === 1 ? "camera" : "cameras"}
        </p>
        {onToggleSaved && (
          <button
            className="cinema-camera-saved-filter"
            type="button"
            aria-pressed={onlySaved}
            onClick={() => {
              setOnlySaved((saved) => !saved);
              setLimit(pageSize);
            }}
          >
            <Bookmark size={15} aria-hidden="true" /> Saved only
          </button>
        )}
      </div>
      {matches.length > 0 && (
        <>
          <div className="cinema-camera-list">
            {matches.slice(0, limit).map((item) => {
              const { icon: Icon, label, tone } = cameraMedia(item);
              const operator = item.details?.operator;
              const subtitle = [
                cameraArea(item),
                typeof operator === "string" ? operator : "",
              ]
                .filter(Boolean)
                .join(" · ");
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
                      <small>{subtitle}</small>
                      <small className={`cinema-camera-media ${tone}`}>
                        {label}
                        {item.details?.status === "offline" && " · Offline"}
                      </small>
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
                      onClick={() => onToggleSaved(item)}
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
              onClick={() => setLimit((count) => count + pageSize)}
            >
              Show more cameras
            </button>
          )}
        </>
      )}
      {matches.length === 0 && !waitingForCatalog && (
        <div className="cinema-camera-empty">
          <p className="cinema-muted" role="status">
            {onlySaved
              ? "No saved cameras match these filters."
              : eligible.length
                ? "No cameras match these filters."
                : "No cameras of this type are available."}
          </p>
          {(query || selectedArea) && (
            <button
              type="button"
              onClick={() => {
                clearSearch();
                setArea("");
              }}
            >
              Clear filters
            </button>
          )}
        </div>
      )}
    </div>
  );
}
