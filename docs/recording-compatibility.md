# WebM recording compatibility

## Problem

Chromium MediaRecorder writes `AlphaMode=1` in the WebM `Video` element for VP8/VP9 tracks even when the recording has no alpha channel. GStreamer's Matroska demuxer rejects such a file with "Cannot handle streams without an initial alpha buffer". Linux WebKit (GStreamer backend) therefore failed to load four real TurboWorld recordings: Director globe, Atlas camera, 3D globe camera and the camera wall.

FFprobe reported `TAG:alpha_mode=1` on all four. Changing only the `AlphaMode` value from 1 to 0 on diagnostic copies made all four play to the end in WebKit with the same frames.

Two more capture quirks appeared in the same recordings:

- Live HLS camera captures had duplicate video timestamps (Atlas 2 of 70 packets, wall 8 of 102). Two frames shared one millisecond.
- Audio ran past the last video frame (3D 0.57 s, Atlas 0.18 s, wall 1.10 s) because the captured audio track was buffered ahead of the video frames. Playback showed a frozen last frame while audio continued.

## Fix

`src/webmRecording.js` parses the EBML structure of the recorded Blob before download. `prepareRecordingBlob(blob, { opaqueSource: true })` is called by both recording paths (`src/useGlobeRecording.ts` and `src/CameraPlayer.tsx`). It never re-encodes media.

- **Alpha metadata:** the parser reads `Tracks` and each `TrackEntry`. It clears `AlphaMode` to 0 only for video tracks with codec `V_VP8` or `V_VP9` when the caller sets `opaqueSource`. Both recorders always capture opaque sources: the globe and canvas fallback use a 2D context with `alpha: false`, and direct video capture has no alpha channel. A recording with genuine transparency (a caller that does not set `opaqueSource`, a non-VP8/VP9 codec, or a file with `BlockGroup` alpha data that the safe path does not rewrite) keeps its metadata. Already-correct or missing `AlphaMode` is left alone.
- **Duplicate timestamps:** unknown-size `Cluster` elements are walked block by block. When a video block timestamp is not greater than the previous video timestamp, its 16-bit relative timecode moves forward by 1 ms if it still fits the block. Frame payloads, flags and audio are unchanged.
- **Trailing audio:** non-video blocks wait in a queue until the next video block. At the end of the file, blocks still in the queue came after the last video frame and are dropped. The queue crosses cluster boundaries, so audio between two video-bearing clusters is kept.
- **Safety:** the parser streams small byte ranges, so a large recording does not get copied into memory. MP4, non-WebM, audio-only, truncated or unusual files are returned unchanged. The file is rebuilt only from parsed element boundaries; there are no hardcoded byte offsets and no byte-sequence replacement.
- **MP4 support:** unchanged. `prepareRecordingBlob` returns MP4 Blobs untouched.

## Verified real recordings

Recorded with Chromium 151 from the built app before the fix and processed through `prepareRecordingBlob` with `opaqueSource: true`:

| Recording | Before: alpha_mode | After: alpha_mode | Video packets | Duplicate video timestamps | Audio end before → after | Video end |
| --- | --- | --- | --- | --- | --- | --- |
| 3D globe camera | 1 | 0 (tag omitted) | 37 → 37 | 0 → 0 | 2.112 s → 1.514 s | 1.541 s |
| Atlas camera | 1 | 0 | 70 → 70 | 2 → 0 | 4.261 s → 4.026 s | 4.078 s |
| Director globe | 1 | 0 | 31 → 31 | 0 → 0 | no audio | 12.790 s |
| Camera wall | 1 | 0 | 102 → 102 | 8 → 0 | 9.360 s → 8.229 s | 8.265 s |

WebKit playback of the original Director globe file failed at load with `MEDIA_ERR_SRC_NOT_SUPPORTED` (code 4), `readyState` 0, no duration and no picture. WebKit playback of all four fixed files reached `ended` at the correct duration with a picture (for example Director: ended at 12.79 s after 12.80 s wall time; wall clip: ended at 8.29 s after 8.30 s wall time). Chromium played all four fixed files to the end too.

Fresh downloads after the fix (recorded by the tests from the built app) had no false alpha tag, no duplicate video timestamps and audio ending before the last video frame:

| Test flow | Video packets | Video end | Audio end | Chromium playback | WebKit playback |
| --- | --- | --- | --- | --- | --- |
| Director globe | 33 | 10.56 s | no audio | ended at 10.56 s | ended at 10.56 s |
| Atlas camera | 96 | 3.59 s | 3.48 s | ended at 3.59 s | ended at 3.62 s |
| 3D globe camera | 57 | 1.90 s | 1.81 s | ended at 1.90 s | ended at 1.90 s |
| Camera wall | 111 | 7.92 s | 7.87 s | ended at 7.92 s | ended at 7.93 s |
| Camera wall, canvas fallback | 58 | 9.05 s | no audio | ended at 9.05 s | ended at 9.05 s |

WebKit used here: Playwright WebKit 26.5 (WPE WebKit 2.53.3) with GStreamer 1.24.2 from Ubuntu 24.04 packages. FFprobe: 6.1.1.

## Automated tests

- `tests/webm-recording.test.js` (runs with `npm test`) builds synthetic MediaRecorder-style WebM files and independently parses the output. It covers alpha clearing, preservation when the source is not opaque, valid/missing metadata, MP4/non-WebM/audio-only/damaged input, duplicate timestamp bursts, trailing audio removal, audio kept across multiple unknown-size clusters, and known-size cluster handling. Eight tests.
- `tests/browser_helpers.py` adds `assert_recording_compatible` (ffprobe: no false alpha tag, strictly increasing video timestamps, audio not past the last video frame) and `play_downloaded_clip` (real local HTTP server, fresh browser process, plays from 0 to `ended`, checks picture and real-time duration in Chromium and WebKit).
- `tests/recording-playback.py` is the worker used by `play_downloaded_clip`.
- The four recording flows now verify their downloaded files: `tests/director-edit-record-check.py`, `tests/camera-recording-check.py` (Atlas and 3D) and `tests/camera-wall-check.py`.

## Developer dependencies

The test environment needs Chromium and WebKit for Playwright, plus FFmpeg/ffprobe and the GStreamer VP8/VP9/Opus/Matroska plugins for WebKit playback:

```sh
npx playwright install chromium webkit
sudo apt-get install ffmpeg gstreamer1.0-plugins-base gstreamer1.0-plugins-good \
  gstreamer1.0-plugins-bad gstreamer1.0-libav gstreamer1.0-gl
```

`tests/browser_helpers.py` already accepts `TURBOWORLD_CHROMIUM_EXECUTABLE` and `TURBOWORLD_WEBKIT_EXECUTABLE`. FFprobe is optional for the other checks but required for the metadata assertions above; when it is missing, `assert_recording_compatible` prints a skip message and the browser playback checks still run.
