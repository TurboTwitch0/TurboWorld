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
 * It also repairs two capture quirks without re-encoding the media:
 * - Two video frames can share a millisecond timestamp. Later duplicates move
 *   forward by 1 ms so timestamps stay strictly increasing.
 * - Audio captured from a live element can run past the last video frame.
 *   Trailing audio blocks after the last video frame are dropped.
 *
 * Unsupported, truncated or malformed input is returned unchanged. MP4 and
 * non-WebM inputs are never touched.
 */

const EBML_ID = 0x1a45dfa3;
const SEGMENT_ID = 0x18538067;
const TRACKS_ID = 0x1654ae6b;
const TRACK_ENTRY_ID = 0xae;
const TRACK_NUMBER_ID = 0xd7;
const TRACK_TYPE_ID = 0x83;
const CODEC_ID_ID = 0x86;
const VIDEO_ID = 0xe0;
const ALPHA_MODE_ID = 0x53c0;
const CLUSTER_ID = 0x1f43b675;
const TIMECODE_ID = 0xe7;
const SIMPLE_BLOCK_ID = 0xa3;
const LEVEL_ONE_IDS = new Set([
  CLUSTER_ID,
  0x114d9b74, // SeekHead
  0x1043a770, // Chapters
  0x1254c367, // Tags
  0x1941a469, // Attachments
  0x1c53bb6b, // Cues
]);
const MAX_TRACKS_BYTES = 1024 * 1024;
const READ_CHUNK = 65536;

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
 * Audio blocks wait in `pending` until a video block arrives. At the end of
 * the file anything still pending is audio after the last video frame and is
 * dropped. The same pending queue crosses cluster boundaries, so audio between
 * two clusters that both contain video is kept.
 * @returns {Promise<number>} offset of the next level-1 element or the file end
 */
async function rebuildCluster(reader, cluster, videoTracks, pending, parts, state) {
  const blob = reader.blob;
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
      pending.push(blob.slice(el.start, end));
    } else if (el.id === SIMPLE_BLOCK_ID) {
      const prefix = await reader.read(el.dataStart, Math.min(12, el.size));
      if (!prefix) throw new Error("Truncated WebM block");
      const track = readVint(prefix, 0);
      if (!track || track.unknown || el.size < track.length + 3) throw new Error("Invalid WebM block");
      const at = track.length;
      const rawTime = (prefix[at] << 8) | prefix[at + 1];
      const signed = rawTime >= 0x8000 ? rawTime - 0x10000 : rawTime;
      if (videoTracks.has(track.value)) {
        state.sawVideo = true;
        for (const part of pending) parts.push(part);
        pending.length = 0;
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
        if (relative !== signed) {
          const timecodeAt = el.dataStart + at;
          parts.push(blob.slice(el.start, timecodeAt));
          parts.push(new Uint8Array([(relative >> 8) & 0xff, relative & 0xff]));
          parts.push(blob.slice(timecodeAt + 2, end));
        } else {
          parts.push(blob.slice(el.start, end));
        }
      } else {
        pending.push(blob.slice(el.start, end));
      }
    } else {
      throw new Error("Unsupported WebM cluster element");
    }
    pos = end;
  }
  return pos;
}

async function rebuildWebm(blob, opaqueSource) {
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
  const pending = [];
  const state = { lastVideoTime: -Infinity, sawVideo: false, sawKnownCluster: false };
  let tracks = null;
  let pos = segment.dataStart;
  while (pos < segmentEnd) {
    const el = await reader.header(pos);
    if (!el) return blob;
    if (el.unknown) {
      if (el.id !== CLUSTER_ID || !segment.unknown || !tracks) return blob;
      pending.push(blob.slice(el.start, el.dataStart));
      const videoTracks = new Set(tracks.filter(t => t.type === 1).map(t => t.number));
      pos = await rebuildCluster(reader, el, videoTracks, pending, parts, state);
      continue;
    }
    if (pending.length) {
      for (const part of pending) parts.push(part);
      pending.length = 0;
    }
    const end = el.dataStart + el.size;
    if (end > segmentEnd) return blob;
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
      state.sawKnownCluster = true;
      parts.push(blob.slice(el.start, end));
    } else {
      parts.push(blob.slice(el.start, end));
    }
    pos = end;
  }
  if (segment.unknown && pos < blob.size) return blob;
  if (pending.length && !state.sawVideo && !state.sawKnownCluster) return blob;
  // Anything still pending came after the last video frame. Drop it.
  if (segmentEnd < blob.size) parts.push(blob.slice(segmentEnd));
  return new Blob(parts, { type: blob.type });
}

/**
 * @param {Blob} blob raw MediaRecorder output
 * @param {{opaqueSource?: boolean}} [options] set opaqueSource only when the
 *   captured canvas had alpha disabled or the source was a plain video track.
 * @returns {Promise<Blob>} repaired Blob, or the original Blob when no safe
 *   repair applies
 */
export async function prepareRecordingBlob(blob, options = {}) {
  if (!(blob instanceof Blob) || !blob.size) return blob;
  const type = blob.type || "";
  if (type.includes("mp4")) return blob;
  if (type && !type.includes("webm")) return blob;
  try {
    return await rebuildWebm(blob, options.opaqueSource === true);
  } catch {
    return blob;
  }
}
