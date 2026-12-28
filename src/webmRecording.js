/**
 * Repair Chromium MediaRecorder WebM files before they are downloaded.
 *
 * Chromium writes AlphaMode=1 for VP8/VP9 tracks from opaque canvas and video
 * captures, but does not write alpha frames. GStreamer/WebKit refuses such a
 * file ("Cannot handle streams without an initial alpha buffer"). This module
 * walks the EBML elements, clears that false AlphaMode flag only when the
 * caller knows the source had no alpha channel, and leaves genuine alpha
 * recordings untouched.
 *
 * It also repairs capture timing without re-encoding the media:
 * - Two video frames can share a millisecond timestamp. Later duplicates move
 *   forward by 1 ms so timestamps stay strictly increasing.
 * - Audio captured from a live element can run past the last video frame.
 *   Trailing audio blocks after the last video frame are dropped.
 * - A streaming recording has no duration or seek table. Supply the end
 *   of its video timeline and index clusters containing keyframes.
 *
 * Unsupported, truncated or malformed input is returned unchanged. MP4 and
 * non-WebM inputs are never touched.
 */

const EBML_ID = 0x1a45dfa3;
const SEGMENT_ID = 0x18538067;
const INFO_ID = 0x1549a966;
const DURATION_ID = 0x4489;
const CRC32_ID = 0xbf;
const CUES_ID = 0x1c53bb6b;
const TRACKS_ID = 0x1654ae6b;
const TRACK_ENTRY_ID = 0xae;
const TRACK_NUMBER_ID = 0xd7;
const TRACK_TYPE_ID = 0x83;
const CODEC_ID_ID = 0x86;
const VIDEO_ID = 0xe0;
const ALPHA_MODE_ID = 0x53c0;
const CLUSTER_ID = 0x1f43b675;
const TIMECODE_ID = 0xe7;
const TIMESTAMP_SCALE_ID = 0x2ad7b1;
const SIMPLE_BLOCK_ID = 0xa3;
const LEVEL_ONE_IDS = new Set([
  CLUSTER_ID,
  0x114d9b74, // SeekHead
  0x1043a770, // Chapters
  0x1254c367, // Tags
  0x1941a469, // Attachments
  CUES_ID,
]);
const MAX_TRACKS_BYTES = 1024 * 1024;
const READ_CHUNK = 65536;

// Chrome writes a small Segment Info followed by Tracks and unindexed,
// unknown-size Clusters. Never move data referenced by a seek table or Cues.
// Duration is a big-endian float measured in the same ticks as block times.
async function addDuration(reader, info, ticks) {
  const size = info.size + 11; // ID (2), size (1), float64 (8)
  if (size >= 0x3fff || !Number.isSafeInteger(ticks) || ticks <= 1) return null;
  const bytes = await reader.read(info.dataStart, info.size);
  if (!bytes) return null;
  let nanosPerTick = 1_000_000; // Matroska default
  for (let pos = 0; pos < bytes.length;) {
    const child = readHeader(bytes, pos);
    if (!child || child.unknown || child.id === DURATION_ID || child.id === CRC32_ID) return null;
    pos = child.dataStart + child.size;
    if (pos > bytes.length) return null;
    if (child.id === TIMESTAMP_SCALE_ID) {
      nanosPerTick = readUintElement(bytes, child);
      if (!Number.isSafeInteger(nanosPerTick) || nanosPerTick <= 0)
        throw new Error("Invalid WebM timestamp scale");
    }
  }
  const length = size < 0x7f ? [0x80 | size] : [0x40 | (size >> 8), size & 0xff];
  const header = new Uint8Array([0x15, 0x49, 0xa9, 0x66, ...length]);
  const duration = new Uint8Array(11);
  duration.set([0x44, 0x89, 0x88]);
  new DataView(duration.buffer).setFloat64(3, ticks);
  return { header: new Blob([header, bytes, duration]), durationMs: ticks * nanosPerTick / 1_000_000 };
}

