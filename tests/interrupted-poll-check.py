"""Abort a pending request, then resume the same feed repeatedly in one tick.

A visibility switch can happen during a scheduled poll. An aborted poll
does not produce a result or have a normal next-refresh time.
"""
import json
import os
from playwright.sync_api import sync_playwright
from browser_helpers import BASE, OUTPUT, launch, new_page

engine = os.getenv("TW_ENGINE", "chromium")
out = OUTPUT / ("interrupted-poll-" + engine)
out.mkdir(parents=True, exist_ok=True)
errors = []
fixture = """() => {
    const original = window.fetch.bind(window);
    const wallTime = Date.now;
    const probe = window.interruptedFeed = { calls: [], hidden: false };
    Object.defineProperty(document, "hidden", { get: () => probe.hidden });
    Object.defineProperty(document, "visibilityState", {
        get: () => probe.hidden ? "hidden" : "visible"
    });
    function visibility(hidden) {
        probe.hidden = hidden;
        document.dispatchEvent(new Event("visibilitychange"));
    }
    window.fetch = async (input, options) => {
        const url = new URL(input.url || input, location.href);
        if (url.origin !== location.origin || !url.pathname.startsWith("/api/"))
            return original(input, options);
        if (url.searchParams.get("kind") === "flights") {
            const call = { at: wallTime(), device: Date.now(), hidden: document.hidden, query: url.search };
            probe.calls.push(call);
            if (probe.calls.length === 1) {
                return new Promise((_, reject) => {
                    options.signal.addEventListener("abort", () => {
                        call.aborted = wallTime();
                        reject(options.signal.reason);
                    }, { once: true });
                    queueMicrotask(() => {
                        // Simulate a clock correction during a network change.
                        // Pace the retry using elapsed time even if the civil
                        // clock has fallen behind the previous request.
                        Date.now = () => wallTime() - 60000;
                        for (let i = 0; i < 4; i++) {
                            visibility(true);
                            visibility(false);
                        }
                        probe.resumed = wallTime();
                    });
                });
            }
            if (probe.calls.length === 2) {
                // Now let one refresh finish. Civil time then goes back an hour.
                // The next refresh must not be delayed by that correction.
                setTimeout(() => {
                    Date.now = () => wallTime() - 3660000;
                    probe.changed = wallTime();
                    visibility(true);
                    visibility(false);
                }, 500);
                return Response.json({ items: [], status: "live",
                    source: "Empty test area", updatedAt: new Date().toISOString() });
            }
            if (probe.calls.length === 3) {
                // A large forward correction and a resume must not bypass
                // an outstanding provider Retry-After on that same feed.
                setTimeout(() => {
                    Date.now = () => wallTime() + 3600000;
                    probe.forward = wallTime();
                    visibility(true);
                    visibility(false);
                }, 2250);
                return new Response("Unavailable", {status: 429, headers: {"Retry-After": "12"}});
            }
            Date.now = wallTime;
        }
        return Response.json({ items: [], status: "unavailable",
            source: "Controlled cancellation test", updatedAt: new Date().toISOString() });
    };
}"""

with sync_playwright() as pw:
    browser = launch(pw, engine)
    try:
        page = new_page(browser, 390, 844, "3d", errors, dpr=1, touch=True)
        page.add_init_script("(" + fixture + ")()")
        page.goto(BASE, wait_until="domcontentloaded")
        page.wait_for_function("interruptedFeed.resumed && interruptedFeed.calls.length >= 2", timeout=20_000)
        probe = page.evaluate("interruptedFeed")
        (out / "requests.json").write_text(json.dumps(probe, indent=2))
        calls = probe["calls"]
        assert len(calls) == 2, calls
        assert calls[0]["at"] <= calls[0]["aborted"] <= probe["resumed"], probe
        assert calls[1]["at"] - calls[0]["at"] >= 1000, calls
        assert calls[1]["device"] < calls[0]["device"], calls
        assert calls[0]["query"] == calls[1]["query"] and not any(c["hidden"] for c in calls)
        assert not errors, errors
        print("PASS", engine, "one cancelled flight poll and one paced retry after rapid visibility changes")
        try:
            page.wait_for_function("interruptedFeed.calls.length >= 3", timeout=18_000)
            page.wait_for_function("interruptedFeed.calls.length >= 4", timeout=22_000)
        finally:
            probe = page.evaluate("interruptedFeed")
            (out / "requests.json").write_text(json.dumps(probe, indent=2))
        calls = probe["calls"]
        assert len(calls) == 4, probe
        assert calls[1]["at"] < probe["changed"] < calls[2]["at"] < probe["forward"] < calls[3]["at"]
        assert calls[2]["device"] < calls[1]["device"] < calls[3]["device"], calls
        assert calls[2]["at"] - calls[1]["at"] >= 7998, calls
        assert calls[3]["at"] - calls[2]["at"] >= 12000, calls
        assert all(c["query"] == calls[0]["query"] and not c["hidden"] for c in calls)
        assert not errors, errors
        print("PASS", engine, "clock jumps neither stall regular updates nor bypass Retry-After")
    finally:
        browser.close()
