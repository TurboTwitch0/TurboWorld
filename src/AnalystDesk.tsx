import { useEffect, useMemo, useRef, useState } from "react";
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
} from "lucide-react";
import type { ExtensionMode, FeedResult, Observation } from "./types";
import { createId } from "./id";
import { isContinuousWebcam } from "./cameras";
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
  items: Observation[];
  watchIds: string[];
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
    tag: "OBSERVED POSITION",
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
    const valid = data
      .filter(
        (p) =>
          p &&
          typeof p.id === "string" &&
          kinds.some((k) => k.id === p.kind) &&
          Object.hasOwn(formatLabels, p.format) &&
          ["newest", "name", "magnitude", "speed"].includes(p.sort),
      )
      .map((p) => ({
        ...p,
        filter: typeof p.filter === "string" ? p.filter.slice(0, 100) : "",
        wide: !!p.wide,
      }));
    return valid;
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
function numeric(value: unknown) {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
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
    return `M ${number(numeric(d.magnitude) || 0, 1)} · ${number(numeric(d.depth) || 0, 1)} km depth`;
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
  watchIds: string[],
  feeds: Record<string, FeedResult>,
) {
  let rows: Observation[];
  if (panel.kind === "watchlist")
    rows = items.filter((o) => watchIds.includes(o.id));
  else if (panel.kind === "news") rows = feeds.news?.items || [];
  else if (panel.kind === "quotes")
    rows = [
      ...(feeds.quotes?.items || []),
      ...(feeds.markets?.items || []).filter((o) => o.kind === "quotes"),
    ];
  else rows = items.filter((o) => o.kind === panel.kind);
  const q = panel.filter.toLowerCase().trim();
  if (q)
    rows = rows.filter((o) =>
      `${o.title} ${o.description} ${o.source}`.toLowerCase().includes(q),
    );
  return [...rows].sort((a, b) =>
    panel.sort === "name"
      ? a.title.localeCompare(b.title)
      : panel.sort === "magnitude"
        ? (numeric(b.details?.magnitude) || 0) -
          (numeric(a.details?.magnitude) || 0)
        : panel.sort === "speed"
          ? (numeric(b.details?.speed) || numeric(b.details?.velocity) || 0) -
            (numeric(a.details?.speed) || numeric(a.details?.velocity) || 0)
          : timeNumber(b.time) - timeNumber(a.time),
  );
}

