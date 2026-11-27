import test from "node:test";
import assert from "node:assert/strict";
import { createExecutionLimiter } from "../src/middleware/executionLimiter.js";

function response() {
  return {
    headers: {},
    statusCode: 200,
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(value) { return value; },
  };
}

const request = (userId) => ({ auth: () => ({ userId }) });

test("execution limiter enforces the per-user sliding window and expires old requests", async (t) => {
  t.mock.method(Date, "now", () => 0);
  const limited = createExecutionLimiter({ windowMs: 10000, maxRequests: 2 })(() => "ok");

  assert.equal(await limited(request("one"), response()), "ok");
  assert.equal(await limited(request("one"), response()), "ok");
  const blocked = response();
  assert.equal((await limited(request("one"), blocked)).code, "RATE_LIMITED");
  assert.equal(blocked.statusCode, 429);
  assert.equal(blocked.headers["Retry-After"], "10");
  assert.equal(await limited(request("two"), response()), "ok");

  Date.now.mock.mockImplementation(() => 10_000);
  assert.equal(await limited(request("one"), response()), "ok");
});

test("execution limiter caps concurrency across users until provider work settles", async () => {
  let release;
  const work = new Promise((resolve) => { release = resolve; });
  const limited = createExecutionLimiter({
    maxConcurrent: 1,
    maxGlobalConcurrent: 2,
  })(() => work);

  const disconnected = response();
  const first = limited(request("one"), disconnected);
  disconnected.destroyed = true;
  const second = limited(request("two"), response());
  const perUser = response();
  const shared = response();
  assert.equal((await limited(request("one"), perUser)).code, "CONCURRENCY_LIMIT");
  assert.equal((await limited(request("three"), shared)).code, "CONCURRENCY_LIMIT");
  assert.equal(shared.headers["Retry-After"], "2");

  release("ok");
  await Promise.all([first, second]);
  assert.equal(await limited(request("three"), response()), "ok");
});

test("execution limiter enforces a shared provider request budget across users", async (t) => {
  t.mock.method(Date, "now", () => 0);
  const limited = createExecutionLimiter({ globalRequestsPerMinute: 2 })(() => "ok");
  assert.equal(await limited(request("one"), response()), "ok");
  assert.equal(await limited(request("two"), response()), "ok");
  const shared = response();
  assert.equal((await limited(request("three"), shared)).code, "RATE_LIMITED");
  assert.equal(shared.headers["Retry-After"], "60");

  Date.now.mock.mockImplementation(() => 60_000);
  assert.equal(await limited(request("three"), response()), "ok");
});

test("execution limiter releases concurrency after a failed handler", async () => {
  const limited = createExecutionLimiter({ maxGlobalConcurrent: 1 })(() => {
    throw new Error("handler failed");
  });
  await assert.rejects(limited(request("one"), response()), /handler failed/);
  await assert.rejects(limited(request("two"), response()), /handler failed/);
});
