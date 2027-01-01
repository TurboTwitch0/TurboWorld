import { useWeatherUnits, degrees, percentage, speed, WeatherGlyph } from "./WeatherView";
import { useDetailFocus } from "./useDetailFocus";
import { beyondAtlas } from "./polarCoverage.js";
import FlightRoutePanel from "./FlightRoutePanel";
import AirfieldViews from "./AirfieldViews";
import FlightGlyph from "./FlightGlyph";
import FlightTrend from "./FlightTrend";
import FindAircraft from "./FindAircraft";
import { reportedFlightHistory } from "./flightReportHistory.js";
import { formatReportAge } from "./flightSourceState.js";
import { flightReview } from "./observationHistory.js";
import { flightField, flightReadings } from "./flightReadings.js";
import { supportsEstimate } from "./motion.js";
import { useReducedMotion } from "./useReducedMotion";
import { useOnline } from "./useOnline";
import type { RouteLookup } from "./useFlightRoute";
import { useVisibleTime } from "./useVisibleTime";
import { followGraceMs } from "./automaticFlightScan.js";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  Bookmark,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  Globe2,
  History,
  LocateFixed,
  MapPin,
  Plane,
  RefreshCw,
  Target,
  X,
} from "lucide-react";
import type { Observation, PositionReview } from "./types";
import { haversineKm } from "./workspace.js";
import { useReport, type Report } from "./useReport";
import { AirQualityPanel } from "./EnvironmentPanels";
import "./detail-card.css";
import PlayerLoader from "./PlayerLoader";

