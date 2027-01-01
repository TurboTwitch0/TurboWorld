import { byReading, meanSpeedKnots, numeric, speedKnots, strongestQuake } from "./analystValues.js";
import { useWeatherUnits, degrees, percentage, speed } from "./WeatherView";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useVisibleTime } from "./useVisibleTime";
import { feedsByName, positionTag, recordCount, sourceState } from "./atlasSourceState.js";
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  CloudSun,
  Database,
  Expand,
  Flame,
  Globe2,
  Grid2X2,
  LayoutDashboard,
  List,
  Pin,
  Plane,
  Plus,
  Search,
  Settings2,
  Ship,
  Star,
  Table2,
  TrendingUp,
  X,
  Zap,
  Wind,
  Download,
} from "lucide-react";
import type { ExtensionMode, FeedResult, Observation } from "./types";
import { createId } from "./id";
import { isContinuousWebcam } from "./cameras";
import { exploreItems } from "./explorer";
import { resultNavigation } from "./resultNavigation";
import { useReport, type Report } from "./useReport";
import { AirQualityPanel, SpaceWeatherPanel } from "./EnvironmentPanels";
import { download } from "./download";
import { toCSV } from "./workspace.js";
import "./analyst-desk.css";

type Kind =
  | "flights"
  | "earthquakes"
  | "events"
  | "cameras"
  | "iss"
  | "countries"
  | "power"
  | "ports"
  | "markets"
  | "watchlist"
  | "news"
  | "quotes"
  | "weather"
  | "airQuality"
  | "spaceWeather"
  | "health";
