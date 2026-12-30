import { useState, type Ref } from "react";
import { Search, X, Bookmark, Clock, SlidersHorizontal } from "lucide-react";
import "./product-polish.css";

export default function ExplorerControls({
  mode,
  searchRef,
  query,
  onQuery,
  sort,
  onSort,
  flightFilter,
  onFlightFilter,
  onlyFresh,
  onFresh,
  onlySaved,
  onSaved,
  shown,
  matched,
  total,
  onClear,
}: {
  mode: string;
  searchRef?: Ref<HTMLInputElement>;
  query: string;
  onQuery: (value: string) => void;
  sort: string;
  onSort: (value: string) => void;
  flightFilter: string;
  onFlightFilter: (value: string) => void;
  onlyFresh: boolean;
  onFresh: (value: boolean) => void;
  onlySaved: boolean;
  onSaved: (value: boolean) => void;
  shown: number;
  matched: number;
  total: number;
  onClear: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const sorts =
    mode === "flights"
      ? [
          ["default", "Recommended"],
          ["nearest", "Nearest"],
          ["speed", "Fastest"],
          ["recent", "Newest report"],
          ["az", "Callsign A–Z"],
        ]
      : mode === "cameras"
        ? [
            ["default", "Recommended"],
            ["az", "Name A–Z"],
            ["nearest", "Nearest"],
          ]
        : mode === "markets"
          ? [
              ["default", "Recommended"],
              ["az", "Name A–Z"],
            ]
          : [
              ["default", "Recommended"],
              ["recent", "Newest"],
              ["az", "Title A–Z"],
            ];
  const active =
    query.trim() ||
    onlyFresh ||
    onlySaved ||
    (mode === "flights" && flightFilter !== "airborne") ||
    sort !== "default";
  return (
    <section
      className="explorer-controls"
      aria-label="Activity search and filters"
    >
      <label className="explorer-search">
        <Search size={17} />
        <input
          ref={searchRef}
          type="search"
          aria-label="Search this feed"
          value={query}
          placeholder={
            mode === "flights"
              ? "Callsign or aircraft…"
              : mode === "cameras"
                ? "Camera or country…"
                : "Search this feed…"
          }
          onChange={(event) => onQuery(event.target.value)}
        />
        {query && (
          <button aria-label="Clear feed search" onClick={() => onQuery("")}>
            <X size={16} />
          </button>
        )}
        <button
          aria-label="Filters and sort"
          title="Filters and sort"
          aria-expanded={expanded}
          className={active ? "filters-active" : ""}
          onClick={() => setExpanded(!expanded)}
        >
          <SlidersHorizontal size={18} />
        </button>
      </label>
      {expanded && (
        <div className="explorer-advanced">
          <div className="explorer-selects">
            {mode === "flights" && (
              <label>
                Aircraft
                <select
                  aria-label="Filter activity aircraft"
                  value={flightFilter}
                  onChange={(event) => onFlightFilter(event.target.value)}
                >
                  <option value="airborne">Moving</option>
                  <option value="all">All reports</option>
                  <option value="military">Military flagged</option>
                  <option value="emergency">Emergency</option>
                  <option value="jets">Business jets</option>
                </select>
              </label>
            )}
            <label>
              Sort
              <select
                aria-label="Sort activity"
                value={sort}
                onChange={(event) => onSort(event.target.value)}
              >
                {sorts.map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {["flights", "cameras", "events"].includes(mode) && (
            <div className="explorer-toggles">
              {mode === "flights" && (
                <button
                  aria-pressed={onlyFresh}
                  onClick={() => onFresh(!onlyFresh)}
                >
                  <Clock size={14} /> Fresh reports
                </button>
              )}
              <button
                aria-pressed={onlySaved}
                onClick={() => onSaved(!onlySaved)}
              >
                <Bookmark size={14} /> Saved only
              </button>
            </div>
          )}
        </div>
      )}
      <div className="explorer-result-count">
        <span aria-live="polite">
          {shown.toLocaleString()} of {matched.toLocaleString()} matches ·{" "}
          {total.toLocaleString()} loaded
        </span>
        {active && <button onClick={onClear}>Reset</button>}
      </div>
    </section>
  );
}
