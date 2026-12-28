import test from "node:test";
import assert from "node:assert/strict";
import { prepareRecordingBlob } from "../src/webmRecording.js";

// Independent EBML builder and reader for fixtures, so tests do not reuse the
// production parser to check its own output.
function idBytes(id) {
  const bytes = [];
  for (let value = id; value > 0; value = Math.floor(value / 256)) bytes.unshift(value & 0xff);
  return bytes;
}
function sizeBytes(size) {
  for (let length = 1; length <= 8; length++) {
    if (size < 2 ** (7 * length) - 1) {
      const bytes = new Array(length).fill(0);
      let value = size;
      for (let i = length - 1; i >= 0; i--) {
        bytes[i] = value % 256;
        value = Math.floor(value / 256);
      }
      bytes[0] |= 0x80 >> (length - 1);
      return bytes;
    }
  }
  throw new Error("size too large");
}
const UNKNOWN = [0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff];
function element(id, payload) {
  const data = payload instanceof Uint8Array ? payload : new Uint8Array(payload);
  return [...idBytes(id), ...sizeBytes(data.length), ...data];
}
function uint(value, width) {
  const bytes = new Uint8Array(width ?? Math.max(1, Math.ceil(Math.log2(value + 1) / 8)));
  let rest = value;
  for (let i = bytes.length - 1; i >= 0; i--) {
    bytes[i] = rest % 256;
    rest = Math.floor(rest / 256);
  }
  return [...bytes];
}
function ascii(text) {
  return [...text].map(c => c.charCodeAt(0));
}
function trackEntry(number, type, codec, alpha) {
  const payload = [
    ...element(0xd7, uint(number)),
    ...element(0x73c5, uint(number)),
    ...element(0x83, uint(type)),
    ...element(0x86, ascii(codec)),
  ];
  if (alpha !== undefined && alpha !== null) {
    payload.push(...element(0xe0, [
      ...element(0xb0, uint(640)),
      ...element(0xba, uint(360)),
      ...element(0x53c0, uint(alpha)),
    ]));
  }
  return element(0xae, payload);
}
function simpleBlock(track, relative, key = false) {
  const payload = new Uint8Array(4 + 2);
  payload[0] = 0x80 | track;
  payload[1] = (relative >> 8) & 0xff;
  payload[2] = relative & 0xff;
  payload[3] = key ? 0x80 : 0;
  payload[4] = 0xaa;
  payload[5] = 0xbb;
  return element(0xa3, [...payload]);
}
function buildWebm({ video = true, alpha = 1, blocks, knownClusterSize = false, extraClusterElement = false,
                     extraInfo = [], beforeInfo = [], timecode = 0, scale = 1000000 }) {
  const header = element(0x1a45dfa3, [
    ...element(0x4286, uint(1)),
    ...element(0x4282, ascii("webm")),
    ...element(0x4287, uint(2)),
    ...element(0x4285, uint(2)),
  ]);
  const info = element(0x1549a966, [
    ...element(0x2ad7b1, uint(scale, 3)),
    ...element(0x4d80, ascii("tests")),
    ...extraInfo,
  ]);
  const trackList = [
    ...trackEntry(1, 2, "A_OPUS"),
    ...(video ? trackEntry(2, 1, "V_VP8", alpha) : []),
  ];
  const tracks = element(0x1654ae6b, trackList);
  const clusterPayload = [
    ...element(0xe7, uint(timecode)),
    ...(extraClusterElement ? element(0x5854, uint(0)) : []),
    ...blocks.flatMap(([track, time, key]) => simpleBlock(track, time, key)),
  ];
  const cluster = knownClusterSize
    ? element(0x1f43b675, clusterPayload)
    : [...idBytes(0x1f43b675), ...UNKNOWN, ...clusterPayload];
  const segment = [...idBytes(0x18538067), ...UNKNOWN, ...beforeInfo, ...info, ...tracks, ...cluster];
  return new Blob([new Uint8Array([...header, ...segment])], { type: "video/webm;codecs=vp8,opus" });
}

