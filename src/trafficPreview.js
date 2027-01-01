import { publishedNetwork } from "./publishedStreams.js";

// Opt-in mix for a dense grid. These operator streams were 352–800 px
// wide during paired browser checks. The operator can change the encoding.
// Interleave networks and prefer illuminated approaches. Start with a
// lit bridge and junction so the first pair stays useful after dark.
const order = [
  "iowa-d6tv04",
  "mdsha-4c0087ef00a20074006ad336c4235c0a",
  "vegvesen-0229009_1",
  "iowa-cbtv75",
  "mdsha-000109f6004b00a6004af03676235daa",
  "iowa-nvtv05",
  "mdsha-01026f5800f700d700437a45351f0214",
  "vegvesen-1900098_1",
  "mdsha-1201953f005200330063d336c4235c0a",
  "iowa-dqtv35",
  "vegvesen-1129024_1",
  "mdsha-08010a4401e30024005cd336c4235c0a",
  "iowa-dmtv093",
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
