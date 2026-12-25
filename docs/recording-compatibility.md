# WebM recording compatibility

## Problem

Chromium MediaRecorder writes `AlphaMode=1` in the WebM `Video` element for VP8/VP9 tracks even when the recording has no alpha channel. GStreamer's Matroska demuxer rejects such a file with "Cannot handle streams without an initial alpha buffer". Linux WebKit (GStreamer backend) therefore failed to load four real TurboWorld recordings: Director globe, Atlas camera, 3D globe camera and the camera wall.

FFprobe reported `TAG:alpha_mode=1` on all four. Changing only the `AlphaMode` value from 1 to 0 on diagnostic copies made all four play to the end in WebKit with the same frames.

Two more capture quirks appeared in the same recordings:

- Live HLS camera captures had duplicate video timestamps (Atlas 2 of 70 packets, wall 8 of 102). Two frames shared one millisecond.
- Audio ran past the last video frame (3D 0.57 s, Atlas 0.18 s, wall 1.10 s) because the captured audio track was buffered ahead of the video frames. Playback showed a frozen last frame while audio continued.

## Fix

`src/webmRecording.js` parses the EBML structure of the recorded Blob before download. `prepareRecordingBlob(blob, { opaqueSource: true })` is called by both recording paths (`src/useGlobeRecording.ts` and `src/CameraPlayer.tsx`). It never re-encodes media.

- For an opaque VP8 or VP9 source, it clears a false `AlphaMode` flag. The capture canvas is opaque, and the camera paths take video from a media element or an opaque canvas.
- When a video timestamp repeats, the repair moves it to the next segment tick if that fits the relative timecode. Chrome uses millisecond ticks. Contiguous ranges preserve the original encoded packets across cluster boundaries. The final range ends at the last video block so buffered audio cannot keep a frozen picture playing.
- Chromium's streaming WebM lacks a duration and keyframe index. For the supported streaming layout, the exporter writes a duration one tick past the last video frame and indexes the first video keyframe in each applicable cluster. It leaves header sizes alone for indexed, checksummed or known-size layouts. It preserves existing durations and skips unsupported cluster structures. MP4 and non-WebM inputs pass through unchanged.
- The recording controls stay locked while the file is being prepared. The app releases the camera tracks immediately on stop and saves locally.

## Seeking and timing checks on 22 December

An unmodified Director recording on `43b3fb0` played to 7.53 seconds, but Chromium initially reported infinite duration and Linux WebKit reported 0.776 seconds. WebKit clamped a seek to 4 seconds to that earlier value. Both browsers reported 7.53 seconds and sought to 4 seconds after the fix. A longer wall clip also required an index to seek reliably in WebKit.

Across four files, all 481 audio and video packets and their timestamps matched the release files when adding the duration and index. The [verification record](qa/2026-12-22/README.md) distinguishes these comparisons from recordings freshly captured in the patched app.

## Earlier alpha and timestamp checks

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

- `tests/webm-recording.test.js` builds small independent EBML fixtures and checks timestamp repairs, contiguous ranges, duration, keyframe offsets, identity on a second repair, and preservation of existing metadata.
- `tests/browser_helpers.py` checks downloaded WebM files with ffprobe, including the declared duration and packet times. `tests/recording-playback.py` plays a fresh download from a local HTTP server to its end, then uses a separate file-backed player to test seeking before playback. Results use strict JSON.
- `tests/director-edit-record-check.py`, `tests/camera-recording-check.py` and `tests/camera-wall-check.py` exercise the Director, the Atlas and globe cameras, and the wall.

## Developer dependencies

The test environment needs Chromium and WebKit for Playwright, plus FFmpeg/ffprobe and the GStreamer VP8/VP9/Opus/Matroska plugins for WebKit playback:

```sh
python -m playwright install chromium webkit
sudo apt-get install ffmpeg gstreamer1.0-plugins-base gstreamer1.0-plugins-good \
  gstreamer1.0-plugins-bad gstreamer1.0-libav gstreamer1.0-gl
```

`tests/browser_helpers.py` already accepts `TURBOWORLD_CHROMIUM_EXECUTABLE` and `TURBOWORLD_WEBKIT_EXECUTABLE`. FFprobe is optional for the other checks but required for the metadata assertions above; when it is missing, `assert_recording_compatible` prints a skip message and the browser playback checks still run.
