import { useState } from "react";
import { Activity, Wind, RefreshCw } from "lucide-react";
import type { Report } from "./useReport";
import "./environment-panels.css";

type AirHour = { time: string; us_aqi: number | null; european_aqi: number | null };
type KpHour = { time: string; kp: number; scale: string | null; type: string; stations?: number };
type Sample = { time: string; value: number | null; note?: string };

function stamp(time: string, zone = "UTC") {
  const date = new Date(time);
  if (!Number.isFinite(date.getTime())) return "Time unavailable";
  try {
    return date.toLocaleString(undefined, {
      timeZone: zone, month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    });
  } catch {
    return date.toISOString().slice(0, 16).replace("T", " ") + " UTC";
  }
}

function Trend({ label, samples, zone = "UTC", max }: {
  label: string; samples: Sample[]; zone?: string; max?: number;
}) {
  const [hover, setHover] = useState(0);
  const values = samples.filter(s => Number.isFinite(s.value));
  if (!values.length) return <p>Forecast unavailable</p>;
  const ceiling = max ?? Math.max(1, ...values.map(s => s.value!));
  const index = Math.min(hover, samples.length - 1);
  const sample = samples[index];
  const description = (s: Sample) => [stamp(s.time, zone), s.value ?? "—", s.note].filter(v => v !== undefined).join(" · ");
  return (
    <div className="env-trend">
      <div className="env-trend-title"><span>{label}</span><span>{zone === "UTC" ? "UTC" : "Local time"}</span></div>
      <div className="env-plot">
        <div className="env-bars" aria-hidden="true">
          {samples.map((s, i) => (
            <i key={s.time} className={i === index ? "current" : ""}
              style={{ height: s.value === null ? 0 : `${Math.max(4, s.value / ceiling * 100)}%` }} />
          ))}
        </div>
        <input type="range" min={0} max={samples.length - 1} value={index}
          aria-label={label} aria-valuetext={description(sample)}
          onChange={event => setHover(event.target.valueAsNumber)}
          onPointerMove={event => {
            if (event.pointerType !== "mouse") return;
            const box = event.currentTarget.getBoundingClientRect();
            setHover(Math.min(samples.length - 1, Math.max(0,
              Math.floor((event.clientX - box.left) / box.width * samples.length))));
          }} />
      </div>
      <output>{description(sample)}</output>
    </div>
  );
}

function ReportHeader({ report, air }: { report: Report; air?: boolean }) {
  const Icon = air ? Wind : Activity;
  const name = air ? "Air quality" : "Space weather";
  return (
    <>
      <div className="env-heading">
        <Icon size={17} aria-hidden="true" />
        <h3>{name}</h3>
        <button type="button" onClick={report.refresh} disabled={report.loading || !!report.retryAt}
          aria-label={`Refresh ${name.toLowerCase()}`}><RefreshCw size={15} /></button>
      </div>
      {report.loading && <p role="status">{report.data ? "Refreshing…" : `Loading ${name.toLowerCase()}…`}</p>}
      {report.error && <p role="status" className="env-warning">
        {report.data ? "Last known data. " : ""}{report.error}
      </p>}
    </>
  );
}

const metrics = [
  ["pm2_5", "PM2.5"], ["pm10", "PM10"], ["ozone", "O₃"], ["nitrogen_dioxide", "NO₂"],
  ["sulphur_dioxide", "SO₂"], ["carbon_monoxide", "CO"], ["uv_index", "UV index"],
];

export function AirQualityPanel({ report, place }: { report: Report; place?: string }) {
  const [european, setEuropean] = useState(false);
  const item = report.data?.items[0];
  const d = item?.details;
  const hours: AirHour[] = Array.isArray(d?.hourlyForecast) ? d.hourlyForecast : [];
  const zone = String(d?.timezone || "UTC");
  const key = european ? "european_aqi" : "us_aqi";
  return (
    <section className="env-panel env-air" aria-label="Modelled air quality">
      <ReportHeader report={report} air />
      {place && <p>{place}</p>}
      {d && item && (
        <>
          <div className="env-indices">
            {[false, true].map(eu => {
              const value = d[eu ? "european_aqi" : "us_aqi"];
              const category = d[eu ? "europeanCategory" : "usCategory"];
              return <button type="button" key={String(eu)} aria-pressed={eu === european} onClick={() => setEuropean(eu)}>
                <span>{eu ? "European AQI" : "US AQI"}</span>
                <strong>{Number.isFinite(value) ? String(value) : "—"}</strong>
                <span>{String(category || "Unavailable")}</span>
              </button>;
            })}
          </div>
          {d.partial === true && <p className="env-warning">Some model values or forecast hours are missing.</p>}
          <Trend label={`${european ? "European" : "US"} AQI forecast`} samples={hours.map(h => ({
            time: h.time, value: h[key],
          }))} zone={zone} />
          <details>
            <summary>Pollutants &amp; UV index</summary>
            <dl className="env-metrics">
              {metrics.map(([field, label]) => (
                <div key={field}>
                  <dt>{label}</dt>
                  <dd>{Number.isFinite(d[field]) ? String(d[field]) + (field === "uv_index" ? "" : " µg/m³") : "—"}</dd>
                </div>
              ))}
            </dl>
          </details>
          <p>
            <a href="https://open-meteo.com/en/docs/air-quality-api" target="_blank" rel="noreferrer">Open-Meteo · CAMS</a>
            {" "}model · {stamp(String(item.time), zone)} {zone === "UTC" ? "UTC" : "local"}
          </p>
        </>
      )}
    </section>
  );
}

function kpLabel(point: KpHour) {
  return `Kp ${point.kp} · ${point.scale || "Below storm level"}`;
}

export function SpaceWeatherPanel({ report }: { report: Report }) {
  const d = report.data?.items[0]?.details;
  const current = d?.current as KpHour | null;
  const estimate = d?.estimate as KpHour | null;
  const peak = d?.peak as KpHour | null;
  const forecast: KpHour[] = Array.isArray(d?.forecast) ? d.forecast : [];
  return (
    <section className="env-panel env-space" aria-label="Planetary geomagnetic activity">
      <ReportHeader report={report} />
      {d && (
        <>
          {current ? <div className="env-current">
            <strong>{kpLabel(current)}</strong>
            <span>Observed · {stamp(current.time)} UTC{current.stations ? ` · ${current.stations} stations` : ""}</span>
          </div> : <p>Observed Kp unavailable</p>}
          {estimate && <p>Estimated · {kpLabel(estimate)} · {stamp(estimate.time)} UTC</p>}
          {d.observationAvailable === false && <p className="env-warning">Only the SWPC outlook is available.</p>}
          {peak && <p>Upcoming peak · <b>{kpLabel(peak)}</b> · {stamp(peak.time)} UTC</p>}
          <Trend label="3-hour Kp forecast" samples={forecast.map(h => ({
            time: h.time, value: h.kp, note: h.scale || undefined,
          }))} max={9} />
          <p><a href="https://www.swpc.noaa.gov/products/planetary-k-index" target="_blank" rel="noreferrer">NOAA SWPC</a>
            {" "}· Planetary Kp index, 0–9</p>
        </>
      )}
    </section>
  );
}
