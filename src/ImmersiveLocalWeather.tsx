import { useEffect, useState } from "react";
import { CloudSun, LocateFixed, RefreshCw } from "lucide-react";
import type { FlightArea } from "./LiveFlightPanel";
import type { Observation } from "./types";
import { requestFeed } from "./feedRequest.js";

const weekday = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  timeZone: "UTC",
});
const unitKey = "turboworld.weatherFahrenheit";
function weatherNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}
function degrees(value: unknown, fahrenheit: boolean) {
  if (!weatherNumber(value)) return "—";
  return `${Math.round(fahrenheit ? value * 1.8 + 32 : value)}°${fahrenheit ? "F" : "C"}`;
}

export default function ImmersiveLocalWeather({
  area,
  getCenter,
}: {
  area: FlightArea;
  getCenter: () => FlightArea | undefined;
}) {
  const [target, setTarget] = useState(area);
  const [weather, setWeather] = useState<{
    target: FlightArea;
    item: Observation;
  }>();
  const result =
    weather?.target.lat === target.lat && weather?.target.lon === target.lon
      ? weather.item
      : undefined;
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [fahrenheit, setFahrenheit] = useState(() => {
    try {
      return localStorage.getItem(unitKey) === "true";
    } catch {
      return false;
    }
  });
  const [centerError, setCenterError] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setBusy(true);
    setError("");
    const search = new URLSearchParams({
      kind: "weather",
      lat: String(target.lat),
      lon: String(target.lon),
    });
    requestFeed(`/api/feed?${search}`, { signal: controller.signal })
      .then(({ result }) => {
        if (controller.signal.aborted) return;
        if (result.status === "unavailable" || !result.items[0]) {
          setError(result.error || "Local weather is unavailable.");
          return;
        }
        setWeather({ target, item: result.items[0] });
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setError("Local weather could not connect.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false);
      });
    return () => controller.abort();
  }, [target, attempt]);

  const detail = result?.details;
  const daily = detail?.daily as
    | {
        time?: string[];
        temperature_2m_max?: number[];
        temperature_2m_min?: number[];
        precipitation_probability_max?: number[];
      }
    | undefined;
  const observedAt = result?.time ? new Date(result.time) : undefined;
  const wind = detail?.wind_speed_10m;
  const days = Array.isArray(daily?.time)
    ? daily.time.slice(0, 3).flatMap((date, index) => {
        const parsed = new Date(`${date}T12:00:00Z`);
        return Number.isFinite(parsed.getTime())
          ? [{ date, parsed, index }]
          : [];
      })
    : [];
  return (
    <div className="cinema-local-weather">
      <div className="cinema-weather-summary">
        <CloudSun size={20} aria-hidden="true" />
        <div>
          <strong>{target.name || "Flight scan area"}</strong>
          <small>
            {target.name === "Map center"
              ? `${target.lat.toFixed(2)}°, ${target.lon.toFixed(2)}°`
              : "Local conditions"}
          </small>
        </div>
        <button
          type="button"
          aria-label="Check weather at map center"
          title="Check weather at map center"
          onClick={() => {
            const center = getCenter();
            setCenterError(!center);
            if (center)
              setTarget({
                lat: Number(center.lat.toFixed(3)),
                lon: Number(center.lon.toFixed(3)),
                name: "Map center",
              });
          }}
        >
          <LocateFixed size={17} />
        </button>
        <button
          type="button"
          aria-label="Refresh local weather"
          title="Refresh local weather"
          disabled={busy}
          onClick={() => setAttempt((number) => number + 1)}
        >
          <RefreshCw size={16} />
        </button>
      </div>
      {centerError && (
        <p className="cinema-muted" role="status">
          Point the globe toward land or water to check weather there.
        </p>
      )}
      {busy && (
        <p className="cinema-muted" role="status">
          Loading local weather…
        </p>
      )}
      {error && (
        <p className="cinema-notice" role="status">
          {error}
          {result ? " Showing the last received forecast." : ""}
        </p>
      )}
      {result && (
        <>
          <div className="cinema-weather-now">
            <strong>{degrees(detail?.temperature_2m, fahrenheit)}</strong>
            <span>
              {result.title}
              <small>
                Feels like {degrees(detail?.apparent_temperature, fahrenheit)}
              </small>
              {weatherNumber(wind) && (
                <small>
                  Wind {Math.round(fahrenheit ? wind * 0.621371 : wind)}{" "}
                  {fahrenheit ? "mph" : "km/h"}
                </small>
              )}
            </span>
            <button
              type="button"
              aria-label={fahrenheit ? "Show Celsius" : "Show Fahrenheit"}
              onClick={() => {
                setFahrenheit(!fahrenheit);
                try {
                  localStorage.setItem(unitKey, String(!fahrenheit));
                } catch {
                  /* Keep the current session choice. */
                }
              }}
            >
              {fahrenheit ? "°C" : "°F"}
            </button>
          </div>
          {days.length > 0 && (
            <div
              className="cinema-weather-forecast"
              aria-label="Three day forecast"
            >
              {days.map(({ date, parsed, index }) => {
                const probability =
                  daily?.precipitation_probability_max?.[index];
                return (
                  <div key={date}>
                    <small>
                      {index === 0 ? "Today" : weekday.format(parsed)}
                    </small>
                    <b>
                      {degrees(daily?.temperature_2m_max?.[index], fahrenheit)}
                    </b>
                    <small>
                      {degrees(daily?.temperature_2m_min?.[index], fahrenheit)}
                    </small>
                    {weatherNumber(probability) &&
                      probability >= 0 &&
                      probability <= 100 && (
                        <small>{Math.round(probability)}% precip.</small>
                      )}
                  </div>
                );
              })}
            </div>
          )}
          <div className="cinema-weather-credit">
            <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">
              Open-Meteo ↗
            </a>
            {observedAt && Number.isFinite(observedAt.getTime()) && (
              <time dateTime={observedAt.toISOString()}>
                {observedAt.toISOString().slice(11, 16)} UTC
              </time>
            )}
          </div>
        </>
      )}
    </div>
  );
}
