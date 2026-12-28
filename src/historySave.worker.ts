import { encodeHistoryJson } from "./historyStorage.js";

// No storage access here. The owning tab must still check for edits and may
// have already saved, cleared or restored a newer workspace before we finish.
const parts: string[] = [];
self.onmessage = ({ data }: MessageEvent<{ json: string; total: number; last: boolean }>) => {
  // Each part is a non-empty JSON array. Remove only its outer brackets,
  // preserving the exact strings, field order and numbers of each report.
  parts.push(data.json.slice(1, -1));
  if (data.last) self.postMessage(encodeHistoryJson("[" + parts.join(",") + "]", data.total));
};
