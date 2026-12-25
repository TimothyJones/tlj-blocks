import { test } from "node:test";
import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { submitFeedback, FeedbackError } from "../dist/index.js";

test("posts feedback to the endpoint with a bearer token", async () => {
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url, init });
    return { ok: true, status: 200 };
  };

  await submitFeedback({
    endpoint: "https://example.com/feedback",
    feedback: { type: "bug", title: "T", description: "D" },
    authToken: "token123",
    fetch: fakeFetch,
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://example.com/feedback");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.headers["Content-Type"], "application/json");
  assert.equal(calls[0].init.headers["Authorization"], "Bearer token123");
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    type: "bug",
    title: "T",
    description: "D",
  });
});

test("supports an async auth-token provider", async () => {
  let header;
  const fakeFetch = async (_url, init) => {
    header = init.headers["Authorization"];
    return { ok: true, status: 200 };
  };

  await submitFeedback({
    endpoint: "https://example.com/feedback",
    feedback: { type: "feature", title: "T", description: "D" },
    authToken: async () => "async-token",
    fetch: fakeFetch,
  });

  assert.equal(header, "Bearer async-token");
});

test("throws FeedbackError on a non-ok response", async () => {
  const fakeFetch = async () => ({ ok: false, status: 500 });

  await assert.rejects(
    submitFeedback({
      endpoint: "https://example.com/feedback",
      feedback: { type: "feature", title: "T", description: "D" },
      fetch: fakeFetch,
    }),
    (err) => err instanceof FeedbackError && err.status === 500,
  );
});

test("validates the payload before sending", async () => {
  let called = false;
  const fakeFetch = async () => {
    called = true;
    return { ok: true, status: 200 };
  };

  await assert.rejects(
    submitFeedback({
      endpoint: "https://example.com/feedback",
      feedback: { type: "bug", title: "", description: "D" },
      fetch: fakeFetch,
    }),
    FeedbackError,
  );
  assert.equal(called, false);
});

test("sends the reporter's email and the system record along", async () => {
  let body;
  const fakeFetch = async (_url, init) => {
    body = JSON.parse(init.body);
    return { ok: true, status: 200 };
  };

  await submitFeedback({
    endpoint: "https://example.com/feedback",
    feedback: {
      type: "bug",
      title: "T",
      description: "D",
      email: "me@example.com",
      system: { "App version": "1.0.0", OS: "macos" },
    },
    fetch: fakeFetch,
  });

  assert.deepEqual(body, {
    type: "bug",
    title: "T",
    description: "D",
    email: "me@example.com",
    system: { "App version": "1.0.0", OS: "macos" },
  });
});

test("refuses a system record whose values aren't strings", async () => {
  let called = false;
  const fakeFetch = async () => {
    called = true;
    return { ok: true, status: 200 };
  };

  await assert.rejects(
    submitFeedback({
      endpoint: "https://example.com/feedback",
      feedback: { type: "bug", title: "T", description: "D", system: { n: 1 } },
      fetch: fakeFetch,
    }),
    FeedbackError,
  );
  assert.equal(called, false);
});

const ENDPOINT = "https://example.com/feedback";
const FEEDBACK = { type: "bug", title: "T", description: "D" };

/** Lets everything already queued run, without advancing the mocked clock. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

/**
 * Submits against a scripted endpoint with a mocked clock and jitter fixed at
 * its maximum. Each response is a status, a Response or an Error to throw; the
 * last one repeats.
 */
function submitTo(t, responses, options = {}) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  t.mock.method(Math, "random", () => options.random ?? 1);
  const calls = [];
  const run = { calls, outcome: undefined };
  const { random, ...rest } = options;
  run.promise = submitFeedback({
    endpoint: ENDPOINT,
    feedback: FEEDBACK,
    fetch: async (url, init) => {
      const next = responses[Math.min(calls.length, responses.length - 1)];
      calls.push({ url, init });
      if (next instanceof Error) throw next;
      return typeof next === "number"
        ? new Response(null, { status: next })
        : next;
    },
    ...rest,
  });
  run.promise.then(
    () => (run.outcome = "resolved"),
    (err) => (run.outcome = err),
  );
  return run;
}

/** Asserts that the next attempt happens after exactly `ms`. */
async function assertRetriesAfter(t, run, ms) {
  await settle();
  const before = run.calls.length;
  t.mock.timers.tick(ms - 1);
  await settle();
  assert.equal(run.calls.length, before, `retried before ${ms}ms`);
  t.mock.timers.tick(1);
  await settle();
  assert.equal(run.calls.length, before + 1, `didn't retry at ${ms}ms`);
}

const throttled = (retryAfter) =>
  new Response("busy", {
    status: 429,
    headers: { "Retry-After": retryAfter },
  });