type Format = "list" | "table" | "tiles" | "figure";
type Sort = "newest" | "name" | "magnitude" | "speed";
type Panel = {
  id: string;
  kind: Kind;
  format: Format;
  sort: Sort;
  filter: string;
  wide: boolean;
};
type Props = {
  weather: Report;
  air: Report;
  paused: boolean;
  place?: string;
  items: Observation[];
  watchlist: Observation[];
  feeds: Record<string, FeedResult>;
  onSelect: (item: Observation) => void;
  onOpen: (mode: ExtensionMode) => void;
  onNotify: (s: string) => void;
};
const kinds: {
  id: Kind;
  label: string;
  tag: string;
  icon: typeof Activity;
  color: string;
}[] = [
  {
    id: "flights",
    label: "Aircraft",
    tag: "PUBLIC ADS-B",
    icon: Plane,
    color: "#32d4c4",
  },
  {
    id: "earthquakes",
    label: "Earthquakes",
    tag: "USGS · PAST 24H",
    icon: Activity,
    color: "#eeb16e",
  },
  {
    id: "events",
    label: "Natural events",
    tag: "NASA EONET",
    icon: Flame,
    color: "#e79287",
  },
  {
    id: "cameras",
    label: "Cameras",
    tag: "OPERATOR SOURCES",
    icon: Camera,
    color: "#67bdf0",
  },
  {
    id: "iss",
    label: "Space station",
    tag: "ISS POSITION",
    icon: Globe2,
    color: "#bba6f3",
  },
  {
    id: "countries",
    label: "Countries",
    tag: "REFERENCE ATLAS",
    icon: Globe2,
    color: "#77cfb3",
  },
  {
    id: "power",
    label: "Energy",
    tag: "REFERENCE LOCATIONS",
    icon: Zap,
    color: "#dfc983",
  },
  {
    id: "ports",
    label: "Ports",
    tag: "REFERENCE LOCATIONS",
    icon: Ship,
    color: "#71c6d6",
  },
  {
    id: "markets",
    label: "Exchanges",
    tag: "REFERENCE LOCATIONS",
    icon: TrendingUp,
    color: "#b5cc9e",
  },
  {
    id: "quotes",
    label: "Markets",
    tag: "PROVIDER QUOTES",
    icon: TrendingUp,
    color: "#b2d390",
  },
  {
    id: "weather",
    label: "Weather",
    tag: "MODELLED CONDITIONS",
    icon: CloudSun,
    color: "#8fcdda",
  },
  {
    id: "airQuality", label: "Air quality", tag: "CAMS · MODEL", icon: Wind, color: "#82e6ca",
  },
  {
    id: "spaceWeather", label: "Space weather", tag: "NOAA · KP", icon: Activity, color: "#b5b2ff",
  },
  {
    id: "watchlist",
    label: "Watchlist",
    tag: "YOUR SAVED ITEMS",
    icon: Star,
    color: "#e8d47e",
  },
  {
    id: "news",
    label: "World news",
    tag: "HEADLINES · NOT GEOLOCATED",
    icon: Globe2,
    color: "#8db7d0",
  },
  {
    id: "health",
    label: "Feed status",
    tag: "SOURCE CONNECTIONS",
    icon: Database,
    color: "#6fcbb7",
  },
];
const formatLabels: Record<Format, string> = {
  list: "List",
  table: "Table",
  tiles: "Tiles",
  figure: "Figures",
};
const formatIcons: Record<Format, typeof List> = {
  list: List,
  table: Table2,
  tiles: Grid2X2,
  figure: Activity,
};
const defaults: Panel[] = [
  {
    id: "desk-cameras",
    kind: "cameras",
    format: "tiles",
    sort: "newest",
    filter: "",
    wide: false,
  },
  {
    id: "desk-aircraft",
    kind: "flights",
    format: "table",
    sort: "speed",
    filter: "",
    wide: false,
  },
  {
    id: "desk-earthquakes",
    kind: "earthquakes",
    format: "figure",
    sort: "magnitude",
    filter: "",
    wide: false,
  },
  {
    id: "desk-news",
    kind: "news",
    format: "list",
    sort: "newest",
    filter: "",
    wide: false,
  },
];
function readPanels() {
  try {
    const data = JSON.parse(localStorage.getItem("turboworld.desk") || "null");
    if (!Array.isArray(data)) return defaults;
    const used = new Set<string>();
    const valid = data
      .filter(
        (p) =>
          p &&
          typeof p.id === "string" && p.id.length > 0 &&
          kinds.some((k) => k.id === p.kind) &&
          Object.hasOwn(formatLabels, p.format) &&
          ["newest", "name", "magnitude", "speed"].includes(p.sort),
      )
      .filter((p) => {
        if (used.has(p.id)) return false;
        used.add(p.id);
        return true;
      })
      .slice(0, 100)
      .map((p) => ({
        ...p,
        filter: typeof p.filter === "string" ? p.filter.slice(0, 100) : "",
        wide: !!p.wide,
      }));
    return valid.length || !data.length ? valid : defaults;
  } catch {
    return defaults;
  }
}
function safeUrl(value?: string) {
  try {
    const u = new URL(value || "");
    return ["https:", "http:"].includes(u.protocol) &&
      !u.username &&
      !u.password
      ? u.href
      : null;
  } catch {
    return null;
  }
}
function timeNumber(value?: string | number) {
  const t = new Date(value || 0).getTime();
  return Number.isFinite(t) ? t : 0;
}
function age(value?: string | number) {
  const t = timeNumber(value);
  if (!t) return "Reference";
  const diff = Math.max(0, Date.now() - t);
  return diff < 60000
    ? "Just now"
    : diff < 3600000
      ? `${Math.floor(diff / 60000)}m ago`
      : diff < 86400000
        ? `${Math.floor(diff / 3600000)}h ago`
        : `${Math.floor(diff / 86400000)}d ago`;
}
function number(value: number, decimals = 0) {
  return value.toLocaleString("en-US", { maximumFractionDigits: decimals });
}
function detail(item: Observation) {
  const d = item.details || {};
  if (item.kind === "flights") {
    const alt = numeric(d.altitude),
      speed = numeric(d.speed);
    return [
      typeof d.aircraftType === "string" ? d.aircraftType : "Aircraft",
      alt !== undefined ? `${number(alt)} ft` : null,
      speed !== undefined ? `${number(speed)} kt` : null,
    ]
      .filter(Boolean)
      .join(" · ");
  }
  if (item.kind === "earthquakes")
    return `M ${numeric(d.magnitude) ?? "—"} · ${numeric(d.depth) ?? "—"} km depth`;
  if (item.kind === "cameras")
    return isContinuousWebcam(item)
      ? "Continuous live webcam source"
      : d.mediaType === "hls"
        ? "Live-stream source"
        : d.mediaType === "clip"
          ? "Recent video clip"
          : d.mediaType === "snapshot"
            ? "Refreshing snapshot"
            : d.streamUrl
              ? "Direct camera source"
              : "Operator directory";
  if (item.kind === "quotes") {
    const price = numeric(d.price);
    return price !== undefined
      ? `${String(d.symbol || "")} · $${number(price, price < 1 ? 6 : 2)}`
      : item.description;
  }
  if (item.kind === "iss") return item.description;
  if (item.kind === "countries") return String(d.region || item.description);
  return item.description || item.source;
}
function rowsFor(
  panel: Panel,
  items: Observation[],
  watchlist: Observation[],
  feeds: Record<string, FeedResult>,
) {
  let rows: Observation[];
  if (panel.kind === "watchlist")
    rows = watchlist;
  else if (panel.kind === "news") rows = feeds.news?.items || [];
  else if (panel.kind === "quotes")
    rows = [
      ...(feeds.quotes?.items || []),
      ...(feeds.markets?.items || []).filter((o) => o.kind === "quotes"),
    ];
  else rows = items.filter((o) => o.kind === panel.kind);
  const q = panel.filter.toLowerCase().trim();
  // Reuse the directory's normalized, cached camera index. The desk should
  // accept the same share ID, station code or region as the map search.
  if (q && panel.kind === "cameras")
    return exploreItems(rows, { query: q, sort: panel.sort === "name" ? "az" : "recent" });
  if (q)
    rows = rows.filter((o) =>
      `${o.title} ${o.description} ${o.source}`.toLowerCase().includes(q),
    );
  return [...rows].sort((a, b) =>
    panel.sort === "name"
      ? a.title.localeCompare(b.title)
      : panel.sort === "magnitude"
        ? byReading(numeric(a.details?.magnitude), numeric(b.details?.magnitude))
        : panel.sort === "speed"
          ? byReading(speedKnots(a), speedKnots(b))
          : timeNumber(b.time) - timeNumber(a.time),
  );
}

