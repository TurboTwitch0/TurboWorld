import { useEffect, useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, History, LocateFixed, Plane, X } from "lucide-react";
import { flightReadings } from "./flightReadings.js";
import { historyClock, positionTime, stationReadings } from "./observationHistory.js";
import type { PositionReview } from "./types";
import { useDetailFocus } from "./useDetailFocus";
import "./history-card.css";

export default function HistoryCard({ review, onStep, onClose, onBack, onAircraft }: {
  review: PositionReview;
  onStep: (selection: PositionReview) => void;
  onClose: () => void;
  onBack: () => void;
  onAircraft?: () => void;
}) {
  const { reports, index } = review;
  const row = reports[index];
  const close = useDetailFocus(row.id);
  const [short] = useState(() => matchMedia("(max-height: 685px)"));
  const [expanded, setExpanded] = useState(!short.matches);
  useEffect(() => {
    const reset = () => setExpanded(!short.matches);
    short.addEventListener("change", reset);
    return () => short.removeEventListener("change", reset);
  }, [short]);
  const when = positionTime(row);
  const stamp = new Date(when).toISOString();
  const time = `${historyClock(when)} UTC`;
  const readings = row.kind === "flights" && flightReadings(row);
  const details = readings
    ? [readings.altitude, readings.speed, readings.angle && `${readings.bearingLabel} ${readings.angle}`].filter(Boolean).join(" · ")
    : stationReadings(row);
  const step = (value: number) => onStep({ reports, index: value });
  return <article className="observation-card history-card" aria-label="Recorded position">
    <header>
      <h2>
        <button className="history-toggle" aria-label="Recorded position details" aria-expanded={expanded}
          onClick={() => setExpanded(previous => !previous)}>
          <span><History size={15} /> Recorded <ChevronDown size={16} /></span>
          {row.title}
        </button>
      </h2>
      {onAircraft && <button aria-label="Return to aircraft" title="Return to the aircraft in the current scan"
        onClick={onAircraft}><Plane size={18} /></button>}
      <button onClick={() => step(index)} title="Recenter on report" aria-label="Recenter on report"><LocateFixed size={18} /></button>
      <button ref={close} onClick={onClose} aria-label="Close recorded position"><X size={19} /></button>
    </header>
    {(expanded || reports.length === 1) && <div className="history-reading" aria-live="polite" aria-atomic="true">
      <div><time dateTime={stamp}>{time}</time> <span>{stamp.slice(0, 10)}{row.time == null ? " · received" : ""}</span></div>
      <div>{row.lat.toFixed(4)}, {row.lon.toFixed(4)}</div>
    </div>}
    {reports.length > 1 && <div className="history-step">
      <button aria-label="Earlier report" disabled={!index} onClick={() => step(index - 1)}><ChevronLeft /></button>
      <label>
        <span>{expanded ? `${index + 1} of ${reports.length} reports` : time}</span>
        <input type="range" aria-label="Recorded report" min="1" max={reports.length} step="1"
          value={index + 1} aria-valuetext={`Report ${index + 1} of ${reports.length}, ${time}`}
          onChange={event => step(event.currentTarget.valueAsNumber - 1)} />
      </label>
      <button aria-label="Later report" disabled={index === reports.length - 1} onClick={() => step(index + 1)}><ChevronRight /></button>
    </div>}
    {expanded && details && <div className="history-details">{details}</div>}
    {expanded && <footer><span>{row.source}</span><button onClick={onBack}>History</button></footer>}
  </article>;
}
