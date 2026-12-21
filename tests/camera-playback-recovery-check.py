"""Verify native-to-HLS fallback and retry against an advancing public stream."""

import os
from urllib.parse import urlparse

from browser_helpers import CHROMIUM
from playwright.sync_api import expect, sync_playwright

base = os.environ.get("TURBOWORLD_TEST_URL", "http://127.0.0.1:4173").rstrip("/")
if urlparse(base).hostname not in {"127.0.0.1", "localhost", "terminal.local"}:
    raise ValueError("Use a local Vite development URL")
harness = f"{base}/__camera-recovery"
stream = (
    "https://play.video.serverroom.net/o/wowza4/"
    "wlngstudiowebcam/livestream/playlist.m3u8"
)

with sync_playwright() as playwright:
    proxy_url = os.environ.get("HTTPS_PROXY")
    browser = playwright.chromium.launch(
        executable_path=CHROMIUM,
        args=[
            "--no-sandbox",
            "--host-resolver-rules=MAP terminal.local 127.0.0.1",
        ],
        proxy=(
            {"server": proxy_url, "bypass": "localhost,127.0.0.1,terminal.local"}
            if proxy_url else None
        ),
    )
    page = browser.new_page(viewport={"width": 390, "height": 844})
    errors = []
    offline = True

    def serve_stream(route):
        if offline:
            route.fulfill(
                status=503,
                headers={"Access-Control-Allow-Origin": "*"},
                body="Controlled connection failure",
            )
        else:
            route.continue_()

    page.on("pageerror", lambda error: errors.append(str(error)))
    page.route(stream, serve_stream)
    page.route(
        harness,
        lambda route: route.fulfill(
            content_type="text/html",
            body=(
                '<!doctype html><meta name="viewport" '
                'content="width=device-width,initial-scale=1"><main></main>'
            ),
        ),
    )
    page.goto(harness, wait_until="domcontentloaded")
    page.evaluate(
        """async stream => {
          const {default: Refresh} = await import('/@react-refresh');
          Refresh.injectIntoGlobalHook(window);
          window.$RefreshReg$ = () => {};
          window.$RefreshSig$ = () => type => type;
          window.__vite_plugin_react_preamble_installed__ = true;

          // Force a native media error. The fallback decodes actual provider video.
          Object.defineProperty(navigator, 'userAgent', {value: 'Safari/1'});
          const canPlay = HTMLMediaElement.prototype.canPlayType;
          HTMLMediaElement.prototype.canPlayType = function(type) {
            return type === 'application/vnd.apple.mpegurl'
              ? 'maybe'
              : canPlay.call(this, type);
          };
          const load = HTMLMediaElement.prototype.load;
          HTMLMediaElement.prototype.load = function() {
            if (this.src === stream) {
              queueMicrotask(() => this.dispatchEvent(new Event('error')));
              return;
            }
            load.call(this);
          };

          const [{default: React}, dom, {default: CameraPlayer}] =
            await Promise.all([
              import('/node_modules/.vite/deps/react.js'),
              import('/node_modules/.vite/deps/react-dom_client.js'),
              import('/src/CameraPlayer.tsx'),
            ]);

          const camera = {
            id: 'live-wlng-studio',
            kind: 'cameras',
            title: 'WLNG studio webcam',
            source: 'WLNG 92.1 FM',
            url: 'https://www.wlng.com/index.cfm?ref=10300',
            lat: 40.9975,
            lon: -72.2885,
            details: {mode: 'video', mediaType: 'hls', streamUrl: stream},
          };
          const root = (dom.createRoot || dom.default.createRoot)(
            document.querySelector('main'),
          );
          root.render(React.createElement(CameraPlayer, {camera}));
          window.unmountCameraTest = () => root.unmount();
        }""",
        stream,
    )
    player = page.locator(".tw-camera-player")
    status = player.locator(".tw-camera-playback-status")
    expect(status).to_have_text("Feed unavailable", timeout=45000)
    expect(player.get_by_role("link", name="View source")).to_be_visible()

    offline = False
    player.get_by_role("button", name="Retry feed").click()
    expect(status).to_have_text("Live HLS", timeout=45000)
    video = player.locator("video")
    first = video.evaluate(
        "v => ({source: v.currentSrc, frames: v.getVideoPlaybackQuality().totalVideoFrames})",
    )
    assert first["source"].startswith("blob:"), first
    page.wait_for_function(
        """frames => document.querySelector('video')
          .getVideoPlaybackQuality().totalVideoFrames > frames + 20""",
        arg=first["frames"],
        timeout=15000,
    )
    print("PASS failed native playback falls back to HLS.js after a user retry")

    def wait_for_reconnection(prior_source):
        page.wait_for_function(
            """source => {
              const video = document.querySelector('video');
              return video?.currentSrc.startsWith('blob:') &&
                video.currentSrc !== source &&
                video.getVideoPlaybackQuality().totalVideoFrames > 20;
            }""",
            arg=prior_source,
            timeout=45000,
        )

    video.evaluate("video => video.dispatchEvent(new Event('error'))")
    wait_for_reconnection(first["source"])
    expect(status).to_have_text("Live HLS")
    print("PASS an established session reconnects after a media error")

    resumed_source = video.evaluate("video => video.currentSrc")
    player.get_by_role("button", name="Reconnect", exact=True).click()
    wait_for_reconnection(resumed_source)
    expect(status).to_have_text("Live HLS")
    print("PASS reconnect opens an advancing live session")

    video.evaluate("video => video.pause()")
    expect(status).to_have_text("Paused")
    page.evaluate("window.unmountCameraTest()")
    expect(player).to_have_count(0)
    assert not errors, errors
    print("PASS pause and unmount clear the live playback state")
    browser.close()
