import { useEffect, useId, useRef } from "react";
import { Clock, ExternalLink, Newspaper, TrendingUp, X } from "lucide-react";
import type { Observation } from "./types";
import "./source-detail-card.css";

function number(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function sourceLink(value?: string) {
  if (!value) return null;
  try {
    const parsed = new URL(value);
    return ["http:", "https:"].includes(parsed.protocol) &&
      !parsed.username &&
      !parsed.password
      ? parsed.href
      : null;
  } catch {
    return null;
  }
}

function sourceTime(value: unknown) {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? {
        iso: date.toISOString(),
        label: date.toLocaleString(undefined, {
          year: "numeric",
          month: "short",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          timeZoneName: "short",
        }),
      }
    : null;
}

/** RSS summaries and quote fields stay on TurboWorld; original pages are optional. */
export default function SourceDetailCard({
  item,
  onClose,
}: {
  item: Observation;
  onClose: () => void;
}) {
  const titleId = useId();
  const closeButton = useRef<HTMLButtonElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const previous =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    closeButton.current?.focus({ preventScroll: true });
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") close.current();
    };
    window.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("keydown", escape);
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, [item.id]);

  const quote = item.kind === "quotes";
  const details = item.details || {};
  const original = sourceLink(item.url);
  const time = sourceTime(item.time ?? details.providerUpdatedAt);
  const fetched = sourceTime(details.fetchedAt);
  const price = number(details.price);
  const change = number(details.changePercent);
  const currency =
    typeof details.currency === "string" && /^[A-Z]{3}$/.test(details.currency)
      ? details.currency
      : "USD";
  const money = (value: number) =>
    new Intl.NumberFormat(undefined, {
      style: "currency",
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: Math.abs(value) < 1 ? 6 : 2,
    }).format(value);
  const summary = String(item.description || "").trim();
  const metrics: [string, string | null][] = [
    [
      "24-hour open",
      number(details.open24h) === null
        ? null
        : money(details.open24h as number),
    ],
    [
      "24-hour high",
      number(details.high24h) === null
        ? null
        : money(details.high24h as number),
    ],
    [
      "24-hour low",
      number(details.low24h) === null ? null : money(details.low24h as number),
    ],
    [
      "24-hour volume",
      number(details.volume24h) === null
        ? null
        : `${(details.volume24h as number).toLocaleString(undefined, { maximumFractionDigits: 4 })} ${String(details.symbol || "")}`.trim(),
    ],
  ];

  return (
    <article
      className={`source-detail-card ${quote ? "source-detail-quote" : "source-detail-news"}`}
      aria-labelledby={titleId}
    >
      <header className="source-detail-header">
        <span>
          {quote ? <TrendingUp size={18} /> : <Newspaper size={18} />}
          {quote ? "Market quote" : "World news"}
        </span>
        <button
          ref={closeButton}
          onClick={onClose}
          aria-label="Close source details"
        >
          <X size={21} />
        </button>
      </header>
      <h2 id={titleId}>{item.title}</h2>
      <p className="source-detail-byline">{item.source}</p>
      {quote ? (
        <>
          <div className="source-quote-price">
            <span>
              {String(details.symbol || "")} / {currency}
            </span>
            <strong>
              {price === null ? "Price unavailable" : money(price)}
            </strong>
            {change !== null && (
              <p className={change < 0 ? "negative" : "positive"}>
                {change > 0 ? "+" : ""}
                {change.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                % <span>vs 24-hour open</span>
              </p>
            )}
          </div>
          <div className="source-detail-time">
            <Clock size={16} />
            <div>
              <span>Reported trade time</span>
              {time ? (
                <time dateTime={time.iso}>{time.label}</time>
              ) : (
                <strong>Not supplied by provider</strong>
              )}
            </div>
          </div>
          <dl className="source-quote-metrics">
            {metrics.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value ?? "Not supplied"}</dd>
              </div>
            ))}
          </dl>
          {fetched && (
            <p className="source-detail-caption">
              Quote retrieved{" "}
              <time dateTime={fetched.iso}>{fetched.label}</time>.
            </p>
          )}
          {typeof details.priceType === "string" && (
            <p className="source-detail-caption">
              Price type: {details.priceType}.
            </p>
          )}
        </>
      ) : (
        <>
          {time && (
            <div className="source-detail-time">
              <Clock size={16} />
              <div>
                <span>Published by {item.source}</span>
                <time dateTime={time.iso}>{time.label}</time>
              </div>
            </div>
          )}
          <p className="source-detail-summary">
            {summary ||
              "The publisher did not supply a summary for this story."}
          </p>
          <p className="source-detail-caption">Publisher RSS summary.</p>
        </>
      )}
      <footer className="source-detail-footer">
        <span>Source: {item.source}</span>
        {original && (
          <a href={original} target="_blank" rel="noopener noreferrer">
            {quote ? "View original quote" : "Read full story at source"}
            <ExternalLink size={16} />
          </a>
        )}
      </footer>
    </article>
  );
}
