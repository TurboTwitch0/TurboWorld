# TurboWorld mobile layout and accessibility in Chromium, 26 December 2026

Fifth review run for `freebuff/flight-map-review`. Three application defects were found and fixed: an off-screen analyst desk button at 360×800, lost keyboard focus after clearing the 3D search, and lost keyboard focus when entering and leaving the 3D Route view. The tests gained new assertions, and a new deterministic replay check covers the phone workflows. No deployment was made.

- Review branch: `freebuff/flight-map-review`; `main` stays at `a5f88fe`. `origin/fix/recording-duration-qa` is at `885a23d`.
- The run starts from merge `a09fd23`, which merges `origin/fix/recording-duration-qa` (`885a23d`) into the review branch. The review branch was at `cb08053` before the merge. The two source commits since the branch base (`adf534f`, `885a23d`) are included and were tested here.
- Build and tests after the fixes: `npx tsc --noEmit` exit 0; `npm test` 322 pass, 0 fail; `npm run build` exit 0 in 14.25 s. Entry `dist/assets/index-DXRUr0rB.js` (411.78 kB, gzip 134.15 kB), shared `dist/assets/index-CqcWGMcI.js` (18.93 kB), main CSS `dist/assets/index-da4opex3.css`. Lazy chunks include `ImmersiveWorkspace-BjFX2FTr.js` (98.38 kB, gzip 30.40 kB), `WorldMap-BseOPEGs.js` (1,116.83 kB, gzip 305.42 kB), `atlasTools-BQpXwnE4.js` (100.63 kB) and `atlasTools-oWbr--D0.css` (the analyst desk rule is in this lazy stylesheet).
- Preview: `npm run preview -- --host 127.0.0.1 --port 4173 --strictPort`, restarted after the build. `http://127.0.0.1:4173/` returned 200 and served `/assets/index-DXRUr0rB.js`.
- Browser: Playwright Python 1.66.1 with Chromium headless shell revision 1260 (`--no-sandbox --enable-unsafe-swiftshader`) on Ubuntu 24.04 libraries and fonts. The renderer was SwiftShader (software), so the app again used `data-rendering-mode="adaptive-software"` and 2D fallback aircraft symbols. Live feed and replay checks ran against the same build.
- Evidence is in `playwright-results/2026-12-26-mobile/` (workspace diagnostics, not committed). The copies of the first-run outputs are in `before/`; the fixed-build outputs are in `after/`; the independent audit is in `independent/` with `before-` and `after-` screenshot names.

## Defects found and fixed

### 1. Atlas analyst desk ran past the right edge at 360×800

The independent layout check and the audit found the `Show analyst desk` button at `[325, 752.5, 44, 44]` — its right edge was at 369 px on a 360 px viewport (9 px off screen). The same box appeared in the open list, search and selected-flight states at 360×800. Cause: inside `@container desk (max-width: 480px)`, `.tw-desk-header-actions` had `flex: 1`, so it shared the header equally with the title (172 px each) while its three controls need about 183 px. The expand button is visible only when the viewport height is above 700 px, which is why 320×568 did not show the fault.

- Fix: `src/analyst-desk.css` — in that container query, `.tw-desk-header-actions` is now `flex: 0 0 auto; margin-left: auto`; when the panel navigation arrows are present (and the title is hidden) the actions still take the remaining space with `flex: 1`.
- After: measured boxes at 360×800 are `Expand analyst desk [264, 753, 44, 44]` and `Show analyst desk [310, 753, 44, 44]`; both right edges are at 354 px (6 px inside the viewport). The responsive layout snapshot for `atlas-360` has no failures or off-screen controls.
- Before evidence: `independent/before-layout-atlas-360x800.png`, audit record `independent/layout-before.json` (`layout-atlas-360.offscreen`), `before/responsive-chromium/atlas-360.png`.
- After evidence: `after/responsive-chromium/atlas-360.png`, `after/responsive-chromium/atlas-360.json`, audit record `independent/independent-mobile-check.json` (`layout-atlas-360`).
- New assertion: `tests/responsive-layout-check.py` now records an `outside` flag for every unclipped control and fails a snapshot when a control extends past the viewport.

### 2. Clearing the 3D search moved keyboard focus to the page body

Pressing the `Clear 3D search` button emptied the field and left `document.activeElement` as `BODY` at 320×568, 360×800, 390×844, 430×932, 844×390, 768×1024 and 1280×860 (independent interaction audit, `focusAfterClear`). A keyboard user lost their place after clearing the query.

