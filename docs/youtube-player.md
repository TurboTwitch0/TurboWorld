# YouTube webcam playback

TurboWorld uses the official privacy-enhanced iframe. It validates a complete video ID or a channel ID before building the embed URL on `youtube-nocookie.com`. A channel link opens the operator's published live-stream endpoint. The official controls, playback rules and provider restrictions remain in effect. Local recording is unavailable for YouTube.

A listing describes a potential camera source. **Live YouTube** requires a playing state, the provider's current `videoData.isLive` flag and observed advancement of the media clock. The recorded-video label also requires a moving clock. After pausing, buffering, an error or a channel switching broadcasts, the player must demonstrate fresh progress. Catalogue metadata, a loaded iframe and a single unchanging timestamp cannot establish playback. The app checks both the message origin and the exact window of the active iframe.

Pausing, buffering, an ended broadcast, autoplay denial and a provider refusal have separate messages. YouTube error codes 101 and 150 use a neutral message because YouTube reports them for embedding restrictions, sign-in checks and unavailable streams. A stalled player reports no progress after 20 seconds in the foreground. Repeated metadata with the same time cannot clear the stall. A user can reconnect or follow the operator link. Hidden pages pause an active player where the iframe permits it.

## Start a wall tile

A saved YouTube tile stays idle until you press **Play stream**. The wall loads only the requested embeds, including in the rotating layout. The player keeps its own controls, uses a viewport of at least 200 × 200 pixels and waits for more than half of that viewport to be visible before sending the initial play command. A narrow tile offers the original operator link. **Stop** releases the iframe. Returning to a tab or scrolling cannot restart a paused stream. See the [YouTube player requirements](https://developers.google.com/youtube/terms/required-minimum-functionality).

For a failed individual camera, **Try cameras at other locations** lists direct streams and distances. Selecting one moves to its actual map location. The original stream is never silently replaced. In the camera wall, **Try direct cameras** temporarily shows a row of up to two video players, or one on a phone. The list comes from built-in direct sources and available Caltrans entries in the currently loaded regional catalogue. It can contain fewer than 16 cameras. A failed road video may fall back to a clearly labelled snapshot. Finish any recording before changing rows or returning to the saved wall.

## Reproduce playback checks

Run the servers described in [the README](../README.md). The checks distinguish player events, decoded video and a working connection to other operators.

- `python3 scripts/browser_suite.py media` includes `tests/youtube-player-check.py` on a local development server. It verifies unique source IDs, matching public and embedded links and exclusion from the playback-verified filter. It sends controlled cross-origin iframe events to exercise the status logic, origin checks, invalid identifiers, stalls, recovery and unmount. This fixture contains no video.
- `python3 scripts/browser_suite.py youtube` opens the production preview with 16 saved public webcam entries and presses Play on each tile. The output includes the operator, video ID, live flag, playability flag and any player error that the official frame reported. Playwright also samples video elements inside the frames. Verification requires both a growing count of presented frames and advancing video time. The check returns a nonzero exit code if any player remains unverified. It does not extract or relay media.

- `python3 scripts/browser_suite.py direct` checks media time and displayed frame deltas for each of 16 direct sources separately in Chromium and WebKit. It also checks the saved wall, a phone layout and recording protection where supported. This opt-in group requires the California catalogue and external operator access.
- `python3 scripts/browser_suite.py device` runs the [device checks](qa/2026-12-26-playback/README.md). A single-camera iframe can also be opened manually on that page. Cross-origin restrictions keep iframe frame counters out of the in-app report.

The December audit's network could reach the YouTube player but failed to establish media connections to Googlevideo. **Zero of the 16 streams had confirmed advancing video on that network.** The in-app wall limit and real mixed HLS/snapshot playback are tested separately. See [the audit record](verification-2026-12-21.md) and the earlier [single-camera investigation](youtube-source-check.json).

## Source records

On 22 December 2026, five of the previous broadcasts returned error 150. The [new source records](qa/2026-12-22/README.md#youtube-broadcast-replacements) preserve each camera ID so existing saved selections still refer to the same location. A batch check of the updated targets received live and playable metadata from 16 of 16 official players. See the [broadcast checks](qa/2026-12-22/youtube-broadcasts.json) and [separate playback results](qa/2026-12-22/provider-checks.json).

Use `mediaType: "youtube"`, `mode: "video"`, a valid `youtubeVideoId` or `youtubeChannelId`, and the operator's public viewing URL. Include attribution, the location basis and the date and scope of any prior check. Do not store expiring media URLs or credentials.
