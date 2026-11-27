import test from "node:test";
import assert from "node:assert/strict";

import { createExecuteCodeHandler } from "../src/controllers/codeExecutionController.js";
import {
  EXECUTION_ERROR_CODES,
  ExecutionProviderError,
} from "../src/lib/execution/index.js";

const createMockResponse = () => {
  const res = {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(name, value) {
      this.headers[name.toLowerCase()] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
  return res;
};

test("executeCode preserves { success, output, error } backward-compatible contract on success", async () => {
  const handler = createExecuteCodeHandler(() => ({
    name: "onlinecompiler",
    runSync: async () => ({
      success: true,
      language: "javascript",
      verdict: "Accepted",
      output: "hello\n",
      error: "",
      exitCode: 0,
      truncated: false,
      timeMs: 18,
      memoryKb: 4096,
    }),
  }));

  const req = { body: { language: "javascript", code: "console.log('hello')" } };
  const res = createMockResponse();

  await handler(req, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.output, "hello\n");
  assert.equal(res.body.error, undefined);
});

test("executeCode handles valid execution with empty stdout cleanly", async () => {
  const handler = createExecuteCodeHandler(() => ({
    name: "onlinecompiler",
    runSync: async () => ({
      success: true,
      language: "python",
      verdict: "Accepted",
      output: "",
      error: "",
      exitCode: 0,
      truncated: false,
      timeMs: 12,
      memoryKb: 2048,
    }),
  }));

  const req = { body: { language: "python", code: "x = 42" } };
  const res = createMockResponse();

  await handler(req, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.output, "No output");
});

test("executeCode preserves { success: false, output, error } for user-code failures", async () => {
  const handler = createExecuteCodeHandler(() => ({
    name: "onlinecompiler",
    runSync: async () => ({
      success: false,
      language: "cpp",
      verdict: "Execution Error",
      output: "",
      error: "error: expected ';' before '}' token",
      exitCode: 1,
      signal: null,
      truncated: false,
      timeMs: 40,
      memoryKb: 1024,
    }),
  }));

  const req = { body: { language: "cpp", code: "int main() { return 0 }" } };
  const res = createMockResponse();

  await handler(req, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.success, false);
  assert.equal(res.body.error, "error: expected ';' before '}' token");
});

test("executeCode maps ExecutionProviderError without returning 401 and forwards Retry-After", async () => {
  const handler = createExecuteCodeHandler(() => ({
    name: "onlinecompiler",
    runSync: async () => {
      throw new ExecutionProviderError("Rate limited", {
        code: EXECUTION_ERROR_CODES.RATE_LIMITED,
        httpStatus: 429,
        retryAfterSeconds: 7,
      });
    },
  }));

  const req = { body: { language: "java", code: "class Main{}" } };
  const res = createMockResponse();

  await handler(req, res);

  assert.equal(res.statusCode, 429);
  assert.equal(res.headers["retry-after"], "7");
  assert.equal(res.body.success, false);
  assert.equal(res.body.code, EXECUTION_ERROR_CODES.RATE_LIMITED);
});

test("executeCode validates missing language, empty code, and non-string stdin", async () => {
  const handler = createExecuteCodeHandler(() => ({
    runSync: async () => {
      throw new Error("Should not reach provider");
    },
  }));

  for (const body of [
    { code: "print(1)" },
    { language: "python", code: "   " },
    { language: "python", code: "print(1)", stdin: 12345 },
  ]) {
    const res = createMockResponse();
    await handler({ body }, res);
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.success, false);
  }
});
