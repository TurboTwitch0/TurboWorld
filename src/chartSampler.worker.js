import { readChartPicture } from "./chartSignal.js";

let context;
self.onmessage = ({ data: { id, frame } }) => {
  let result;
  try {
    context ??= new OffscreenCanvas(64, 40).getContext("2d", { willReadFrequently: true });
    result = context ? readChartPicture(context, frame) : "unsupported";
  } catch (error) {
    result = error?.name === "SecurityError" ? "blocked" : "unsupported";
    // A canvas with a failed read must not affect the next camera.
    context = undefined;
  } finally {
    frame.close();
  }
  self.postMessage({ id, result });
};
