# Failures reproduced during the 28 December review

These observations belong to the development builds identified below. See the [release checks](README.md) for the final build. The [development measurements](development.json) preserve failed attempts and comparison runs. Test clocks, locally generated footage and replayed reports are identified here so they cannot be mistaken for live observations.

## Following a real flight

A 75-minute Atlas session on `bfee0df` tracked DAL2896. The browser received hundreds of positions. A busy regional feed filled the 5,000-entry archive and the 20-minute priority period expired. Only one selected position remained by the end. Another flight lost Follow during a failed refresh even though the next successful poll returned the same aircraft.

The history writer now keeps recent observations in full where capacity permits and samples older reports at wider time intervals. It always chooses received points. The line between two reports cannot establish what path an aircraft took during a gap. Atlas waits up to a minute from the last matching report when a refresh fails. Manual navigation releases Follow. A subsequent valid report must pass checks for time, identity, position and distance.

A controlled clock advanced through 5,626 batches over 12½ hours. It supplied the same inputs to both retention policies.

| Measurement | Previous retention | Revised retention |
| --- | ---: | ---: |
| Selected points from the most recent 20 minutes at hour 12 | 151 | 151 |
| All selected points retained at hour 12 | 151 | 238 |
| Time covered at hour 12 | 20 min | 713.6 min |
| Points remaining after an additional 30-minute reporting gap | 0 | 85 |

Other changes reduced main-thread work when the archive fills. On two separate real traffic runs, sending smaller batches to a worker brought the median main-thread time per message from 44.1 ms to 0.5 ms. Those runs had different aircraft and traffic. See the [performance notes](../../map-performance.md) for sample sizes and upper percentiles.

## Moving between maps

Changing the canvas size could clear the drawing buffer while Cesium waited for its next render request. Pixel checks saw one painted frame in four resizes in the original Chromium run. The revised test saw all four painted in Chromium and all six in WebKit. Tests also check the selected marker after rotating the screen and the first search result after the on-screen keyboard appears. The status line used to grow by 7 px while a finger was aimed at the first aircraft.

In Atlas a recurring animation callback kept firing even for stale aircraft. With one moving target over 4.5 seconds, the most frequently called callback ran 266 times in Chromium and 157 in WebKit. After scheduling close to the next update, the counts were 67 and 56 in development, with six updates in each run. A stale target needed no animation callbacks. These counts measure scheduling overhead.

## Public camera observations

Each row represents one operator and one test network at a particular time. The operators can replace streams, serve errors or withdraw access.

| Test | Evidence |
| --- | --- |
| Fintraffic snapshots, 125 minutes | Seven sources refreshed at their published ten-minute interval. Each delivered 13 distinct images. The test went offline across a refresh, recovered and released all 91 image URLs after close. Other application feeds were disabled in this run. |
| Caltrans 3-209 in WebKit | An initial 15-minute test saw an HTTP 404 and a gap of about 32 seconds. The player recovered, but the test failed. A separate 15-minute run on `0f842f6` saw 186 successful media requests and 31 live samples. |
| Caltrans 3-1 in WebKit | Twelve minutes with 149 successful media requests. |
| WLNG studio in WebKit | A five-minute run disabled MediaSource in the test tab and verified native playback with no HLS.js download. This tests a Linux media stack. |
| YouTube | The embed metadata loaded. The network refused media transfers, including when players ran individually. The application did not count those players as live. |

## Frozen or expired HLS footage

A local H.264 test card froze its playlist, then repeated old segments after reconnecting. The timer starts at the last presented frame. A live badge on the replay counts as an error.

| Engine | First run on `eb3618e` | Retest on `0f842f6` | Premature live badges |
| --- | ---: | ---: | ---: |
| Chromium | 20.21 s | 8.58 s | 2 → 0 |
| WebKit | 20.92 s | 9.03 s | 1 → 0 |

Another test held a tile through 100 seconds of real elapsed time, including 30 seconds offline. The original tile resumed near second 79 of the media timeline while showing Live. On `ce9a2fd`, it rejoined near second 177. The player checks that resumed frames are inside the current playlist. The separate wall endurance test reads the segment number from the pixels because a reconnect can reset the player clock.

The direct wall reached 15 of 16 simultaneous live sources on a WebKit run of `165ec8b`. Jeju's 1100 Road camera was moving, but older than the live window. The operator offered only three two-second segments. A fast playlist load could race media attachment and reset the chosen start to the oldest segment. The local three-segment test checks the first request for every tile. The production player now attaches MediaSource before loading the playlist and leaves one earlier segment in reserve for these short windows.

## Camera recording and recovery

A failed tools download used to remove the active player. Tests now interrupt that request during an actual recording, dismiss the error and verify that the original video remains connected. Downloaded files are inspected with ffprobe, played to the end in both engines and checked for seeking.

On a loaded Chromium session the WLNG player displayed 122 frames over a 5.37-second capture. The raw recorder output contained 5.23 seconds of audio but only 2.48 seconds of video. The saved clip contained all the same video frames. The loss occurred in the browser encoder. The revised player can limit capture cadence on constrained HD sources and allows queued bytes to drain after Pause. It never lengthens a clip by inventing video frames.

The local recording pressure check uses a moving 1280 × 720 test card and an audio tone. It also pauses the actual encoder before an early stop. The app measures WebM duration while writing the seek index and reports a partial clip above the controls when the saved video is materially shorter than the user session.

## What the intermediate suite means

An intermediate run on the `fdf0654` preview finished 108 cases with 89 successes and 19 failures. Some later tests ran against an older preview while fixes were still being built. The results are retained in the development data. The final suite has a separate build identity and case list. Provider audits run outside the normal matrix so an operator outage remains visible.
