import { useEffect, useMemo, useRef } from "react";
import { trendSegments, type reportedFlightHistory } from "./flightReportHistory.js";
import "./flight-trend.css";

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
type Samples = ReturnType<typeof reportedFlightHistory>;

export default function Trend({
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
