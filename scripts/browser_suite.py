"""Run the Playwright checks sequentially against local TurboWorld servers.

The preview uses built assets. The media fixtures import the development
modules directly. Each run has its own log, screenshots and reports, even
when a later provider or test fails.
"""
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit
import argparse
import json
import os
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[1]
GROUPS = {
    "core": """immersive-workspace-check 4k-rendering-check globe-atlas-handoff-check
               browser-smoke expanded-browser-smoke""",
    "compat": """feed-compatibility-check polish-recovery-check product-polish-check
                 unified-site-check live-camera-smoke live-flight-ui-check safari-flight-check
                 globe-texture-reuse-check globe-imagery-recovery-check
                 globe-first-paint-check globe-first-paint-check:webkit
                 globe-tile-retry-check globe-tile-retry-check:webkit
                 globe-reconnect-check globe-reconnect-check:webkit safari-hosted-fallback-check""",
    "atlas": """atlas-tiles-check atlas-tiles-check:webkit atlas-label-zoom-check:webkit
                atlas-cluster-clearance-check atlas-cluster-clearance-check:webkit
                flight-navigation-check flight-navigation-check:webkit flight-hover-check flight-hover-check:webkit
                route-refresh-check route-refresh-check:webkit
                nearest-flight-check nearest-flight-check:webkit
                flight-state-check flight-state-check:webkit scan-continuity-check scan-continuity-check:webkit
                recover-aircraft-check recover-aircraft-check:webkit
                workspace-opening-check workspace-opening-check:webkit workspace-actions-check
                workspace-actions-check:webkit observation-history-check observation-history-check:webkit
                history-storage-check history-storage-check:webkit
                atlas-interactions-check environment-browser-check environment-browser-check:webkit atlas-recovery-check
                reference-search-check reference-search-check:webkit coordinate-search-check coordinate-search-check:webkit
                regional-layers-check imported-points-check workspace-restore-check
                workspace-restore-check:webkit""",
    "globe": """aircraft-density-check aircraft-density-check:webkit globe-tools-check globe-route-check globe-route-check:webkit
                rotorcraft-check rotorcraft-check:webkit airframes-check airframes-check:webkit
                air-data-check air-data-check:webkit selection-paint-check selection-paint-check:webkit
                parked-aircraft-check parked-aircraft-check:webkit
                globe-navigation-check globe-navigation-check:webkit globe-resize-check globe-resize-check:webkit
                tracking-visual-check director-edit-record-check""",
    "recovery": """graphics-recovery-check startup-recovery-check visibility-polling-check flight-cadence-check
                 feed-lifecycle-check feed-lifecycle-3d-check offline-recovery-check offline-recovery-check:webkit
                 interrupted-poll-check interrupted-poll-check:webkit
                 report-resume-check report-resume-check:webkit
                 screen-awake-check screen-awake-check:webkit""",
    "mobile": """mobile-workflows-check mobile-workflows-check:webkit responsive-layout-check
                 responsive-layout-check:webkit search-viewport-check search-viewport-check:webkit
                  mobile-controls-check mobile-controls-check:webkit imagery-divider-check imagery-divider-check:webkit
                  camera-layout-check camera-layout-check:webkit""",
    "access": """accessibility-browser-check:phone accessibility-browser-check:landscape accessibility-browser-check""",
    "cameras": """wall-loading-check wall-loading-check:webkit
                  optional-retry-check optional-retry-check:webkit
                  nature-directory-check nature-directory-check:webkit
                  regional-camera-check regional-camera-check:webkit
                  globe-camera-budget-check globe-camera-budget-check:webkit
                  temporary-camera-check temporary-camera-check:webkit
                  wall-grid-check wall-grid-check:webkit
                  wall-presets-check wall-presets-check:webkit
                  wall-snapshot-check wall-snapshot-check:webkit
                  wall-catalogue-check wall-catalogue-check:webkit
                  direct-camera-recovery-check direct-camera-recovery-check:webkit
                  native-camera-recovery-check:webkit
                  stream-stall-check stream-stall-check:webkit
                  stream-restart-check stream-restart-check:webkit
                  traffic-notice-check traffic-notice-check:webkit
                  camera-quality-check camera-quality-check:webkit
                  camera-wall-check camera-wall-check:webkit camera-wall-check:canvas
                  recording-pressure-check recording-pressure-check:canvas
                  camera-recording-check camera-recording-check:phone""",
    "media": """camera-playback-recovery-check youtube-player-check youtube-player-check:webkit camera-refresh-check
                camera-refresh-check:webkit camera-provider-audit camera-provider-audit:webkit""",
    "performance": """atlas-rest-check atlas-rest-check:webkit globe-rest-check globe-rest-check:webkit map-motion-proof
                     marker-projection-check marker-projection-check:webkit
                     map-performance terrain-performance session-check""",
    "device": "device-check device-check:webkit youtube-device-check youtube-device-check:webkit",
    # Run separately. Availability depends on the provider and local network.
    "youtube": "youtube-wall-audit",
    "direct": "direct-camera-preview-check direct-camera-preview-check:webkit",
    "wall": "direct-wall-audit direct-wall-audit:webkit",
}
DEV = {"camera-playback-recovery-check", "youtube-player-check", "camera-refresh-check",
       "camera-provider-audit", "workspace-opening-check", "marker-projection-check",
       "atlas-cluster-clearance-check"}