/** Tiny independent reader for the rebuilt output. */
function readOutput(buffer) {
  const bytes = new Uint8Array(buffer);
  function readVint(pos, keep) {
    const first = bytes[pos];
    let length = 1;
    let mask = 0x80;
    while (length <= 8 && !(first & mask)) { mask >>= 1; length++; }
    let value = keep ? first : first & (mask - 1);
    let unknown = !keep && (first & (mask - 1)) === mask - 1;
    for (let i = 1; i < length; i++) {
      value = value * 256 + bytes[pos + i];
      if (bytes[pos + i] !== 0xff) unknown = false;
    }
    return { value, length, unknown };
  }
  function header(pos) {
    const id = readVint(pos, true);
    const size = readVint(pos + id.length, false);
    return { id: id.value, dataStart: pos + id.length + size.length, size: size.value, unknown: size.unknown };
  }
  const ebml = header(0);
  const segment = header(ebml.dataStart + ebml.size);
  let pos = segment.dataStart;
  const result = { tracks: [], blocks: [], alpha: [], durations: [], cues: [], clusters: [] };
  function children(el) {
    const entries = [];
    for (let i = el.dataStart; i < el.dataStart + el.size;) {
      const child = header(i);
      i = child.dataStart + child.size;
      assert.ok(i <= el.dataStart + el.size);
      entries.push(child);
    }
    return entries;
  }
  function numeric(el) {
    return bytes.slice(el.dataStart, el.dataStart + el.size).reduce((value, b) => value*256+b, 0);
  }
  while (pos < bytes.length) {
    const el = header(pos);
    if (el.id === 0x1549a966) {
      let p = el.dataStart;
      while (p < el.dataStart + el.size) {
        const child = header(p);
        if (child.id === 0x4489) {
          assert.equal(child.size, 8);
          result.durations.push(new DataView(buffer).getFloat64(child.dataStart));
        }
        p = child.dataStart + child.size;
      }
      assert.equal(p, el.dataStart + el.size);
      pos = p;
    } else if (el.id === 0x1654ae6b) {
      let p = el.dataStart;
      const end = el.dataStart + el.size;
      while (p < end) {
        const entry = header(p);
        let q = entry.dataStart;
        const entryEnd = entry.dataStart + entry.size;
        const track = { number: 1, type: 0, codec: "", alpha: null, alphaOffset: -1 };
        while (q < entryEnd) {
          const child = header(q);
          if (child.id === 0xd7) track.number = bytes[child.dataStart];
          else if (child.id === 0x83) track.type = bytes[child.dataStart];
          else if (child.id === 0x86) track.codec = String.fromCharCode(...bytes.slice(child.dataStart, child.dataStart + child.size));
          else if (child.id === 0xe0) {
            let v = child.dataStart;
            while (v < child.dataStart + child.size) {
              const vc = header(v);
              if (vc.id === 0x53c0) { track.alpha = bytes[vc.dataStart]; track.alphaOffset = vc.dataStart; }
              v = vc.dataStart + vc.size;
            }
          }
          q = child.dataStart + child.size;
        }
        result.tracks.push(track);
        p = entryEnd;
      }
      pos = end;
    } else if (el.id === 0x1c53bb6b) {
      for (const cue of children(el)) {
        assert.equal(cue.id, 0xbb);
        const fields = children(cue);
        const time = numeric(fields.find(field => field.id === 0xb3));
        const address = children(fields.find(field => field.id === 0xb7));
        const track = numeric(address.find(field => field.id === 0xf7));
        const offset = numeric(address.find(field => field.id === 0xf1));
        assert.equal(header(segment.dataStart + offset).id, 0x1f43b675);
        result.cues.push({ time, track, offset });
      }
      pos = el.dataStart + el.size;
    } else if (el.id === 0x1f43b675) {
      result.clusters.push(pos - segment.dataStart);
      const end = el.unknown ? bytes.length : el.dataStart + el.size;
      let p = el.dataStart;
      while (p < end) {
        const child = header(p);
        if (child.id === 0x1f43b675) break; // next unknown-size cluster starts here
        if (child.id === 0xa3) {
          const trackByte = bytes[child.dataStart];
          const track = trackByte & 0x7f;
          const raw = (bytes[child.dataStart + 1] << 8) | bytes[child.dataStart + 2];
          result.blocks.push({ track, time: raw >= 0x8000 ? raw - 0x10000 : raw, flags: bytes[child.dataStart + 3] });
        }
        p = child.dataStart + child.size;
      }
      pos = p;
    } else {
      pos = el.dataStart + el.size;
    }
  }
  return result;
}

