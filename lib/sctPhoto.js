import { readCameraBytes } from "./cameraListing.js";

// SCT's outage cards return HTTP 200, sometimes at the same resolution
// as the pictures. Only accept the operator's complete, repeating bursts.
// Serve one still. A three-second loop must never look like a live stream.
const loop = Buffer.from("21ff0b4e45545343415045322e300301000000", "hex");

export async function sctPhoto(response) {
  const data = Buffer.from(await readCameraBytes(response, 2 * 1024 * 1024, "image/gif"));
  function check(ok) {
    if (!ok) throw new Error("No complete SCT photo sequence");
  }
  function colors(flags) {
    return flags & 128 ? 6 << (flags & 7) : 0;
  }
  function fullFrame(offset) {
    check(data.readUInt16LE(offset) === 704 && data.readUInt16LE(offset + 2) === 480);
  }
  check(data.toString("latin1", 0, 6) === "GIF89a");
  fullFrame(6);
  const header = 13 + colors(data[10]);
  check(header > 13 && data.subarray(header, header + loop.length).equals(loop));
  let p = header + loop.length;
  let first;
  let count = 0;
  let changed = false;
  let delay;
  while (data[p] !== 0x3b) {
    // Graphic control, no transparency. A full image covers the canvas.
    check(++count <= 6 && data.readUInt32BE(p) === 0x21f90400);
    delay ??= data.readUInt16LE(p + 4);
    check(data.readUInt16LE(p + 4) === delay && data[p + 7] === 0);
    p += 8;
    const start = p;
    check(data[p] === 0x2c && data.readUInt32LE(p + 1) === 0);
    fullFrame(p + 5);
    p += 10 + colors(data[p + 9]);
    const minCodeSize = data[p++];
    check(minCodeSize >= 2 && minCodeSize <= 8 && data[p] > 0);
    // A marker byte may also occur within compressed data. Follow block
    // lengths to the terminator instead of searching for delimiters.
    while (data[p]) p += 1 + data[p];
    check(data[p++] === 0);
    const image = data.subarray(start, p);
    if (!first) first = image;
    // Ignore changes to local palettes and check the image data itself.
    else if (!first.subarray(10 + colors(first[9])).equals(image.subarray(10 + colors(image[9]))))
      changed = true;
  }
  check(first && changed && p + 1 === data.length &&
    ((count === 3 && delay === 100) || (count === 6 && delay === 50)));
  return Buffer.concat([data.subarray(0, header), first, Buffer.from([0x3b])]);
}