- Fix: `src/ImmersiveFlightPanel.tsx` — the clear button now calls `searchInput.current?.focus({ preventScroll: true })` after `updateQuery("")`.
- After: the audit records `focusAfterClear: INPUT "Find aircraft"` and an empty value at every tested width (for example `3d-interactions-320` and `3d-interactions-360` in the after audit JSON); `tests/mobile-controls-check.py` asserts both the empty value and the input focus.
- Before evidence: `independent/interactions-contrast-before.json` (`3d-interactions-320`, `-360`, `-390`, `-430`, `-844`, `-768`, `-1280`), `independent/before-layout-3d-320x568.png` and related screenshots.
- After evidence: `independent/independent-mobile-check.json` (`3d-interactions-*` after run), `after/mobile-controls-chromium/3d-ground-shown.png`.

### 3. 3D Route view lost keyboard focus on entry and return

With a replayed flight that has a route (THY1, IST → JFK, 4,333 nm), pressing `Route` with the keyboard replaced the details panel with the route view and dropped focus to `BODY`. Pressing Escape returned to the aircraft view and again left focus on `BODY`. A live audit run at 1920×1080 also timed out waiting for the route view when the live selected aircraft no longer matched the route preview; the deterministic replay probe isolates the focus behavior.

- Fix: `src/ImmersiveWorkspace.tsx` — the flight HUD now has a ref (`hudRef`) and a layout effect keyed to the route-view state. When the route view opens, focus moves to the route action (`Aircraft`) in the HUD. When the route view closes and focus was on the page body or inside the HUD, focus moves to the `Reports & aircraft info` summary. Closing the flight with the clear button keeps its own focus return to the Flights tab, because that button no longer lives inside the HUD and the effect does not move focus away from it.
- Before probe (`independent/before-3d-route-focus.json`): `focusBeforeEnter` = `.route-action` button, `focusInRoute` = `BODY`, `focusAfterEscape` = `BODY`.
- After probe (`independent/after-3d-route-focus.json`): `focusInRoute` = `route-action` button titled "Return to the aircraft" (text `Aircraft`), `focusAfterEscape` = `SUMMARY "Reports & aircraft info"`; `detailsOpen` false.
- Before evidence: `independent/before-3d-route-focus.png`, `independent/before-3d-route-return.png`.
- After evidence: `independent/after-3d-route-focus.png`, `independent/after-3d-route-return.png`; focused controls show the teal focus outline. `after/route-focus-after.log`.
- New assertion: `tests/mobile-controls-check.py` focuses `Route`, presses Enter, checks focus on `.route-action` (`Aircraft`), presses Escape and checks focus on the `SUMMARY`; the Atlas card gets the same keyboard Route check.

## Required Chromium checks

All runs used `http://127.0.0.1:4173` and Chromium. "Before" is the merged branch commit `a09fd23`; "after" is the same commit plus the fixes above.

### `tests/mobile-workflows-check.py` — before exit 0, after exit 0

- Before: 18:07:45–18:12:02 UTC, 8 checks pass, `errors: []`, `warnings: []`.
- After: 19:39:45–19:43:54 UTC, 8 checks pass, `errors: []`, one console warning (`Failed to load resource: the server responded with a status of 503 (Service Unavailable)`), which did not fail a check.
- Both runs: report summary height 44 px at 320/844/768/390 with the summary fully inside the HUD; report source link 212×44 px in the viewport; pinches in/out, rotation and drag recorded for 3D and Atlas (3 gestures each).
- Evidence: `before/mobile-workflows-chromium/report.json`, `after/mobile-workflows-chromium/report.json`, `after/mobile-workflows-after.log`.

### `tests/responsive-layout-check.py --select --engine chromium` — before exit 1, after exit 0

