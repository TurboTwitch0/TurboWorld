import { useState } from "react";
import {
  directorSceneDuration,
  maximumSceneDuration,
  minimumSceneDuration,
} from "./directorScenes.js";

export default function DirectorDurationInput({
  title,
  duration,
  onCommit,
}: {
  title: string;
  duration: number;
  onCommit: (seconds: number) => void;
}) {
  const [draft, setDraft] = useState<string>();

  function commit(value: string) {
    const next = directorSceneDuration(value, duration);
    if (next !== duration) onCommit(next);
    setDraft(undefined);
  }

  return (
    <label>
      Seconds
      <input
        type="number"
        min={minimumSceneDuration}
        max={maximumSceneDuration}
        step="any"
        inputMode="decimal"
        aria-label={`Seconds for ${title}`}
        value={draft ?? duration}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={(event) => commit(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" && event.key !== "Escape") return;
          event.preventDefault();
          event.stopPropagation();
          if (event.key === "Escape") setDraft(undefined);
          else commit(event.currentTarget.value);
        }}
      />
    </label>
  );
}
