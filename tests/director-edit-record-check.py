"""Use real globe frames for a local clip. Validate edits, export, import and stored scenes."""
import json
import os
import subprocess
from playwright.sync_api import sync_playwright, expect
from browser_helpers import (BASE, OUTPUT, new_page, launch, by_button,
                             assert_recording_compatible, play_downloaded_clip)

engine = os.getenv("TW_ENGINE", "chromium")
out = OUTPUT / ("director-" + engine)
out.mkdir(parents=True, exist_ok=True)
report = {"errors": [], "checks": [], "passed": False}
with sync_playwright() as p:
    browser = launch(p, engine)
    page = new_page(browser, 920, 700, errors=report["errors"])
    page.set_default_timeout(45000)
    page.on("dialog", lambda dialog: dialog.dismiss())
    page.add_init_script('localStorage.setItem("turboworld.renderQuality", JSON.stringify("speed"))')
    try:
        page.goto(BASE, wait_until="domcontentloaded")
        nav = page.get_by_role("navigation", name="3D workspace tools")
        by_button(nav, "Director").click()
        panel = page.get_by_role("region", name="Director controls")
        page.wait_for_function("Number(document.querySelector('.immersive-globe')?.dataset.renderCount) > 3")
        scene = panel.locator(".cinema-shot")
        name = panel.get_by_label("Scene name", exact=True)
        capture = by_button(panel, "Capture current view")
        name.fill("Initial")
        capture.click()
        expect(scene).to_have_count(1)
        edit = scene.locator("summary")
        edit.click()
        scene.get_by_label("Rename Initial").fill("New York area")
        by_button(scene, "Rename").click()
        expect(scene.locator("strong")).to_have_text("New York area")
        duration = scene.get_by_label("Seconds for New York area")
        duration.fill("4.5")
        duration.press("Enter")
        by_button(page, "Zoom in").click()
        page.wait_for_function("JSON.parse(document.querySelector('.immersive-globe').dataset.view).height < 900000")
        edit.click()
        by_button(scene, "Use current view").click()
        edit.click()
        name.fill("Zoomed")
        by_button(page, "Zoom in").click()
        page.wait_for_function("JSON.parse(document.querySelector('.immersive-globe').dataset.view).height < 600000")
        capture.click()
        expect(scene).to_have_count(2)
        by_button(panel, "Move Zoomed up").click()
        expect(scene.first.locator("strong")).to_have_text("Zoomed")
        with page.expect_download() as info:
            by_button(panel, "Export Director scenes").click()
        file = out / "frames.json"
        info.value.save_as(file)
        saved = json.loads(file.read_text())["shots"]
        assert saved[1]["duration"] == 4.5 and 600000 < saved[1]["view"]["height"] < 900000
        assert saved[0]["view"]["height"] < 600000 and saved[0]["id"] != saved[1]["id"]
        report["checks"].append("Capture, rename, reframe, edit duration, reorder and export")
        by_button(panel, "Delete Zoomed").click()
        expect(scene).to_have_count(1)
        upload = panel.locator('input[type="file"]')
        upload.set_input_files({"name":"invalid.json", "mimeType":"application/json", "buffer":b'{"shots":[{"view":{"lat":800}}]}'})
        expect(panel).to_contain_text("camera positions is invalid")
        expect(scene).to_have_count(1)
        upload.set_input_files(str(file))
        by_button(panel, "Cancel").click()
        expect(scene).to_have_count(1)
        upload.set_input_files(str(file))
        by_button(panel, "Import sequence").click()
        expect(scene).to_have_count(2)
        page.reload(wait_until="domcontentloaded")
        by_button(nav, "Director").click()
        expect(scene.first.locator("strong")).to_have_text("Zoomed")
        expect(scene.last.get_by_label("Seconds for New York area")).to_have_value("4.5")
        report["checks"].append("Delete, reject invalid view, cancel replacement, import with confirmation and reload")
        page.wait_for_function("Number(document.querySelector('.immersive-globe')?.dataset.renderCount) > 3")
        record = by_button(panel, "Record globe")
        expect(record).to_be_enabled()
        record.click()
        stop = by_button(panel, "Stop & download")
        expect(stop).to_be_visible()
        expect(by_button(page, "Atlas & tools")).to_be_disabled()
        by_button(panel, "Play sequence").click()
        page.wait_for_function("document.querySelector('.cinema-footer').innerText.includes('2 / 2')", timeout=30000)
        page.screenshot(path=out / "recording.png", scale="css")
        with page.expect_download(timeout=30000) as info:
            stop.click()
        clip = out / info.value.suggested_filename
        info.value.save_as(clip)
        metadata = json.loads(subprocess.check_output([
            "ffprobe", "-v", "error", "-count_frames", "-select_streams", "v:0",
            "-show_entries", "stream=width,height,codec_name,nb_read_frames", "-of", "json", str(clip),
        ]))["streams"][0]
        assert int(metadata["nb_read_frames"]) >= 3 and clip.stat().st_size > 10000, metadata
        assert metadata["width"] >= 900 and metadata["height"] >= 680, metadata
        report["clip"] = {**metadata, "bytes": clip.stat().st_size}
        compat = assert_recording_compatible(clip, "Director globe recording")
        report["compatibility"] = compat and {key: compat[key] for key in (
            "alphaMode", "videoFrames", "audioPackets", "videoDuration", "audioDuration")}
        report["playback"] = {}
        for playback_engine in ("chromium", "webkit"):
            played = play_downloaded_clip(clip, playback_engine)
            report["playback"][playback_engine] = {
                "endTime": round(played["endTime"], 2), "duration": round(played["duration"], 2),
                "frames": played["frames"], "samples": len(played["samples"])}
            print("PASS", f"Downloaded Director clip plays start to end in {playback_engine}", report["playback"][playback_engine], flush=True)
        expect(by_button(page,"Atlas & tools")).to_be_enabled()
        report["checks"].append("Record real Cesium frames through a two-scene transition and decode the downloaded movie")
        report["checks"].append("Downloaded Director clip has valid alpha and timestamps, and plays start to end in Chromium and WebKit")
        assert not report["errors"], report["errors"]
        report["passed"] = True
    except Exception:
        page.screenshot(path=out/"failure.png", scale="css")
        (out/"failure.txt").write_text(page.locator("body").aria_snapshot())
        raise
    finally:
        (out/"report.json").write_text(json.dumps(report,indent=2))
        browser.close()
print(json.dumps(report, indent=2))
