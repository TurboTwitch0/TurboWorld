import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { ChevronLeft, ChevronRight, Crosshair, X } from "lucide-react";
import FlightGlyph from "./FlightGlyph";
import { flightReadings } from "./flightReadings.js";
import { exploreItems } from "./explorer.js";
import { FLIGHT_REPORT_FRESH_MS, FLIGHT_REPORT_FUTURE_MS, newestFlightReport } from "./flightSourceState.js";
import { resultNavigation } from "./resultNavigation";
import { subscribeVisibleTime } from "./useVisibleTime";
import type { GlobeTraffic, ImmersiveGlobeHandle } from "./ImmersiveGlobe";
import type { Observation } from "./types";

const pageSize = 8;

export default function ImmersiveTraffic({
  globe, retained, onClose, onScan, onSelect,
}: {
  globe: RefObject<ImmersiveGlobeHandle | null>;
  retained: boolean;
  onClose: () => void;
  onScan: () => void;
  onSelect: (item: Observation) => void;
}) {
  const close = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [traffic, setTraffic] = useState<GlobeTraffic>();
  const [now, setNow] = useState(Date.now);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  useEffect(() => {
    close.current?.focus({ preventScroll: true });
    return subscribeVisibleTime(time => {
      setNow(time);
      const next = globe.current?.getTraffic();
      if (!next) return;
      setTraffic(prior => prior && prior.shown === next.shown &&
        prior.reports.length === next.reports.length &&
        prior.reports.every((plane, i) => plane === next.reports[i]) ? prior : next);
    });
  }, [globe]);

  const matches = useMemo(() => {
    if (!traffic) return [];
    return query.trim() ? exploreItems(traffic.reports, {query}) : traffic.reports;
  }, [traffic, query]);
  const lastPage = Math.max(0, Math.ceil(matches.length / pageSize) - 1);
  const current = Math.min(page, lastPage);
  const start = current * pageSize;
  const end = Math.min(start + pageSize, matches.length);
  const searchable = !!query || (traffic?.reports.length ?? 0) > pageSize;
  useEffect(() => {
    if (page > lastPage) setPage(lastPage);
  }, [page, lastPage]);
  useEffect(() => {
    if (list.current) list.current.scrollTop = 0;
  }, [current, query]);

  return (
    <section className="cinema-traffic-popup" aria-label="Planes in view"
      onKeyDown={event => resultNavigation(event, "input", "li button")}>
      <header>
        <div>
          <strong>Planes in view</strong>
          {!!traffic?.reports.length && (
            <p>{traffic.shown} shown · {traffic.reports.length} reports in view</p>
          )}
        </div>
        <button type="button" ref={close} aria-label="Close planes in view" onClick={onClose}>
          <X size={17} />
        </button>
      </header>
      {searchable && (
        <input aria-label="Filter planes in view" placeholder="Callsign, registration, type"
          value={query} maxLength={100} autoComplete="off" spellCheck={false}
          onChange={event => { setQuery(event.target.value); setPage(0); }} />
      )}
      {matches.length ? (
        <ul ref={list}>
          {matches.slice(start,end).map(plane => {
            const age = now - newestFlightReport([plane]);
            const held = retained || age >= FLIGHT_REPORT_FRESH_MS || age < -FLIGHT_REPORT_FUTURE_MS;
            const { altitude, speed, identity, angle, bearingLabel } = flightReadings(plane);
            const detail = [identity, speed, angle && bearingLabel + " " + angle].filter(Boolean).join(" · ");
            return <li key={plane.id}>
              <button type="button" title={detail} aria-description={detail} onClick={() => onSelect(plane)}>
                <FlightGlyph item={plane} size={21} />
                <strong>{plane.title}</strong>
                {held && <span className="cinema-report-held">Held</span>}
                <small>{altitude || "Unreported"}</small>
              </button>
            </li>;
          })}
        </ul>
      ) : (
        <p className="cinema-muted" role="status">
          {!traffic ? "Checking the current view…" : query ? "No matching planes in this view." : "No flight reports in this view."}
        </p>
      )}
      <div className="cinema-traffic-actions">
        <button type="button" className="cinema-traffic-scan" onClick={onScan}>
          <Crosshair size={16} /> Scan this area
        </button>
        {lastPage > 0 && (
          <>
            <button type="button" disabled={current === 0} aria-label="Previous planes"
              onClick={() => setPage(current-1)}><ChevronLeft size={17} /></button>
            <span role="status" aria-label="Report range">{start+1}–{end}</span>
            <button type="button" disabled={current === lastPage} aria-label="Next planes"
              onClick={() => setPage(current+1)}><ChevronRight size={17} /></button>
          </>
        )}
      </div>
    </section>
  );
}