const standardBlocks = [
  [1, 0, true], [2, 32, true], [1, 64], [2, 96], [2, 96], [1, 128], [2, 200], [1, 256], [1, 300],
];

test("a streaming WebM declares its end in segment ticks, including a repaired final frame", async () => {
  const source = buildWebm({
    timecode: 7000,
    blocks: [[2, 0, true], [2, 529], [2, 529], [1, 740]],
  });
  const fixed = await prepareRecordingBlob(source, { opaqueSource: true });
  const out = readOutput(await fixed.arrayBuffer());
  assert.deepEqual(out.durations, [7531]);
  assert.deepEqual(out.cues, [{ time: 7000, track: 2, offset: out.clusters[0] }]);
  assert.deepEqual(out.blocks.map(b => b.time), [0, 529, 530]);
  assert.deepEqual(readOutput(await source.arrayBuffer()).durations, []);
  const again = await prepareRecordingBlob(fixed, { opaqueSource: true });
  assert.deepEqual(await again.arrayBuffer(), await fixed.arrayBuffer());
});

test("report only the measured video duration in milliseconds, independent of trailing audio", async () => {
  const measured = [];
  const opts = { onDuration: ms => measured.push(ms) };
  const source = buildWebm({ blocks: [[2,0,true],[2,1249],[1,3500]],scale:2000000 });
  const clip = await prepareRecordingBlob(source, opts);
  assert.deepEqual(measured, [2500]);
  assert.deepEqual(readOutput(await clip.arrayBuffer()).durations, [1250]);
  await prepareRecordingBlob(clip, opts);
  await prepareRecordingBlob(new Blob(["no timing"], { type:"video/mp4" }), opts);
  const invalid = buildWebm({blocks:standardBlocks,scale:0});
  assert.equal(await prepareRecordingBlob(invalid, opts), invalid);
  assert.deepEqual(measured,[2500]);
});

test("retain existing duration and avoid growing indexed or checksummed WebM headers", async () => {
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setFloat64(0, 275.25);
  for (const [opts, expected] of [
    [{ extraInfo: element(0x4489, bytes) }, [275.25]],
    [{ extraInfo: element(0xbf, [1, 2, 3, 4]) }, []],
    [{ beforeInfo: element(0x114d9b74, []) }, []],
    [{ beforeInfo: element(0x1c53bb6b, []) }, []],
    [{ knownClusterSize: true }, []],
  ]) {
    const source = buildWebm({ blocks: standardBlocks, ...opts });
    const fixed = await prepareRecordingBlob(source, { opaqueSource: true });
    const out = readOutput(await fixed.arrayBuffer());
    assert.deepEqual(out.durations, expected);
    assert.equal(out.blocks.filter(b => b.track === 2).length, 4);
  }
});

test("an Info size crossing the one-byte limit keeps keyframe offsets valid", async () => {
  const source = buildWebm({
    extraInfo: element(0x5741, ascii("x".repeat(103))),
    blocks: [[1, 0, true], [2, 35, true], [2, 85, true], [2, 134]],
  });
  const fixed = await prepareRecordingBlob(source, { opaqueSource: true });
  const out = readOutput(await fixed.arrayBuffer());
  assert.deepEqual(out.durations, [135]);
  assert.deepEqual(out.cues, [{ time: 35, track: 2, offset: out.clusters[0] }]);
  assert.deepEqual(out.blocks.map(b => b.time), [0, 35, 85, 134]);
});