// Put the index before the first Cluster so a player can seek immediately.
// Fixed-width fields let us account for the index's own size in every
// Segment-relative position. Timestamp repairs never change block lengths.
function seekTable(cues, segmentStart, headerGrowth) {
  if (!cues.length || cues.length > 65536) return null;
  const length = cues.length * 19;
  const bytes = new Uint8Array(8 + length);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, CUES_ID);
  view.setUint32(4, 0x10000000 | length); // four-byte EBML size
  let pos = 8;
  for (const { time, track, start } of cues) {
    const offset = start - segmentStart + headerGrowth + bytes.length;
    if (!Number.isSafeInteger(time) || time < 0 || time > 0xffffffff ||
        offset > 0xffffffff || track < 1 || track > 255) return null;
    // CuePoint containing CueTime, CueTrackPositions, CueTrack and CueClusterPosition.
    bytes.set([0xbb, 0x91, 0xb3, 0x84], pos);
    view.setUint32(pos + 4, time);
    bytes.set([0xb7, 0x89, 0xf7, 0x81, track, 0xf1, 0x84], pos + 8);
    view.setUint32(pos + 15, offset);
    pos += 19;
  }
  return bytes;
}

function vintLength(first) {
  if (!first) return 0;
  let length = 1;
  let mask = 0x80;
  while (length <= 8 && !(first & mask)) {
    mask >>= 1;
    length++;
  }
  return length <= 8 ? length : 0;
}

/** Read an element ID (marker bits kept). */
function readId(bytes, pos) {
  if (pos >= bytes.length) return null;
  const length = vintLength(bytes[pos]);
  if (!length || length > 4 || pos + length > bytes.length) return null;
  let value = 0;
  for (let i = 0; i < length; i++) value = value * 256 + bytes[pos + i];
  return { value, length };
}

/** Read a size or track-number vint. Detects the all-ones unknown size. */
function readVint(bytes, pos) {
  if (pos >= bytes.length) return null;
  const first = bytes[pos];
  const length = vintLength(first);
  if (!length || pos + length > bytes.length) return null;
  const mask = length === 8 ? 0 : (1 << (8 - length)) - 1;
  let value = first & mask;
  let unknown = value === mask;
  for (let i = 1; i < length; i++) {
    value = value * 256 + bytes[pos + i];
    if (bytes[pos + i] !== 0xff) unknown = false;
  }
  return { length, value, unknown };
}

function readHeader(bytes, pos) {
  const id = readId(bytes, pos);
  if (!id) return null;
  const size = readVint(bytes, pos + id.length);
  if (!size) return null;
  if (!size.unknown && !Number.isSafeInteger(size.value)) return null;
  return {
    id: id.value,
    start: pos,
    dataStart: pos + id.length + size.length,
    size: size.unknown ? Infinity : size.value,
    unknown: size.unknown,
  };
}

function readUintElement(bytes, element) {
  if (!Number.isFinite(element.size) || element.size < 1 || element.size > 8) return null;
  let value = 0;
  for (let i = 0; i < element.size; i++) value = value * 256 + bytes[element.dataStart + i];
  return value;
}

function readAsciiElement(bytes, element) {
  if (!Number.isFinite(element.size) || element.size > 64) return null;
  let value = "";
  for (let i = 0; i < element.size; i++) value += String.fromCharCode(bytes[element.dataStart + i]);
  return value;
}

/** Parse a Tracks payload into track numbers, types, codecs and AlphaMode. */
function parseTracks(bytes) {
  const tracks = [];
  let pos = 0;
  while (pos < bytes.length) {
    const entry = readHeader(bytes, pos);
    if (!entry || entry.unknown || entry.dataStart + entry.size > bytes.length) return null;
    const entryEnd = entry.dataStart + entry.size;
    if (entry.id === TRACK_ENTRY_ID) {
      const track = { number: 1, type: 0, codec: "", alphaOffset: -1, alphaLength: 0, alphaValue: 0 };
      let p = entry.dataStart;
      while (p < entryEnd) {
        const child = readHeader(bytes, p);
        if (!child || child.unknown || child.dataStart + child.size > entryEnd) return null;
        const childEnd = child.dataStart + child.size;
        if (child.id === TRACK_NUMBER_ID) track.number = readUintElement(bytes, child);
        else if (child.id === TRACK_TYPE_ID) track.type = readUintElement(bytes, child);
        else if (child.id === CODEC_ID_ID) track.codec = readAsciiElement(bytes, child);
        else if (child.id === VIDEO_ID) {
          let v = child.dataStart;
          while (v < childEnd) {
            const video = readHeader(bytes, v);
            if (!video || video.unknown || video.dataStart + video.size > childEnd) return null;
            if (video.id === ALPHA_MODE_ID) {
              track.alphaOffset = video.dataStart;
              track.alphaLength = video.size;
              track.alphaValue = readUintElement(bytes, video) ?? 1;
            }
            v = video.dataStart + video.size;
          }
        }
        p = childEnd;
      }
      if (track.number === null || track.type === null || track.codec === null) return null;
      tracks.push(track);
    }
    pos = entryEnd;
  }
  return tracks;
}

