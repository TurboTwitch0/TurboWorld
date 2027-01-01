"""Exercise the actual history worker, a legacy log, and interrupted writes."""
import base64
import json
import os
import zlib
from datetime import timedelta

from playwright.sync_api import expect, sync_playwright
from browser_helpers import BASE, OUTPUT, launch, new_page, extension, by_button, workspace_tab
from flight_replay import capture, replay, when

engine = os.getenv("TW_ENGINE", "chromium")
out = OUTPUT / ("storage-" + engine)
out.mkdir(parents=True, exist_ok=True)
errors = []
# Use copies of a captured parked report to fill an old-format archive. The
# feed is a separate replay. Only pause the worker for the interruption tests.
setup = replay + """;((legacy) => {
  if (window !== window.top) return;
  const key = "turboworld.history";
  const phase = sessionStorage.phase;
  if (!phase) {
    const old = Array.from({length:2500}, (_, i) => ({...legacy, recordedAt:Date.now()-300000+i}));
    localStorage.setItem(key, JSON.stringify(old));
  }
  window.onlyGround = Boolean(phase);
  window.jobs = {created:0, stopped:0, writes:0, parts:0, held:0, sizes:[], commits:0, deferred:0};
  // Clear and Restore must interrupt an unfinished save, independent of
  // the time it takes WebGL to present two clicks. Hold only the watchdog
  // armed in the same task as the final mocked worker post. The separate
  // timeout case lets the real deadline expire before doing the same Clear.
  const interrupt = phase === "clear" || phase === "restore";
  let pendingTimer, heldTimer;
  if (interrupt) {
    const start = window.setTimeout.bind(window);
    const cancel = window.clearTimeout.bind(window);
    window.clearTimeout = id => {
      if (heldTimer && id === heldTimer.id) sessionStorage.cancelledDeadline = phase;
      cancel(id);
    };
    window.setTimeout = (callback, ms, ...args) => {
      if (ms !== 5000 || jobs.created !== 1 || jobs.stopped || jobs.commits)
        return start(callback, ms, ...args);
      const timer = pendingTimer = {run: () => callback(...args)};
      queueMicrotask(() => { if (pendingTimer === timer) pendingTimer = undefined; });
      timer.id = start(() => { if (timer !== heldTimer) timer.run(); }, ms);
      return timer.id;
    };
  }
  // Delay only history part notifications. Progress continues but the
  // job lasts longer than the no-progress watchdog. The real compression
  // worker must finish, with no synchronous fallback on the UI thread.
  if (!phase) {
    const send = MessagePort.prototype.postMessage;
    MessagePort.prototype.postMessage = function(offset, ...args) {
      if (jobs.created > jobs.stopped && jobs.held > 0 && offset === jobs.held && !jobs.commits) {
        jobs.deferred++;
        setTimeout(() => send.call(this,offset,...args),230);
        return;
      }
      return send.call(this,offset,...args);
    };
  }
  const oldSet = Storage.prototype.setItem;
  Storage.prototype.setItem = function(k,v) {
    if (this === localStorage && k === key) jobs.writes++;
    return oldSet.call(this,k,v);
  };
  window.Worker = class extends Worker {
    constructor(url, options) {
      super(url,options);
      this.historyWorker = options?.name === "TurboWorld history";
      if (this.historyWorker) jobs.created++;
    }
    postMessage(data,...args) {
      if (this.historyWorker) {
        const count = JSON.parse(data.json).length;
        jobs.parts++;
        jobs.sizes.push(count);
        jobs.held += count;
        if (data.last) {
          jobs.commits++;
          jobs.commitAt = performance.now();
          if (interrupt) {
            heldTimer = pendingTimer;
            window.lateDeadline = pendingTimer.run;
          }
        }
        const callback = this.onmessage;
        window.lateCompletion = () => callback.call(this,{data:"[]"});
        if (phase === "hide" && jobs.parts === 1)
          queueMicrotask(() => dispatchEvent(new Event("pagehide")));
        if (phase) return;
      }
      return super.postMessage(data,...args);
    }
    terminate() {
      if (this.historyWorker) {
        jobs.stopped++;
        jobs.stoppedAt = performance.now();
        sessionStorage.interrupted = phase || "complete";
      }
      super.terminate();
    }
  };
  const fetch = window.fetch;
  window.fetch = function(input,init) {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    if (url.origin === location.origin && url.pathname.startsWith("/api/") &&
        !["flights","flightRoute"].includes(url.searchParams.get("kind")))
      return Promise.resolve(Response.json({status:"available",items:[],source:"Empty replay",
        updatedAt:new Date().toISOString()}));
    return fetch.apply(this,arguments);
  };
})(%s)""" % json.dumps(capture["stationary"][0])


def pending(phase, tab, encoded):
    page.evaluate("""([phase, encoded])=>{
      sessionStorage.phase=phase;
      localStorage.setItem("turboworld.history",encoded);
    }""", [phase, encoded])
    page.reload(wait_until="domcontentloaded")
    page.wait_for_function("regions.length > 0")
    page.wait_for_function("document.querySelector('.world-map')?.dataset.trackedAircraft")
    dialog = extension(page, tab)
    if phase == "hide":
        page.wait_for_function("jobs.stopped === 1 && jobs.writes === 1")
        return dialog
    # The first stationary sample already exists in the legacy log.
    page.wait_for_function("jobs.held === 2504")
    assert page.evaluate("jobs.writes===0 && jobs.created===1 && !jobs.stopped && jobs.commits===1")
    if phase in ("clear", "restore"):
        assert page.evaluate("typeof lateDeadline === 'function'")
    return dialog


