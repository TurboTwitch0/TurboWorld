import { Radar, RefreshCw } from "lucide-react";
import { radarFrameTime, type RadarFrame } from "./radarFrames.js";
import "./immersive-radar.css";

type RadarProps = {
  enabled: boolean;
  onEnabled: (enabled: boolean) => void;
  frames: RadarFrame[];
  frame?: RadarFrame;
  selectedTime?: number;
  onTime: (time?: number) => void;
  opacity: number;
  onOpacity: (opacity: number) => void;
  loading: boolean;
  unavailable: boolean;
  tileError: boolean;
  pausedForImagery: boolean;
  onRefresh: () => void;
};

function formatScan(time: number) {
  return `${radarFrameTime(time).slice(11, 16)} UTC`;
}

export default function ImmersiveRadar({
  enabled,
  onEnabled,
  frames,
  frame,
  selectedTime,
  onTime,
  opacity,
  onOpacity,
  loading,
  unavailable,
  tileError,
  pausedForImagery,
  onRefresh,
}: RadarProps) {
  const newest = frames.at(-1);
  return (
    <div className="cinema-radar-controls">
      <div className="cinema-panel-heading">
        <span>
          <Radar size={17} aria-hidden="true" /> Rain radar
        </span>
      </div>
      <label className="cinema-check">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(event) => onEnabled(event.target.checked)}
        />
        Show rain radar
      </label>
      {enabled && (
        <>
          {pausedForImagery && (
            <p className="cinema-muted" role="status">
              Radar is hidden while viewing dated satellite imagery.
            </p>
          )}
          {loading && !frame && (
            <p className="cinema-muted" role="status">
              Loading radar scans…
            </p>
          )}
          {unavailable && (
            <p className="cinema-notice" role="status">
              {frame
                ? "Radar updates unavailable. Showing the last received scan."
                : "Rain radar is unavailable."}
            </p>
          )}
          {tileError && !pausedForImagery && (
            <p className="cinema-notice" role="status">
              Some radar tiles could not load.
            </p>
          )}
          <div className="cinema-radar-row">
            <label>
              <span>Radar scan</span>
              <select
                value={
                  frame?.time === selectedTime && selectedTime
                    ? selectedTime
                    : "latest"
                }
                disabled={!frame}
                onChange={(event) =>
                  onTime(
                    event.target.value === "latest"
                      ? undefined
                      : Number(event.target.value),
                  )
                }
              >
                <option value="latest">
                  {newest
                    ? `Latest · ${formatScan(newest.time)}`
                    : "Latest scan"}
                </option>
                {frames
                  .slice(0, -1)
                  .reverse()
                  .map((scan) => (
                    <option key={scan.time} value={scan.time}>
                      {formatScan(scan.time)}
                    </option>
                  ))}
              </select>
            </label>
            <button
              type="button"
              disabled={loading}
              onClick={onRefresh}
              aria-label="Refresh rain radar"
              title="Refresh rain radar"
            >
              <RefreshCw size={15} aria-hidden="true" />
            </button>
          </div>
          {frame && (
            <label className="cinema-radar-opacity">
              <span>
                Radar opacity <b>{Math.round(opacity * 100)}%</b>
              </span>
              <input
                type="range"
                aria-label="Radar opacity"
                aria-valuetext={`${Math.round(opacity * 100)}%`}
                min="0.25"
                max="0.9"
                step="0.01"
                value={opacity}
                onChange={(event) => onOpacity(Number(event.target.value))}
              />
            </label>
          )}
          <a
            href="https://www.rainviewer.com/"
            target="_blank"
            rel="noreferrer"
          >
            RainViewer radar coverage ↗
          </a>
        </>
      )}
    </div>
  );
}