/** Read small byte ranges from a Blob with a rolling cache, without loading it all. */
class BlobReader {
  constructor(blob) {
    this.blob = blob;
    this.size = blob.size;
    this.cacheStart = 0;
    this.cache = new Uint8Array(0);
  }

  async read(pos, length) {
    if (pos < 0 || length < 0 || pos + length > this.size) return null;
    if (pos >= this.cacheStart && pos + length <= this.cacheStart + this.cache.length) {
      return this.cache.subarray(pos - this.cacheStart, pos - this.cacheStart + length);
    }
    const end = Math.min(this.size, pos + Math.max(READ_CHUNK, length));
    this.cache = new Uint8Array(await this.blob.slice(pos, end).arrayBuffer());
    this.cacheStart = pos;
    return this.cache.subarray(0, length);
  }

  async header(pos) {
    if (pos >= this.size) return null;
    const head = await this.read(pos, Math.min(12, this.size - pos));
    if (!head) return null;
    const parsed = readHeader(head, 0);
    if (!parsed) return null;
    return { ...parsed, start: pos, dataStart: pos + parsed.dataStart };
  }
}

/**
 * Copy one unknown-size Cluster. Chromium ends such a cluster at the next
 * level-1 element (usually the next Cluster) instead of storing a size.
 * Keep contiguous bytes as one Blob range across clusters. Only split at
 * edited timestamps, then end the final range at the last video frame.
 * This retains audio between frames without allocating a Blob per packet.
 * @returns {Promise<number>} offset of the next level-1 element or the file end
 */
async function rebuildCluster(reader, cluster, videoTracks, parts, state) {
  const blob = reader.blob;
  let indexed = false;
  let clusterTime = 0;
  let pos = cluster.dataStart;
  while (pos < blob.size) {
    const el = await reader.header(pos);
    if (!el) throw new Error("Unsupported WebM cluster element");
    if (LEVEL_ONE_IDS.has(el.id)) return pos;
    if (el.unknown) throw new Error("Unsupported WebM cluster element");
    const end = el.dataStart + el.size;
    if (end > blob.size) throw new Error("Truncated WebM block");
    if (el.id === TIMECODE_ID) {
      if (el.size < 1 || el.size > 8) throw new Error("Invalid WebM timecode");
      const raw = await reader.read(el.dataStart, el.size);
      let value = 0;
      for (let i = 0; i < raw.length; i++) value = value * 256 + raw[i];
      clusterTime = value;
    } else if (el.id === SIMPLE_BLOCK_ID) {
      const prefix = await reader.read(el.dataStart, Math.min(12, el.size));
      if (!prefix) throw new Error("Truncated WebM block");
      const track = readVint(prefix, 0);
      if (!track || track.unknown || el.size < track.length + 3) throw new Error("Invalid WebM block");
      const at = track.length;
      const rawTime = (prefix[at] << 8) | prefix[at + 1];
      const signed = rawTime >= 0x8000 ? rawTime - 0x10000 : rawTime;
      if (videoTracks.has(track.value)) {
        state.videoEnd = end;
        let relative = signed;
        let time = clusterTime + signed;
        if (time <= state.lastVideoTime) {
          const next = state.lastVideoTime + 1;
          const delta = next - clusterTime;
          if (delta > signed && delta <= 32767 && delta >= -32768) {
            relative = delta;
            time = next;
          }
        }
        if (time > state.lastVideoTime) state.lastVideoTime = time;
        if (!indexed && (prefix[at + 2] & 0x80)) {
          state.cues.push({ time, track: track.value, start: cluster.start });
          indexed = true;
        }
        if (relative !== signed) {
          const timecodeAt = el.dataStart + at;
          parts.push(blob.slice(state.rangeStart, timecodeAt));
          parts.push(new Uint8Array([(relative >> 8) & 0xff, relative & 0xff]));
          state.rangeStart = timecodeAt + 2;
        }
      }
    } else {
      throw new Error("Unsupported WebM cluster element");
    }
    pos = end;
  }
  return pos;
}

