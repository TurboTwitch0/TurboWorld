# YouTube webcam playback

TurboWorld uses the official privacy-enhanced iframe. It validates a complete video ID or a channel ID before building the embed URL on `youtube-nocookie.com`. A channel link opens the operator's published live-stream endpoint. The official controls, playback rules and provider restrictions remain in effect. Local recording is unavailable for YouTube.

A listing describes a potential camera source. **Live YouTube** requires a playing state, the provider's current `videoData.isLive` flag and observed advancement of the media clock. The recorded-video label also requires a moving clock. A seek backwards or an implausible jump starts a fresh measurement. Progress messages received while the page is hidden cannot establish live status. After pausing, buffering, an error or a channel switching broadcasts, the player must demonstrate fresh progress. Catalogue metadata, a loaded iframe and a single unchanging timestamp cannot establish playback. The app checks both the message origin and the exact window of the active iframe.

Pausing, buffering, an ended broadcast, autoplay denial and a provider refusal have separate messages. YouTube error codes 101 and 150 use a neutral message because YouTube reports them for embedding restrictions, sign-in checks and unavailable streams. A stalled player reports no progress after 20 seconds in the foreground. Repeated metadata with the same time cannot clear the stall. A user can reconnect or follow the operator link. Hidden pages pause an active player where the iframe permits it.

## Start a wall tile

If several wall players are open and one fails, expand that tile and choose **Stop other YouTube players and retry**. This closes the other YouTube embeds in the same wall and requests the selected stream once. The saved list, direct feeds and recordings stay in place. Use **Play stream** to restart any other tile individually. This can help when the device has too many decoders open. A network or operator refusal can still prevent playback.

