import test from "node:test";
import assert from "node:assert/strict";
import { requestFeed } from "../src/feedRequest.js";

test("feed requests work when AbortSignal.any and AbortSignal.timeout are missing", async () => {
  const any = AbortSignal.any,
    timeout = AbortSignal.timeout;
  try {
    AbortSignal.any = undefined;
    AbortSignal.timeout = undefined;
    let called = false;
    const { result } = await requestFeed("/api/feed?kind=iss", {
      fetchRequest: async (_address, options) => {
        called = true;
        assert.ok(options.signal instanceof AbortSignal);
        return new Response(
          JSON.stringify({
            status: "live",
            items: [{ id: "received-observation" }],
          }),
        );
      },
    });
    assert.equal(called, true);
    assert.equal(result.items[0].id, "received-observation");
  } finally {
    AbortSignal.any = any;
    AbortSignal.timeout = timeout;
  }
});

test("cancelling a replaced feed forwards abort to fetch without reporting a timeout", async () => {
  const controller = new AbortController();
  const pending = requestFeed("/api/feed", {
    signal: controller.signal,
    fetchRequest: (_address, { signal }) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener(
          "abort",
          () => reject(new DOMException("Cancelled", "AbortError")),
          { once: true },
        );
      }),
  });
  controller.abort();
  await assert.rejects(pending, (error) => error.name === "AbortError");
});

test("an expired request aborts the fetch and exposes an actionable timeout", async () => {
  let aborted = false;
  await assert.rejects(
    requestFeed("/api/feed", {
      timeoutMs: 10,
      fetchRequest: (_address, { signal }) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener(
            "abort",
            () => {
              aborted = true;
              reject(new DOMException("Cancelled", "AbortError"));
            },
            { once: true },
          );
        }),
    }),
    /took too long.*Retrying automatically/,
  );
  assert.equal(aborted, true);
});

test("non-JSON deployment/proxy errors are readable and never treated as live data", async () => {
  await assert.rejects(
    requestFeed("/api/feed", {
      fetchRequest: async () =>
        new Response("<html>Bad gateway</html>", { status: 502 }),
    }),
    /unreadable response \(HTTP 502\)/,
  );
});

test("explicit unavailable responses preserve status and retry headers", async () => {
  const { response, result } = await requestFeed("/api/feed", {
    fetchRequest: async () =>
      new Response(
        JSON.stringify({
          status: "unavailable",
          items: [],
          error: "Provider temporarily unavailable",
        }),
        { status: 503, headers: { "Retry-After": "12" } },
      ),
  });
  assert.equal(result.status, "unavailable");
  assert.equal(response.headers.get("Retry-After"), "12");
});

test("native fetch retains its global receiver for Safari and embedded browsers", async () => {
  await requestFeed("/api/feed", {
    fetchRequest: async function () {
      assert.equal(this, globalThis);
      return new Response(JSON.stringify({ status: "live", items: [] }));
    },
  });
});

test("a static preview HTML route falls back to the fixed public API without credentials", async () => {
  const calls = [];
  const { result } = await requestFeed("/api/feed?kind=iss", {
    pageOrigin: "https://preview.example.test",
    fetchRequest: async (address, options) => {
      calls.push({ address, credentials: options.credentials });
      return calls.length === 1
        ? new Response("<html>Frontend preview</html>")
        : new Response(
            JSON.stringify({
              status: "live",
              items: [{ id: "real-server-response" }],
            }),
          );
    },
  });
  assert.deepEqual(calls, [
    { address: "/api/feed?kind=iss", credentials: undefined },
    {
      address:
        "https://turboworld.vercel.app/api/feed?kind=iss",
      credentials: "omit",
    },
  ]);
  assert.equal(result.items[0].id, "real-server-response");
});

test("a preview network rejection can use the hosted markets API", async () => {
  const calls = [];
  const { result } = await requestFeed("/api/markets", {
    pageOrigin: "https://preview.example.test",
    fetchRequest: async (address) => {
      calls.push(address);
      if (calls.length === 1) throw new TypeError("Load failed");
      return new Response(JSON.stringify({ status: "live", items: [] }));
    },
  });
  assert.equal(calls.length, 2);
  assert.equal(
    calls[1],
    "https://turboworld.vercel.app/api/markets",
  );
  assert.equal(result.status, "live");
});

test("legitimate provider unavailability never triggers hosted failover", async () => {
  let calls = 0;
  const { response, result } = await requestFeed("/api/feed", {
    pageOrigin: "https://preview.example.test",
    fetchRequest: async () => {
      calls++;
      return new Response(
        JSON.stringify({ status: "unavailable", items: [] }),
        { status: 503, headers: { "Retry-After": "20" } },
      );
    },
  });
  assert.equal(calls, 1);
  assert.equal(result.status, "unavailable");
  assert.equal(response.headers.get("Retry-After"), "20");
});