function CameraPreview({ item }: { item: Observation }) {
  const [failed, setFailed] = useState(false);
  const d = item.details || {};
  // A plain thumbnail cannot bound a motion JPEG stream or distinguish
  // an operator's outage card from a photo. Let the player check those.
  const src = d.playerOnlyImage ? "" : safeUrl(
    String(
      d.snapshotUrl ||
        d.imageUrl ||
        (d.mode === "image" ? d.streamUrl : "") ||
        "",
    ),
  );
  return (
    <span className="tw-desk-camera-preview">
      {src && !failed ? (
        <img
          src={src}
          alt={item.title}
          loading="lazy"
          onError={() => setFailed(true)}
        />
      ) : (
        <span>
          <Camera size={18} />
          <small>
            {failed
              ? "Preview unavailable"
              : isContinuousWebcam(item)
                ? "Open live webcam"
                : d.mediaType === "hls"
                  ? "Open HLS player"
                  : d.mediaType === "snapshot" ? "View snapshot" : "Open camera source"}
          </small>
        </span>
      )}
      <i>
        {isContinuousWebcam(item)
          ? "LIVE WEBCAM SOURCE"
          : d.mediaType === "hls"
            ? "HLS STREAM"
            : d.mediaType === "clip"
              ? "RECENT CLIP"
              : d.mediaType === "snapshot"
                ? "SNAPSHOT"
                : "CAMERA"}
      </i>
    </span>
  );
}

function WeatherFigure({ item }: { item: Observation }) {
  const { fahrenheit } = useWeatherUnits();
  const d = item.details || {};
  return (
    <div className="tw-desk-figure">
      <div className="tw-desk-main-number">
        <strong>{degrees(d.temperature_2m, fahrenheit)}</strong>
        <span>{item.title}</span>
      </div>
      <div className="tw-desk-figure-metrics">
        <div>
          <b>{speed(d.wind_speed_10m, fahrenheit) ?? "—"}</b>
          <span>Wind</span>
        </div>
        <div>
          <b>{percentage(d.relative_humidity_2m) ?? "—"}</b>
          <span>Humidity</span>
        </div>
        <div>
          <b>{percentage(d.cloud_cover) ?? "—"}</b>
          <span>Cloud cover</span>
        </div>
      </div>
    </div>
  );
}

