import { unzlibSync, zlibSync } from "fflate";

// This encoding is private to localStorage. Small logs and portable workspace
// files remain ordinary arrays of reports. The bound applies before inflation.
const marker = "TurboWorld positions v1";
const maxBytes = 10_000_000;
export const largeHistoryRows = 2_000;

function base64(bytes) {
  if (typeof bytes.toBase64 === "function") return bytes.toBase64();
  const chunks = [];
  for (let i = 0; i < bytes.length; i += 8192)
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + 8192)));
  return btoa(chunks.join(""));
}

export function encodeHistory(items) {
  return encodeHistoryJson(JSON.stringify(items), items.length);
}

function historyBytes(raw, count) {
  if (count < largeHistoryRows || raw.length < 1_000_000 || raw.length > maxBytes) return;
  const bytes = new TextEncoder().encode(raw);
  return bytes.length <= maxBytes ? bytes : undefined;
}

function pack(raw, bytes, deflated) {
  const packed = JSON.stringify({
    format: marker,
    bytes: bytes.length,
    deflate: base64(deflated),
  });
  return packed.length < raw.length ? packed : raw;
}

// Explicit saves, pagehide and restore must finish synchronously.
export function encodeHistoryJson(raw, count) {
  const bytes = historyBytes(raw, count);
  return bytes ? pack(raw, bytes, zlibSync(bytes, { level: 1 })) : raw;
}

// Only the background worker can wait for a stream. "deflate" produces
// the same zlib framing as v1, including the checksum used by older tabs.
export async function encodeHistoryOffThread(raw, count, Compressor = globalThis.CompressionStream) {
  const bytes = historyBytes(raw, count);
  if (!bytes) return raw;
  if (typeof Compressor === "function") {
    try {
      const stream = new Response(bytes).body.pipeThrough(new Compressor("deflate"));
      const deflated = new Uint8Array(await new Response(stream).arrayBuffer());
      if (deflated.length > 6 && intact(bytes, deflated)) return pack(raw, bytes, deflated);
    } catch {
      // Some browsers expose the constructor but lack deflate in workers.
    }
  }
  return pack(raw, bytes, zlibSync(bytes, { level: 1 }));
}

// fflate's synchronous reader skips zlib's Adler-32 trailer. Check it before
// parsing so a corrupt value can never silently become a valid new position.
function intact(bytes, compressed) {
  let a = 1, b = 0;
  for (let i = 0; i < bytes.length;) {
    const end = Math.min(i + 5552, bytes.length);
    for (; i < end; i++) {
      a += bytes[i];
      b += a;
    }
    a %= 65521;
    b %= 65521;
  }
  return b * 65536 + a === new DataView(compressed.buffer).getUint32(compressed.length - 4);
}

export function decodeHistory(value) {
  if (Array.isArray(value)) return value;
  if (!value || value.format !== marker || !Number.isSafeInteger(value.bytes) ||
      value.bytes < 2 || value.bytes > maxBytes || typeof value.deflate !== "string" ||
      value.deflate.length > maxBytes || Object.keys(value).length !== 3)
    throw new Error("Invalid stored history.");
  const binary = atob(value.deflate);
  const compressed = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) compressed[i] = binary.charCodeAt(i);
  const bytes = unzlibSync(compressed, { out: new Uint8Array(value.bytes + 1) });
  if (bytes.length !== value.bytes || !intact(bytes, compressed))
    throw new Error("Damaged stored history.");
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
}
