import { LocateFixed, Radar } from "lucide-react";
import { aircraftCallsign, newerAircraftReport } from "./aircraftLookup.js";
import { useAircraftLookup } from "./useAircraftLookup";
import type { Observation } from "./types";
import "./find-aircraft.css";

/** A delayed response may offer a position, but must never move a map. */
export default function FindAircraft({ held, onView }: {
  held: Observation;
  onView: (row: Observation) => void;
}) {
  const code = aircraftCallsign(held);
  const { online, result, message, busy, disabled, search } = useAircraftLookup(code);
  if (!online || !code) return null;
  const match = result && newerAircraftReport(held, result.items);
  const action = match ? "View aircraft" : busy ? "Searching…" : result ? "Check again" : "Find aircraft";
  const text = match ? `New report · ${new Date(match.time!).toISOString().slice(11, 19)} UTC`
    : message || (result && !busy ? "No newer report for this aircraft." : "");
  return <section className="find-aircraft" aria-label="Recover aircraft">
    <button type="button" disabled={disabled}
      title={match ? `Scan near the new ${code} position` : `Check for ${code} beyond this scan`}
      onClick={() => {
        const confirmed = result && newerAircraftReport(held, result.items);
        if (confirmed) onView(confirmed);
        else void search();
      }}>
      {match ? <LocateFixed size={17}/> : <Radar size={17}/>} {action}
    </button>
    <span role="status">{text}</span>
  </section>;
}
