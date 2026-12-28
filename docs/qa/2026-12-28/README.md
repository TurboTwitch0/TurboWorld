# Camera playback and flight rendering, 28 December 2026

The [source changes](https://github.com/TurboTwitch0/TurboWorld/commit/31c20de1d510c4f454848bcfc5e7d7cf48b522ca) build on `74383c8`, which includes the [Freebuff review](../2026-12-27/consolidated.md). Tests ran on local production builds, with the development server used for controlled media fixtures. The canonical site was unchanged. [Measurements and individual camera results](verification.json) include the build for each browser group. Exit 0 indicates a pass. The YouTube grid remains a failed external test.

## What played

| Test | Chromium | Linux WebKit |
| --- | --- | --- |
| 16 distinct direct HLS feeds together | 16/16 | 16/16 |
| Smallest displayed-frame increase in that common sample | 18 | 25 |
| Smallest media-time increase | 2.27 s | 2.45 s |
| Advancing video in eight pairs | 16/16 | 16/16 |
| Official YouTube embeds one at a time on a second network | 16/16 | No run |
| Official YouTube embeds together | 0/16 on each network | No run |

[Chromium direct grid](screens/chromium-wall.jpg) · [WebKit direct grid](screens/webkit-wall.jpg)

The direct grid used ten featured cameras and six Caltrans cameras, including `caltrans-3-209` and `caltrans-3-1`. Each player had to be visible and playing, report Live HLS and advance both media time and displayed frames in the same sample. Two runs in each browser reached 16. No snapshots counted. Night views can be dark even while frames advance. The separate Chromium pair check logged one HTTP 404 from the Caltrans host and still verified all 16 sources. Availability can change.

The pairs test advances to the next page as soon as both videos move. At that point WebKit showed eight **Live HLS** and eight **Video playback** labels. The simultaneous test waits for all 16 **Live HLS** labels as well as advancing frames. WebKit exposed a finite seekable range on some live road streams. When normal native evidence is insufficient, the player can check for an increasing sequence in a validated Caltrans playlist. It still requires advancing frames and time. A static playlist, a snapshot or a clock alone cannot earn a live badge. The controlled recovery test exercised missing video, snapshots, a failed replacement, focus and unchanged saved cameras in both browsers.

The local network could reach YouTube metadata but failed to connect to Googlevideo media hosts. A separate Linux Chromium 161 sandbox played all 16 real embeds individually, with at least seven additional displayed frames and over one second of playback per source. Its simultaneous test logged twelve player errors 150, three errors 5 and one incomplete handshake. The sandbox had one CPU and limited memory. The test cannot separate operator restrictions from local capacity. No media was extracted or relayed. The direct grid uses other cameras at different locations.

## Flight map

| Live New York scan | 3D silhouettes, wide to near | Atlas silhouettes, wide to near | Median orientation error, 3D / Atlas |
| --- | --- | --- | --- |
| Chromium 156 | 5 / 21 / 69 | 1 / 12 / 54 | 2.1° / 1.1° |
| WebKit 26.5 | 5 / 22 / 66 | 1 / 13 / 54 | 1.5° / 0.8° |
| WebKit with one CPU, Adaptive change isolated | 6 / 22 / 74 | 1 / 14 / 54 | 1.3° / 1.1° |

[WebKit live scan](screens/webkit-aircraft.jpg) · [Chromium helicopter](screens/chromium-helicopter.jpg) · [WebKit jet](screens/webkit-jet.jpg) · [Phone Follow](screens/webkit-follow.jpg) · [Phone Cockpit](screens/webkit-cockpit.jpg)

The model switch test uses two archived ADS-B reports. An earlier screenshot showed a fallback ring when the previous mesh was still marked ready. The corrected test verifies actual body and outer-edge pixels after each helicopter → jet → helicopter switch and rejects the ring. Both browsers loaded the two local GLBs with HTTP 200 and passed all three pixel checks. The separate live WebKit test deliberately returned HTTP 503 for the airplane asset and checked the bright fallback above an expanded 320 × 568 report. The normal Follow and Cockpit paths also passed. WebKit navigation and the route test passed at phone widths including 844 × 390 landscape.

In the [single-core terrain comparison](../../map-performance.md#adaptive-terrain-during-initial-loading-on-28-december), the first ready sample improved from 86.49 to 60.52 seconds without reducing the 1440 × 1000 drawing buffer. This result measures software rendering and real tile responses.

WebKit passed the 4K check on the final build. The drawing buffer measured 3840 × 2160 over the region and over [downtown New York](screens/webkit-city.jpg), where the app received the level 14 centre tile. Switching to Speed produced 1920 × 1080. The [390 × 844 phone layout](screens/webkit-phone.jpg) at device scale 3 used a 1170 × 2532 buffer with no horizontal overflow. The linked screenshots are compressed previews. The test read drawing buffer dimensions directly from WebGL.

The WebKit phone handoff check kept a real flight selected through 3D → [Atlas](screens/webkit-atlas.jpg) → 3D. It also verified advancing video from the same WLNG camera on both sides of the switch.

## Recording, sharing and layout

Chromium recorded 143,081 bytes from the fitted wall while Escape and row switching were guarded. Dismissing the warning returned focus to Stop. Finishing cleared the warning and restored navigation. The separate 320 × 568 recording test decoded 78 Atlas frames and 42 globe frames with ffprobe. Both files played to the end and passed seeking in Chromium and WebKit. WPE lacked MediaRecorder and showed the unsupported state.

The [device check](screens/webkit-device.jpg) measured 64 displayed frames via Chromium MediaSource and 49 via native WebKit HLS. With playback quality statistics deliberately unavailable, WebKit reported 50 frames via compositor callbacks. The share tests used a local stub to check completion, cancellation and denied sharing. No result was sent. The device and controlled wall layout checks covered 320 × 568, 360 × 800, 390 × 844, 430 × 932, 844 × 390, 768 × 1024, 1280 × 860 and 1920 × 1080. The wall retained the same iframe instances during resizing and returned focus after Escape.

These Linux runs used software graphics. For physical iPhone measurements, open `/?check=device` in standalone Safari on a build containing these changes. Tap **Start checks** with the tab visible, then review the report before using **Share results** or **Copy results**. The prior in-app screenshots establish neither native Safari compatibility nor hardware frame rates.

## Build and test scope

- The baseline passed 325 Node tests. The final code passed 333 with zero skips, `npx tsc --noEmit`, `npm run build` and `git diff --check`. The entry bundle changed from 134.30 to 134.32 kB gzip. HLS remains a separate lazy chunk.
- The built catalogue passed validation with 323,540 records, 486,321 aliases and 2,039 lookup buckets. All 24 checks from `scripts/verify_live.py` passed at 23:59 UTC on 27 December. Some checks validate reference data and forecasts. They do not certify continuous streaming.
- `index-C_JHJEGr.js` isolated Adaptive terrain. `index-lcca0k-I.js` covered live density, device checks, recording and provider experiments. `index--9al2yY3.js` added dismissal focus and recording guard cleanup and repeated both direct grids. `index-D-C-3ni6.js` added the mesh transition fix. Its standard build and separate test build had matching entry hashes.
- The WebKit hosted fallback test passed with eight local HTML responses standing in for a static host. Requests to the public endpoints used genuine provider data. The test used the Linux WebKit engine.
- These are targeted follow-up runs. The full endurance matrix and a physical GPU were outside this run. Test commands and operator-dependent groups are in [the project README](../../../README.md#verify-the-application).
