import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Bookmark,
  Camera as CameraIcon,
  ChevronRight,
  Globe2,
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
  { id: "streams", label: "Streaming video" },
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
  const matches = useMemo(
    () =>
      exploreItems(
        selectedArea
          ? eligible.filter((camera) => cameraArea(camera) === selectedArea)
          : eligible,
        { query },
      ),
    [eligible, query, selectedArea],
  );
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

  const waitingForCatalog =
    catalogPending &&
    (onlySaved || ["streams", "clips", "snapshots", "all"].includes(type));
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
          Loading traffic camera directories…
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
            "Loading traffic camera directories…"
          ) : (
            <>
              {showing < matches.length &&
                `Showing ${showing.toLocaleString()} of `}
              {matches.length.toLocaleString()}{" "}
              {onlySaved && "saved "}
              {matches.length === 1 ? "camera" : "cameras"}
            </>
          )}
        </p>
        <div className="cinema-camera-result-actions">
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
      {matches.length > 0 && (
        <>
          <div className="cinema-camera-list" ref={cameraList}>
            {matches.slice(0, limit).map((item, index) => {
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
                      <span className="cinema-camera-row-meta">
                        <small className={`cinema-camera-media ${tone}`}>
                          {label}
                          {item.details?.status === "offline" && " · Offline"}
                        </small>
                        <small title={subtitle}>{subtitle}</small>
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
              <button
                type="button"
                onClick={browseAll}
              >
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
