import { useWeatherUnits, degrees, percentage, speed, WeatherGlyph } from "./WeatherView";
import { useDetailFocus } from "./useDetailFocus";
import { useVisibleTime } from "./useVisibleTime";
import { lazy, Suspense, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  Activity,
  ArrowUpRight,
  Bookmark,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  Globe2,
  MapPin,
  Plane,
  RefreshCw,
  Target,
  X,
} from "lucide-react";
import type { Observation } from "./types";
import { haversineKm } from "./workspace.js";
import { useReport, type Report } from "./useReport";
import { AirQualityPanel } from "./EnvironmentPanels";
import "./detail-card.css";
const CameraPlayer = lazy(() => import("./CameraPlayer"));
type Props = {
  item: Observation;
  notice?: string;
  canFollow?: boolean;
  air: Report;
  weather: Report;
  paused?: boolean;
  compact: boolean;
  onResizeSheet: () => void;
  items: Observation[];
  watched: boolean;
  following: boolean;
  onWatch: () => void;
  onFollow: () => void;
  onClose: () => void;
  onSelect: (o: Observation) => void;
  onFence: () => void;
  onWall: () => void;
  onScanFlights?: () => void;
  onOpen3D?: () => void;
  cameraNavigation?: ReactNode;
  cameraRecording?: boolean;
  onCameraRecordingChange?: (recording: boolean) => void;
};
type CountryProfile = {
  country: { capital: string; region: string; incomeLevel: string };
  indicators: { id: string; value: number; unit: string; label: string; url: string; year: number }[];
  warnings?: string[];
};
function url(value: unknown) {
  try {
    const u = new URL(String(value));
    return ["https:", "http:"].includes(u.protocol) &&
      !u.username &&
      !u.password
      ? u.href
      : undefined;
  } catch {
    return undefined;
  }
}
function age(value?: string | number) {
  if (value == null) return "Reference data";
  const ms = Date.now() - new Date(value).getTime();
  if (!Number.isFinite(ms) || ms < -5000) return "Time unconfirmed";
  return ms < 60000
    ? "Under 1 min ago"
    : ms < 3600000
      ? `${Math.floor(ms / 60000)} min ago`
      : ms < 86400000
        ? `${Math.floor(ms / 3600000)} hours ago`
        : new Date(value).toLocaleDateString();
}
function human(value: number, unit = "") {
  if (unit === "USD")
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      notation: Math.abs(value) > 1e6 ? "compact" : "standard",
      maximumFractionDigits: Math.abs(value) > 1e6 ? 1 : 0,
    }).format(value);
  return (
    new Intl.NumberFormat("en-US", {
      notation: Math.abs(value) > 1e6 ? "compact" : "standard",
      maximumFractionDigits: 1,
    }).format(value) + (unit ? ` ${unit}` : "")
  );
}
function reportAge(seconds: number) {
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600)
    return `${Math.floor(seconds / 60)}m ${seconds % 60}s ago`;
  if (seconds < 86400)
    return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
}
export default function DetailCard(p: Props) {
  const { item: o } = p;
  const closeButton = useDetailFocus(o.id);
  const d = o.details || {};
  const modeledIss = o.kind === "iss" && d.modelBased === true;
  const elementsEpoch = modeledIss && typeof d.elementsEpoch === "string"
    ? Date.parse(d.elementsEpoch)
    : NaN;
  const [tab, setTab] = useState("overview");
  const { data: country, loading: fetching, error, retryAt: countryRetryAt, refresh: retryCountry } = useReport<CountryProfile>(
    o.kind === "countries" && d.codeType !== "natural-earth"
      ? `/api/country?code=${encodeURIComponent(String(d.iso3 || ""))}` : undefined,
    { paused: p.paused, interval: 3_600_000 },
  );
  const { fahrenheit, toggle } = useWeatherUnits();
  const local = ["weather", "places", "airports"].includes(o.kind);
  const forecast = p.weather.data?.items[0];
  const conditions = forecast?.details;
  const now = useVisibleTime(["flights", "ships", "iss"].includes(o.kind));
  const wind = speed(conditions?.wind_speed_10m, fahrenheit);
  const humidity = percentage(conditions?.relative_humidity_2m);
  const weatherSummary = [
    o.kind !== "weather" && degrees(conditions?.temperature_2m, fahrenheit),
    Number.isFinite(conditions?.apparent_temperature) && `Feels like ${degrees(conditions?.apparent_temperature, fahrenheit)}`,
    wind && `Wind ${wind}`,
    humidity && `Humidity ${humidity}`,
  ].filter(Boolean).join(" · ");
  const nearby = useMemo(
    () =>
      p.items
        .filter(
          (i) =>
            i.id !== o.id &&
            !["countries", "conflict", "cables"].includes(i.kind) &&
            Number.isFinite(i.lat) &&
            Number.isFinite(i.lon),
        )
        .map((i) => ({ item: i, km: haversineKm(o.lat, o.lon, i.lat, i.lon) }))
        .filter((i) => i.km <= 500)
        .sort((a, b) => a.km - b.km)
        .slice(0, 12),
    [o.id, o.lat, o.lon, p.items],
  );
  const category =
    o.kind === "flights"
      ? "AIRCRAFT"
      : o.kind === "ships" ? "AIS VESSEL"
      : o.kind === "conflict" ? "ANNUAL STATISTICS"
      : o.kind === "cables" ? "CABLE CORRIDORS"
      : o.kind === "countries"
        ? "COUNTRY PROFILE"
        : o.kind === "cameras"
          ? "CAMERA FEED"
          : o.kind === "weather"
            ? "LOCAL WEATHER"
            : o.kind.replaceAll("_", " ").toUpperCase();
  const indicators = country?.indicators || [];
  const pop = indicators.find((i) => i.id === "SP.POP.TOTL");
  const gdp = indicators.find((i) => i.id === "NY.GDP.MKTP.CD");
  const isCamera = o.kind === "cameras" || o.kind === "broadcasts";
  const [fold, setFold] = useState(false);
  const canFold = p.compact && !isCamera;
  const folded = canFold && fold;
  const drag = useRef<{x:number; y:number} | undefined>(undefined);
  function toggleSheet() {
    setFold(!folded);
    p.onResizeSheet();
  }
  const daily = conditions?.daily as {
    time?: string[]; temperature_2m_max?: number[]; temperature_2m_min?: number[];
    precipitation_probability_max?: number[]; weather_code?: number[];
  } | undefined;
  const reportTime = o.time == null ? NaN : new Date(o.time).getTime();
  const hasReportTime = Number.isFinite(reportTime);
  const clockAhead = hasReportTime && reportTime > now + 5000;
  const reportSeconds = Math.max(0, Math.floor((now - reportTime) / 1000));
  const reportState =
    !hasReportTime || clockAhead
      ? "unknown"
      : now - reportTime > 60000
        ? "stale"
        : now - reportTime > 15000
          ? "held"
          : "recent";
  const finite = (value: unknown): value is number =>
    typeof value === "number" && Number.isFinite(value);
  return (
    <article
      className={`observation-card rich-card ${isCamera ? "camera-detail" : ""} ${o.kind === "flights" ? "flight-detail" : ""}`}
      data-folded={folded || undefined}
      aria-label={`${o.title} details`}
    >
      <div className="card-image-line" />
      <header className="rich-card-header"
        data-foldable={canFold || undefined}
        onTouchStart={event => {
          const point = event.touches[0];
          drag.current = canFold && event.touches.length === 1 &&
            !(event.target as HTMLElement).closest("button")
            ? {x:point.clientX,y:point.clientY} : undefined;
        }}
        onTouchCancel={() => { drag.current = undefined; }}
        onTouchEnd={event => {
          const origin = drag.current;
          drag.current = undefined;
          if (!origin || event.touches.length || !event.changedTouches.length) return;
          const point = event.changedTouches[0];
          const distance = (point.clientY - origin.y) * (folded ? -1 : 1);
          if (distance > 28 && distance > 1.5 * Math.abs(point.clientX-origin.x)) toggleSheet();
        }}>
        {folded ? (
          <h2>{p.following && <Target aria-label="Following" size={15} />} {o.title}</h2>
        ) : isCamera ? <h2>{o.title}</h2> : o.kind === "flights" ? (
          <span><Plane size={13} /> {category}</span>
        ) : (
          <hgroup>
            <p>{o.kind === "countries" ? <Globe2 size={13} /> : <Activity size={13} />} {category}</p>
            <h2>{o.title}</h2>
          </hgroup>
        )}
        <div>
          {canFold && (
            <button type="button" className="icon-button" onClick={toggleSheet}
              aria-label={folded ? "Expand observation" : "Collapse observation"} aria-expanded={!folded}>
              {folded ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
            </button>
          )}
          {!folded && <>
          {p.onOpen3D && !isCamera && (
            <button
              className="icon-button"
              type="button"
              aria-label="Open in 3D globe"
              title="Open in 3D globe"
              onClick={p.onOpen3D}
            >
              <Globe2 size={16} />
            </button>
          )}
          <button
            className={`icon-button ${p.watched ? "saved" : ""}`}
            aria-label={
              p.watched ? "Remove from watchlist" : "Save to watchlist"
            }
            onClick={p.onWatch}
          >
            <Bookmark size={16} fill={p.watched ? "currentColor" : "none"} />
          </button>
          </>}
          <button
            className="icon-button"
            ref={closeButton}
            aria-label="Close observation"
            disabled={p.cameraRecording}
            onClick={p.onClose}
          >
            <X size={16} />
          </button>
        </div>
      </header>
      {!folded && <>
      {o.kind === "flights" ? (
        <div className="flight-title-row">
          <h2>{o.title}</h2>
          <button
            className={`follow-aircraft ${p.following ? "following" : ""}`}
            onClick={p.onFollow}
            disabled={!p.following && p.canFollow === false}
            aria-pressed={p.following}
            aria-label={
              p.following
                ? "Stop following aircraft"
                : "Follow aircraft on the map"
            }
          >
            <Target size={17} />
            {p.following ? "Unfollow" : "Follow"}
          </button>
        </div>
      ) : null}
      {p.notice && <p className="env-warning" role="status">{p.notice}</p>}
      {isCamera ? (
        <>
          <Suspense
            fallback={
              <div className="player-loading">
                <span className="spinner" />
                Opening camera player…
              </div>
            }
          >
            <CameraPlayer
              key={o.id}
              camera={o}
              onRecordingChange={p.onCameraRecordingChange}
            />
          </Suspense>
          {p.cameraNavigation}
          <div className="camera-detail-actions">
            {p.onOpen3D && (
              <button type="button" onClick={p.onOpen3D} aria-label="Open in 3D globe">
                <Globe2 size={16} /> 3D globe
              </button>
            )}
            <button onClick={p.onWall}>
              <PlusSign />
              Add to camera wall
            </button>
            {url(o.url) && (
              <a href={url(o.url)} target="_blank" rel="noreferrer">
                Operator
                <ExternalLink size={12} />
              </a>
            )}
          </div>
        </>
      ) : o.kind === "flights" ? (
        <>
          <div className="flight-identity">
            <Plane size={18} />
            <span>{String(d.registration || "Registration not supplied")}</span>
            <span>{String(d.aircraftType || "Type not supplied")}</span>
          </div>
          {d.emergency || d.military ? (
            <p className="flight-alert">
              {d.emergency
                ? `Emergency reported: ${String(d.emergency)}`
                : "Military aircraft"}
            </p>
          ) : null}
          <dl
            className="flight-metrics"
            aria-label="Reported aircraft telemetry"
          >
            <div>
              <dt>Altitude</dt>
              <dd>
                {d.altitude === "ground" ? (
                  "On ground"
                ) : finite(d.altitude) ? (
                  <>
                    {Math.round(d.altitude).toLocaleString()} <span>ft</span>
                  </>
                ) : (
                  <span className="flight-missing">Not reported</span>
                )}
              </dd>
            </div>
            <div>
              <dt>Ground speed</dt>
              <dd>
                {finite(d.speed) ? (
                  <>
                    {Math.round(d.speed)} <span>kt</span>
                  </>
                ) : (
                  <span className="flight-missing">Not reported</span>
                )}
              </dd>
            </div>
            <div>
              <dt>{d.headingSource === "track" ? "Ground track" : "Heading"}</dt>
              <dd>
                {finite(d.heading) ? (
                  `${Math.round(d.heading) % 360}°`
                ) : (
                  <span className="flight-missing">Not reported</span>
                )}
              </dd>
            </div>
          </dl>
          <div className={`flight-report-health ${reportState}`}>
            <div>
              <span className="flight-report-dot" aria-hidden="true" />
              <strong>
                {!hasReportTime
                  ? "Report time not supplied"
                  : clockAhead
                    ? "Source clock is ahead"
                    : `${reportState === "recent" ? "Recent report" : reportState === "held" ? "Position held" : "Stale report"} · ${reportAge(reportSeconds)}`}
              </strong>
            </div>
            <p>
              {o.source}
              {hasReportTime && (
                <>
                  {" "}
                  ·{" "}
                  <time
                    dateTime={new Date(reportTime).toISOString()}
                    title={new Date(reportTime).toUTCString()}
                  >
                    {new Date(reportTime).toLocaleTimeString("en-GB", {
                      timeZone: "UTC",
                      hour12: false,
                    })}{" "}
                    UTC
                  </time>
                </>
              )}
            </p>
            {(reportState === "held" || reportState === "stale") && (
              <p className="flight-held-note">
                Map movement stops 15 seconds after the last position report.
              </p>
            )}
          </div>
        </>
      ) : o.kind === "countries" ? (
        <div className="country-hero">
          <span className="country-code">{String(d.iso2 || d.iso3)}</span>
          <div>
            <span>{String(d.subregion || d.region)}</span>
            <strong>{country?.country?.capital || "Country overview"}</strong>
            <small>
              {country?.country?.incomeLevel ||
                "Natural Earth reference · World Bank statistics"}
            </small>
          </div>
        </div>
      ) : o.kind === "weather" ? (
        <div className="weather-hero">
          <WeatherGlyph code={conditions?.weather_code} isDay={conditions?.is_day} size={40} />
          <div>
            <strong>{degrees(conditions?.temperature_2m, fahrenheit)}</strong>
            <span>{forecast?.title || "Model forecast"}</span>
          </div>
          <button type="button" aria-description={fahrenheit ? "Show Celsius" : "Show Fahrenheit"} onClick={toggle}>
            {fahrenheit ? "°C" : "°F"}
          </button>
        </div>
      ) : null}
      {p.onScanFlights && (
        <button className="nearby-flights-action" onClick={p.onScanFlights}>
          <Plane size={17} /> See flights nearby
        </button>
      )}
      <nav className="detail-tabs" aria-label="Observation detail sections">
        {[
          ["overview", "Overview"],
          ["data", o.kind === "countries" ? "Indicators" : "Details"],
          ["nearby", `Nearby · ${nearby.length}`],
        ].map(([id, label]) => (
          <button
            key={id}
            className={tab === id ? "active" : ""}
            aria-pressed={tab === id}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </nav>
      {o.kind === "countries" &&
        country &&
        (country.warnings?.length || indicators.length < 6) && (
          <p className="detail-notice country-partial-notice" role="status">
            {indicators.length} of 6 World Bank indicators available. Gaps use
            dated Natural Earth estimates where listed.
          </p>
        )}
      {o.kind === "countries" && fetching && (
                <p className="detail-notice" role="status">
                  <span className="spinner" />
                  Loading dated national indicators…
                </p>
              )}
      {o.kind === "countries" && !fetching && error && (
                <p className="detail-notice" role="status">
                  {error} {country ? "Last known profile." : "Dated reference estimates only."}
                  <button className="detail-retry" disabled={fetching || !!countryRetryAt} onClick={retryCountry}>Retry profile</button>
                </p>
              )}
      {tab === "overview" ? (
        <>
          {o.kind === "countries" ? (
            <>
              <div className="country-stats">
                <div>
                  <small>
                    POPULATION ·{" "}
                    {pop?.year || `EST. ${d.populationYear || "—"}`}
                  </small>
                  <b>
                    {pop ? human(pop.value) : Number(d.populationEstimate) > 0 ? human(Number(d.populationEstimate)) : "—"}
                  </b>
                </div>
                <div>
                  <small>
                    GDP · {gdp?.year || `EST. ${d.gdpYear || "—"}`}
                  </small>
                  <b>
                    {gdp ? human(gdp.value, "USD") : Number(d.gdpEstimate) > 0 ? human(Number(d.gdpEstimate), "USD") : "—"}
                  </b>
                </div>
              </div>
              <p className="detail-description">
                {pop && gdp ? "World Bank · Latest published values by indicator." :
                  "Estimates marked EST. come from Natural Earth."}
              </p>
              {country && (
                <div className="country-meta">
                  <span>
                    Capital <b>{country.country.capital || "—"}</b>
                  </span>
                  <span>
                    Region <b>{country.country.region || "—"}</b>
                  </span>
                  <span>
                    Income group <b>{country.country.incomeLevel || "—"}</b>
                  </span>
                </div>
              )}
            </>
          ) : (
            <>
              {o.kind !== "flights" && o.kind !== "weather" && (
                <p className="detail-description">{o.description}</p>
              )}
              {!isCamera && o.kind !== "flights" && o.kind !== "weather" && (o.time != null || !!d.dataType) && (
                <div className="observation-meta">
                  <span>
                    <Clock size={12} />
                    {age(o.time)}
                  </span>
                  <span>
                    {d.dataType
                      ? "REFERENCE"
                      : modeledIss
                          ? "ORBIT ESTIMATE"
                          : d.imported ? "IMPORTED" : "SOURCE OBSERVATION"}
                  </span>
                </div>
              )}
              {o.kind === "ships" && <p className="detail-description">
                {hasReportTime && <time dateTime={new Date(reportTime).toISOString()}>{new Date(reportTime).toUTCString()}</time>}
                {reportSeconds > 900 && " · Last known position"}<br />
                Baltic coverage near Finland. AIS reports can be delayed or incomplete. Unsuitable for navigation.
              </p>}
              {["ships","conflict","cables"].includes(o.kind) && (
                <p className="detail-description">
                  {o.kind === "ships" ? "Filtered position reports" : o.kind === "conflict"
                    ? "National estimates joined to Natural Earth label points" : "Generalized regional paths"}
                  {" · "}<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>
                </p>
              )}
              {Number.isFinite(elementsEpoch) && (
                <p className="detail-description">
                  Orbit data dated {new Date(elementsEpoch).toUTCString()}
                </p>
              )}
              {o.kind === "flights" && (
                <p className="observed-trail-note">
                  Values above are reported by the aircraft source. Map movement
                  may be estimated for up to 15 seconds between position
                  reports. Saved tracks retain source observations.
                </p>
              )}
              {local && (
                <section className="local-report" aria-label="Local forecast">
                  <header className="local-report-heading">
                    <h3>Local weather</h3>
                    {o.kind !== "weather" && <button type="button" aria-description={fahrenheit ? "Show Celsius" : "Show Fahrenheit"} onClick={toggle}>
                      {fahrenheit ? "°C" : "°F"}
                    </button>}
                    <button aria-label="Refresh local weather" title="Refresh local weather"
                      disabled={p.weather.loading || !!p.weather.retryAt} onClick={p.weather.refresh}><RefreshCw size={15} /></button>
                  </header>
                  {p.weather.loading && <p role="status">{forecast ? "Refreshing weather…" : "Loading weather…"}</p>}
                  {p.weather.data?.partial && !p.weather.error && (
                    <p className="env-warning" role="status">Some forecast periods are missing.</p>
                  )}
                  {p.weather.error && <p role="status" className="env-warning">
                    {forecast && "Last known weather. "}{p.weather.error}
                  </p>}
                  {forecast && <>
                    <b>{weatherSummary || forecast.title}</b>
                    <small>Open-Meteo model · {new Date(forecast.time!).toUTCString()}</small>
                  </>}
                </section>
              )}
              {local && Array.isArray(daily?.time) && (
                <div className="forecast-strip">
                  <h3>
                    {Math.min(daily.time.length, 5)}-DAY FORECAST <span>{String(conditions?.timezone || "")}</span>
                  </h3>
                  {daily.time.slice(0, 5).map((day: string, i: number) => (
                    <div key={day}>
                      <span>
                        {new Date(day + "T12:00:00").toLocaleDateString(
                          undefined,
                          { weekday: "short" },
                        )}
                      </span>
                      <WeatherGlyph code={daily.weather_code?.[i]} size={18} />
                      <b title="High">{degrees(daily.temperature_2m_max?.[i], fahrenheit, false)}</b>
                      <small title="Low">{degrees(daily.temperature_2m_min?.[i], fahrenheit, false)}</small>
                      <em title="Chance of precipitation">
                        {percentage(daily.precipitation_probability_max?.[i]) ?? "—"}
                      </em>
                    </div>
                  ))}
                </div>
              )}
              {local && <AirQualityPanel report={p.air} />}
            </>
          )}
        </>
      ) : tab === "data" ? (
        <>
          {o.kind === "countries" ? (
            <div className="indicator-list">
              {indicators.length ? (
                indicators.map((i) => (
                  <a
                    key={i.id}
                    href={url(i.url)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <div>
                      <span>{i.label}</span>
                      <small>World Bank · {i.year}</small>
                    </div>
                    <strong>
                      {human(
                        i.value,
                        String(i.unit || "").startsWith("current US$")
                          ? "USD"
                          : i.unit || "",
                      )}
                    </strong>
                    <ExternalLink size={11} />
                  </a>
                ))
              ) : (
                <p className="detail-notice">
                  {fetching
                    ? "Loading indicators…"
                    : "No national indicator series is currently available for this country."}
                </p>
              )}
            </div>
          ) : (
            <dl className="rich-data-list">
              {Object.entries(d)
                .filter(
                  ([k, v]) =>
                    ["number", "string", "boolean"].includes(typeof v) &&
                    ![
                      "streamUrl",
                      "snapshotUrl",
                      "providerUrl",
                      "mode",
                      "autoRefresh",
                      "continuousLive",
                      "verifiedLive",
                      "isLive",
                      "sourceLiveVerified",
                      "livePlaybackVerified",
                      "verificationMethod",
                      "youtubeVideoId",
                      "youtubeChannelId",
                      "liveVerifiedAt",
                      "verifiedVideoId",
                      "sourcePage",
                    ].includes(k),
                )
                .map(([k, v]) => (
                  <div key={k}>
                    <dt>
                      {isCamera && k === "status"
                        ? "Operator status (catalogue)"
                        : k === "iata" || k === "icao" ? k.toUpperCase() : k
                            .replaceAll("_", " ")
                            .replace(/([a-z])([A-Z])/g, "$1 $2")}
                    </dt>
                    <dd>
                      {typeof v === "boolean" ? (v ? "Yes" : "No") : String(v)}
                    </dd>
                  </div>
                ))}
            </dl>
          )}
        </>
      ) : (
        <div className="nearby-list">
          <p>
            Observed entities and reference locations within 500 km of this
            point.
          </p>
          {nearby.map(({ item, km }) => (
            <button key={item.id} onClick={() => p.onSelect(item)}>
              <span>
                {item.kind === "cameras" ? (
                  <Camera size={15} />
                ) : (
                  <MapPin size={15} />
                )}
              </span>
              <div>
                <b>{item.title}</b>
                <small>
                  {item.kind} · {km.toFixed(1)} km away
                </small>
              </div>
              <ArrowUpRight size={12} />
            </button>
          ))}
          {!nearby.length && (
            <div className="detail-notice">
              No nearby points in the connected datasets. Scan aircraft here or
              enable more layers.
            </div>
          )}
        </div>
      )}
      <div className="detail-coordinates">
        <MapPin size={11} />
        {o.kind === "cables" ? "Regional overview" : `${o.lat.toFixed(4)}°, ${o.lon.toFixed(4)}°`}
        <span>
          {o.kind === "broadcasts"
            ? "Broadcaster HQ (reference)"
            : isCamera
              ? "Camera location"
              : o.kind === "cables" ? "Generalized paths"
              : o.kind === "countries" || o.kind === "conflict"
                ? "Reference label point"
                : o.kind === "flights"
                  ? "Source position"
                  : "Observed / reference location"}
        </span>
      </div>
      <div className="source-credit">
        <Check size={12} />
        {o.kind === "countries" && country
          ? "Natural Earth · World Bank"
          : o.source}
      </div>
      <div className="card-actions">
        {url(o.url) && (
          <a href={url(o.url)} target="_blank" rel="noreferrer">
            Source details
            <ExternalLink size={12} />
          </a>
        )}
        <button onClick={p.onFence}>
          <Target size={13} />
          Watch area
        </button>
      </div>
      </>}
    </article>
  );
}
function PlusSign() {
  return (
    <span aria-hidden="true" style={{ fontSize: 17, lineHeight: "12px" }}>
      +
    </span>
  );
}
