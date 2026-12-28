import { useEffect, useState } from "react";
import {
  ArrowLeftRight,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Expand,
  Pause,
  Play,
  Satellite,
  RotateCcw,
} from "lucide-react";
import {
  latestSatelliteDate,
  satellitePlaybackWindow,
  SATELLITE_START_DATE,
  shiftSatelliteDate,
  validSatelliteDate,
} from "./satelliteImagery";
import "./satellite-timeline.css";

type Props = {
  date?: string;
  onDate: (date: string | undefined) => void;
  compareDate: string;
  onCompareDate: (date: string) => void;
  comparison: boolean;
  onComparison: (comparison: boolean) => void;
  split: number;
  onSplit: (split: number) => void;
  onViewMap?: () => void;
};

export default function SatelliteTimeline({
  date,
  onDate,
  compareDate,
  onCompareDate,
  comparison,
  onComparison,
  split,
  onSplit,
  onViewMap,
}: Props) {
  const latest = latestSatelliteDate();
  const current = date && validSatelliteDate(date) ? date : latest;
  const suggestedComparison =
    current === SATELLITE_START_DATE
      ? shiftSatelliteDate(current, 7)
      : shiftSatelliteDate(current, -7);
  const comparisonDay = validSatelliteDate(compareDate)
    ? compareDate
    : suggestedComparison;
  const [playback, setPlayback] =
    useState<ReturnType<typeof satellitePlaybackWindow>>();
  const leftShare = Math.round(split * 100);

  useEffect(() => {
    if (!playback || !date) return;
    const timer = window.setTimeout(() => {
      onDate(
        current >= playback.end
          ? playback.start
          : shiftSatelliteDate(current, 1),
      );
    }, 3000);
    return () => window.clearTimeout(timer);
  }, [playback, date, current, onDate]);

  function setDate(value: string) {
    if (!validSatelliteDate(value)) return;
    setPlayback(undefined);
    onDate(value);
  }

  function showBasemap() {
    setPlayback(undefined);
    onComparison(false);
    onDate(undefined);
  }

  function toggleComparison() {
    setPlayback(undefined);
    if (
      !comparison &&
      (!validSatelliteDate(compareDate) || compareDate === current)
    ) {
      onCompareDate(suggestedComparison);
    }
    onComparison(!comparison);
  }

  function swapComparison() {
    setPlayback(undefined);
    onCompareDate(current);
    onDate(comparisonDay);
  }

  function togglePlayback() {
    if (playback) {
      setPlayback(undefined);
      return;
    }
    const window = satellitePlaybackWindow(current);
    setPlayback(window);
    onDate(window.start);
  }

  return (
    <section
      className="satellite-timeline"
      aria-label="Satellite imagery archive"
    >
      <div
        className="satellite-source-options"
        role="group"
        aria-label="Imagery source"
      >
        <button type="button" aria-pressed={!date} onClick={showBasemap}>
          Basemap
        </button>
        <button
          type="button"
          className="satellite-archive-toggle"
          aria-pressed={Boolean(date)}
          onClick={() => {
            if (!date) setDate(latest);
          }}
        >
          <Satellite size={15} aria-hidden="true" /> NASA archive
        </button>
      </div>
      {!date && (
        <p>
          The Esri basemap shows detailed satellite imagery. Choose the NASA
          archive to view or compare specific dates.
        </p>
      )}
      {date && (
        <>
          <div
            className="satellite-date-presets"
            role="group"
            aria-label="Dates before the latest archive day"
          >
            {[
              { label: "Latest", day: latest },
              { label: "−7 days", day: shiftSatelliteDate(latest, -7) },
              { label: "−30 days", day: shiftSatelliteDate(latest, -30) },
            ].map(({ label, day }) => (
              <button
                type="button"
                key={label}
                aria-pressed={date === day}
                onClick={() => setDate(day)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="satellite-date-controls">
            <button
              type="button"
              aria-label="Previous satellite day"
              title="Previous day"
              disabled={current <= SATELLITE_START_DATE}
              onClick={() => setDate(shiftSatelliteDate(current, -1))}
            >
              <ChevronLeft size={17} />
            </button>
            <label>
              {comparison ? "Left date (UTC)" : "Image date (UTC)"}
              <input
                type="date"
                aria-label="Satellite image date"
                value={current}
                min={SATELLITE_START_DATE}
                max={latest}
                onChange={(event) => setDate(event.target.value)}
              />
            </label>
            <button
              type="button"
              aria-label="Next satellite day"
              title="Next day"
              disabled={current >= latest}
              onClick={() => setDate(shiftSatelliteDate(current, 1))}
            >
              <ChevronRight size={17} />
            </button>
          </div>
          <div className="satellite-timeline-actions">
            <button
              type="button"
              aria-label={
                playback
                  ? "Pause satellite animation"
                  : "Play seven satellite days"
              }
              aria-pressed={Boolean(playback)}
              onClick={togglePlayback}
            >
              {playback ? <Pause size={15} /> : <Play size={15} />}
              {playback ? "Pause" : "Play 7 days"}
            </button>
            <button
              type="button"
              aria-label="Compare satellite dates"
              aria-pressed={comparison}
              onClick={toggleComparison}
            >
              <Columns2 size={15} /> Compare dates
            </button>
          </div>
          {comparison && (
            <div className="satellite-compare-controls">
              <label>
                Right date (UTC)
                <input
                  type="date"
                  aria-label="Comparison image date"
                  value={comparisonDay}
                  min={SATELLITE_START_DATE}
                  max={latest}
                  onChange={(event) => {
                    if (validSatelliteDate(event.target.value)) {
                      setPlayback(undefined);
                      onCompareDate(event.target.value);
                    }
                  }}
                />
              </label>
              <div className="satellite-divider-row">
                <label>
                  Divider <span aria-hidden="true">{leftShare}% left</span>
                  <input
                    type="range"
                    aria-label="Satellite comparison divider"
                    aria-valuetext={`${leftShare}% left, ${100 - leftShare}% right`}
                    min="5"
                    max="95"
                    value={leftShare}
                    onChange={(event) =>
                      onSplit(Number(event.target.value) / 100)
                    }
                  />
                </label>
                <button
                  type="button"
                  aria-label="Center comparison divider"
                  title="Center divider"
                  disabled={leftShare === 50}
                  onClick={() => onSplit(0.5)}
                >
                  <RotateCcw size={16} aria-hidden="true" />
                </button>
              </div>
              <div className="satellite-comparison-actions">
                <button
                  type="button"
                  disabled={comparisonDay === current}
                  onClick={swapComparison}
                >
                  <ArrowLeftRight size={16} aria-hidden="true" /> Swap dates
                </button>
                {onViewMap && (
                  <button type="button" onClick={onViewMap}>
                    <Expand size={16} aria-hidden="true" /> View on map
                  </button>
                )}
              </div>
            </div>
          )}
          <p>
            NASA MODIS daily imagery is about 250 m per pixel. Clouds and gaps
            vary by date.
          </p>
        </>
      )}
    </section>
  );
}
