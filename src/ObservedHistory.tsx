import { ArrowDownToLine, ChevronLeft, ChevronRight, LocateFixed, Pause, RefreshCw, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { download } from "./download";
import { flightReadings } from "./flightReadings.js";
import { historyClock, historyCSV, historyRows, positionTime, reviewPositions, stationReadings } from "./observationHistory.js";
import { WorkspaceChanged } from "./workspaceBackup.js";
import { subscribeVisibleTime } from "./useVisibleTime";
import type { Observation, PositionReview } from "./types";
import "./observed-history.css";

const pageSize = 40;
const dayLabel = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", month: "short", day: "numeric" });

export default function ObservedHistory({ records, onInspect, onClear, onNotify }: {
  records: Observation[];
  onInspect: (review: PositionReview) => void;
  onClear: () => void;
  onNotify: (message: string) => void;
}) {
  const [range, setRange] = useState(24);
  const [kind, setKind] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [held, setHeld] = useState<{ records: Observation[]; now: number }>();
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState("");
  const table = useRef<HTMLDivElement>(null);
  const [minute, setMinute] = useState(() => Math.floor(Date.now() / 60_000));
  useEffect(() => {
    if (!held) return subscribeVisibleTime(now => setMinute(Math.floor(now / 60_000)));
  }, [held]);
  // A held filter needs a fixed end time too. Otherwise older rows disappear
  // under the pointer or between reading a page and exporting its CSV.
  const view = useMemo(() => held ?? { records, now: Date.now() }, [records, held, minute]);
  const rows = useMemo(() => historyRows(view.records, query, kind, range, view.now), [view, query, kind, range]);
  const unique = useMemo(() => new Set(rows.map(row => row.kind + ":" + row.id)).size, [rows]);
  const current = Math.min(page, Math.max(Math.ceil(rows.length / pageSize) - 1, 0));
  const start = current * pageSize;
  const end = Math.min(start + pageSize, rows.length);
  const paged = rows.length > pageSize;
  function jump(target: number) {
    setPage(target);
    if (table.current) table.current.scrollTop = 0;
  }
  function hold() {
    setHeld(view);
  }
  function resume() {
    jump(0);
    setHeld(undefined);
  }
  function clear() {
    try {
      onClear();
      resume();
      setError("");
      onNotify("Local observation history cleared.");
    } catch (cause) {
      setError(cause instanceof WorkspaceChanged ? cause.message : "Unable to clear local observation history.");
    }
    setConfirm(false);
  }

  return <section className="tw-observed" aria-label="Observed reports">
    <div className="history-filters">
      <label>
        <Search size={17} aria-hidden />
        <input aria-label="Search history" placeholder="Callsign, registration, hex…" type="search"
          value={query} maxLength={100} onChange={e => { setQuery(e.target.value); jump(0); }} />
      </label>
      <select aria-label="History source" value={kind} onChange={e => { setKind(e.target.value); jump(0); }}>
        <option value="">All types</option><option value="flights">Aircraft</option><option value="iss">ISS</option>
      </select>
      <select aria-label="History time range" value={range} onChange={e => { setRange(Number(e.target.value)); jump(0); }}>
        <option value={0.25}>15 minutes</option><option value={1}>Last hour</option>
        <option value={6}>Last 6 hours</option><option value={24}>Last 24 hours</option>
      </select>
    </div>
    <div className="tw-ext-stats">
      <span><strong>{rows.length.toLocaleString()}</strong> {rows.length === 1 ? "report" : "reports"}</span>
      <span><strong>{unique.toLocaleString()}</strong> {kind === "flights" ? "aircraft" : unique === 1 ? "object" : "objects"}</span>
      <button onClick={held ? resume : hold} disabled={!view.records.length && !held}
        title={held ? "Return to the newest reports" : "Keep your place while new reports arrive"}>
        {held ? <><RefreshCw size={15} /> Show latest</> : <><Pause size={15} /> Hold list</>}
      </button>
    </div>
    {rows.length ? <>
      {/* Focus holds the list before WebKit sends mouseup. Keep the status
          line in the layout or a tap can move the button out from under it. */}
      <div className="history-pages">
        <div role="status" className="history-range">
          {paged && <span>{start + 1}–{end} of {rows.length.toLocaleString()}</span>}
          {!paged && !held && <span>Newest received first · UTC</span>}
          {held && <span>Held at {historyClock(held.now)} UTC</span>}
        </div>
        {paged && <>
          <button disabled={!current} aria-label="Previous reports page" onClick={() => jump(current - 1)}>
            <ChevronLeft size={20} />
          </button>
          <button disabled={end === rows.length} aria-label="Next reports page"
            onClick={() => { hold(); jump(current + 1); }}><ChevronRight size={20} /></button>
        </>}
      </div>
      <div className="tw-ext-history-table" ref={table}
        onScroll={e => { if (e.currentTarget.scrollTop > 24) hold(); }}
        onFocus={e => { if (e.target instanceof HTMLButtonElement) hold(); }}>
        <table aria-label="Reports, newest received first">
          <thead><tr><th scope="col">Object</th><th scope="col">Position</th><th scope="col">Time · UTC</th><th scope="col">Map</th></tr></thead>
          <tbody>
            {rows.slice(start, end).map((row, i) => {
              const time = positionTime(row);
              const clock = historyClock(time);
              const position = `${row.lat.toFixed(3)}, ${row.lon.toFixed(3)}`;
              const details = row.kind === "flights" ? flightReadings(row) : undefined;
              return <tr key={`${row.id}:${time}:${i}`}>
                <td><strong>{row.title}</strong>
                  <small>{details ? [row.details?.registration || row.details?.hex, details.altitude].filter(Boolean).join(" · ") || "Aircraft" : stationReadings(row) || "Space station"}</small>
                </td>
                <td>{position}</td>
                <td>{clock}<small>{dayLabel.format(time)}{row.time == null && " · received"}</small></td>
                <td><button title="Inspect recorded position"
                  aria-label={`Locate ${row.title} at ${clock} UTC`} onClick={() => onInspect(reviewPositions(rows, row))}>
                  <LocateFixed size={18} />
                </button></td>
              </tr>;
            })}
          </tbody>
        </table>
      </div>
    </> : <div className="history-empty">
      {view.records.length ? "No reports match these filters." : "History starts with the first observed aircraft or ISS position."}
      {(query || kind || range !== 24) && <button onClick={() => {setQuery(""); setKind(""); setRange(24); jump(0);}}>Reset filters</button>}
    </div>}
    <div className="history-actions">
      <button disabled={!rows.length}
        onClick={() => download("turboworld-filtered-reports.csv", historyCSV(rows), "text/csv;charset=utf-8")}>
        <ArrowDownToLine size={16} /> Filtered CSV
      </button>
      <button disabled={!records.length} title="Export all stored reports as JSON"
        onClick={() => download("turboworld-observed-history.json", JSON.stringify(records, null, 2), "application/json")}>
        <ArrowDownToLine size={16} /> Export history
      </button>
      {!confirm && <button className="history-clear" onClick={() => setConfirm(true)}>Clear local history</button>}
    </div>
    {confirm && <div className="history-actions history-confirm" role="group" aria-label="Confirm clearing history">
      <span>Delete all reports in this browser, including hidden results?</span>
      <button onClick={() => setConfirm(false)}>Cancel</button>
      <button className="history-clear" onClick={clear}>Delete all reports</button>
    </div>}
    {error && <div role="alert">{error}</div>}
  </section>;
}
