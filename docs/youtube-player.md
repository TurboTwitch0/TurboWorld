# YouTube webcam playback

YouTube sources use the official privacy-enhanced iframe. Video IDs and channel IDs are validated before a fixed `youtube-nocookie.com` embed URL is built. Stable channel sources use the operator’s published `embed/live_stream?channel=...` endpoint.

Status is read from the embedded player’s API messages, checking both message origin and the exact iframe window. An iframe load, a source title containing “live”, or a catalogue flag cannot turn the status green. **Live YouTube** requires current `videoData.isLive === true` and player state `PLAYING`. Buffering, pause, ended broadcasts and embedding errors have distinct messages. A stream that makes no progress for 20 seconds reports that it has not started on this connection. Provider-denial messages remain latched through repeated idle/buffering/ready metadata until actual PLAYING or user retry. A no-progress failure requires genuinely increasing media time or explicit user retry; unchanged PLAYING metadata cannot hide it. The regression advances the browser clock rather than sleeping for 20 seconds. Play/reconnect controls and an operator source link remain available; the app does not bypass YouTube embedding rules or extract its media URLs. Local recording is not offered for YouTube sources.

The existing direct-video, HLS, clip and snapshot player remains a separate component with its prior recording/fallback behavior.

## Evidence

- [19 controlled protocol checks](youtube-player-check.json) passed, including spoofed-origin/window rejection, VOD never inheriting a live label, paused/buffering behavior, embedding denial, channel sources, ID validation and cleanup. `tests/youtube-player-check.py` runs these against a **local Vite development server**, not a deployed static bundle. The fixture contains no video and does not establish provider playback.
- [Actual Shibuya source check](youtube-source-check.json): YouTube’s official player reported the current broadcast as live and playable, with the operator’s title/author. In the build environment, Googlevideo media requests were blocked by the network proxy; decoded frames remained zero. The app did not report this as playing live. Current-live metadata and successful decoded playback are separate facts.

Source records should include `mediaType: "youtube"`, `mode: "video"`, `youtubeVideoId` or `youtubeChannelId`, and an official `streamUrl`/`providerUrl`. Catalogue verification metadata documents the inspection, while runtime player events decide the visible playback state. No signed media URL, token or private claim link is saved in this evidence.