async function rebuildWebm(blob, opaqueSource, onDuration) {
  const reader = new BlobReader(blob);
  const first = await reader.header(0);
  if (!first || first.id !== EBML_ID || first.unknown) return blob;
  const afterHeader = first.dataStart + first.size;
  if (!Number.isFinite(afterHeader) || afterHeader > blob.size) return blob;
  const segment = await reader.header(afterHeader);
  if (!segment || segment.id !== SEGMENT_ID) return blob;
  const segmentEnd = segment.unknown ? blob.size : segment.dataStart + segment.size;
  if (!segment.unknown && segmentEnd > blob.size) return blob;

  const parts = [blob.slice(0, segment.dataStart)];
  const state = { lastVideoTime: -Infinity, videoEnd: -1, rangeStart: -1, cues: [] };
  let firstClusterSlot = -1;
  let tracks = null;
  let info = null;
  let canGrow = segment.unknown;
  let pos = segment.dataStart;
  while (pos < segmentEnd) {
    const el = await reader.header(pos);
    if (!el) return blob;
    if (el.unknown) {
      if (el.id !== CLUSTER_ID || !segment.unknown || !tracks) return blob;
      if (firstClusterSlot < 0) firstClusterSlot = parts.length;
      if (state.rangeStart < 0) state.rangeStart = el.start;
      const videoTracks = new Set(tracks.filter(t => t.type === 1).map(t => t.number));
      pos = await rebuildCluster(reader, el, videoTracks, parts, state);
      continue;
    }
    if (state.rangeStart >= 0) {
      parts.push(blob.slice(state.rangeStart, el.start));
      state.rangeStart = -1;
    }
    const end = el.dataStart + el.size;
    if (end > segmentEnd) return blob;
    if (el.id === INFO_ID && !info && !tracks) {
      info = { ...el, slot: parts.length };
    } else if (el.id !== TRACKS_ID || tracks) {
      // Preserve offsets for every layout outside the streamed recorder format.
      canGrow = false;
    }
    if (el.id === TRACKS_ID) {
      if (el.size > MAX_TRACKS_BYTES) return blob;
      const raw = await reader.read(el.dataStart, el.size);
      if (!raw) return blob;
      const bytes = new Uint8Array(raw);
      tracks = parseTracks(bytes);
      if (!tracks || !tracks.some(t => t.type === 1)) return blob;
      if (opaqueSource) {
        for (const track of tracks) {
          if (track.type !== 1 || (track.codec !== "V_VP8" && track.codec !== "V_VP9")) continue;
          if (track.alphaOffset < 0 || track.alphaLength < 1 || track.alphaValue === 0) continue;
          bytes.fill(0, track.alphaOffset, track.alphaOffset + track.alphaLength);
        }
      }
      parts.push(blob.slice(el.start, el.dataStart), bytes);
    } else if (el.id === CLUSTER_ID) {
      if (!tracks) return blob;
      parts.push(blob.slice(el.start, end));
    } else {
      parts.push(blob.slice(el.start, end));
    }
    pos = end;
  }
  if (segment.unknown && pos < blob.size) return blob;
  if (firstClusterSlot >= 0 && state.videoEnd < 0) return blob;
  if (state.rangeStart >= 0 && state.videoEnd > state.rangeStart) {
    parts.push(blob.slice(state.rangeStart, state.videoEnd));
  }
  if (canGrow && info && firstClusterSlot >= 0) {
    // SimpleBlock does not specify the final frame's length. Use the first
    // tick past that frame, without assuming a frame rate for a variable feed.
    const replacement = await addDuration(reader, info, state.lastVideoTime + 1);
    if (replacement) {
      const growth = replacement.header.size - parts[info.slot].size;
      parts[info.slot] = replacement.header;
      const cues = seekTable(state.cues, segment.dataStart, growth);
      if (cues) parts.splice(firstClusterSlot, 0, cues);
      onDuration?.(replacement.durationMs);
    }
  }
  if (segmentEnd < blob.size) parts.push(blob.slice(segmentEnd));
  return new Blob(parts, { type: blob.type });
}

/**
 * @param {Blob} blob raw MediaRecorder output
 * @param {{opaqueSource?: boolean, onDuration?: (ms:number)=>void}} [options] set opaqueSource only when the
 *   captured canvas had alpha disabled or the source was a plain video track.
 *   onDuration receives milliseconds only for an indexed stream we timed.
 * @returns {Promise<Blob>} repaired Blob, or the original Blob when no safe
 *   repair applies
 */
export async function prepareRecordingBlob(blob, options = {}) {
  if (!(blob instanceof Blob) || !blob.size) return blob;
  const type = blob.type || "";
  if (type.includes("mp4")) return blob;
  if (type && !type.includes("webm")) return blob;
  try {
    return await rebuildWebm(blob, options.opaqueSource === true, options.onDuration);
  } catch {
    return blob;
  }
}
