import { publishedNetwork } from "./publishedStreams.js";

// Opt-in mix for a dense grid. These operator streams were 352–800 px
// wide during paired browser checks. The operator can change the encoding.
// Interleave networks. Start with a lit bridge and junction so the
// initial single camera or pair stays useful after dark.
const order = [
  "iowa-d6tv04",
  "mdsha-4c0087ef00a20074006ad336c4235c0a",
  "vegvesen-0229009_1",
  "iowa-qctv37",
  "mdsha-000109f6004b00a6004af03676235daa",
  "iowa-nvtv05",
  "mdsha-1f026f3700570062006ad336c4235c0a",
  "vegvesen-1900098_1",
  "mdsha-1201953f005200330063d336c4235c0a",
  "iowa-sctv30",
  "vegvesen-1129024_1",
  "mdsha-08010a4401e30024005cd336c4235c0a",
  "iowa-d1tv10",
  "mdsha-00012848007300bc004c823633235daa",
  "iowa-80tv038",
  "mdsha-050160c100cc005f0063d336c4235c0a",
];

/**
 * Use the directory's existing, playback-checked URLs. Don't fetch a
 * manifest to build the menu, fill gaps with other feeds or use imports.
 * @param {readonly import("./types").Camera[]} streams
 * @returns {import("./types").Camera[] | undefined}
 */
export function trafficPreview(streams) {
  const available = new Map(streams.map(camera => [camera.id, camera]));
  const urls = new Set();
  const result = [];
  for (const id of order) {
    const camera = available.get(id);
    const details = camera?.details;
    if (!camera || !publishedNetwork(camera) || details?.mediaType !== "hls" ||
      !details.playbackOnly || !details.livePlaybackVerified || !details.continuousLive ||
      !details.streamUrl || urls.has(details.streamUrl)) return;
    urls.add(details.streamUrl);
    result.push(camera);
  }
  return result;
}
