import { useWeatherUnits, degrees, percentage, speed, WeatherGlyph } from "./WeatherView";
import { useState } from "react";
import { ChevronDown, LocateFixed, RefreshCw } from "lucide-react";
import type { FlightArea } from "./LiveFlightPanel";
import { useReport, localReportUrl } from "./useReport";
import { AirQualityPanel } from "./EnvironmentPanels";

const weekday = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  timeZone: "UTC",
});
type ForecastHour = {
  time: string;
  temperature?: number | null;
  precipitationProbability?: number | null;
  conditions?: string;
};
export default function ImmersiveLocalWeather({
  area,
  paused,
  getCenter,
}: {
  area: FlightArea;
  paused: boolean;
  getCenter: () => FlightArea | undefined;
}) {
  const [target, setTarget] = useState(area);
  const weather = useReport(localReportUrl("weather", target), { paused });
  const air = useReport(localReportUrl("airQuality", target), { paused });
  const { error, loading: busy } = weather;
  const result = weather.data?.items[0];
  const { fahrenheit, toggle } = useWeatherUnits();
  const [centerError, setCenterError] = useState(false);

  const detail = result?.details;
  const daily = detail?.daily as
    | {
        time?: string[];
        weather_code?: number[];
        temperature_2m_max?: number[];
        temperature_2m_min?: number[];
        precipitation_probability_max?: number[];
      }
    | undefined;
  const modelAt = result?.time ? new Date(result.time) : undefined;
  const timezone =
    typeof detail?.timezone === "string" ? detail.timezone : undefined;
  const localModelTime =
    typeof detail?.time === "string"
      ? detail.time.match(/^\d{4}-\d{2}-\d{2}T(\d{2}:\d{2})$/)?.[1]
      : undefined;
  const wind = speed(detail?.wind_speed_10m, fahrenheit);
  const gusts = speed(detail?.wind_gusts_10m, fahrenheit);
  const humidity = percentage(detail?.relative_humidity_2m);
  const hours: ForecastHour[] = Array.isArray(detail?.hourlyForecast)
    ? detail.hourlyForecast
        .slice(0, 6)
        .filter((hour) => hour && typeof hour.time === "string")
    : [];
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
        <WeatherGlyph code={detail?.weather_code} isDay={detail?.is_day} size={20} />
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
          disabled={busy || !!weather.retryAt}
          onClick={weather.refresh}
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
          {result ? "Refreshing local weather…" : "Loading local weather…"}
        </p>
      )}
      {weather.data?.partial && !error && (
        <p className="cinema-notice" role="status">Some forecast periods are missing.</p>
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
              {humidity && <small>Humidity {humidity}</small>}
            </span>
            <button
              type="button"
              aria-description={fahrenheit ? "Show Celsius" : "Show Fahrenheit"}
              onClick={toggle}
            >
              {fahrenheit ? "°C" : "°F"}
            </button>
          </div>
          {(wind || gusts) && (
            <p className="cinema-weather-wind">
              {wind && <span>Wind {wind}</span>}
              {gusts && <span>Gusts {gusts}</span>}
            </p>
          )}
          {days.length > 0 && (
            <div
              className="cinema-weather-forecast"
              aria-label="Three day forecast"
            >
              {days.map(({ date, parsed, index }) => {
                const probability = percentage(
                  daily?.precipitation_probability_max?.[index],
                );
                return (
                  <div key={date}>
                    <small>
                      {index === 0 && !error ? "Today" : weekday.format(parsed)}
                    </small>
                    <WeatherGlyph code={daily?.weather_code?.[index]} size={18} />
                    <b>
                      {degrees(daily?.temperature_2m_max?.[index], fahrenheit)}
                    </b>
                    <small>
                      {degrees(daily?.temperature_2m_min?.[index], fahrenheit)}
                    </small>
                    {probability && <small>{probability} precip.</small>}
                  </div>
                );
              })}
            </div>
          )}
          {hours.length > 0 && (
            <details className="cinema-weather-hours">
              <summary>
                Hourly forecast <ChevronDown size={16} aria-hidden="true" />
              </summary>
              <div
                className="cinema-weather-forecast"
                role="group"
                aria-label="Upcoming local hours"
              >
                {hours.map((hour) => {
                  const label = hour.time.slice(11, 16);
                  const forecastDay = new Date(
                    `${hour.time.slice(0, 10)}T12:00:00Z`,
                  );
                  const probability = percentage(hour.precipitationProbability);
                  return (
                    <div key={hour.time}>
                      <small>
                        {Number.isFinite(forecastDay.getTime()) &&
                          `${weekday.format(forecastDay)} `}
                        {label}
                      </small>
                      <b>{degrees(hour.temperature, fahrenheit)}</b>
                      {hour.conditions && <small>{hour.conditions}</small>}
                      {probability && <small>{probability} precip.</small>}
                    </div>
                  );
                })}
              </div>
            </details>
          )}
          <div className="cinema-weather-credit">
            <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">
              Open-Meteo ↗
            </a>
            {modelAt && Number.isFinite(modelAt.getTime()) && (
              <time dateTime={modelAt.toISOString()} title={timezone}>
                Model ·{" "}
                {localModelTime
                  ? `${localModelTime} local`
                  : `${modelAt.toISOString().slice(11, 16)} UTC`}
              </time>
            )}
          </div>
        </>
      )}
      <AirQualityPanel report={air} />
    </div>
  );
}