VIEWPORTS = {"phone": (320, 568), "landscape": (844, 390)}


# These unqualified checks already launch WebKit, in some cases to play
# media recorded by Chromium. The other dual-engine cases have a suffix.
USES_WEBKIT = {
    "4k-rendering-check", "globe-atlas-handoff-check", "tracking-visual-check",
    "globe-imagery-recovery-check", "safari-flight-check", "safari-hosted-fallback-check",
    "director-edit-record-check", "camera-wall-check", "camera-wall-check:canvas",
    "camera-recording-check", "camera-recording-check:phone",
}


def cases_for(group, webkit):
    for case in GROUPS[group].split():
        if not webkit or case.endswith(":webkit") or case in USES_WEBKIT:
            yield case
        elif case == "youtube-wall-audit":
            yield case + ":webkit"


def server(value):
    target = urlsplit(value)
    if (target.scheme not in ("http", "https") or target.hostname not in ("localhost", "127.0.0.1", "terminal.local")
            or target.username or target.password or target.path not in ("", "/") or target.query or target.fragment):
        raise argparse.ArgumentTypeError("Use a local HTTP origin without credentials")
    return value.rstrip("/")


def execute(name, dest, args):
    script, _, variant = name.partition(":")
    url = args.dev if script in DEV else args.preview
    env = {key: val for key, val in os.environ.items() if not key.startswith("TW_")}
    env.update(TURBOWORLD_TEST_URL=url, TURBOWORLD_TEST_OUTPUT=str(dest), TURBOWORLD_PERF_OUTPUT=str(dest))
    if script in {"direct-camera-preview-check", "direct-wall-audit"}:
        env["TW_CAMERA_SET"] = getattr(args, "camera_set", "caltrans")
    if script == "camera-wall-check":
        env["TW_WALL_STILLS"] = getattr(args, "wall_stills", "noaa")
    for key in ("CINEMA", "4K", "HANDOFF", "FALLBACK"):
        env["TW_" + key + "_URL"] = url
        env["TW_" + key + "_OUT"] = str(dest)
    command = [sys.executable, "-u", str(ROOT / "tests" / (script + ".py"))]
    if variant == "webkit":
        env.update(TW_ENGINE="webkit", TW_CAMERA_ENGINE="webkit")
    if variant == "canvas":
        env["TW_CANVAS_RECORD"] = "1"
    if variant in VIEWPORTS:
        width, height = VIEWPORTS[variant]
        env.update(TW_WIDTH=str(width), TW_HEIGHT=str(height))
    if script == "responsive-layout-check":
        command += ["--select", "--engine", variant or "chromium"]
    if script == "accessibility-browser-check":
        env["TW_A11Y_SCREENSHOTS"] = "1"
    if script == "camera-provider-audit":
        # A full YouTube wall is exercised separately in the youtube group.
        env["TW_CAMERA_TYPES"] = "hls,clip,snapshot,embed"
    if script == "session-check" and args.endurance:
        env.update(TW_CYCLES="12", TW_DWELL="24")
    dest.mkdir(parents=True)
    with (dest / "run.log").open("w") as log:
        print(name, flush=True)
        start = time.monotonic()
        # An unresponsive media process can also freeze JavaScript timers
        # and screenshot capture. Keep that failure and run the next check.
        timeout = 2700 if script == "session-check" and args.endurance else 900
        try:
            code = subprocess.run(command, cwd=ROOT, stdout=log, stderr=subprocess.STDOUT,
                                  env=env, timeout=timeout).returncode
        except subprocess.TimeoutExpired:
            print(f"FAILED: {name} exceeded its {timeout}s process timeout", file=log, flush=True)
            code = 124
    elapsed = round(time.monotonic() - start, 1)
    print(f"  Exit {code} in {elapsed}s", flush=True)
    if code:
        print("\n".join((dest / "run.log").read_text(errors="replace").splitlines()[-12:]))
    return {"case": name, "seconds": elapsed, "exit": code}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("groups", nargs="*", help=", ".join(GROUPS) + ", or all (excludes youtube, direct and wall)")
    parser.add_argument("--preview", type=server, default=os.getenv("TURBOWORLD_TEST_URL", "http://127.0.0.1:4173"))
    parser.add_argument("--dev", type=server, default="http://127.0.0.1:4175")
    parser.add_argument("--out", type=Path, help="New output directory, defaults to a timestamp under playwright-results")
    parser.add_argument("--endurance", action="store_true", help="Use twelve longer round trips in session-check")
    parser.add_argument("--camera-set", choices=("caltrans", "built-in", "alternatives", "traffic"), default="caltrans",
                        help="Direct preview and wall sources. Alternatives require the simultaneous wall.")
    parser.add_argument("--wall-stills", choices=("noaa", "polar"), default="noaa",
                        help="Photo operators for camera-wall-check. Polar uses USAP, NPI and Yellowstone.")
    parser.add_argument("--webkit", action="store_true",
                        help="Exercise WebKit including cross-browser playback. Defaults to the all group.")
    parser.add_argument("--list", action="store_true")
    args = parser.parse_args()
    choices = args.groups or (list(GROUPS) if args.list else ["all"] if args.webkit else ["core"])
    unknown = set(choices).difference(GROUPS, {"all"})
    if unknown:
        parser.error("Unknown group " + ", ".join(sorted(unknown)))
    if args.camera_set == "traffic" and not ({"direct", "wall"} & set(choices)):
        parser.error("Use --camera-set traffic with direct or wall")
    if args.camera_set == "alternatives" and ("direct" in choices or "wall" not in choices):
        parser.error(f"Use --camera-set {args.camera_set} with wall only")
    if "all" in choices:
        choices = [key for key in GROUPS if key not in ("youtube", "direct", "wall") or key in choices]
    if args.list:
        for group in dict.fromkeys(choices):
            cases = list(cases_for(group, args.webkit))
            if cases:
                print(group, " ".join(cases), sep="  ")
        return
    selected = [case for group in dict.fromkeys(choices) for case in cases_for(group, args.webkit)]
    if not selected:
        parser.error("The selected groups have no WebKit cases. Use --webkit --list to see available checks.")
    start = datetime.now(timezone.utc)
    root = (args.out or ROOT / "playwright-results" / start.strftime("%Y%m%dT%H%M%SZ")).resolve()
    root.mkdir(parents=True, exist_ok=False)
    print("Writing diagnostics to", root, flush=True)
    summary = {"startedAt": start.isoformat(), "results": []}
    for name in selected:
        result = execute(name, root / name.replace(":", "-"), args)
        summary["results"].append(result)
        (root / "results.json").write_text(json.dumps(summary, indent=2) + "\n")
    failed = [row["case"] for row in summary["results"] if row["exit"]]
    if failed:
        raise SystemExit("Checks that exited with errors: " + ", ".join(failed))
    print("All scripts exited successfully. Inspect per-provider and performance reports for coverage.")


if __name__ == "__main__":
    main()