function Figure({
  kind,
  rows,
  onSelect,
}: {
  kind: Kind;
  rows: Observation[];
  onSelect: (item: Observation) => void;
}) {
  if (kind === "quotes")
    return (
      <div className="tw-desk-quote-grid">
        {rows.slice(0, 6).map((o) => {
          const d = o.details || {},
            change = numeric(d.changePercent);
          return (
            <button
              key={o.id}
              className="tw-desk-quote"
              onClick={() => onSelect(o)}
            >
              <span>
                {String(d.symbol || o.title)}
                <ArrowUpRight size={10} />
              </span>
              <strong>
                {numeric(d.price) !== undefined
                  ? `$${number(Number(d.price), Number(d.price) < 1 ? 6 : 2)}`
                  : "—"}
              </strong>
              <small
                className={
                  change !== undefined && change < 0 ? "negative" : "positive"
                }
              >
                {change !== undefined
                  ? `${change >= 0 ? "+" : ""}${number(change, 2)}% · 24H`
                  : age(o.time)}
              </small>
            </button>
          );
        })}
      </div>
    );
  if (kind === "earthquakes") {
    const highest = strongestQuake(rows);
    const bins = Array.from(
      { length: 24 },
      (_, i) =>
        rows.filter((o) => {
          const hours = (Date.now() - timeNumber(o.time)) / 3600000;
          return hours >= 23 - i && hours < 24 - i;
        }).length,
    );
    const max = Math.max(1, ...bins);
    return (
      <div className="tw-desk-figure">
        <div className="tw-desk-main-number">
          <strong>{number(rows.length)}</strong>
          <span>earthquakes reported</span>
        </div>
        <div
          className="tw-desk-spark-bars"
          role="img"
          aria-label="Hourly earthquake report counts over the past 24 hours"
        >
          {bins.map((v, i) => (
            <span
              key={i}
              title={`${23 - i}h ago · ${v} reports`}
              style={{ height: `${(v / max) * 100}%` }}
            />
          ))}
        </div>
        <div className="tw-desk-chart-axis">
          <span>−24H</span>
          <span>NOW</span>
        </div>
        {highest && (
          <button
            className="tw-desk-metric-link"
            onClick={() => onSelect(highest)}
          >
            <Activity size={12} />
            <span>
              Strongest · M {number(highest.details.magnitude, 1)}
            </span>
            <ArrowUpRight size={11} />
          </button>
        )}
      </div>
    );
  }
  if (kind === "flights") {
    const mean = meanSpeedKnots(rows);
    return (
      <div className="tw-desk-figure">
        <div className="tw-desk-main-number">
          <strong>{number(rows.length)}</strong>
          <span>aircraft in scan area</span>
        </div>
        <div className="tw-desk-figure-metrics">
          <div>
            <b>{rows.filter((o) => o.details?.military === true).length}</b>
            <span>Military flagged</span>
          </div>
          <div>
            <b>{rows.filter((o) => !!o.details?.emergency).length}</b>
            <span>Emergency flags</span>
          </div>
          <div>
            <b>{mean === undefined ? "—" : number(mean)}</b>
            <span>Mean speed · kt</span>
          </div>
        </div>
        <p className="tw-desk-source-note">
          Public broadcasts within 250 nautical miles of the scan centre.
        </p>
      </div>
    );
  }
  if (kind === "iss" && rows[0]) {
    const o = rows[0];
    const altitude = numeric(o.details?.altitude);
    const velocity = numeric(o.details?.velocity);
    return (
      <div className="tw-desk-figure">
        <button className="tw-desk-iss" onClick={() => onSelect(o)}>
          <Globe2 size={33} />
          <span>
            <b>{altitude === undefined ? "—" : `${number(altitude)} km`}</b>
            <small>{o.details?.modelBased ? "Estimated altitude" : "Reported altitude"}</small>
          </span>
          <ArrowUpRight size={12} />
        </button>
        <div className="tw-desk-figure-metrics">
          <div>
            <b>{velocity === undefined ? "—" : number(velocity)}</b>
            <span>Speed · km/h</span>
          </div>
          <div>
            <b>{o.lat.toFixed(2)}°</b>
            <span>Latitude</span>
          </div>
          <div>
            <b>{o.lon.toFixed(2)}°</b>
            <span>Longitude</span>
          </div>
        </div>
      </div>
    );
  }
  if (kind === "weather" && rows[0]) return <WeatherFigure item={rows[0]} />;
  const grouped = Object.entries(
    rows.reduce<Record<string, number>>((counts, o) => {
      const name =
        kind === "events"
          ? String(o.details?.categoryTitle || "Other events")
          : kind === "cameras"
            ? String(o.details?.mediaType || o.details?.mode || "External")
            : kind === "countries"
              ? String(o.details?.region || "Other")
              : o.kind;
      counts[name] = (counts[name] || 0) + 1;
      return counts;
    }, {}),
  ).sort((a, b) => b[1] - a[1]);
  return (
    <div className="tw-desk-figure">
      <div className="tw-desk-main-number">
        <strong>{number(rows.length)}</strong>
        <span>
          {kind === "watchlist"
            ? "saved observations"
            : kind === "cameras"
              ? "camera sources"
              : "available records"}
        </span>
      </div>
      <div className="tw-desk-category-bars">
        {grouped.slice(0, 4).map(([name, count]) => (
          <div key={name}>
            <span>
              {name}
              <b>{number(count)}</b>
            </span>
            <i
              style={{
                width: `${Math.max(2, (count / Math.max(rows.length, 1)) * 100)}%`,
              }}
            />
          </div>
        ))}
      </div>
    </div>
  );
}

function FeedStatus({ feeds, paused, onOpen }: Pick<Props, "feeds" | "paused" | "onOpen">) {
  const now = useVisibleTime(!paused);
  return (
    <div className="tw-desk-health-list">
      {Object.entries(feedsByName).map(([key, name]) => {
        const feed = feeds[key];
        if (!feed && key === "ships") return null;
        const state = sourceState(key, feed, paused, now);
        const connected = state === "Connected";
        return (
          <button key={key} onClick={() => onOpen("sources")}>
            <span className={connected ? "connected" : "unavailable"} />
            <div>
              <b>{name}</b>
              {feed && <small>{feed.source}</small>}
            </div>
            <em>{connected ? recordCount(feed.items.length) : state}</em>
          </button>
        );
      })}
    </div>
  );
}

