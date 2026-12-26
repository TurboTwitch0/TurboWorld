import { aircraftPath, rotorcraftPath } from "./aircraftSprite";
import { memo, useEffect, useState } from "react";
import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import { subscribeVisibleTime } from "./useVisibleTime";
import { flightDirection, flightReadings, isRotorcraft } from "./flightReadings.js";
import type { Observation } from "./types";

export default function FlightGlyph({ item, size = 24 }: { item: Observation; size?: number }) {
  const { bearing, bearingLabel, angle } = flightDirection(item);
  return (
    <svg className="flight-glyph" viewBox="0 0 64 64" width={size} height={size} fill="currentColor" aria-hidden="true">
      <title>{angle ? bearingLabel + " " + angle : "Direction unreported"}</title>
      {bearing === null ? <>
        <circle cx="32" cy="32" r="16" fill="none" stroke="currentColor" strokeWidth="5" />
        <circle cx="32" cy="32" r="6" />
      </> : <path d={isRotorcraft(item) ? rotorcraftPath : aircraftPath} transform={`rotate(${bearing} 32 32)`} />}
    </svg>
  );
}

export const FlightRow = memo(function FlightRow({ item, paused }: { item: Observation; paused: boolean }) {
  const time = new Date(item.time ?? NaN).getTime();
  const [held, setHeld] = useState(() => !Number.isFinite(time) || Date.now() - time >= 15000 || time > Date.now() + 5000);
  useEffect(() => {
    if (!paused) return subscribeVisibleTime(now => setHeld(
      !Number.isFinite(time) || now - time >= 15000 || time > now + 5000,
    ));
  }, [time, paused]);
  const reading = flightReadings(item);
  const { altitude, speed, climb, identity, angle, bearingLabel, verticalRate } = reading;
  return <>
    <span className="activity-symbol flights" title={angle ? bearingLabel + " " + angle : "Direction unreported"}>
      <FlightGlyph item={item} />
    </span>
    <div className="activity-text">
      <div className="flight-row-heading">
        <h3>{item.title}</h3>{" "}
        <b>
          {!!climb && <span className={climb > 0 ? "climb" : "descent"}
            title={verticalRate} aria-label={verticalRate} role="img">
            {climb > 0 ? <ArrowUpRight size={16} /> : <ArrowDownRight size={16} />}
          </span>}
          {altitude || "Alt. unknown"}
        </b>
      </div>
      <p>
        <span>{identity || (angle ? bearingLabel + " " + angle : "Aircraft")}</span>{" "}
        {(paused || held) && <><em>Held</em>{" "}</>}
        {speed && <span>{speed}</span>}
      </p>
    </div>
  </>;
});
