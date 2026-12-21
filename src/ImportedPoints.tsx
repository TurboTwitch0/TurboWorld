import { useMemo, useRef, useState } from "react";
import { ArrowDownToLine, Search, Trash2 } from "lucide-react";
import { toGeoJSON } from "./workspace.js";
import { download } from "./download";
import type { Observation } from "./types";

type Props = {
  points: readonly Observation[];
  onSelect: (item: Observation) => void;
  onRemove: (id?: string) => void;
  busy: boolean;
};

export default function ImportedPoints({ points, onSelect, onRemove, busy }: Props) {
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(20);
  const [error, setError] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const matches = useMemo(() => {
    const text = query.toLowerCase().trim();
    return text ? points.filter(point => point.title.toLowerCase().includes(text)) : points;
  }, [points, query]);

  function remove(point?: Observation) {
    const prompt = point ? `Remove “${point.title}” from imported points?`
      : `Remove all ${points.length.toLocaleString()} imported points from this browser?`;
    if (!window.confirm(prompt + " Saved watchlist copies will stay in your workspace.")) return;
    try {
      onRemove(point?.id);
      setError("");
      if (points.length === 1 || !point) {
        setQuery("");
        setLimit(20);
        document.querySelector<HTMLButtonElement>(".tw-ext-import button")?.focus();
      } else {
        search.current?.focus();
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to remove these points.");
    }
  }

  if (!points.length) return null;
  return (
    <section className="tw-imported" aria-label="Imported points">
      <div className="tw-ext-section-title">
        <h3>Imported points</h3>
        <span>{points.length.toLocaleString()} / 5,000</span>
      </div>
      <div className="tw-backup-actions">
        <button className="tw-ext-secondary" onClick={() =>
          download("turboworld-imported.geojson", JSON.stringify(toGeoJSON(points)), "application/geo+json")}>
          <ArrowDownToLine size={16} />Download points
        </button>
        <button className="tw-ext-secondary" disabled={busy} onClick={() => remove()}>
          <Trash2 size={16} />Remove all
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      <label>
        <Search size={17} aria-hidden="true"/>
        <input type="search" ref={search} value={query} aria-label="Search imported points"
          placeholder="Find an imported point" maxLength={140}
          onChange={event => { setQuery(event.currentTarget.value); setLimit(20); }}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Enter" && matches.length) {
              // Focus moves to the card's close button during keydown.
              // Do not let the same keypress activate that button too.
              event.preventDefault();
              onSelect(matches[0]);
            }
            if (event.key === "Escape" && query) {
              event.preventDefault();
              event.stopPropagation();
              setQuery("");
              setLimit(20);
            }
          }}/>
      </label>
      {!matches.length ? <p role="status">No matching points.</p> :
        <div className="tw-ext-list">
          {matches.slice(0, limit).map(point => (
            <article key={point.id}>
              <button className="tw-ext-observation" onClick={() => onSelect(point)}>
                <strong>{point.title}</strong>
                <small>{point.lat.toFixed(5)}°, {point.lon.toFixed(5)}°</small>
              </button>
              <button type="button" className="tw-ext-icon delete" disabled={busy}
                aria-label={`Remove imported point ${point.title}`} onClick={() => remove(point)}>
                <Trash2 size={18} />
              </button>
            </article>
          ))}
        </div>
      }
      {limit < matches.length && (
        <button type="button" className="tw-ext-secondary" onClick={() => setLimit(limit + 20)}>
          Show more · {limit} of {matches.length.toLocaleString()}
        </button>
      )}
    </section>
  );
}