test("unchanged media stays in contiguous ranges instead of one Blob per packet", async () => {
  const blocks = Array.from({length: 1000}, (_, i) => [2, i * 30, i === 0]);
  const recording = buildWebm({ blocks });
  let slices = 0;
  class MeasuredBlob extends Blob {
    slice(...args) {
      slices++;
      return super.slice(...args);
    }
  }
  const fixed = await prepareRecordingBlob(new MeasuredBlob([recording], { type: recording.type }),
    { opaqueSource: true });
  const out = readOutput(await fixed.arrayBuffer());
  assert.equal(out.blocks.length, 1000);
  assert.equal(out.tracks.find(t => t.type === 1).alpha, 0);
  assert.deepEqual(out.durations, [29971]);
  assert.ok(slices < 20, `unexpectedly created ${slices} blob slices for one range`);
});

test("false alpha metadata is cleared while audio and video frames survive", async () => {
  const source = buildWebm({ alpha: 1, blocks: standardBlocks });
  const fixed = await prepareRecordingBlob(source, { opaqueSource: true });
  assert.notEqual(fixed, source);
  assert.equal(fixed.type, source.type);
  const out = readOutput(await fixed.arrayBuffer());
  const video = out.tracks.find(t => t.type === 1);
  assert.equal(video.codec, "V_VP8");
  assert.equal(video.alpha, 0);
  assert.equal(out.tracks.find(t => t.type === 2).codec, "A_OPUS");
  assert.deepEqual(out.blocks.map(b => b.track), [1, 2, 1, 2, 2, 1, 2]);
  assert.deepEqual(out.blocks.map(b => b.time), [0, 32, 64, 96, 97, 128, 200]);
  assert.deepEqual(out.blocks.filter(b => b.track === 2).map(b => b.time), [32, 96, 97, 200]);
  // Trailing audio at 256 and 300 ms came after the last video frame (200 ms).
  assert.equal(out.blocks.some(b => b.time >= 256), false);
  // The source Blob is untouched.
  const original = readOutput(await source.arrayBuffer());
  assert.equal(original.tracks.find(t => t.type === 1).alpha, 1);
  assert.equal(original.blocks.length, standardBlocks.length);
});

test("genuine transparency metadata is preserved when the source is not known opaque", async () => {
  const source = buildWebm({ alpha: 1, blocks: standardBlocks });
  const fixed = await prepareRecordingBlob(source, { opaqueSource: false });
  const out = readOutput(await fixed.arrayBuffer());
  assert.equal(out.tracks.find(t => t.type === 1).alpha, 1);
  assert.equal(out.blocks.filter(b => b.track === 2).length, 4);
  assert.equal(out.blocks.some(b => b.time >= 256), false);
});

test("already valid metadata and missing AlphaMode are not changed", async () => {
  const zero = buildWebm({ alpha: 0, blocks: standardBlocks });
  const outZero = readOutput(await (await prepareRecordingBlob(zero, { opaqueSource: true })).arrayBuffer());
  assert.equal(outZero.tracks.find(t => t.type === 1).alpha, 0);
  assert.equal(outZero.blocks.length, 7);
  const none = buildWebm({ alpha: null, blocks: [[1, 0], [2, 32], [1, 64]] });
  // No AlphaMode element at all: alpha=null omits the Video element.
  const outNone = readOutput(await (await prepareRecordingBlob(none, { opaqueSource: true })).arrayBuffer());
  assert.equal(outNone.tracks.find(t => t.type === 1).alpha, null);
  assert.deepEqual(outNone.blocks.map(b => b.time), [0, 32]);
});

test("MP4, non-WebM, audio-only and damaged files are returned unchanged", async () => {
  const mp4 = new Blob([new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70])], { type: "video/mp4" });
  assert.equal(await prepareRecordingBlob(mp4, { opaqueSource: true }), mp4);
  const json = new Blob(["{}"], { type: "application/json" });
  assert.equal(await prepareRecordingBlob(json, { opaqueSource: true }), json);
  const audioOnly = buildWebm({ video: false, alpha: null, blocks: [[1, 0], [1, 64], [1, 128]] });
  assert.equal(await prepareRecordingBlob(audioOnly, { opaqueSource: true }), audioOnly);
  const truncated = buildWebm({ alpha: 1, blocks: standardBlocks });
  const cut = new Blob([(await truncated.arrayBuffer()).slice(0, truncated.size - 20)], { type: truncated.type });
  assert.equal(await prepareRecordingBlob(cut, { opaqueSource: true }), cut);
  const garbage = new Blob([new Uint8Array(64).fill(7)], { type: "video/webm" });
  assert.equal(await prepareRecordingBlob(garbage, { opaqueSource: true }), garbage);
});