function flightCardLayout() {
  if (window.innerWidth <= 900 && window.innerHeight <= 720) return "short";
  return window.innerWidth <= 610 ? "phone" : "regular";
}
type Props = {
  item: Observation;
  history: Observation[];
  onReview: (review: PositionReview) => void;
  routeLookup: RouteLookup;
  viewingRoute: boolean;
  onViewRoute: () => void;
  onRecenter: () => void;
  onFindAircraft?: (aircraft: Observation) => void;
  notice?: string;
  flightHold?: string;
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
export default function DetailCard(p: Props) {
  const { item: o } = p;
  const closeButton = useDetailFocus(o.id);
  const d = o.details || {};
  const flight = o.kind === "flights" ? flightReadings(o) : undefined;
  const reducedMotion = useReducedMotion();
  const modeledIss = o.kind === "iss" && d.modelBased === true;
  const elementsEpoch = modeledIss && typeof d.elementsEpoch === "string"
    ? Date.parse(d.elementsEpoch)
    : NaN;
  const [tab, setTab] = useState("overview");
  const review = useMemo(() => tab === "data" && o.kind === "flights"
    ? flightReview(p.history, o) : undefined, [tab, p.history, o]);
  const samples = useMemo(() => review && review.reports.length > 1
    ? reportedFlightHistory(o, review.reports) : [], [review, o]);
  const [layout, setLayout] = useState(flightCardLayout);
  useLayoutEffect(() => {
    if (o.kind !== "flights") return;
    const update = () => setLayout(flightCardLayout());
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [o.kind]);
  const { data: country, loading: fetching, error, retryAt: countryRetryAt, refresh: retryCountry } = useReport<CountryProfile>(
    o.kind === "countries" && d.codeType !== "natural-earth"
      ? `/api/country?code=${encodeURIComponent(String(d.iso3 || ""))}` : undefined,
    { paused: p.paused, interval: 3_600_000 },
  );
  const { fahrenheit, toggle } = useWeatherUnits();
  const local = ["weather", "places", "airports"].includes(o.kind);
  const forecast = p.weather.data?.items[0];
  const conditions = forecast?.details;
  const connected = useOnline();
  const weatherState = !connected ? "Offline" : p.paused ? "Updates paused"
    : p.weather.retryAt ? "Waiting to retry" : p.weather.loading ? "Loading weather…"
    : "Weather unavailable";
  const heldWeather = !connected || p.paused || p.weather.error || p.weather.data?.stale;
  const now = useVisibleTime(["flights", "ships", "iss"].includes(o.kind), o.time);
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
  const polarCamera = o.kind === "cameras" && beyondAtlas(o.lat);
  const [fold, setFold] = useState(false);
  const canFold = !p.viewingRoute && ((p.compact && !isCamera) || !!flight);
  const previousRoute = useRef(p.viewingRoute);
  useLayoutEffect(() => {
    if (p.viewingRoute === previousRoute.current) return;
    previousRoute.current = p.viewingRoute;
    const card = closeButton.current?.closest("article");
    if (!card) return;
    card.scrollTop = 0;
    if (document.activeElement === document.body || card.contains(document.activeElement)) {
      const target = card.querySelector<HTMLButtonElement>(".route-action");
      if (target && target.offsetTop + target.offsetHeight <= card.clientHeight)
        target.focus({ preventScroll: true });
      else closeButton.current?.focus({ preventScroll: true });
    }
  }, [p.viewingRoute, closeButton]);
  function viewReference() {
    setTab("overview");
    p.onViewRoute();
  }
  const folded = canFold && fold;
  const compactFlight = Boolean(layout !== "regular" && flight && !folded && !p.viewingRoute);
  const shortFlight = compactFlight && layout === "short";
  const reportTime = o.time == null ? NaN : new Date(o.time).getTime();
  const hasReportTime = Number.isFinite(reportTime);
  const clockAhead = hasReportTime && reportTime > now + 5000;
  const reportSeconds = Math.max(0, Math.floor((now - reportTime) / 1000));
  const reportState =
    !hasReportTime || clockAhead
      ? "unknown"
      : now - reportTime > followGraceMs
        ? "stale"
        : now - reportTime >= 15000 || p.flightHold
          ? "held"
          : "recent";
  const followControl = flight && (
    <button
      className={`follow-aircraft ${p.following ? "following" : ""}`}
      onClick={p.onFollow}
      disabled={!p.following && (!!p.flightHold || reportState === "unknown" || reportState === "stale")}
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
  );
  const drag = useRef<{x:number; y:number} | undefined>(undefined);
  function toggleSheet() {
    setFold(!folded);
    p.onResizeSheet();
  }
  const daily = conditions?.daily as {
    time?: string[]; temperature_2m_max?: number[]; temperature_2m_min?: number[];
    precipitation_probability_max?: number[]; weather_code?: number[];
  } | undefined;
  const estimate = reportState === "recent" && !reducedMotion && flight && supportsEstimate(d);
  const finite = (value: unknown): value is number =>
    typeof value === "number" && Number.isFinite(value);
  return (
    <article
      className={`observation-card rich-card ${isCamera ? "camera-detail" : ""} ${o.kind === "flights" ? "flight-detail" : ""}`}
      data-folded={folded || undefined}
      data-flight-section={flight && tab !== "overview" ? tab : undefined}
      data-route-view={p.viewingRoute || undefined}
      data-compact-flight={compactFlight || undefined}
      data-short-flight={shortFlight || undefined}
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
        {folded || p.viewingRoute ? (
          <h2>{p.following && <Target aria-label="Following" size={15} />} {o.title}</h2>
        ) : compactFlight ? (
          <hgroup title={flight?.identity || undefined}>
            <h2>{o.title}</h2>
            {flight?.identity && <p>{flight.identity}</p>}
          </hgroup>
        ) : isCamera ? <h2>{o.title}</h2> : o.kind === "flights" ? (
          <>
            <FlightGlyph item={o} size={21} />
            <h2 className="flight-callsign">{o.title}</h2>
          </>
        ) : (
          <hgroup>
            <p>{o.kind === "countries" ? <Globe2 size={13} /> : <Activity size={13} />} {category}</p>
            <h2>{o.title}</h2>
          </hgroup>
        )}
        <div>
          {canFold && (
            <button type="button" className="icon-button" onClick={toggleSheet}
              title={folded ? "Expand observation" : "Collapse observation"}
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
            title={p.watched ? "Remove from watchlist" : "Save to watchlist"}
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
            title="Close observation"
            aria-label="Close observation"
            disabled={p.cameraRecording}
            onClick={p.onClose}
          >
            <X size={16} />
          </button>
        </div>
      </header>
      {flight && p.viewingRoute ? (
        <>
          <FlightRoutePanel lookup={p.routeLookup} onView={viewReference} viewing />
          {p.notice && <p className="env-warning" role="status">{p.notice}</p>}
          {reportState !== "recent" && (
            <p className="observed-trail-note">{reportState === "unknown"
              ? "Report time unavailable" : "Last position · " + formatReportAge(reportSeconds)}</p>
          )}
        </>
      ) : !folded && <>
      {flight && !compactFlight ? (
        <div className="flight-title-row">
          <div className="flight-identity">
            <span>{flight.identity || category}</span>
            {flight.verticalRate && <span title="Reported vertical rate">{flight.verticalRate}</span>}
          </div>
          {followControl}
        </div>
      ) : null}
      {p.notice && !p.flightHold && <p className="env-warning" role="status">{p.notice}</p>}
      {isCamera ? (
        <>
          {polarCamera && (
            <div className="camera-detail-actions polar-camera-note">
              <span>Outside Atlas map coverage</span>
              {p.onOpen3D && (
                <button type="button" onClick={p.onOpen3D} aria-label="Open in 3D globe">
                  <Globe2 size={16} /> View in 3D
                </button>
              )}
            </div>
          )}
          {!p.compact && p.cameraNavigation}
          <PlayerLoader
            camera={o}
            onSelectAlternative={p.onSelect}
            onRecordingChange={p.onCameraRecordingChange}
          />
          {p.compact && p.cameraNavigation}
          <div className="camera-detail-actions">
            {p.onOpen3D && !polarCamera && (
              <button type="button" onClick={p.onOpen3D} aria-label="Open in 3D globe">
                <Globe2 size={16} /> 3D globe
              </button>
            )}
            <button onClick={p.onWall}>
              <PlusSign />
              {d.mediaType === "external" ? "Save link to wall" : "Add to camera wall"}
            </button>
            {d.mediaType !== "external" && url(o.url) && (
              <a href={url(o.url)} target="_blank" rel="noreferrer">
                Operator
                <ExternalLink size={12} />
              </a>
            )}
          </div>
        </>
      ) : flight ? (
        <>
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
              <dt title={d.altitudeSource ? String(d.altitudeSource) + " altitude" : undefined}>
                Altitude
                {compactFlight && !!flight.climb && <span className="flight-trend" role="img"
                  aria-label={flight.verticalRate} title={flight.verticalRate}>
                  {flight.climb > 0 ? <ArrowUpRight size={15} /> : <ArrowDownRight size={15} />}
                </span>}
              </dt>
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
              <dt>{flight.bearingLabel}</dt>
              <dd>
                {flight.angle ? (
                  flight.angle
                ) : (
                  <span className="flight-missing">Not reported</span>
                )}
              </dd>
            </div>
          </dl>
          <div className="flight-status-row">
          <div className={`flight-report-health ${reportState}`}>
            <div>
              <span className="flight-report-dot" aria-hidden="true" />
              <strong>
                {!hasReportTime
                  ? "Report time not supplied"
                  : clockAhead
                    ? "Source clock is ahead"
                    : `${p.flightHold ? "Last known" : reportState === "recent" ? "Recent report" : reportState === "held" ? "Position held" : "Stale report"} · ${formatReportAge(reportSeconds)}`}
              </strong>
            </div>
            <p title={o.source}>
              {compactFlight && p.flightHold ? <span role="status">{p.flightHold}</span>
                : compactFlight && estimate ? "Motion estimated ≤15 s" : hasReportTime && (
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
              )}
            </p>
            {!compactFlight && p.flightHold ? <p className="flight-held-note" role="status">{p.flightHold}</p>
              : !compactFlight && (reportState === "held" || reportState === "stale") && (
              <p className="flight-held-note">
                No newer position received.
              </p>
            )}
          </div>
          {compactFlight && followControl}
          {p.onFindAircraft && hasReportTime && !clockAhead && !p.paused && !p.following && (
            <FindAircraft held={o} onView={report => {
              p.onFindAircraft?.(report);
              closeButton.current?.focus({ preventScroll:true });
            }} />
          )}
          </div>
          {!compactFlight && estimate && (
            <p className="observed-trail-note">
              ADS-B · Motion estimated for up to 15 s.
            </p>
          )}
          {!shortFlight && tab !== "data" && <FlightRoutePanel lookup={p.routeLookup} following={p.following}
            onView={viewReference} />}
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
        <div className="weather-hero" data-held={heldWeather ? true : undefined}>
          <WeatherGlyph code={conditions?.weather_code} isDay={conditions?.is_day} size={40} />
          {forecast ? <>
            <div>
              <strong>{degrees(conditions?.temperature_2m, fahrenheit)}</strong>
              <span>{heldWeather && "Last known · "}{forecast.title || "Model forecast"}</span>
            </div>
            <button type="button" aria-description={fahrenheit ? "Show Celsius" : "Show Fahrenheit"} onClick={toggle}>
              {fahrenheit ? "°C" : "°F"}
            </button>
          </> : <>
            <div role="status">{weatherState}</div>
            {connected && !p.paused && p.weather.error &&
              <button type="button" aria-label="Retry weather" title="Retry weather"
                disabled={p.weather.loading || !!p.weather.retryAt} onClick={p.weather.refresh}>
                <RefreshCw size={17} />
              </button>}
          </>}
        </div>
      ) : null}
      {o.kind === "airports" && <AirfieldViews airportId={o.id} code={d.icao || d.ident} onPhoto={p.onSelect} />}
      {p.onScanFlights && (
        <button className="nearby-flights-action" onClick={p.onScanFlights}>
          <Plane size={17} /> See flights nearby
        </button>
      )}
      {flight ? (
        <nav className="flight-actions" aria-label="Aircraft tools">
          <button onClick={p.onRecenter} aria-label="Recenter aircraft" title="Recenter aircraft">
            <LocateFixed size={18} />
          </button>
          {shortFlight && p.routeLookup.route && (
            <button className="route-action" onClick={viewReference}
              title="View the unconfirmed callsign route on the map">Route</button>
          )}
          {[["data", "Details"], ["nearby", shortFlight ? "Nearby" : `Nearby · ${nearby.length}`]].map(([id, label]) => (
            <button key={id} aria-expanded={tab === id}
              onClick={event => {
                const nav = event.currentTarget.parentElement;
                const opening = tab !== id;
                setTab(opening ? id : "overview");
                requestAnimationFrame(() => {
                  const card = nav?.closest("article");
                  if (!card || !nav) return;
                  const header = card.querySelector("header");
                  card.scrollTop = opening ? nav.offsetTop - Math.max(52, (header?.offsetHeight ?? 0) + 8) : 0;
                });
              }}>
              {label} <ChevronDown size={14} />
            </button>
          ))}
          <button onClick={p.onFence} title="Watch area" aria-label="Watch area">
            <Target size={17} />
          </button>
        </nav>
      ) : (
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
      )}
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
          ) : flight ? (
            <>
            {review && review.reports.length > 1 && (
              <section className="flight-observed" aria-label="Recorded flight history">
                <button onClick={() => p.onReview(review)} aria-label="Review recorded track">
                  <History size={16} /> Review track
                  <span>{review.reports.length.toLocaleString()} reports</span>
                </button>
                {samples.length > 1 && <>
                  <FlightTrend samples={samples} field="altitude" />
                  <FlightTrend samples={samples} field="speed" />
                </>}
              </section>
            )}
            <FlightRoutePanel lookup={p.routeLookup} following={p.following}
              onView={shortFlight ? undefined : viewReference} expanded />
            <dl className="rich-data-list">
              {compactFlight && hasReportTime && <div><dt>Reported</dt>
                <dd><time dateTime={new Date(reportTime).toISOString()}>{new Date(reportTime).toUTCString()}</time></dd></div>}
              {Object.entries(d).filter(([, v]) => ["number", "string", "boolean"].includes(typeof v))
                .map(([key, value]) => {
                  const field = flightField(key, value);
                  return <div key={key}><dt>{field.label}</dt><dd>{field.value}</dd></div>;
                })}
            </dl>
            </>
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
      {(!flight || tab === "data") && <>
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
        {d.mediaType !== "external" && url(o.url) && (
          <a href={url(o.url)} target="_blank" rel="noreferrer">
            Source details
            <ExternalLink size={12} />
          </a>
        )}
        {!flight && <button onClick={p.onFence}>
          <Target size={13} />
          Watch area
        </button>}
      </div>
      </>}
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