def run():
    page.clock.set_fixed_time(when + timedelta(seconds=2))
    page.add_init_script(setup)
    page.goto(BASE, wait_until="domcontentloaded")
    page.wait_for_function("document.querySelector('.world-map')?.dataset.trackedAircraft==='3'")
    dialog = extension(page, "Observed history")
    expect(dialog.locator(".tw-ext-stats strong").first).to_have_text("2,503")
    page.wait_for_function("jobs.writes === 1 && jobs.stopped === 1",timeout=35000)
    assert page.evaluate("jobs.created===1 && jobs.commits===1 && jobs.held===2503 && "
                         "jobs.parts>1 && jobs.sizes.every(n=>n>0 && n<=100) && jobs.deferred*230>5000")
    encoded = page.evaluate("localStorage.getItem('turboworld.history')")
    packed = json.loads(encoded)
    original = zlib.decompress(base64.b64decode(packed["deflate"]))
    assert len(original) == packed["bytes"] and len(encoded) < len(original)
    rows = json.loads(original)
    assert len(rows) == 2503 and all(r["id"] == capture["stationary"][0]["id"] for r in rows[:2500])
    assert [r["time"] for r in rows[-3:]] == [r["time"] for r in capture["flights"]["items"]]
    workspace_tab(dialog, "Import & export")
    with page.expect_download() as download:
        by_button(dialog,"Download backup").click()
    backup = json.loads(download.value.path().read_text())
    assert backup["data"]["history"] == rows and backup["version"] == 1
    print(f"PASS {engine} worker finished, {len(original)} bytes to {len(encoded)}, portable JSON preserved")
    pending("hide","Observed history",encoded)
    page.evaluate("lateCompletion()")
    saved = json.loads(page.evaluate("localStorage.getItem('turboworld.history')"))
    recovered = json.loads(zlib.decompress(base64.b64decode(saved["deflate"])))
    assert len(recovered) == 2504 and recovered[:2503] == rows
    assert page.evaluate("jobs.stopped===1 && jobs.writes===1 && jobs.parts===1 && !jobs.commits")
    print(f"PASS {engine} pagehide between posts wrote all 2,504 reports exactly once")
    dialog = pending("clear","Observed history",encoded)
    by_button(dialog,"Clear local history").click()
    by_button(dialog,"Delete all reports").click()
    expect(dialog.locator(".tw-ext-stats strong").first).to_have_text("0")
    assert page.evaluate("sessionStorage.cancelledDeadline") == "clear"
    page.evaluate("lateDeadline(); lateCompletion()")
    assert page.evaluate("jobs.stopped===1 && !jobs.writes && localStorage.getItem('turboworld.history')===null")
    # Also let the hung worker reach its watchdog. This must save once
    # before Clear. The late worker still has no right to write afterwards.
    dialog = pending("timeout","Observed history",encoded)
    page.wait_for_function("jobs.stopped===1 && jobs.writes===1")
    assert page.evaluate("jobs.stoppedAt - jobs.commitAt >= 4900")
    fallback = json.loads(page.evaluate("localStorage.getItem('turboworld.history')"))
    reports = json.loads(zlib.decompress(base64.b64decode(fallback["deflate"])))
    assert len(reports)==2504 and reports[:2503] == rows and reports[-1] == recovered[-1]
    by_button(dialog,"Clear local history").click()
    by_button(dialog,"Delete all reports").click()
    expect(dialog.locator(".tw-ext-stats strong").first).to_have_text("0")
    page.evaluate("lateCompletion()")
    assert page.evaluate("jobs.stopped===1 && jobs.writes===1 && localStorage.getItem('turboworld.history')===null")
    print(f"PASS {engine} one watchdog save before Clear and no writes afterwards")
    dialog = pending("restore","Import & export",encoded)
    backup["data"]["history"] = rows[:1]
    dialog.get_by_label("Workspace JSON file").set_input_files({
        "name":"archive.json", "mimeType":"application/json", "buffer":json.dumps(backup).encode()})
    with page.expect_navigation(wait_until="domcontentloaded"):
        by_button(dialog,"Restore workspace").click()
    assert page.evaluate("sessionStorage.interrupted") == "restore"
    assert page.evaluate("sessionStorage.cancelledDeadline") == "restore"
    assert page.evaluate("JSON.parse(localStorage.getItem('turboworld.history'))") == rows[:1]
    assert not errors, errors
    print(f"PASS {engine} clear, late worker completion, interrupted restore and pagehide")


with sync_playwright() as pw:
    browser = launch(pw, engine)
    page = new_page(browser, 1280, 860, "atlas", errors)
    try:
        run()
    except Exception:
        print(page.evaluate("window.jobs"), errors)
        page.screenshot(path=out/"failure.png", scale="css")
        raise
    finally:
        browser.close()