function CameraPreview({ item }: { item: Observation }) {
  const [failed, setFailed] = useState(false);
  const d = item.details || {};
  const src = safeUrl(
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
                  ? "Open live stream"
                  : "Open camera source"}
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
    const highest = rows.reduce<Observation | null>(
      (best, o) =>
        !best || Number(o.details?.magnitude) > Number(best.details?.magnitude)
          ? o
          : best,
      null,
    );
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
              style={{ height: `${Math.max(4, (v / max) * 100)}%` }}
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
              Strongest · M {number(Number(highest.details?.magnitude) || 0, 1)}
            </span>
            <ArrowUpRight size={11} />
          </button>
        )}
      </div>
    );
  }
  if (kind === "flights")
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
            <b>
              {number(
                Math.round(
                  rows.reduce(
                    (sum, o) => sum + (numeric(o.details?.speed) || 0),
                    0,
                  ) /
                    Math.max(
                      1,
                      rows.filter(
                        (o) => numeric(o.details?.speed) !== undefined,
                      ).length,
                    ),
                ),
              )}
            </b>
            <span>Mean speed · kt</span>
          </div>
        </div>
        <p className="tw-desk-source-note">
          Public broadcasts within 250 nautical miles of the scan centre.
        </p>
      </div>
    );
  if (kind === "iss" && rows[0]) {
    const o = rows[0];
    return (
      <div className="tw-desk-figure">
        <button className="tw-desk-iss" onClick={() => onSelect(o)}>
          <Globe2 size={33} />
          <span>
            <b>{number(Number(o.details?.altitude) || 0)} km</b>
            <small>Observed altitude</small>
          </span>
          <ArrowUpRight size={12} />
        </button>
        <div className="tw-desk-figure-metrics">
          <div>
            <b>{number(Number(o.details?.velocity) || 0)}</b>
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
  if (kind === "weather" && rows[0]) {
    const o = rows[0],
      d = o.details || {};
    return (
      <div className="tw-desk-figure">
        <div className="tw-desk-main-number">
          <strong>
            {numeric(d.temperature_2m) !== undefined
              ? number(Number(d.temperature_2m), 1)
              : "—"}
            <em>°C</em>
          </strong>
          <span>{o.title}</span>
        </div>
        <div className="tw-desk-figure-metrics">
          <div>
            <b>
              {numeric(d.wind_speed_10m) !== undefined
                ? number(Number(d.wind_speed_10m), 1)
                : "—"}
            </b>
            <span>Wind · km/h</span>
          </div>
          <div>
            <b>
              {numeric(d.relative_humidity_2m) !== undefined
                ? number(Number(d.relative_humidity_2m))
                : "—"}
              %
            </b>
            <span>Humidity</span>
          </div>
          <div>
            <b>
              {numeric(d.cloud_cover) !== undefined
                ? number(Number(d.cloud_cover))
                : "—"}
              %
            </b>
            <span>Cloud cover</span>
          </div>
        </div>
      </div>
    );
  }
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

export default function AnalystDesk({
  items,
  watchIds,
  feeds,
  onSelect,
  onOpen,
  onNotify,
}: Props) {
  const [panels, setPanels] = useState<Panel[]>(readPanels);
  const [collapsed, setCollapsed] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [picker, setPicker] = useState(false);
  const [pickerQuery, setPickerQuery] = useState("");
  const [settings, setSettings] = useState<string | null>(null);
  const pickerRef = useRef<HTMLDivElement>(null);
  const board = useRef<HTMLDivElement>(null);
  const [justAdded, setJustAdded] = useState("");
  useEffect(() => {
    try {
      localStorage.setItem("turboworld.desk", JSON.stringify(panels));
    } catch {}
  }, [panels]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPicker(false);
        setSettings(null);
      }
    };
    const outside = (e: PointerEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node))
        setPicker(false);
    };
    window.addEventListener("keydown", key);
    document.addEventListener("pointerdown", outside);
    return () => {
      window.removeEventListener("keydown", key);
      document.removeEventListener("pointerdown", outside);
    };
  }, []);
  useEffect(() => {
    if (!justAdded || !board.current) return;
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
            panels.map((p) => [p.id, rowsFor(p, items, watchIds, feeds)]),
          ),
    [collapsed, panels, items, watchIds, feeds],
  );
  function patch(id: string, values: Partial<Panel>) {
    setPanels((old) => old.map((p) => (p.id === id ? { ...p, ...values } : p)));
  }
  function add(kind: Kind) {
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
    setJustAdded(id);
    setCollapsed(false);
    setPicker(false);
    onNotify(
      `${kinds.find((k) => k.id === kind)?.label || "New"} panel pinned to your desk`,
    );
  }
  function move(id: string, direction: number) {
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
    if (
      item.kind !== "news" &&
      item.kind !== "quotes" &&
      Number.isFinite(item.lat) &&
      Number.isFinite(item.lon)
    ) {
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
            : kind === "weather"
              ? "Select a location on the map to load its weather."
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
  const connected = Object.values(feeds).filter(
    (f) => f.status !== "unavailable",
  ).length;
  return (
    <section
      className={`tw-desk ${collapsed ? "is-collapsed" : ""} ${expanded ? "is-expanded" : ""}`}
      aria-label="Analyst desk"
    >
      <header className="tw-desk-header">
        <div className="tw-desk-title">
          <Pin size={13} />
          <span>PINNED</span>
          <b>{panels.length}</b>
          <i />
          <strong>ANALYST DESK</strong>
          <span className="tw-desk-network">
            <em />
            {connected} CONNECTED FEEDS
          </span>
        </div>
        <div className="tw-desk-header-actions">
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
              <div className="tw-desk-picker" id="tw-desk-picker">
                <div className="tw-desk-picker-heading">
                  <span>BUILD YOUR PERSPECTIVE</span>
                  <button
                    aria-label="Close panel picker"
                    onClick={() => setPicker(false)}
                  >
                    <X size={13} />
                  </button>
                </div>
                <label>
                  <Search size={13} />
                  <input
                    autoFocus
                    placeholder="Find a panel…"
                    value={pickerQuery}
                    onChange={(e) => setPickerQuery(e.target.value)}
                    aria-label="Find an analyst panel"
                  />
                </label>
                <div className="tw-desk-picker-list">
                  {kinds
                    .filter((k) =>
                      k.label.toLowerCase().includes(pickerQuery.toLowerCase()),
                    )
                    .map((k) => {
                      const Icon = k.icon;
                      const count =
                        k.id === "health"
                          ? Object.keys(feeds).length
                          : k.id === "watchlist"
                            ? watchIds.length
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
                          <em>{number(count)}</em>
                          <Plus size={12} />
                        </button>
                      );
                    })}
                </div>
              </div>
            )}
          </div>
          <button
            className="tw-desk-icon"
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
            aria-label={collapsed ? "Show analyst desk" : "Hide analyst desk"}
            aria-expanded={!collapsed}
            onClick={() => setCollapsed(!collapsed)}
          >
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
            const feed = feeds[panel.kind];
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
                  <h3>{meta.label}</h3>
                  <span>
                    {number(
                      panel.kind === "health"
                        ? Object.keys(feeds).length
                        : rows.length,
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
                      setPanels((old) => old.filter((p) => p.id !== panel.id));
                      if (settings === panel.id) setSettings(null);
                    }}
                  >
                    <X size={13} />
                  </button>
                </div>
                <div className="tw-desk-panel-toolbar">
                  <span>{meta.tag}</span>
                  <div>
                    {(Object.keys(formatLabels) as Format[]).map((format) => {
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
                </div>
                {settings === panel.id ? (
                  <div className="tw-desk-settings">
                    <label>
                      FILTER
                      <input
                        aria-label={`Filter ${meta.label} panel`}
                        placeholder="Name, source, keyword…"
                        value={panel.filter}
                        onChange={(e) =>
                          patch(panel.id, { filter: e.target.value })
                        }
                      />
                    </label>
                    <label>
                      SORT BY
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
                    <div className="tw-desk-settings-row">
                      <button
                        aria-label={`Move ${meta.label} panel left`}
                        disabled={index === 0}
                        onClick={() => move(panel.id, -1)}
                      >
                        <ArrowLeft size={12} />
                        Move left
                      </button>
                      <button
                        aria-label={`Move ${meta.label} panel right`}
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
                      <button onClick={() => setSettings(null)}>
                        <Check size={12} />
                        Done
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className={`tw-desk-panel-body format-${panel.format}`}>
                    {panel.kind === "health" ? (
                      <div className="tw-desk-health-list">
                        {Object.entries(feeds).map(([key, f]) => (
                          <button key={key} onClick={() => onOpen("sources")}>
                            <span
                              className={
                                f.status !== "unavailable"
                                  ? "connected"
                                  : "unavailable"
                              }
                            />
                            <div>
                              <b>
                                {key === "quotes"
                                  ? "Market quotes"
                                  : key.charAt(0).toUpperCase() + key.slice(1)}
                              </b>
                              <small>{f.source}</small>
                            </div>
                            <em>
                              {f.status !== "unavailable"
                                ? `${number(f.items.length)} records`
                                : "Unavailable"}
                            </em>
                          </button>
                        ))}
                      </div>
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
                            <th>OBSERVATION</th>
                            <th>DETAIL</th>
                            <th>UPDATED</th>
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
                                  {number(Number(o.details?.magnitude) || 0, 1)}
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
                  <time>{updated ? age(updated) : "Reference"}</time>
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
