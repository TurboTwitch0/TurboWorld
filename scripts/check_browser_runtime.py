"""Check the actual browser, drawing buffer and video decoder before a long run.

No app server or live camera required. --https also loads TurboWorld's public
favicon in each browser, with the browser's usual certificate checks.
"""

import argparse
import base64
import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path
from shutil import which


def diagnostic(error):
    """Report dependency failures without dumping browser arguments or paths."""
    message = str(error).strip()
    libraries = sorted(set(re.findall(r"\blib[\w+.-]+\.so(?:\.\d+)*\b", message)))
    if libraries:
        return "Check these shared libraries: " + ", ".join(libraries[:24])
    if "Executable doesn't exist" in message:
        return "Browser is missing. Run python3 -m playwright install chromium webkit."
    if "EGL" in message:
        return "Browser launch failed. Check EGL and Mesa drivers."
    line = (message.splitlines() or [type(error).__name__])[0]
    return re.sub(r"(?:\w+://|/)[^\s]+", "<path>", line)[:180]


def codec_fixture(directory):
    video = directory / "probe.mp4"
    subprocess.run(
        [
            "ffmpeg",
            "-nostdin",
            "-loglevel",
            "error",
            "-f",
            "lavfi",
            "-i",
            "testsrc2=size=160x90:rate=15",
            "-t",
            "3",
            "-codec:v",
            "libx264",
            "-threads",
            "1",
            "-pix_fmt",
            "yuv420p",
            "-profile:v",
            "baseline",
            "-movflags",
            "+faststart",
            str(video),
        ],
        timeout=20,
        check=True,
    )
    streams = json.loads(
        subprocess.check_output(
            [
                "ffprobe",
                "-v",
                "error",
                "-count_frames",
                "-select_streams",
                "v:0",
                "-show_entries",
                "stream=codec_name,nb_read_frames",
                "-of",
                "json",
                str(video),
            ],
            timeout=20,
        )
    ).get("streams", [])
    info = streams[0] if streams else {}
    if info.get("codec_name") != "h264" or int(info.get("nb_read_frames", 0)) != 45:
        raise ValueError("ffprobe could not confirm 45 H.264 frames.")
    return base64.b64encode(video.read_bytes()).decode("ascii")


def check(browser, clip, https):
    from browser_helpers import assert_video_advances
    from playwright.sync_api import Error

    page = browser.new_page()
    page.set_default_timeout(20000)
    result = {"version": browser.version}
    try:
        gl = page.evaluate("""() => {
          const canvas = document.createElement('canvas');
          const gl = canvas.getContext('webgl2');
          if (!gl) return null;
          const pixel = new Uint8Array(4);
          gl.clearColor(0,1,0,1);
          gl.clear(gl.COLOR_BUFFER_BIT);
          gl.readPixels(1,1,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
          const info = gl.getExtension('WEBGL_debug_renderer_info');
          // Browsers can mask this value even when running entirely in software.
          return {green:pixel.join(',')==='0,255,0,255',
            reportedRenderer:gl.getParameter(info?.UNMASKED_RENDERER_WEBGL || gl.RENDERER)};
        }""")
        result["webgl2"] = gl
        if not gl or not gl["green"]:
            result["graphicsError"] = "No readable WebGL 2 drawing buffer."
        if clip:
            try:
                result["transport"] = page.evaluate(
                    """encoded => {
                  const video = document.body.appendChild(document.createElement('video'));
                  video.muted = true;
                  video.playsInline = true;
                  const data = Uint8Array.from(atob(encoded), x=>x.charCodeAt(0));
                  video.src = URL.createObjectURL(new Blob([data],{type:'video/mp4'}));
                  video.loop = true;
                  video.play().catch(()=>{});
                  return {hls:video.canPlayType('application/vnd.apple.mpegurl'),
                    mediaSource:!!(window.MediaSource || window.ManagedMediaSource)};
                }""",
                    clip,
                )
                video = page.locator("video")
                assert_video_advances(video, timeout=12000)
                result["displayedFrames"] = video.evaluate("""v=>{
                    const q=v.getVideoPlaybackQuality();
                    return q.totalVideoFrames-q.droppedVideoFrames;
                }""")
            except (Error, AssertionError) as exc:
                result["decodeError"] = diagnostic(exc)
        if https:
            try:
                response = page.goto("https://turboworld.vercel.app/favicon.svg", wait_until="load")
                if (
                    not response
                    or not response.ok
                    or "image/svg" not in response.headers.get("content-type", "")
                ):
                    raise ValueError("The public SVG did not load.")
                result["https"] = response.status
            except (Error, ValueError) as exc:
                result["httpsError"] = diagnostic(exc)
        return result
    finally:
        page.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--engine", choices=["chromium", "webkit", "both"], default="both")
    parser.add_argument(
        "--https", action="store_true", help="Also check real browser HTTPS to TurboWorld"
    )
    args = parser.parse_args()
    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tests"))
    try:
        from browser_helpers import launch
        from PIL import Image
        from playwright.sync_api import Error, sync_playwright
    except ImportError as exc:
        sys.exit(f"{exc}. Install tests/requirements.txt in your test environment.")
    results = {"pillow": Image.__version__}
    clip = None
    try:
        missing = [name for name in ("ffmpeg", "ffprobe") if not which(name)]
        if missing:
            raise FileNotFoundError(", ".join(missing))
        with tempfile.TemporaryDirectory() as td:
            clip = codec_fixture(Path(td))
            results["fixtureFrames"] = 45
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        results["ffmpegError"] = diagnostic(exc)
    with sync_playwright() as pw:
        for engine in ["chromium", "webkit"] if args.engine == "both" else [args.engine]:
            try:
                browser = launch(pw, engine)
                try:
                    results[engine] = check(browser, clip, args.https)
                finally:
                    browser.close()
            except (Error, OSError, RuntimeError) as exc:
                # Do not include full browser command lines, profile paths or proxy settings.
                results[engine] = {"browserError": diagnostic(exc)}
    print(json.dumps(results, indent=2))
    if not clip or any(
        key.endswith("Error") for row in results.values() if isinstance(row, dict) for key in row
    ):
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