- Before: 18:12:02–18:20:55 UTC. All 8 Atlas views passed, and 7 of 8 3D views passed. `3d-320` failed with a 35 s timeout waiting for `Cockpit`: the first listed live flight (N458W) received a newer report without track/speed while the test waited, so `Cockpit` was disabled. `before/responsive-chromium/3d-320-error.png` shows "Unreported" and disabled `Follow`/`Cockpit`; `3d-320-selected.png` shows `Cockpit` enabled at the earlier snapshot. This is live-data timing, not a layout fault.
- Test change: the 3D `--select` flow now tries up to six listed flights and picks the first with an enabled `Cockpit` button (a live report can disable it). It also checks the selected marker and its ring at 25 points over the canvas, checks that the HUD stays inside the viewport and does not overlap navigation, footer, view controls or header, and checks that the compact details summary is at least 44 px high and inside the HUD.
- After: 19:31:33–19:39:45 UTC, exit 0. 16 view JSON files, 34 measured views (baseline and selected), 999 controls measured, 0 failures, 0 console errors, 0 overlaps, 0 controls extending past the viewport. Every 3D view found a flight with `Cockpit` enabled on the first try (`selection` entries in `after/responsive-chromium/3d-*.json`). Atlases at 320, 844 and 1280 passed the two-zoom selected-aircraft visibility check; the Atlas radar-clearance snapshots at 320 passed. The only small controls at 1280/1920 are desktop credit links (Cesium ion 88.7×15 and "Data attribution" 94×30; Atlas "DATA ATTRIBUTION" 152.2×30 and two credit links 15 px high).
- Evidence: `before/responsive-chromium/`, `after/responsive-chromium/`, `after/responsive-after.log`.

### `tests/accessibility-browser-check.py` — phone, landscape, desktop: before exit 0, after exit 0

Measured from `results.json` in each folder; 21 views per size (Atlas, layers, weather, desk, picker, extensions tabs, globe views).

| Case | Before checks / errors / violations / doc overflow / tiny labels / small controls | After checks / errors / violations / doc overflow / tiny labels / small controls |
| --- | --- | --- |
| Phone 320×568 | 21 / 0 / 0 / 0 / 0 / 0 | 21 / 0 / 0 / 0 / 0 / 0 |
| Landscape 844×390 | 21 / 0 / 0 / 0 / 0 / 0 | 21 / 0 / 0 / 0 / 0 / 0 |
| Desktop 1280×860 | 21 / 0 / 0 / 0 / 0 / 21 views with 2 (attribution only) | 21 / 0 / 0 / 0 / 0 / 21 views with 2 (attribution only) |

Desktop small controls are the map credits: `Natural Earth` link 75×15 and `DATA ATTRIBUTION` button 152×30 on Atlas; the Cesium ion link 89×15 and "Data attribution" 94×30 on the globe. These are pointer targets on the desktop view; phone and landscape report zero small controls. After times: phone 19:43:54–19:44:46, landscape 19:44:46–19:45:52, desktop 19:45:52–19:48:26 UTC.

Evidence: `before/accessibility-chromium-{320,844,1280}/results.json`, `after/accessibility-chromium-{320,844,1280}/results.json`, `after/accessibility-*-after.log`.

## Independent audit

Script: `independent_mobile_check.py` (workspace diagnostic, not committed). It measures 8 viewports (320×568, 360×800, 390×844, 430×932, 844×390, 768×1024, 1280×860, 1920×1080) for both views, runs the phone flows, replays hidden ground reports, and runs axe `color-contrast`.

The after audit ran 19:50:05–20:24:31 UTC and finished exit 0: 45 cases (16 layout, 16 interactions, 4 ground replay, 9 contrast), no case errors. Before records: `independent/layout-before.json`, `independent/interactions-contrast-before.json`, `independent/ground-before.json`, `independent/before-3d-route-focus.json`, logs `independent/audit-before-*.log`. After records: `independent/after-full.json`, `independent/after-3d-route-focus.json`, log `after/audit-after.log`.

### Layout, 8 viewports × 2 views (16 cases)

- Before: `layout-atlas-360` listed `Show analyst desk [325, 752.5, 44, 44]` as off screen. Every other mobile and tablet view (320, 360, 390, 430, 844, 768) had no document overflow, no blocked or off-screen controls, no text overflow, no partial panel overlaps and no clipped controls. Desktop 1280 and 1920 were clean apart from the small credit links listed above.
- After: all 16 cases clean except the same desktop credit links at 1280/1920 (`A` 88.7×15 and `Data attribution` 94×30 on the globe; `DATA ATTRIBUTION` 152.2×30 and two 15 px credit links on Atlas). 0 off-screen controls in every case and state (`any offscreen []` across all 45 cases). Mobile and tablet controls stay at least 42×42 px including attribution links.

### Interactions and focus (16 cases: 3D and Atlas at each viewport)

