import { partialFeedNote } from "./feed-state.js";
import { RefreshCw } from "lucide-react";
import { useOnline } from "./useOnline";
import { useVisibleTime } from "./useVisibleTime";
import { feedsByName, recordCount, sourceState } from "./atlasSourceState.js";
import type { FeedResult } from "./types";

const utc = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC", month: "short", day: "numeric",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});

type Props = {
  feeds: Record<string, FeedResult>;
  paused: boolean;
  refreshing: boolean;
  onCheck: () => void;
};

export default function AtlasSourceHealth({ feeds, paused, refreshing, onCheck }: Props) {
  const online = useOnline();
  const now = useVisibleTime(!paused && online);
  return (
    <section className="atlas-source-health" aria-label="Atlas connections">
      <div className="tw-ext-section-title">
        <h3>Atlas connections</h3>
        <button type="button" disabled={refreshing || !online} className="tw-ext-secondary" onClick={onCheck}>
          <RefreshCw size={16} className={refreshing ? "spinning" : ""} />
          {!online ? "Offline" : refreshing ? "Checking…" : "Check feeds"}
        </button>
      </div>
      <p>Times show the most recent successful fetch in UTC. Camera counts refer to directory listings.
        Playback is checked when you open a camera.</p>
      <ul>
        {Object.entries(feedsByName).map(([key, name]) => {
          const feed = feeds[key];
          if (key === "ships" && !feed) return null;
          const state = !online && !feed?.items.length ? "Offline" : sourceState(key, feed, paused, now);
          const fetched = feed && (feed.status !== "unavailable" || feed.items.length)
            ? Date.parse(feed.updatedAt) : NaN;
          return (
            <li key={key}>
              <strong>{name}</strong>
              <span data-state={state}>{state}</span>
              {feed && (
                <div>
                  {feed.source}
                  {Number.isFinite(fetched) && (
                    <> · {recordCount(feed.items.length)} · <time dateTime={feed.updatedAt}>{utc.format(fetched)} UTC</time></>
                  )}
                  {partialFeedNote(feed) && <small>{partialFeedNote(feed)}</small>}
                  {feed.error && <small>{feed.error}</small>}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
