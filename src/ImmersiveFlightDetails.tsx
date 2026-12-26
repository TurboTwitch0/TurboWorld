import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, ChevronDown } from "lucide-react";
import {
  reportedFlightHistory,
  sourceReportTime,
  trendSegments,
} from "./flightReportHistory.js";
import type { Observation } from "./types";
import FlightRoutePanel from "./FlightRoutePanel";
import { useFlightRoute } from "./useFlightRoute";
import type { FlightRoute } from "./flightRoutes.js";
import "./immersive-flight-details.css";

const graphWidth = 512;
const graphHeight = 84;
const utcClock = new Intl.DateTimeFormat(undefined, {
  timeZone: "UTC",
  hourCycle: "h23",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});
const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });
const signedNumber = new Intl.NumberFormat(undefined, {
  maximumFractionDigits: 0,
  signDisplay: "exceptZero",
});
type Samples = ReturnType<typeof reportedFlightHistory>;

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

function Trend({
  samples,
  field,
}: {
  samples: Samples;
  field: "altitude" | "speed";
}) {
  const { label, unit, color } =
    field === "altitude"
      ? { label: "Reported altitude", unit: "ft", color: "#80ebc5" }
      : { label: "Ground speed", unit: "kt", color: "#ffce8a" };
  const canvas = useRef<HTMLCanvasElement>(null);
  const segments = useMemo(
    () => trendSegments(samples, field),
    [samples, field],
  );
  const points = useMemo(() => segments.flat(), [segments]);
  const values = points.map(({ value }) => value);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const first = points.at(0);
  const last = points.at(-1);
  const sampleStart = samples.at(0)?.time;
  const sampleEnd = samples.at(-1)?.time;
  const formatValue = (value: number) => `${number.format(value)} ${unit}`;
  useEffect(() => {
    const context = canvas.current?.getContext("2d");
    if (
      !context ||
      sampleStart === undefined ||
      sampleEnd === undefined ||
      !first ||
      !last
    )
      return;
    context.clearRect(0, 0, graphWidth, graphHeight);
    const pad = 6;
    const x = (time: number) =>
      pad +
      ((time - sampleStart) / Math.max(1, sampleEnd - sampleStart)) *
        (graphWidth - pad * 2);
    const y = (value: number) =>
      max === min
        ? graphHeight / 2
        : graphHeight -
          pad -
          ((value - min) / (max - min)) * (graphHeight - pad * 2);
    context.beginPath();
    context.moveTo(pad, graphHeight / 2);
    context.lineTo(graphWidth - pad, graphHeight / 2);
    context.lineWidth = 1;
    context.strokeStyle = "#365366";
    context.stroke();
    context.lineWidth = 3;
    context.lineJoin = "round";
    context.strokeStyle = color;
    context.fillStyle = color;
    for (const segment of segments) {
      context.beginPath();
      segment.forEach(({ time, value }, index) => {
        if (index === 0) context.moveTo(x(time), y(value));
        else context.lineTo(x(time), y(value));
      });
      context.stroke();
      for (const { time, value } of segment) {
        context.beginPath();
        context.arc(x(time), y(value), 2.75, 0, Math.PI * 2);
        context.fill();
      }
    }
  }, [color, first, last, min, max, sampleStart, sampleEnd, segments]);

  if (!first || !last || points.length < 2) {
    return (
      <p className="cinema-history-empty">
        {label} history needs two source reports.
      </p>
    );
  }
  return (
    <figure className="cinema-report-chart">
      <figcaption>
        <strong>{label}</strong>
        <span>{formatValue(last.value)}</span>
      </figcaption>
      <canvas
        ref={canvas}
        width={graphWidth}
        height={graphHeight}
        role="img"
        aria-label={`${label}, ${points.length} reports. First ${formatValue(first.value)} at ${utcClock.format(first.time)} UTC. Latest ${formatValue(last.value)} at ${utcClock.format(last.time)} UTC. Range ${formatValue(min)} to ${formatValue(max)}. ${segments.length > 1 ? "The chart has gaps between reports." : ""}`}
      />
      <div className="cinema-report-chart-axis" aria-hidden="true">
        <span>{utcClock.format(sampleStart)}</span>
        <span>UTC</span>
        <span>{utcClock.format(sampleEnd)}</span>
      </div>
    </figure>
  );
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
  const routeLookup = useFlightRoute(open ? aircraft : undefined, paused);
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
