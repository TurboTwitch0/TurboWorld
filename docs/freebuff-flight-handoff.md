# TurboWorld · Freebuff handoff

Send these in order, one per run. Each prompt works from GitHub alone. The review branch keeps Freebuff work separate from the WebKit investigation. If more than one run is active, use distinct child branches and combine the verified commits in order. Keep the existing free services, local data and public domain intact.

**Resume at [prompt 2](#2-check-real-reports-and-routes)** if you are continuing the [first review run](https://github.com/TurboTwitch0/TurboWorld/blob/83e941a2e415c0a8ddc8c36dd57b9f24969c3883/docs/qa/2026-12-26/build-checks.md) on `freebuff/flight-map-review`. That run used `6f37e5a`. Prompt 2 incorporates the [subsequent WebKit fixes and verification](https://github.com/TurboTwitch0/TurboWorld/blob/7510913cc67c984b4d4da9dad710528c62a12679/docs/qa/2026-12-26-flight-map/README.md) before the live checks.

## 1. Start from the flight changes

```text
Open TurboTwitch0/TurboWorld on GitHub. Fetch origin and inspect status, branches, existing work, AGENTS.md, README.md and design-qa.md. Create freebuff/flight-map-review from origin/fix/recording-duration-qa if it does not exist, otherwise resume it and verify it includes the latest source branch. Preserve all work. Run npm ci, npx tsc --noEmit, npm test, npm run build and node scripts/verify_catalog.js --lookup dist. Record the exact SHA, entry bundle, counts, timings and failures. Fix reproducible build or test defects with regression coverage. Push the review branch so subsequent runs can find it. Never force-push, merge to main or deploy.
```

## 2. Check real reports and routes

```text
Use TurboTwitch0/TurboWorld branch freebuff/flight-map-review, based on fix/recording-duration-qa. Fetch origin and preserve existing work. Incorporate origin/fix/recording-duration-qa into freebuff/flight-map-review without losing the first review commit 83e941a or later work. Verify that the review branch contains commit 7510913cc67c984b4d4da9dad710528c62a12679. Run npm run build on the combined code. Start a fresh production preview and run scripts/verify_live.py against it. Compare several live aircraft across at least three regions directly to their source reports. Check callsign versus registration, true heading versus ground track, airframe, altitude source, vertical rate and units. For real callsigns compare the public airport pair, direct bearing and nautical miles with the UI. Check absent and conflicting references. Never infer a live route, position or missing field. Fix proven mismatches, add tests, push the review branch and report timestamped examples. No deployment.
```

## 3. Exercise Atlas navigation in Chromium

```text
Use TurboTwitch0/TurboWorld branch freebuff/flight-map-review, based on fix/recording-duration-qa. In Chromium run tests/flight-navigation-check.py and tests/flight-state-check.py against a fresh production preview. Independently try rapid wheel bursts, pinch, keyboard zoom, drag, recenter, Follow, opening a route and Escape. Test a distant flight, a date-line crossing and a screen rotation. Record selected ID, scan coordinates and marker movement before and after each gesture. Check that intentional pans release Follow and zoom does not drop selection. Repair actual regressions, add tests, rerun and push only the review branch. No deployment.
```

## 4. Review the globe controls in Chromium

```text
Open TurboTwitch0/TurboWorld branch freebuff/flight-map-review, based on fix/recording-duration-qa. Build and run Chromium tests/immersive-workspace-check.py, tests/globe-tools-check.py, tests/globe-navigation-check.py, tests/globe-route-check.py, tests/rotorcraft-check.py and tests/parked-aircraft-check.py. Inspect screenshots for Free view, Follow, Cockpit, route return, helicopter selection and a ground report. Confirm attribution, tabs and marker selection remain usable and dragging interrupts animated zoom. Record the renderer and whether a model or fallback symbol actually drew. Fix proven problems, add coverage and push only the review branch. No deployment.
```

## 5. Check mobile layout and accessibility

```text
Use TurboTwitch0/TurboWorld branch freebuff/flight-map-review, based on fix/recording-duration-qa. Run Chromium mobile-workflows-check, responsive-layout-check with --select, and the accessibility-browser-check phone, landscape and desktop cases. Inspect 320×568, 360×800, 390×844, 430×932, 844×390, 768×1024, 1280×860 and 1920×1080. Try search, hidden ground reports, the list toggle, compact and expanded flight details, Follow, Route and keyboard focus return. Check tap targets, overflow, clipping, contrast, panel overlap and full marker visibility. Fix failures, add assertions and push verified changes to the review branch. Link before and after evidence. No deployment.
```

## 6. Verify source interruptions

```text
Open TurboTwitch0/TurboWorld branch freebuff/flight-map-review, based on fix/recording-duration-qa. In Chromium run flight-cadence-check, visibility-polling-check, feed-compatibility-check, startup-recovery-check and graphics-recovery-check. Test a slow prior region responding after a newer selection, a failed refresh, pause and resume, a hidden tab and reduced motion. Verify last-known reports stay tied to their source time and region, estimates stop after 15 seconds, and stationary reports can still indicate a connected feed. Keep controlled tests separate from real provider checks. Fix defects without masking errors, add tests and push the review branch. No deployment.
```

## 7. Validate live cameras in Chromium

```text
Open TurboTwitch0/TurboWorld branch freebuff/flight-map-review, based on fix/recording-duration-qa. Run live-camera-smoke, live-flight-ui-check, camera-provider-audit, camera-playback-recovery-check, camera-refresh-check and the Chromium YouTube player test using the correct preview and dev URLs from scripts/browser_suite.py. Inspect the official 16-player YouTube wall once. Count advancing frames, periodic snapshots, clips, blocked delivery and metadata-only results separately. Use only legitimate public embeds, respect provider restrictions and never infer video playback from metadata. Fix reproducible application or catalogue defects and push tested changes only to the review branch. No deployment.
```

## 8. Protect saved work and exports

```text
Use TurboTwitch0/TurboWorld branch freebuff/flight-map-review, based on fix/recording-duration-qa. In disposable Chromium profiles run workspace-actions-check, workspace-restore-check, imported-points-check and atlas-interactions-check. Verify saved flights, grouped aircraft alerts, watch zones, search ranking, CSV export, layers, notebook limits, backup validation, the 10 MB limit and rollback after storage failure. Confirm a route reference and estimated motion never enter saved observation history. Leave real user data untouched. Fix reproducible defects, add regressions, rerun and push only the review branch. No deployment.
```

## 9. Measure performance and endurance

```text
Use TurboTwitch0/TurboWorld branch freebuff/flight-map-review, based on fix/recording-duration-qa. Compare the current build against commit 2eebb6aa1bc33d9bff18085c877f499bf22cf0ec in separate worktrees with scripts/compare_atlas.py and the same captured responses. Run the Chromium performance group from scripts/browser_suite.py with --endurance, using one GPU workload at a time. Record the renderer, frame cadence, input latency, long tasks, warm and settled heap, listeners, detached WebGL contexts, API cadence and chunk sizes. Investigate sustained growth. Fix and remeasure proven regressions. Push only verified changes to the review branch. Do not claim hardware GPU results from software rendering. No deployment.
```

## 10. Consolidate and report

```text
Open TurboTwitch0/TurboWorld branch freebuff/flight-map-review. Fetch origin, incorporate the latest fix/recording-duration-qa changes without losing either branch's work, and inspect the complete diff. Run git diff --check, npx tsc --noEmit, npm test, npm run build and the remaining relevant Chromium checks on the final commit. Keep independently supplied WebKit evidence tied to its actual build. Record first failures, fixes, exact retests, skips, real feed timestamps, screenshots, benchmark deltas and remaining gaps in a concise QA document. Push the review branch and verify the remote head. Return the SHA, GitHub comparison link, evidence links and unresolved items. No force-push, merge to main, Vercel changes or deployment.
```