A saved YouTube tile stays idle until you press **Play stream**. The wall loads only the requested embeds, including in the rotating layout. The player keeps its own controls, uses a viewport of at least 200 × 200 pixels and waits for more than half of that viewport to be visible before sending the initial play command. A narrow tile offers the original operator link. **Stop** releases the iframe. Returning to a tab or scrolling cannot restart a paused stream. See the [YouTube player requirements](https://developers.google.com/youtube/terms/required-minimum-functionality).

For a failed individual camera, **Try cameras at other locations** lists direct streams and distances. Selecting one moves to its actual map location. The original stream is never silently replaced.

A failed wall embed offers the same choice inside its controls. **Try cameras at other locations** omits registered cameras already used on the wall. Each alternative has a different address and can show a different part of the world. The choice is local to the open wall. The tile reports its actual source, the other players stay mounted, and backups keep the original IDs. **Return to** restores the original without contacting YouTube until you press **Play stream**. The button stays disabled through recording and file preparation.

In the camera wall, **Try direct cameras** temporarily shows two of the 16 built-in cameras, or one on a phone. When the regional catalogue has current streams, **Include California traffic cameras** changes up to three of the last slots to Caltrans. Use **Go to camera 14** to jump to the first California view. Clearing the box restores the built-in set. A failed road video may fall back to a clearly labelled snapshot. Finish any recording before changing the list, changing rows or returning to the saved wall.

In **Grid**, **Fit grid** keeps the current player instances and moves secondary controls under each tile title. A 1440 × 960 desktop can fit 16 compact players. Narrower windows allow scrolling. A new YouTube embed always requires its own play action. **Edit wall** and Escape return to the editor.

If every YouTube player in the fitted grid reports **Unavailable**, the toolbar also offers **Try direct cameras**. It opens different camera locations one row at a time. **Back to my wall** restores the fitted grid and its saved sources. Press play to restart any YouTube camera. The app never starts this alternate set in the background.

The direct preview offers **Open all 16 feeds** on desktop when the catalogue has enough entries. Smaller sets display the available count. This choice can use substantially more data. While a recording is active, switching away from the full direct grid is blocked until the file finishes. The saved wall remains unchanged.

## Reproduce playback checks

The [extended checks](qa/2026-12-28-endurance/README.md) separate official YouTube results, native playback and HLS.js recovery. After a live stream reconnects, TurboWorld compares the playing segment with up to 16 recently played segments on that player. It uses program time when present, otherwise the discontinuity and media sequence numbers. Repeated segments can play as **Video playback**. The wall excludes them from its live count. This check applies to HLS.js. YouTube supplies its own player state.

Run the servers described in [the README](../README.md). The checks distinguish player events, decoded video and a working connection to other operators.

- `python3 scripts/browser_suite.py media` includes `tests/youtube-player-check.py` on a local development server. It verifies unique source IDs, matching public and embedded links and exclusion from the playback-verified filter. It sends controlled cross-origin iframe events to exercise the status logic, origin checks, invalid identifiers, stalls, recovery and unmount. This fixture contains no video.
- `python3 scripts/browser_suite.py youtube` opens the fitted grid with 16 official embeds, starts each player and checks the actual video elements from Playwright. All players must advance both displayed frames and media time over a common sampling interval. All 16 must also report live playback. A player reload resets its frame baseline. Metadata or an embedded thumbnail alone cannot pass. No media is extracted or relayed.
- `python3 tests/youtube-individual-audit.py` checks the same public sources one at a time. This isolates individual availability from the demands of 16 players.
- `python3 scripts/browser_suite.py wall` checks 16 simultaneous direct HLS feeds in both engines. It also checks grid visibility, recording protection where supported and restoration of the saved wall. These feeds are from different locations than the YouTube set.
- `python3 scripts/browser_suite.py direct wall --camera-set built-in` checks the default 16 in pairs and together. Without this flag the two opt-in groups continue to exercise the Caltrans mix.
- In the direct preview and wall reports, `failures` lists HTTP errors by host. `streamErrors` adds a camera ID, file type and status when a request matches a single published stream directory. These checks reuse the catalogue the app loaded and omit media paths and query strings.
- `python3 scripts/browser_suite.py direct --camera-set traffic` verifies the same 16 traffic views in pairs and checks an individual stream through phone rotation. It requires the Live HLS label and advancing frames on the same video load.
- `python3 scripts/browser_suite.py wall --camera-set traffic` measures the **Lower-resolution traffic** option on its own. These are different operator feeds. The check requires all 16 videos to advance together and verifies the original saved wall on return. It cannot count as a pass for YouTube, the built-in cameras or the California mix.
- `python3 scripts/browser_suite.py wall --camera-set alternatives` runs a separate test that chooses named alternatives after an outage. Inspect the original IDs and each change in the report. All 16 still need to advance in the same interval. Report this result separately from the original cameras.
- `python3 scripts/browser_suite.py direct` checks media time and displayed frame deltas for each of 16 direct sources separately in Chromium and WebKit. It also checks the saved wall, a phone layout and recording protection where supported. This opt-in group requires the California catalogue and external operator access.
- `python3 scripts/browser_suite.py device` runs the [device checks](qa/2026-12-26-playback/README.md). The page allows one manually started YouTube player at a time. Results record the public camera ID, completion time, reported status and any player error code. **Clear checks** removes the local list. **Copy results** and **Share results** work without running both map tests. Cross-origin restrictions keep iframe frame counters out of the in-app report.
- `tests/wall-grid-check.py` uses controlled messages to check per-tile recovery and an unaffected second player. `tests/temporary-camera-check.py` uses a controlled refusal and then requires real WLNG video frames and a protected recording on a capture-capable browser.

The [December 28 verification](qa/2026-12-28/README.md) found all 16 official streams advancing individually on a second network. Neither network sustained a simultaneous YouTube wall. Direct HLS passed the simultaneous check in Chromium and WebKit. See also [the earlier audit](verification-2026-12-21.md) and [the single-camera investigation](youtube-source-check.json).

## Source records

On 22 December 2026, five of the previous broadcasts returned error 150. The [new source records](qa/2026-12-22/README.md#youtube-broadcast-replacements) preserve each camera ID so existing saved selections still refer to the same location. A batch check of the updated targets received live and playable metadata from 16 of 16 official players. See the [broadcast checks](qa/2026-12-22/youtube-broadcasts.json) and [separate playback results](qa/2026-12-22/provider-checks.json).

Use `mediaType: "youtube"`, `mode: "video"`, a valid `youtubeVideoId` or `youtubeChannelId`, and the operator's public viewing URL. Include attribution, the location basis and the date and scope of any prior check. Do not store expiring media URLs or credentials.
