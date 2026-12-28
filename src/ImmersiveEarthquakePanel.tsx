import { useEffect, useMemo, useRef, useState } from "react";
import { Activity, ArrowUpRight, ChevronRight, RefreshCw } from "lucide-react";
import { exploreItems } from "./explorer.js";
import { mergeFeedResult } from "./feed-state.js";
import { isOnline, useOnline } from "./useOnline";
import { requestFeed } from "./feedRequest.js";
import type { FeedResult, Observation } from "./types";
import "./immersive-earthquake-panel.css";

const feedUrl = "/api/feed?kind=earthquakes";
const sourceName = "USGS Earthquake Hazards Program";
const sourceUrl = "https://earthquake.usgs.gov/earthquakes/map/";
const reportInterval = 60000;
const pageSize = 24;
const noEvents: Observation[] = [];
const magnitudeChoices = [2.5, 4.5, 6];
const timeFormat = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "UTC",
});

function finiteNumber(value: unknown) {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

function eventTime(value?: string | number) {
  const date = new Date(value ?? NaN);
  if (!Number.isFinite(date.getTime())) return undefined;
  return { iso: date.toISOString(), label: `${timeFormat.format(date)} UTC` };
}

function retryDelay(value: string | null) {
  if (!value) return 0;
  const seconds = Number(value);
  const delay = Number.isFinite(seconds)
    ? seconds * 1000
    : Date.parse(value) - Date.now();
  return Number.isFinite(delay) && delay > 0 ? Math.min(delay, 3600000) : 0;
}

export default function ImmersiveEarthquakePanel({
  active = true,
  paused = false,
  selectedId,
  onVisibleEvents,
  onSelect,
}: {
  active?: boolean;
  paused?: boolean;
  selectedId?: string;
  onVisibleEvents: (events: Observation[]) => void;
  onSelect?: (event: Observation) => void;
}) {
  const [feed, setFeed] = useState<FeedResult>();
  const online = useOnline();
  const [loading, setLoading] = useState(false);
  const [coolingDown, setCoolingDown] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [minimum, setMinimum] = useState<number | undefined>(2.5);
  const [sort, setSort] = useState<"recent" | "magnitude">("recent");
  const [limit, setLimit] = useState(pageSize);
  const nextAllowedAt = useRef(0);

  const wake = useRef<() => void>(() => {});
  const stopped = useRef(paused);
  useEffect(() => {
    stopped.current = paused;
    if (!paused) wake.current();
  }, [paused]);

  useEffect(() => {
    if (!active || !online) return;
    const controller = new AbortController();
    let timer: number | undefined;

    let due = 0;
    let running = false;
    const schedule = (delay: number) => {
      due = Date.now() + delay;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void refresh(), delay);
    };

    async function refresh() {
      if (controller.signal.aborted || running || document.hidden || !isOnline() ||
          Date.now() < due || (stopped.current && due > 0)) return;
      if (Date.now() < nextAllowedAt.current) {
        setCoolingDown(true);
        schedule(nextAllowedAt.current - Date.now());
        return;
      }
      setCoolingDown(false);
      running = true;
      setLoading(true);
      try {
        const { result, response } = await requestFeed(feedUrl, {
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        const delay = retryDelay(response.headers.get("Retry-After"));
        nextAllowedAt.current = Date.now() + delay;
        setCoolingDown(delay > 0);
        setFeed((previous) => mergeFeedResult(previous, result));
      } catch {
        if (controller.signal.aborted) return;
        setFeed((previous) =>
          mergeFeedResult(previous, {
            items: [],
            source: sourceName,
            sourceUrl,
            status: "unavailable",
            error: "Could not connect to the earthquake feed.",
            updatedAt: new Date().toISOString(),
          }),
        );
      } finally {
        running = false;
        if (!controller.signal.aborted) {
          setLoading(false);
          schedule(
            Math.max(reportInterval, nextAllowedAt.current - Date.now()),
          );
        }
      }
    }

    wake.current = refresh;
    document.addEventListener("visibilitychange", refresh);
    void refresh();
    return () => {
      wake.current = () => {};
      document.removeEventListener("visibilitychange", refresh);
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [active, attempt, online]);

  const events = useMemo(() => {
    if (!active || !feed?.items.length) return noEvents;
    const quakes = feed.items.filter((event) => {
      const magnitude = finiteNumber(event.details?.magnitude);
      return (
        event.kind === "earthquakes" &&
        (minimum === undefined ||
          (magnitude !== undefined && magnitude >= minimum))
      );
    });
    const latest = exploreItems(quakes, { sort: "recent" });
    if (sort === "magnitude") {
      latest.sort(
        (a, b) =>
          (finiteNumber(b.details?.magnitude) ?? -Infinity) -
          (finiteNumber(a.details?.magnitude) ?? -Infinity),
      );
    }
    return latest;
  }, [active, feed?.items, minimum, sort]);

  useEffect(() => onVisibleEvents(events), [events, onVisibleEvents]);

  const checked = eventTime(feed?.providerUpdatedAt);
  const unavailable = !online || feed?.status === "unavailable";
  const stale = unavailable && Boolean(feed?.items.length);
  const emptyText = !online && !stale ? "Offline. Waiting for earthquake reports." : !feed
    ? "Loading earthquake reports…"
    : unavailable && !stale
      ? "Earthquake reports are unavailable."
      : feed.items.length > 0
        ? "No earthquakes match this magnitude filter."
        : "The USGS has no earthquakes in this feed for the past 24 hours.";

  return (
    <section
      className="cinema-earthquakes"
      aria-label="Earthquakes in the past 24 hours"
    >
      <div className="cinema-quake-header">
        <div>
          <h3>
            <Activity size={17} aria-hidden="true" /> Earthquakes
          </h3>
          <p>Worldwide · past 24 hours</p>
        </div>
        <button
          type="button"
          aria-label="Refresh earthquake reports"
          title="Refresh earthquake reports"
          disabled={!online || loading || coolingDown}
          onClick={() => setAttempt((number) => number + 1)}
        >
          <RefreshCw size={17} />
        </button>
      </div>
      <div className="cinema-quake-filters">
        <label>
          <span>Magnitude</span>
          <select
            value={minimum ?? "all"}
            onChange={(event) => {
              setMinimum(
                event.target.value === "all"
                  ? undefined
                  : Number(event.target.value),
              );
              setLimit(pageSize);
            }}
          >
            <option value="all">All reports</option>
            {magnitudeChoices.map((value) => (
              <option key={value} value={value}>
                {value.toFixed(1)} and above
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Sort earthquakes</span>
          <select
            value={sort}
            onChange={(event) => {
              setSort(
                event.target.value === "magnitude" ? "magnitude" : "recent",
              );
              setLimit(pageSize);
            }}
          >
            <option value="recent">Newest</option>
            <option value="magnitude">Strongest</option>
          </select>
        </label>
      </div>
      <div className="cinema-quake-status" role="status">
        {stale && (
          <p className="cinema-notice">
            Source unavailable. Showing the last received reports.
          </p>
        )}
        {unavailable && !stale && (
          <p className="cinema-notice">{feed?.error || emptyText}</p>
        )}
        {coolingDown && <p>The source asked us to wait before retrying.</p>}
        {events.length > 0 && (
          <p>
            {Math.min(limit, events.length)} of {events.length.toLocaleString()}{" "}
            matching reports
          </p>
        )}
        {!events.length && !(unavailable && !stale) && <p>{emptyText}</p>}
      </div>
      {events.length > 0 && (
        <ul className="cinema-quake-list">
          {events.slice(0, limit).map((event) => {
            const place =
              typeof event.details?.place === "string" &&
              event.details.place.trim()
                ? event.details.place
                : event.title;
            const magnitude = finiteNumber(event.details?.magnitude);
            const depth = finiteNumber(event.details?.depth);
            const observed = eventTime(event.time);
            const content = (
              <>
                <span className="cinema-quake-magnitude">
                  {magnitude === undefined
                    ? "M —"
                    : `M ${magnitude.toFixed(1)}`}
                </span>
                <span className="cinema-quake-observation">
                  <strong>{place}</strong>
                  <small>
                    {observed ? (
                      <time dateTime={observed.iso}>{observed.label}</time>
                    ) : (
                      "Source time unreported"
                    )}
                    {depth !== undefined
                      ? ` · ${depth.toFixed(1)} km deep`
                      : ""}
                  </small>
                </span>
              </>
            );
            return (
              <li key={event.id}>
                {onSelect ? (
                  <button
                    type="button"
                    aria-pressed={selectedId === event.id}
                    onClick={() => onSelect(event)}
                  >
                    {content}
                    <ChevronRight size={15} aria-hidden="true" />
                  </button>
                ) : (
                  <a
                    href={
                      event.url?.startsWith("https://earthquake.usgs.gov/")
                        ? event.url
                        : sourceUrl
                    }
                    target="_blank"
                    rel="noreferrer"
                  >
                    {content}
                    <ArrowUpRight size={15} aria-hidden="true" />
                  </a>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {events.length > limit && (
        <button
          className="cinema-primary"
          type="button"
          onClick={() => setLimit((count) => count + pageSize)}
        >
          Show more earthquakes
        </button>
      )}
      <footer className="cinema-quake-credit">
        <a href={sourceUrl} target="_blank" rel="noreferrer">
          USGS earthquake map <ArrowUpRight size={13} aria-hidden="true" />
        </a>
        {checked && (
          <time dateTime={checked.iso}>Feed updated {checked.label}</time>
        )}
      </footer>
    </section>
  );
}
