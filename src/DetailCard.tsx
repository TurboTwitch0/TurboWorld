import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import {
  Activity,
  ArrowUpRight,
  Bookmark,
  Camera,
  Check,
  Clock,
  CloudSun,
  ExternalLink,
  Globe2,
  MapPin,
  Plane,
  Target,
  X,
} from "lucide-react";
import type { Observation } from "./types";
import { haversineKm } from "./workspace.js";
import "./detail-card.css";
const CameraPlayer = lazy(() => import("./CameraPlayer"));
type Props = {
  item: Observation;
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
  onCameraRecordingChange?: (recording: boolean) => void;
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
  if (!value) return "Reference data";
  const ms = Date.now() - new Date(value).getTime();
  return ms < 60000
    ? "Just observed"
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
  const d = o.details || {};
  const modeledIss = o.kind === "iss" && d.modelBased === true;
  const elementsEpoch = modeledIss && typeof d.elementsEpoch === "string"
    ? Date.parse(d.elementsEpoch)
    : NaN;
  const [tab, setTab] = useState("overview");
  const [country, setCountry] = useState<any>(null);
  const [fetching, setFetching] = useState(false);
  const [error, setError] = useState("");
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (o.kind !== "flights") return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [o.kind, o.id]);
  useEffect(() => {
    setTab("overview");
    setCountry(null);
    setError("");
    if (o.kind !== "countries" || d.codeType === "natural-earth") return;
    const c = new AbortController();
    setFetching(true);
    fetch(`/api/country?code=${encodeURIComponent(String(d.iso3 || ""))}`, {
      signal: c.signal,
    })
      .then((r) => r.json())
      .then((r) => {
        if (r.status === "available") setCountry(r);
        else setError(r.error || "National statistics unavailable");
      })
      .catch((e) => {
        if (e.name !== "AbortError")
          setError("National statistics are unavailable right now.");
      })
      .finally(() => {
        if (!c.signal.aborted) setFetching(false);
      });
    return () => c.abort();
  }, [o.id]);
  const nearby = useMemo(
    () =>
      p.items
        .filter(
          (i) =>
            i.id !== o.id &&
            i.kind !== "countries" &&
            Number.isFinite(i.lat) &&
            Number.isFinite(i.lon),
        )
        .map((i) => ({ item: i, km: haversineKm(o.lat, o.lon, i.lat, i.lon) }))
        .filter((i) => i.km <= 500)
        .sort((a, b) => a.km - b.km)
        .slice(0, 12),
    [o.id, p.items],
  );
  const category =
    o.kind === "flights"
      ? "AIRCRAFT"
      : o.kind === "countries"
        ? "COUNTRY PROFILE"
        : o.kind === "cameras"
          ? "CAMERA FEED"
          : o.kind === "weather"
            ? "LOCAL WEATHER"
            : o.kind.replaceAll("_", " ").toUpperCase();
  const indicators: any[] = country?.indicators || [];
  const pop = indicators.find((i) => i.id === "SP.POP.TOTL");
  const gdp = indicators.find((i) => i.id === "NY.GDP.MKTP.CD");
  const isCamera = o.kind === "cameras" || o.kind === "broadcasts";
  const daily = d.daily as any;
  const reportTime = o.time === undefined ? NaN : new Date(o.time).getTime();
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
      aria-label={`${o.title} details`}
    >
      <div className="card-image-line" />
      <header className="rich-card-header">
        <span>
          {o.kind === "countries" ? (
            <Globe2 size={13} />
          ) : o.kind === "flights" ? (
            <Plane size={13} />
          ) : isCamera ? (
            <Camera size={13} />
          ) : (
            <Activity size={13} />
          )}{" "}
          {category}
        </span>
        <div>
          {p.onOpen3D && (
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
          <button
            className="icon-button"
            aria-label="Close observation"
            onClick={p.onClose}
          >
            <X size={16} />
          </button>
        </div>
      </header>
      {o.kind === "flights" ? (
        <div className="flight-title-row">
          <h2>{o.title}</h2>
          <button
            className={`follow-aircraft ${p.following ? "following" : ""}`}
            onClick={p.onFollow}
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
      ) : (
        <h2>{o.title}</h2>
      )}
      {p.onScanFlights && (
        <button className="nearby-flights-action" onClick={p.onScanFlights}>
          <Plane size={17} /> See flights nearby
        </button>
      )}
      {isCamera ? (
        <>
          {p.cameraNavigation}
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
          <div className="camera-detail-actions">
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
              <dt>Heading</dt>
              <dd>
                {finite(d.heading) ? (
                  `${Math.round(d.heading)}°`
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
          <CloudSun size={43} />
          <div>
            <strong>
              {typeof d.temperature_2m === "number"
                ? `${d.temperature_2m}°`
                : "—"}
            </strong>
            <span>{o.description}</span>
          </div>
        </div>
      ) : null}
      <nav className="detail-tabs" aria-label="Observation detail sections">
        {[
          ["overview", "Overview"],
          ["data", o.kind === "countries" ? "Indicators" : "Details"],
          ["nearby", `Nearby · ${nearby.length}`],
        ].map(([id, label]) => (
          <button
            key={id}
            className={tab === id ? "active" : ""}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </nav>
      {o.kind === "countries" &&
        country &&
        (country.warnings?.length > 0 || indicators.length < 6) && (
          <p className="detail-notice country-partial-notice" role="status">
            {indicators.length} of 6 requested indicators are available. Some
            provider series are temporarily unavailable; missing values have not
            been estimated.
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
                    {pop?.year || String(d.populationYear || "EST.")}
                  </small>
                  <b>
                    {human(Number(pop?.value ?? d.populationEstimate ?? 0))}
                  </b>
                </div>
                <div>
                  <small>
                    GDP · {gdp?.year || String(d.gdpYear || "EST.")}
                  </small>
                  <b>
                    {human(Number(gdp?.value ?? d.gdpEstimate ?? 0), "USD")}
                  </b>
                </div>
              </div>
              {fetching && (
                <p className="detail-notice">
                  <span className="spinner" />
                  Loading dated national indicators…
                </p>
              )}
              {error && (
                <p className="detail-notice">
                  {error}. Showing dated reference estimates.
                </p>
              )}
              <p className="detail-description">
                Explore this country’s national statistics and nearby
                observations. Indicators retain their published year; they are
                not real-time estimates.
              </p>
              {country && (
                <div className="country-meta">
                  <span>
                    Capital <b>{country.country.capital}</b>
                  </span>
                  <span>
                    Region <b>{country.country.region}</b>
                  </span>
                  <span>
                    Income group <b>{country.country.incomeLevel}</b>
                  </span>
                </div>
              )}
            </>
          ) : (
            <>
              {o.kind !== "flights" && (
                <p className="detail-description">{o.description}</p>
              )}
              {!isCamera && o.kind !== "flights" && (
                <div className="observation-meta">
                  <span>
                    <Clock size={12} />
                    {age(o.time)}
                  </span>
                  <span>
                    {d.dataType
                      ? "REFERENCE"
                      : o.kind === "weather"
                        ? "MODEL FORECAST"
                        : modeledIss
                          ? "ORBIT ESTIMATE"
                          : "SOURCE OBSERVATION"}
                  </span>
                </div>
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
              {o.kind === "weather" && daily?.time && (
                <div className="forecast-strip">
                  <h3>
                    5-DAY FORECAST <span>{String(d.timezone || "")}</span>
                  </h3>
                  {daily.time.slice(0, 5).map((day: string, i: number) => (
                    <div key={day}>
                      <span>
                        {new Date(day + "T12:00:00").toLocaleDateString(
                          undefined,
                          { weekday: "short" },
                        )}
                      </span>
                      <CloudSun size={15} />
                      <b>{Math.round(daily.temperature_2m_max[i])}°</b>
                      <small>{Math.round(daily.temperature_2m_min[i])}°</small>
                      <em>
                        {daily.precipitation_probability_max?.[i] ?? "—"}%
                      </em>
                    </div>
                  ))}
                </div>
              )}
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
                        : k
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
        {o.lat.toFixed(4)}°, {o.lon.toFixed(4)}°
        <span>
          {o.kind === "broadcasts"
            ? "Broadcaster HQ (reference)"
            : isCamera
              ? "Camera location"
              : o.kind === "countries"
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
