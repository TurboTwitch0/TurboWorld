import { unzlibSync, zlibSync } from "fflate";

// This encoding is private to localStorage. Small logs and portable workspace
// files remain ordinary arrays of reports. The bound applies before inflation.
const marker = "TurboWorld positions v1";
const maxBytes = 10_000_000;
export const largeHistoryRows = 2_000;

function base64(bytes) {
  const chunks = [];
  for (let i = 0; i < bytes.length; i += 8192)
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + 8192)));
  return btoa(chunks.join(""));
}

export function encodeHistory(items) {
  return encodeHistoryJson(JSON.stringify(items), items.length);
}

/** The worker assembles the exact same JSON in small, ordered parts. */
export function encodeHistoryJson(raw, count) {
  if (count < largeHistoryRows || raw.length < 1_000_000) return raw;
  const bytes = new TextEncoder().encode(raw);
  if (bytes.length > maxBytes) return raw;
  const packed = JSON.stringify({
    format: marker,
    bytes: bytes.length,
    deflate: base64(zlibSync(bytes, { level: 1 })),
  });
  return packed.length < raw.length ? packed : raw;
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