export default function AnalystDesk({
  air,
  weather,
  paused,
  place,
  items,
  watchlist,
  feeds,
  onSelect,
  onOpen,
  onNotify,
}: Props) {
  const [panels, setPanels] = useState<Panel[]>(readPanels);
  const [collapsed, setCollapsed] = useState(true);
  const space = useReport(!collapsed && panels.some(p => p.kind === "spaceWeather")
    ? "/api/feed?kind=spaceWeather" : undefined, { paused });
  const [expanded, setExpanded] = useState(false);
  const [picker, setPicker] = useState(false);
  const [pickerQuery, setPickerQuery] = useState("");
  const [settings, setSettings] = useState<string | null>(null);
  const pickerRef = useRef<HTMLDivElement>(null);
  const board = useRef<HTMLDivElement>(null);
  const desk = useRef<HTMLElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  const [justAdded, setJustAdded] = useState("");
  // Preserve the editing context when a reorder moves a card off screen or
  // removes the focused button. Never scroll the page underneath the desk.
  const nextFocus = useRef<{ index: number; edit?: boolean } | null>(null);
  useLayoutEffect(() => {
    const request = nextFocus.current;
    if (!request || !board.current) return;
    nextFocus.current = null;
    const row = board.current;
    const panel = row.children[Math.min(request.index, panels.length - 1)];
    const focus = panel?.querySelector<HTMLElement>(request.edit ? ".tw-desk-settings-row button:not(:disabled)" : "h3")
      ?? row.querySelector<HTMLElement>(".tw-desk-empty-board button");
    focus?.focus({ preventScroll: true });
    if (panel) {
      const bounds = row.getBoundingClientRect();
      const target = panel.getBoundingClientRect();
      if (target.left < bounds.left || target.right > bounds.right)
        row.scrollBy({ left: target.left - bounds.left - 8 });
    }
  }, [panels]);
  const available = kinds.filter(k => k.label.toLowerCase().includes(pickerQuery.toLowerCase().trim()));

  useEffect(() => {
    if (!picker || !dialog.current) return;
    const menu = dialog.current;
    menu.showModal();
    menu.querySelector("input")?.focus();
    return () => {
      menu.close();
      pickerRef.current?.querySelector<HTMLButtonElement>(".tw-desk-add")?.focus({ preventScroll: true });
    };
  }, [picker]);
  useEffect(() => {
    const row = board.current;
    if (!row || collapsed) return;
    function update() {
      if (!row) return;
      const left = row.scrollLeft > 1;
      const right = row.scrollWidth - row.scrollLeft > row.clientWidth + 1;
      setEdges(prev => prev.left === left && prev.right === right ? prev : { left, right });
    }
    const resize = new ResizeObserver(update);
    resize.observe(row);
    row.addEventListener("scroll", update, { passive: true });
    update();
    return () => {
      resize.disconnect();
      row.removeEventListener("scroll", update);
    };
  }, [panels, collapsed]);
  function scrollPanel(direction: number) {
    if (!board.current) return;
    const row = board.current;
    const first = row.getBoundingClientRect().left + 8;
    const positions = Array.from(row.children).map(child =>
      child.getBoundingClientRect().left - first);
    const amount = direction === 1
      ? positions.find(x => x > 2) : positions.reverse().find(x => x < -2);
    row.scrollBy({
      left: amount ?? direction * row.clientWidth,
      behavior: window.matchMedia("(prefers-reduced-motion:reduce)").matches ? "auto" : "smooth",
    });
  }
  const savedPanels = useRef(panels);
  useEffect(() => {
    if (panels === savedPanels.current) return;
    try {
      localStorage.setItem("turboworld.desk", JSON.stringify(panels));
      savedPanels.current = panels;
    } catch { onNotify("Desk changes are only in memory. Check available storage."); }
  }, [panels]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || document.querySelector(".tw-ext-dialog")) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        if (dialog.current?.open) e.preventDefault();
        else if (board.current && document.querySelector<HTMLElement>(".map-area")?.checkVisibility?.({ visibilityProperty: true }) === false) {
          e.preventDefault();
          setCollapsed(true);
          requestAnimationFrame(() => document.querySelector<HTMLInputElement>('.map-search input')?.focus());
        }
        return;
      }
      if (e.key !== "Escape") return;
      if (pickerRef.current?.querySelector(".tw-desk-picker")) {
        e.preventDefault();
        setPicker(false);
      } else {
        const active = board.current?.querySelector<HTMLButtonElement>('.tw-desk-panel-header button[aria-expanded="true"]');
        if (!active) {
          if (board.current && desk.current?.contains(document.activeElement)) {
            e.preventDefault();
            setCollapsed(true);
            toggle.current?.focus();
          }
          return;
        }
        e.preventDefault();
        setSettings(null);
        active.focus();
      }
    };
    const outside = (e: PointerEvent) => {
      if (!(e.target instanceof Element)) return;
      if (pickerRef.current && !pickerRef.current.contains(e.target)) setPicker(false);
      if (board.current && !desk.current?.contains(e.target) && e.target.closest(".topbar, .nav-rail")) {
        setCollapsed(true);
        setSettings(null);
      }
    };
    window.addEventListener("keydown", key, true);
    document.addEventListener("pointerdown", outside);
    return () => {
      window.removeEventListener("keydown", key, true);
      document.removeEventListener("pointerdown", outside);
    };
  }, []);
  useEffect(() => {
    if (!justAdded || !board.current) return;
    board.current.lastElementChild?.querySelector<HTMLElement>("h3")?.focus({ preventScroll: true });
    board.current.scrollTo({
      left: board.current.scrollWidth,
      behavior: window.matchMedia("(prefers-reduced-motion:reduce)").matches
        ? "auto"
        : "smooth",
    });
  }, [justAdded]);
  const panelRows = useMemo(
    () =>
      collapsed
        ? {}
        : Object.fromEntries(
            panels.map((p) => [p.id, rowsFor(p, items, watchlist, feeds)]),
          ),
    [collapsed, panels, items, watchlist, feeds],
  );
  function patch(id: string, values: Partial<Panel>) {
    setPanels((old) => old.map((p) => (p.id === id ? { ...p, ...values } : p)));
  }
  function add(kind: Kind) {
    if (panels.length >= 100) {
      onNotify("Remove a panel before adding another. The desk can hold 100 panels.");
      return;
    }
    const id = createId();
    setPanels((old) => [
      ...old,
      {
        id,
        kind,
        format: kind === "health" || kind === "quotes" ? "figure" : "list",
        sort: "newest",
        filter: "",
        wide: false,
      },
    ]);
    setPickerQuery("");
    setSettings(null);
    setJustAdded(id);
    setCollapsed(false);
    setPicker(false);
    onNotify(
      `${kinds.find((k) => k.id === kind)?.label || "New"} panel pinned to your desk`,
    );
  }
  function move(id: string, direction: number) {
    nextFocus.current = { index: panels.findIndex(p => p.id === id) + direction, edit: true };
    setPanels((old) => {
      const next = [...old],
        index = next.findIndex((p) => p.id === id),
        target = index + direction;
      if (target < 0 || target >= next.length) return old;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }
  function activate(item: Observation) {
    if (item.kind === "news" || item.kind === "quotes" ||
        (Number.isFinite(item.lat) && Number.isFinite(item.lon))) {
      setExpanded(false);
      if (window.innerWidth <= 900 || window.innerHeight <= 800) setCollapsed(true);
      onSelect(item);
      return;
    }
    const url = safeUrl(item.url);
    if (url) window.open(url, "_blank", "noopener,noreferrer");
    else onNotify("This source has no location or external link.");
  }
  function empty(kind: Kind) {
    return (
      <div className="tw-desk-empty">
        {kind === "watchlist" ? (
          <Star size={23} />
        ) : kind === "cameras" ? (
          <Camera size={23} />
        ) : (
          <Database size={23} />
        )}
        <b>
          {kind === "watchlist"
            ? "Your perspective starts here"
            : kind === "quotes"
              ? "No market feed connected"
              : "No matching observations"}
        </b>
        <p>
          {kind === "watchlist"
            ? "Save an observation from the map to follow it here."
            : kind === "weather" || kind === "airQuality"
              ? "Select a place or airport to load its local forecast."
              : "Change the filter or check the source connection."}
        </p>
        <button
          onClick={() =>
            onOpen(
              kind === "cameras"
                ? "cameras"
                : kind === "watchlist"
                  ? "workspace"
                  : "sources",
            )
          }
        >
          {kind === "cameras"
            ? "Open camera wall"
            : kind === "watchlist"
              ? "Open workspace"
              : "View sources"}
          <ArrowUpRight size={11} />
        </button>
      </div>
    );
  }
  return (
    <section
      className={`tw-desk ${collapsed ? "is-collapsed" : ""} ${expanded ? "is-expanded" : ""}`}
      ref={desk}
      aria-label="Analyst desk"
    >
      <header className="tw-desk-header">
        <div className="tw-desk-title">
          <Pin size={13} />
          <span>PINNED</span>
          <b>{panels.length}</b>
          <i />
          <strong>ANALYST DESK</strong>
        </div>
        <div className="tw-desk-header-actions">
          {!collapsed && (edges.left || edges.right) && (
            <div className="tw-desk-navigation">
              <button className="tw-desk-icon" disabled={!edges.left} onClick={() => scrollPanel(-1)}
                aria-label="Previous analyst panel"><ArrowLeft /></button>
              <button className="tw-desk-icon" disabled={!edges.right} onClick={() => scrollPanel(1)}
                aria-label="Next analyst panel"><ArrowRight /></button>
            </div>
          )}
          <button
            className="tw-desk-workspace"
            onClick={() => onOpen("workspace")}
          >
            Workspace
            <ArrowUpRight size={11} />
          </button>
          <div ref={pickerRef} className="tw-desk-add-wrap">
            <button
              className={`tw-desk-add ${picker ? "active" : ""}`}
              onClick={() => setPicker(!picker)}
              aria-expanded={picker}
              aria-controls="tw-desk-picker"
            >
              <Plus size={12} />
              Add panel
            </button>
            {picker && (
              <dialog className="tw-desk-picker" id="tw-desk-picker" ref={dialog} aria-label="Add analyst panel"
                onCancel={() => setPicker(false)}
                onClick={event => {
                  if (event.target !== event.currentTarget) return;
                  const rect = event.currentTarget.getBoundingClientRect();
                  if (event.clientX < rect.left || event.clientX > rect.right ||
                      event.clientY < rect.top || event.clientY > rect.bottom) setPicker(false);
                }}
                onKeyDown={event => resultNavigation(event, "input", ".tw-desk-picker-list > button")}>
                <div className="tw-desk-picker-heading">
                  <span>Add an analyst panel</span>
                  <button
                    aria-label="Close panel picker"
                    onClick={() => {
                      setPicker(false);
                    }}
                  >
                    <X size={13} />
                  </button>
                </div>
                <label>
                  <Search size={13} />
                  <input
                    placeholder="Find a panel…"
                    value={pickerQuery}
                    onChange={(e) => setPickerQuery(e.target.value)}
                    aria-label="Find an analyst panel"
                  />
                </label>
                <div className="tw-desk-picker-list">
                  {!available.length && <p role="status">No panels match this search.</p>}
                  {available.map((k) => {
                      const Icon = k.icon;
                      const count =
                        k.id === "health"
                          ? Object.keys(feeds).length
                          : k.id === "watchlist"
                            ? watchlist.length
                            : k.id === "news"
                              ? feeds.news?.items.length || 0
                              : k.id === "quotes"
                                ? feeds.quotes?.items.length || 0
                                : items.filter((o) => o.kind === k.id).length;
                      return (
                        <button key={k.id} onClick={() => add(k.id)}>
                          <Icon size={16} style={{ color: k.color }} />
                          <span>
                            <b>{k.label}</b>
                            <small>{k.tag}</small>
                          </span>
                          {!(["spaceWeather", "airQuality"].includes(k.id)) && <em>{number(count)}</em>}
                          <Plus size={12} />
                        </button>
                      );
                    })}
                </div>
              </dialog>
            )}
          </div>
          <button
            className="tw-desk-icon tw-desk-expand"
            aria-label={
              expanded ? "Reduce analyst desk" : "Expand analyst desk"
            }
            onClick={() => {
              setExpanded(!expanded);
              setCollapsed(false);
            }}
          >
            <Expand size={13} />
          </button>
          <button
            className="tw-desk-icon"
            ref={toggle}
            aria-label={collapsed ? "Show analyst desk" : "Hide analyst desk"}
            aria-expanded={!collapsed}
            onClick={() => { setSettings(null); setCollapsed(!collapsed); }}
          >
            {collapsed && <span className="tw-desk-open-label">Analyst desk</span>}
            {collapsed ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          </button>
        </div>
      </header>
      {!collapsed && (
        <div className="tw-desk-board" ref={board}>
          {panels.map((panel, index) => {
            const meta = kinds.find((k) => k.id === panel.kind)!;
            const Icon = meta.icon;
            const rows = panelRows[panel.id] || [];
            const special = ["health", "airQuality", "spaceWeather"].includes(panel.kind);
            const report = panel.kind === "spaceWeather" ? space : panel.kind === "airQuality" ? air
              : panel.kind === "weather" ? weather : undefined;
            const feed = report?.data || feeds[panel.kind];
            const sources = [...new Set(rows.map((o) => o.source))];
            const updated =
              feed?.updatedAt ||
              rows
                .map((o) => o.time)
                .filter(Boolean)
                .sort((a, b) => timeNumber(b) - timeNumber(a))[0];
            return (
              <article
                key={panel.id}
                className={`tw-desk-panel ${panel.wide ? "is-wide" : ""}`}
                style={
                  { "--tw-panel-color": meta.color } as React.CSSProperties
                }
                aria-label={`${meta.label} analyst panel`}
              >
                <div className="tw-desk-panel-header">
                  <Icon size={14} />
                  <h3 tabIndex={-1}>{meta.label}</h3>
                  <span>
                    {number(
                      panel.kind === "health"
                        ? Object.keys(feeds).length
                        : report?.data?.items.length ?? rows.length,
                    )}
                  </span>
                  <button
                    className="tw-desk-icon"
                    onClick={() =>
                      setSettings(settings === panel.id ? null : panel.id)
                    }
                    aria-label={`Configure ${meta.label} panel`}
                    aria-expanded={settings === panel.id}
                  >
                    <Settings2 size={12} />
                  </button>
                  <button
                    className="tw-desk-icon"
                    aria-label={`Remove ${meta.label} panel`}
                    onClick={() => {
                      nextFocus.current = { index };
                      setPanels((old) => old.filter((p) => p.id !== panel.id));
                      if (settings === panel.id) setSettings(null);
                    }}
                  >
                    <X size={13} />
                  </button>
                </div>
                {settings !== panel.id && <div className="tw-desk-panel-toolbar">
                  <span>{panel.kind === "iss" ? positionTag(rows[0]) : meta.tag}</span>
                  <div>
                    {!special && (Object.keys(formatLabels) as Format[]).map((format) => {
                      const I = formatIcons[format];
                      return (
                        <button
                          key={format}
                          title={formatLabels[format]}
                          aria-label={`${meta.label}: ${formatLabels[format]} view`}
                          aria-pressed={panel.format === format}
                          className={panel.format === format ? "active" : ""}
                          onClick={() => patch(panel.id, { format })}
                        >
                          <I size={11} />
                        </button>
                      );
                    })}
                  </div>
                </div>}
                {settings === panel.id ? (
                  <div className="tw-desk-settings">
                    {!special && <>
                    <label>
                      FILTER
                      <input
                        aria-label={`Filter ${meta.label} panel`}
                        placeholder="Name, source, keyword…" maxLength={100}
                        value={panel.filter}
                        onChange={(e) =>
                          patch(panel.id, { filter: e.target.value })
                        }
                      />
                    </label>
                    <label>
                      SORT
                      <select
                        aria-label={`Sort ${meta.label} panel`}
                        value={panel.sort}
                        onChange={(e) =>
                          patch(panel.id, { sort: e.target.value as Sort })
                        }
                      >
                        <option value="newest">Newest observation</option>
                        <option value="name">Name A–Z</option>
                        <option value="magnitude">
                          Magnitude · high to low
                        </option>
                        <option value="speed">Speed · high to low</option>
                      </select>
                    </label>
                    <button type="button" className="tw-desk-export" disabled={!rows.length}
                      onClick={() => {
                        download(`turboworld-${panel.kind}.csv`,
                          toCSV(rows.map(row => ({ ...row, summary: detail(row) })),
                            ["id", "title", "kind", "lat", "lon", "source", "time", "summary", "url"]),
                          "text/csv;charset=utf-8");
                        onNotify(`Exported ${rows.length} matching rows.`);
                      }}><Download size={14} /> Export filtered CSV</button>
                    </>}
                    <div className="tw-desk-settings-row">
                      <button
                        aria-label={`Move left · ${meta.label} panel`}
                        disabled={index === 0}
                        onClick={() => move(panel.id, -1)}
                      >
                        <ArrowLeft size={12} />
                        Move left
                      </button>
                      <button
                        aria-label={`Move right · ${meta.label} panel`}
                        disabled={index === panels.length - 1}
                        onClick={() => move(panel.id, 1)}
                      >
                        Move right
                        <ArrowRight size={12} />
                      </button>
                    </div>
                    <div className="tw-desk-settings-row">
                      <button
                        onClick={() => patch(panel.id, { wide: !panel.wide })}
                      >
                        <Expand size={12} />
                        {panel.wide ? "Compact width" : "Wide panel"}
                      </button>
                      <button onClick={event => {
                        event.currentTarget.closest("article")?.querySelector<HTMLButtonElement>('[aria-expanded="true"]')?.focus();
                        setSettings(null);
                      }}>
                        <Check size={12} />
                        Done
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className={`tw-desk-panel-body format-${panel.format}`}>
                    {panel.kind === "health" ? (
                      <FeedStatus feeds={feeds} paused={paused} onOpen={onOpen} />
                    ) : panel.kind === "spaceWeather" ? (
                      <SpaceWeatherPanel report={space} />
                    ) : panel.kind === "airQuality" && place ? (
                      <AirQualityPanel report={air} place={place} />
                    ) : rows.length === 0 ? (
                      empty(panel.kind)
                    ) : panel.format === "figure" ? (
                      <Figure
                        kind={panel.kind}
                        rows={rows}
                        onSelect={activate}
                      />
                    ) : panel.format === "table" ? (
                      <table className="tw-desk-table">
                        <thead>
                          <tr>
                            <th>ITEM</th>
                            <th>DETAIL</th>
                            <th>AGE</th>
                          </tr>
                        </thead>
                        <tbody>
                          {rows.slice(0, 40).map((o) => (
                            <tr key={o.id}>
                              <td>
                                <button onClick={() => activate(o)}>
                                  {o.title}
                                  <ArrowUpRight size={9} />
                                </button>
                              </td>
                              <td>{detail(o)}</td>
                              <td>{age(o.time)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    ) : panel.format === "tiles" ? (
                      <div className="tw-desk-tiles">
                        {rows.slice(0, 20).map((o) => (
                          <button key={o.id} onClick={() => activate(o)}>
                            {panel.kind === "cameras" && (
                              <CameraPreview item={o} />
                            )}
                            <div>
                              <Icon size={12} />
                              <strong>{o.title}</strong>
                              <ArrowUpRight size={9} />
                            </div>
                            <p>{detail(o)}</p>
                            <small>{age(o.time)}</small>
                          </button>
                        ))}
                      </div>
                    ) : (
                      <div className="tw-desk-list">
                        {rows.slice(0, 30).map((o) => (
                          <button key={o.id} onClick={() => activate(o)}>
                            <span className="tw-desk-row-icon">
                              {o.kind === "earthquakes" ? (
                                <b>
                                  {numeric(o.details?.magnitude) === undefined ? "—" : number(Number(o.details?.magnitude), 1)}
                                </b>
                              ) : (
                                <Icon size={13} />
                              )}
                            </span>
                            <div>
                              <strong>{o.title}</strong>
                              <small>{detail(o)}</small>
                            </div>
                            <time>{age(o.time)}</time>
                            <ArrowUpRight size={10} />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                <footer className="tw-desk-panel-footer">
                  <span title={sources.join(" · ")}>
                    {panel.kind === "health"
                      ? "PUBLIC PROVIDER STATUS"
                      : sources[0] || feed?.source || "YOUR WORKSPACE"}
                    {sources.length > 1 ? ` +${sources.length - 1}` : ""}
                  </span>
                  <time>{panel.kind === "health" ? paused ? "Paused" : "Auto refresh"
                    : report?.loading ? "Loading…" : report?.error || feed?.status === "unavailable" || feed?.stale
                    ? feed?.items.length ? "Last known" : "Unavailable"
                    : paused && feed ? "Paused" : feed?.partial ? "Partial" : updated ? age(updated) : "Reference"}</time>
                </footer>
              </article>
            );
          })}
          {!panels.length && (
            <div className="tw-desk-empty-board">
              <LayoutDashboard size={25} />
              <h3>Your desk, your perspective.</h3>
              <p>
                Add a panel to start following the observations that matter.
              </p>
              <button onClick={() => setPicker(true)}>
                <Plus size={13} />
                Add your first panel
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