test("retries a 429 and sends the same request again", async (t) => {
  const run = submitTo(t, [429, 200], { authToken: "token123" });
  await assertRetriesAfter(t, run, 500);
  await run.promise;
  assert.equal(run.calls.length, 2);
  assert.deepEqual(run.calls[1], run.calls[0]);
});

test("doubles the wait, then throws a 429 FeedbackError after 3 retries", async (t) => {
  const run = submitTo(t, [429]);
  await assertRetriesAfter(t, run, 500);
  await assertRetriesAfter(t, run, 1000);
  await assertRetriesAfter(t, run, 2000);
  await assert.rejects(
    run.promise,
    (err) => err instanceof FeedbackError && err.status === 429,
  );
  assert.equal(run.calls.length, 4);
});

test("jitter shortens the wait to no less than half", async (t) => {
  const run = submitTo(t, [429, 200], { random: 0 });
  await assertRetriesAfter(t, run, 250);
  await run.promise;
});

test("caps the backoff at maxDelayMs", async (t) => {
  const run = submitTo(t, [429, 429, 429, 200], {
    retry: { baseDelayMs: 100, maxDelayMs: 150 },
  });
  await assertRetriesAfter(t, run, 100);
  await assertRetriesAfter(t, run, 150);
  await assertRetriesAfter(t, run, 150);
  await run.promise;
});

test("waits as long as Retry-After asks, up to the cap", async (t) => {
  const run = submitTo(t, [
    throttled("3"),
    throttled(new Date(9000).toUTCString()),
    throttled("3600"),
    200,
  ]);
  await assertRetriesAfter(t, run, 3000);
  await assertRetriesAfter(t, run, 6000); // the clock is at 3s
  await assertRetriesAfter(t, run, 8000);
  await run.promise;
});

test("ignores a Retry-After that is unreadable or already past", async (t) => {
  const run = submitTo(t, [
    throttled("soon"),
    throttled(new Date(0).toUTCString()),
    200,
  ]);
  await assertRetriesAfter(t, run, 500);
  await assertRetriesAfter(t, run, 1000);
  await run.promise;
});

test("doesn't retry when retry is false or maxRetries is 0", async (t) => {
  for (const retry of [false, { maxRetries: 0 }]) {
    await t.test(JSON.stringify(retry), async (t) => {
      const run = submitTo(t, [429], { retry });
      await assert.rejects(run.promise, { name: "FeedbackError", status: 429 });
      assert.equal(run.calls.length, 1);
    });
  }
});

test("doesn't retry other statuses", async (t) => {
  for (const status of [400, 408, 500, 502, 503, 504]) {
    await t.test(String(status), async (t) => {
      const run = submitTo(t, [status]);
      await assert.rejects(run.promise, { name: "FeedbackError", status });
      assert.equal(run.calls.length, 1);
    });
  }
});

test("doesn't retry a network error, even after a 429", async (t) => {
  const failure = new TypeError("Failed to fetch");
  const run = submitTo(t, [429, failure]);
  await assertRetriesAfter(t, run, 500);
  await assert.rejects(run.promise, (err) => err === failure);
  assert.equal(run.calls.length, 2);
});

test("aborting cancels a pending wait and cleans up", async (t) => {
  const controller = new AbortController();
  const { signal } = controller;
  const run = submitTo(t, [429], { signal });
  const cleared = t.mock.method(globalThis, "clearTimeout");
  await settle();
  assert.equal(getEventListeners(signal, "abort").length, 1);

  const reason = new Error("dialog closed");
  controller.abort(reason);
  await settle();
  assert.equal(run.outcome, reason); // without the clock moving
  assert.equal(cleared.mock.callCount(), 1);
  assert.equal(getEventListeners(signal, "abort").length, 0);

  t.mock.timers.tick(60_000);
  await settle();
  assert.equal(run.calls.length, 1);
});

test("doesn't wait when the signal aborted during the request", async (t) => {
  const controller = new AbortController();
  const run = submitTo(t, [429], { signal: controller.signal });
  controller.abort();
  await assert.rejects(run.promise, { name: "AbortError" });
  assert.equal(run.calls.length, 1);
});

test("leaves no abort listeners behind after retrying", async (t) => {
  const { signal } = new AbortController();
  const run = submitTo(t, [429, 429, 200], { signal });
  await assertRetriesAfter(t, run, 500);
  await assertRetriesAfter(t, run, 1000);
  await run.promise;
  assert.equal(getEventListeners(signal, "abort").length, 0);
});

test("refuses invalid retry options before sending", async (t) => {
  for (const retry of [
    { maxRetries: -1 },
    { maxRetries: 1.5 },
    { maxRetries: Infinity },
    { baseDelayMs: -1 },
    { baseDelayMs: NaN },
    { maxDelayMs: Infinity },
  ]) {
    await t.test(Object.entries(retry).join(), async (t) => {
      const run = submitTo(t, [200], { retry });
      await assert.rejects(run.promise, FeedbackError);
      assert.equal(run.calls.length, 0);
    });
  }
});
