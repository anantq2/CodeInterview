import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createCodeExecutionRouter } from "../src/routes/codeExecutionRoutes.js";
import { createExecuteCodeHandler } from "../src/controllers/codeExecutionController.js";
import { EXECUTION_LIMITS, OnlineCompilerProvider } from "../src/lib/execution/index.js";

async function startApp(t, options) {
  const app = express();
  app.use((req, _res, next) => {
    req.auth = () => ({ userId: req.get("x-test-user") });
    next();
  });
  app.use("/api/code", createCodeExecutionRouter(options));
  app.use(express.json());
  app.post("/unrelated", (_req, res) => res.sendStatus(200));
  app.use((error, _req, res, _next) => res.sendStatus(error.status || 500));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return (path, options) => fetch(`http://127.0.0.1:${server.address().port}${path}`, options);
}

test("execution JSON accommodates the full UTF-8 limits and preserves the default elsewhere", async (t) => {
  let calls = 0;
  const provider = new OnlineCompilerProvider({
    apiKey: "test-key",
    fetchImpl: async (_url, options) => {
      calls += 1;
      const body = JSON.parse(options.body);
      assert.equal(Buffer.byteLength(body.code), EXECUTION_LIMITS.MAX_CODE_BYTES);
      assert.equal(Buffer.byteLength(body.input), EXECUTION_LIMITS.MAX_STDIN_BYTES);
      return Response.json({ status: "success", exit_code: 0, output: "", error: "" });
    },
  });
  const request = await startApp(t, {
    authenticate: (_req, _res, next) => next(),
    execute: createExecuteCodeHandler(() => provider),
  });
  const post = (path, body) => request(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-User": "runner" },
    body,
  });
  const max = {
    language: "python",
    code: "x" + "\u0001".repeat(EXECUTION_LIMITS.MAX_CODE_BYTES - 1),
    stdin: "\u0001".repeat(EXECUTION_LIMITS.MAX_STDIN_BYTES),
  };
  const accepted = await post("/api/code/execute", JSON.stringify(max));
  assert.equal(accepted.status, 200);
  assert.equal((await accepted.json()).output, "No output");

  const invalid = await post("/api/code/execute", JSON.stringify({ ...max, stdin: max.stdin + "x" }));
  assert.equal(invalid.status, 400);
  assert.match((await invalid.json()).error, /Standard input exceeds/);

  const oversized = await post("/api/code/execute", JSON.stringify({ ...max, stdin: max.stdin + "a".repeat(2048) }));
  assert.equal(oversized.status, 413);
  assert.equal((await oversized.json()).code, "INVALID_INPUT");
  const malformed = await post("/api/code/execute", "{");
  assert.equal(malformed.status, 400);
  assert.equal((await malformed.json()).error, "Malformed execution request JSON");
  assert.equal((await post("/unrelated", JSON.stringify({ data: "x".repeat(120_000) }))).status, 413);
  assert.equal(calls, 1);
});

test("account usage requires an allowlisted Clerk ID and applies a separate request budget", async (t) => {
  let calls = 0;
  const request = await startApp(t, {
    usageAdminIds: ["admin", "admin-two", "admin-three"],
    usage: (_req, res) => {
      calls += 1;
      res.json({ success: true, usage: { remaining: 99989 } });
    },
  });
  const get = (user) => request("/api/code/usage", {
    headers: user ? { "X-Test-User": user } : {},
  });
  assert.equal((await get()).status, 401);
  const forbidden = await get("ordinary");
  assert.equal(forbidden.status, 403);
  assert.equal(forbidden.headers.get("Cache-Control"), "no-store");
  assert.equal(calls, 0);

  for (const user of ["admin", "admin", "admin", "admin-two", "admin-two", "admin-two"]) {
    const response = await get(user);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    assert.equal((await response.json()).usage.remaining, 99989);
  }
  assert.equal((await get("admin")).status, 429);
  const shared = await get("admin-three");
  assert.equal(shared.status, 429);
  assert.ok(Number(shared.headers.get("Retry-After")) > 0);
  assert.equal(calls, 6);
});
