import { useEffect, useEffectEvent, useMemo, useState } from "react";
import Trend from "./FlightTrend";
import { ArrowUpRight, ChevronDown } from "lucide-react";
import {
  reportedFlightHistory,
  sourceReportTime,
} from "./flightReportHistory.js";
import type { Observation } from "./types";
import FlightRoutePanel from "./FlightRoutePanel";
import { useFlightRoute } from "./useFlightRoute";
import { flightField } from "./flightReadings.js";
import type { FlightRoute } from "./flightRoutes.js";
import "./immersive-flight-details.css";

const signedNumber = new Intl.NumberFormat(undefined, {
  maximumFractionDigits: 0,
  signDisplay: "exceptZero",
});

function reportedText(value: unknown) {
  return typeof value === "string" && value.trim()
    ? value.trim()
    : "Unreported";
}
function officialFlightUrl(value: unknown) {
  if (typeof value !== "string") return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      (url.hostname === "globe.adsb.fi" || url.hostname === "globe.adsb.lol")
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}

export default function ImmersiveFlightDetails({
  aircraft,
  history,
  paused,
  preview,
  onViewRoute,
  onReturn,
}: {
  aircraft: Observation;
  history: readonly Observation[];
  paused: boolean;
  preview?: FlightRoute;
  onViewRoute: (route: FlightRoute) => void;
  onReturn: () => void;
}) {
  const [open, setOpen] = useState(false);
  const routeLookup = useFlightRoute(open || preview ? aircraft : undefined, paused);
  const leavePreview = useEffectEvent(onReturn);
  useEffect(() => {
    // A preview can outlive the route cache. Retire a withdrawn or changed
    // reference only after a successful lookup for the same selection.
    if (preview && (routeLookup.status === "unmatched" ||
      (routeLookup.status === "matched" && routeLookup.route !== preview))) leavePreview();
  }, [preview, routeLookup.status, routeLookup.route]);
  const sourceTime = sourceReportTime(aircraft.time);
  const sourceUrl = officialFlightUrl(aircraft.url);
  const verticalRate = aircraft.details?.verticalRate;
  const verticalRateSource = aircraft.details?.verticalRateSource;
  const reportedRate =
    typeof verticalRate === "number" &&
    Number.isFinite(verticalRate) &&
    (verticalRateSource === "barometric" || verticalRateSource === "geometric")
      ? `${signedNumber.format(verticalRate)} ft/min · ${verticalRateSource}`
      : "Unreported";
  const samples = useMemo(
    () => (open ? reportedFlightHistory(aircraft, history) : []),
    [aircraft, history, open],
  );
  const reportDate =
    sourceTime === null ? undefined : new Date(sourceTime).toISOString();

  if (preview) return <FlightRoutePanel lookup={{ ...routeLookup, route: preview }} viewing onView={onReturn} />;
  return (
    <details
      className="cinema-flight-details"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        Reports &amp; aircraft info <ChevronDown size={16} aria-hidden="true" />
      </summary>
      {open && (
        <div
          className="cinema-flight-history-body"
          tabIndex={0}
          role="region"
          aria-label="Aircraft information and report charts"
        >
          <FlightRoutePanel lookup={routeLookup} expanded onView={() => {
            if (routeLookup.route) {
              setOpen(false);
              onViewRoute(routeLookup.route);
            }
          }} />
          <dl className="cinema-flight-identity">
            <div>
              <dt>Callsign</dt>
              <dd>{reportedText(aircraft.details?.callsign)}</dd>
            </div>
            <div>
              <dt>ICAO address</dt>
              <dd>{reportedText(aircraft.details?.hex)}</dd>
            </div>
            <div>
              <dt>Registration</dt>
              <dd>{reportedText(aircraft.details?.registration)}</dd>
            </div>
            <div>
              <dt>Aircraft type</dt>
              <dd>{reportedText(aircraft.details?.aircraftType)}</dd>
            </div>
            <div>
              <dt>Altitude source</dt>
              <dd>{reportedText(aircraft.details?.altitudeSource)}</dd>
            </div>
            <div>
              <dt>Ground track</dt>
              <dd>{typeof aircraft.details?.track === "number" && Number.isFinite(aircraft.details.track)
                ? `${Math.round(aircraft.details.track) % 360}°` : "Unreported"}</dd>
            </div>
            <div>
              <dt>Vertical rate</dt>
              <dd>{reportedRate}</dd>
            </div>
            {["roll", "indicatedAirspeed", "trueAirspeed", "mach"].map(key => {
              const value = aircraft.details?.[key];
              if (typeof value !== "number" || !Number.isFinite(value)) return null;
              const field = flightField(key, value);
              return <div key={key}><dt>{field.label}</dt><dd>{field.value}</dd></div>;
            })}
            <div>
              <dt>Squawk</dt>
              <dd>{reportedText(aircraft.details?.squawk)}</dd>
            </div>
          </dl>
          <div className="cinema-flight-attribution">
            <span>
              Last position{" "}
              {reportDate ? (
                <time dateTime={reportDate}>
                  {reportDate.slice(0, 19).replace("T", " ")} UTC
                </time>
              ) : (
                "unreported"
              )}
            </span>
            {sourceUrl ? (
              <a href={sourceUrl} target="_blank" rel="noreferrer">
                {aircraft.source} <ArrowUpRight size={13} aria-hidden="true" />
              </a>
            ) : (
              <span>{aircraft.source}</span>
            )}
          </div>
          {samples.length >= 2 ? (
            <>
              <Trend samples={samples} field="altitude" />
              <Trend samples={samples} field="speed" />
            </>
          ) : (
            <p className="cinema-history-empty">
              Charts appear after two reports for this flight.
            </p>
          )}
        </div>
      )}
    </details>
  );
}