- Before: 15 cases completed. `3d-interactions-1920` timed out at the 20 s wait for the route view after the live selected flight changed and no longer matched the route preview. The 3D `focusAfterClear` was `BODY` at 320, 360, 390, 430, 844, 768 and 1280; the Atlas 360 states carried the off-screen `Show analyst desk` box; no 3D live case selected a flight with a route, so the live audit did not exercise 3D Route focus (the replay probe did).
- After: all 16 cases completed with no errors.
  - Clear search focus: `INPUT "Find aircraft"` at 320, 360, 390, 430, 844, 768, 1280 and 1920 (8/8).
  - 3D Route with a live routed flight at 1280 (NRT → EWR, 5,837 nm) and 1920 (YYZ → PLS, 1,365 nm): entry focus `route-action` button "Return to the aircraft"; Escape returned focus to `SUMMARY "Reports & aircraft info"`; route legend removed; route view layout clean. The other six 3D sizes again had no routed live flight; the replay probe and `mobile-controls-check.py` cover those.
  - Atlas live Route at 844: entry focus `route-action` "Return to the aircraft"; the return action focused `.route-action` ("View the unconfirmed callsign route on the map") inside the card; clean.
  - Selected marker and ring: 0 misses over the 7×7 grid and 16-point ring for 3D at all 8 sizes, and over the 5×5 grid and 16-point ring for Atlas at all 8 sizes, all in the viewport. (The audit's `markerProblems` name is `.map-area` for Atlas because it compares the marker with every region, including the map itself; no HUD, card or control overlaps the marker.)
  - List toggle and focus: 3D Escape on the open Flights panel and the clear-flight close return focus to the `Flights` tab at every size; Atlas compact disclosure keeps focus on `Hide flight controls …` and grows the panel 46 → 150 px; desktop `Hide flight list` → focus `Show flight list`, then `Show flight list` → focus `Hide flight list` at 1280 and 1920.
  - Compact and expanded details: Atlas fold heights 192→50→192 at 320 and 844, 204→50→204 at 360, 390 and 430, 294→50→294 at 768, 284→50→284 at 1280 and 1920; the fold button keeps focus (`Collapse observation`). Close returns focus to the `Activity` toggle at compact sizes and to the flight row at 1280/1920. 3D compact details summary is 44 px and inside the HUD everywhere; expanded details are clean and scroll inside the HUD where the viewport is short.
  - Panel overlap: no partial overlaps in list, selected, folded or expanded states. While the Atlas search results popover is open at 320, 844 and 768, it covers the map tools and lower controls beneath it (blocked/overlap entries in the `search` state only); choosing a result or closing the popover restores the clean layout.
  - Small desktop controls: only the credit links listed above, plus the 212×15 px `adsb.fi community ADS-B network` source link in expanded 3D details at 1280/1920 (pointer target on desktop; 212×44 px at touch widths).

### Hidden ground reports, four viewports (390, 320, 844, 768)

Replay with only ground reports (`N978NN`, `.N507AY`), both before and after, identical results:

- Initial list: `0 airborne 250 nm scan`, no `On ground` row (default `Aircraft shown: Airborne` hides ground reports).
- Search `N978NN`: notice "An exact match is hidden by aircraft filters. Show matches"; `Show matches` is 50.4 px high and 72–96 px wide, inside the viewport. `Show matches` returns focus to `Find aircraft` and reveals `N978NN B738 · On ground`.
- Selecting the ground row: HUD shows `Ground`; `Follow` and `Cockpit` are disabled while `Free view` is pressed; the marker rectangle is clear of HUD and controls; expanded details are clean.
- Reload and filters: with `Aircraft shown: Airborne` there are 0 rows and no ground text; switching to `All aircraft` shows 2 rows with `On ground`.
- State metrics: no document overflow, blocked, off-screen, small, text overflow or partial-overlap problems in any state. Some controls sit below the Flights panel fold and scroll into view (320 hidden: `Filters`; 844 hidden: `Show matches`; 844 shown: six rows/controls after auto-scroll; filter lists), which is panel scrolling, not page clipping.

Evidence: `independent/before-ground-{390x844,320x568,844x390,768x1024}-*.png` and `independent/after-ground-*.png`, records in `independent/ground-before.json` and `independent/after-full.json`.

### Contrast (axe `color-contrast`)

Nine cases before and after: 3D base, follow and expanded at 390×844 and 1280×860; hidden ground notice at 320×568; Atlas base and search at 390×844. Violations 0 in all 9 cases both before and after. `incomplete` node counts were unchanged (26, 23, 43, 37, 48, 67, 17, 12, 29) because axe cannot compute contrast over map imagery and gradients; the WCAG rules in `accessibility-browser-check.py` report zero violations on the same build.

## New deterministic test: `tests/mobile-controls-check.py`

Chromium, replay fixture with the three airborne reports plus the two stationary ground reports, fake clock set to the fixture time. Registered in the `mobile` group of `scripts/browser_suite.py`.

1. 3D at 390×844: Flights tab opens the list, Escape closes it and returns focus to the tab.
2. Hidden ground report: searching `N978NN` shows "An exact match is hidden by aircraft filters." with a `Show matches` button at least 44 px in both directions and inside the viewport. `Show matches` reveals `N978NN B738 · On ground` and returns focus to `Find aircraft`.
3. `Clear 3D search` empties the field and keeps focus in `Find aircraft`.
4. Ground flight `N978NN`: selected marker and ring are clear over the full 7×7 grid and 16-point ring; HUD shows `Ground`; HUD stays inside the viewport, clear of navigation/footer/view controls/header; the summary is 44 px and inside the HUD; compact details expand and collapse; the close button hides the HUD and returns focus to the `Flights` tab.
5. THY1 on a fresh page (so the report age stays inside the 60 s Follow window): Follow is pressed and the marker and ring are clear; Free view switches to orbit and Follow returns to follow mode.
6. Expanded details: keyboard `Route` opens the route view (`data-route-view="true"`), focus moves to `.route-action` (`Aircraft`), Escape returns and focus lands on the `SUMMARY` starting with "Reports". A second Escape closes the flight and returns focus to the `Flights` tab.
7. Atlas at 320×568: the compact flight list disclosure expands (panel height 46 → 150 px in the live audit; test asserts more than +20 px) and collapses; THY1 is selected from the activity list; the selected marker and ring are clear and the card is inside the viewport and clear of the marker; `Collapse observation` / `Expand observation` fold the card and restore it; keyboard `Route` enters the route view with focus inside the card, the return action keeps focus in the card, and `Close observation` restores focus to a control (the Activity toggle).
8. Errors list stays empty. Result: 10 checks pass, exit 0, at 19:30–19:31 UTC (log `after/mobile-controls-after.log`, result `after/mobile-controls-chromium/results.json`, screenshots `after/mobile-controls-chromium/`).

## Notes and limits

- The independent audit screenshots still show the flat olive background in some 3D follow states; that is the software renderer loading detailed tiles under SwiftShader, not a layout overlap.
- When the Atlas search results are open at 320×568, 844×390 and 768×1024, the results popover covers the map tools and flight controls beneath it. This is the open popover; closing or choosing a result returns the clean layout (all selected and post-close snapshots are clean).
- At 844×390, when `Reports & aircraft info` expands, the HUD scrolls inside its own max-height box; the attribution link is reachable and shown in the viewport (212×44 px in `mobile-workflows-check.py`).
- At 320×568 and 844×390, the `Show matches` notice can sit below the Flights panel fold, and at 844×390 the panel scrolls after `Show matches`; there is no document overflow and no control outside the viewport. Playwright scrolls the button into view to click it; the audit records the clipped rows as scrolled rows inside the panel, not layout failures.
- In the live audit at 1280×860 and 1920×1080, the expanded 3D details include the `adsb.fi community ADS-B network` source link at 212×15 px. The same link is 212×44 px at touch widths; it is a pointer target on desktop, like the credits.
- Live flights selected by the audit often had no route (for example a helicopter or a ground report), so the live audit's `route.present` was false in several cases; the replay probe and the new test cover the 3D Route focus behavior deterministically. One live audit case (`3d-interactions-1920`) timed out waiting for the route view after the live selected flight stopped matching the route preview; this was not reproduced with the replay.
- No deployment, no merge to `main`, and no force push.

## Changes in this run

- `src/analyst-desk.css`: keep the analyst desk header actions inside the viewport at container widths up to 480 px.
- `src/ImmersiveFlightPanel.tsx`: return focus to `Find aircraft` after `Clear 3D search`.
- `src/ImmersiveWorkspace.tsx`: move focus between the Route action and the details summary when the 3D route view opens and closes.
- `tests/responsive-layout-check.py`: live-data-proof 3D `--select`, off-screen control assertion, marker ring, HUD geometry and compact summary assertions.
- `tests/mobile-controls-check.py`: new deterministic replay test for the phone workflows and focus returns.
- `scripts/browser_suite.py`: add `mobile-controls-check` to the `mobile` group.