test("unknown cluster elements and clusters without video abort the repair safely", async () => {
  const blocked = buildWebm({ alpha: 1, blocks: standardBlocks, extraClusterElement: true });
  assert.equal(await prepareRecordingBlob(blocked, { opaqueSource: true }), blocked);
  const audioOnlyCluster = buildWebm({ alpha: 1, blocks: [[1, 0], [1, 64], [1, 128]] });
  const fixed = await prepareRecordingBlob(audioOnlyCluster, { opaqueSource: true });
  assert.equal(fixed, audioOnlyCluster);
});

test("video frames keep strictly increasing timestamps across duplicate bursts", async () => {
  const source = buildWebm({ alpha: 1, blocks: [[2, 0, true], [2, 0], [2, 0], [2, 1], [2, 40], [1, 48], [1, 80]] });
  const fixed = await prepareRecordingBlob(source, { opaqueSource: true });
  const out = readOutput(await fixed.arrayBuffer());
  assert.deepEqual(out.blocks.filter(b => b.track === 2).map(b => b.time), [0, 1, 2, 3, 40]);
  assert.equal(out.blocks.filter(b => b.track === 2)[0].flags, 0x80);
  assert.equal(out.blocks.some(b => b.track === 1), false);
});

test("audio between video-bearing clusters is kept while trailing clusters are removed", async () => {
  const header = element(0x1a45dfa3, [
    ...element(0x4286, uint(1)), ...element(0x4282, ascii("webm")),
    ...element(0x4287, uint(2)), ...element(0x4285, uint(2)),
  ]);
  const info = element(0x1549a966, [...element(0x2ad7b1, uint(1000000, 3)), ...element(0x4d80, ascii("tests"))]);
  const tracks = element(0x1654ae6b, [
    ...trackEntry(1, 2, "A_OPUS"), ...trackEntry(2, 1, "V_VP8", 1),
  ]);
  const cluster = (time, blocks) => [...idBytes(0x1f43b675), ...UNKNOWN,
    ...element(0xe7, uint(time)), ...blocks.flatMap(([track, relative, key]) => simpleBlock(track, relative, key))];
  const clusters = [
    cluster(0, [[1, 0, true], [2, 32, true], [1, 64]]),
    cluster(100, [[1, 0], [1, 20], [2, 40, true], [2, 40], [1, 60]]),
    cluster(200, [[1, 0]]),
  ].flat();
  const source = new Blob([new Uint8Array([...header, ...idBytes(0x18538067), ...UNKNOWN, ...info, ...tracks, ...clusters])],
    { type: "video/webm;codecs=vp8,opus" });
  const fixed = await prepareRecordingBlob(source, { opaqueSource: true });
  const out = readOutput(await fixed.arrayBuffer());
  assert.equal(out.tracks.find(t => t.type === 1).alpha, 0);
  assert.deepEqual(out.blocks.map(b => b.track), [1, 2, 1, 1, 1, 2, 2]);
  assert.deepEqual(out.blocks.map(b => b.time), [0, 32, 64, 0, 20, 40, 41]);
  assert.deepEqual(out.durations, [142]);
  assert.equal(out.clusters.length, 2);
  assert.deepEqual(out.cues, [
    { time: 32, track: 2, offset: out.clusters[0] },
    { time: 140, track: 2, offset: out.clusters[1] },
  ]);
});

test("known-size clusters still receive the alpha repair and stay valid", async () => {
  const source = buildWebm({ alpha: 1, blocks: standardBlocks, knownClusterSize: true });
  const fixed = await prepareRecordingBlob(source, { opaqueSource: true });
  const out = readOutput(await fixed.arrayBuffer());
  assert.equal(out.tracks.find(t => t.type === 1).alpha, 0);
  assert.equal(out.blocks.length, standardBlocks.length);
  assert.equal(out.blocks.at(-1).time, 300);
});
