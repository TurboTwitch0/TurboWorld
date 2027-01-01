import { encodeHistoryOffThread } from "./historyStorage.js";

// No storage access here. The owning tab must still check for edits and may
// have already saved, cleared or restored a newer workspace before we finish.
const parts: string[] = [];
self.onmessage = async ({ data }: MessageEvent<{ json: string; total: number; last: boolean }>) => {
  // Each part is a non-empty JSON array. Remove only its outer brackets,
  // preserving the exact strings, field order and numbers of each report.
  parts.push(data.json.slice(1, -1));
  if (!data.last) return;
  const raw = "[" + parts.join(",") + "]";
  parts.length = 0;
  try {
    self.postMessage(await encodeHistoryOffThread(raw, data.total));
  } catch {
    // The owner handles a missing prepared value with a synchronous save.
    self.postMessage(undefined);
  }
};