test("abort prevents a preview request from trying another origin", async () => {
  const controller = new AbortController();
  let calls = 0;
  await assert.rejects(
    requestFeed("/api/feed", {
      signal: controller.signal,
      pageOrigin: "https://preview.example.test",
      fetchRequest: async () => {
        calls++;
        controller.abort();
        throw new DOMException("Cancelled", "AbortError");
      },
    }),
    (error) => error.name === "AbortError",
  );
  assert.equal(calls, 1);
});

test("hosted fallback shares the original request timeout budget", async () => {
  let calls = 0;
  let aborted = false;
  await assert.rejects(
    requestFeed("/api/feed", {
      timeoutMs: 10,
      pageOrigin: "https://preview.example.test",
      fetchRequest: async (_address, { signal }) => {
        calls++;
        if (calls === 1) throw new TypeError("No local API");
        return new Promise((_resolve, reject) =>
          signal.addEventListener(
            "abort",
            () => {
              aborted = true;
              reject(new DOMException("Cancelled", "AbortError"));
            },
            { once: true },
          ),
        );
      },
    }),
    /took too long/,
  );
  assert.equal(calls, 2);
  assert.equal(aborted, true);
});

test("only fixed application feed routes may use cross-origin fallback", async () => {
  for (const address of [
    "/private/data",
    "/api/feed/other",
    "https://elsewhere.example/api/feed",
  ]) {
    let calls = 0;
    await assert.rejects(
      requestFeed(address, {
        pageOrigin: "https://preview.example.test",
        fetchRequest: async () => {
          calls++;
          return new Response("<html>Missing</html>", { status: 404 });
        },
      }),
      /unreadable/,
    );
    assert.equal(calls, 1);
  }
});

test("the public application does not retry its own missing route on the same origin", async () => {
  let calls = 0;
  await assert.rejects(
    requestFeed("/api/feed", {
      pageOrigin: "https://turboworld.vercel.app",
      fetchRequest: async () => {
        calls++;
        return new Response("<html>Missing</html>", { status: 404 });
      },
    }),
    /unreadable/,
  );
  assert.equal(calls, 1);
});

test("a missing preview function with a JSON404 can use the hosted API", async () => {
  let calls = 0;
  const { result } = await requestFeed("/api/feed", {
    pageOrigin: "https://preview.example.test",
    fetchRequest: async () => {
      calls++;
      return calls === 1
        ? new Response(JSON.stringify({ detail: "Not Found" }), { status: 404 })
        : new Response(JSON.stringify({ status: "live", items: [] }));
    },
  });
  assert.equal(calls, 2);
  assert.equal(result.status, "live");
});

for (const kind of ["weather", "airQuality", "flights"]) {
  test(`${kind} rejects a cached report from a different location`, async () => {
    const address = `/api/feed?kind=${kind}&lat=51.5002&lon=-0.12`;
    const requested = { lat: 51.5, lon: -0.12 }, wrong = { lat: 40.7, lon: -74 };
    const options = (center, items) => ({
      fetchRequest: async () => Response.json({ status: "available", center, items }),
    });
    await assert.rejects(requestFeed(address, options(wrong, [wrong])), /different location/);
    if (kind !== "flights")
      await assert.rejects(requestFeed(address, options(requested, [wrong])), /different location/);
    const reply = await requestFeed(address, options(requested, [kind === "flights" ? wrong : requested]));
    assert.deepEqual(reply.result.center, requested);
  });
}

const preview = { pageOrigin: "https://preview.example.test" };

test("HTTP access controls and rate limits never route a query to another server", async () => {
  for (const status of [401, 403, 429, 502, 503]) {
    const calls = [];
    const pending = requestFeed("/api/feed?kind=search&q=private", {
      ...preview,
      fetchRequest: async address => {
        calls.push(address);
        return new Response("<html>Busy</html>", {
          status, headers: { "Retry-After": "25" },
        });
      },
    });
    if (status === 429 || status === 503) {
      const { result, response } = await pending;
      assert.equal(result.status, "unavailable");
      assert.equal(response.headers.get("Retry-After"), "25");
      assert.equal(response.status, status);
    } else {
      await assert.rejects(pending, /unreadable/);
    }
    assert.deepEqual(calls, ["/api/feed?kind=search&q=private"]);
  }
});

test("a navigation cancellation cannot issue a second cross-origin request", async () => {
  let calls = 0;
  await assert.rejects(requestFeed("/api/feed?kind=iss", {
    ...preview,
    fetchRequest: async () => {
      calls++;
      throw new DOMException("Navigation", "AbortError");
    },
  }), { name: "AbortError" });
  assert.equal(calls, 1);
});
