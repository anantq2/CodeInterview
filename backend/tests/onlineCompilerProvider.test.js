import test from "node:test";
import assert from "node:assert/strict";

import {
  EXECUTION_ERROR_CODES,
  ExecutionProviderError,
  ONLINECOMPILER_COMPILERS,
  OnlineCompilerProvider,
  createExecutionProvider,
} from "../src/lib/execution/index.js";

const makeJsonResponse = (body, { status = 200, headers = {} } = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: new Headers(headers),
  text: async () => JSON.stringify(body),
});

test("OnlineCompilerProvider maps all four supported languages to verified compiler IDs", async () => {
  const seenCompilers = [];
  const seenAuthHeaders = [];

  const mockFetch = async (_url, options) => {
    seenAuthHeaders.push(options.headers.Authorization);
    const parsed = JSON.parse(options.body);
    seenCompilers.push(parsed.compiler);
    return makeJsonResponse({
      output: "ok\n",
      error: "",
      status: "success",
      exit_code: 0,
      signal: null,
      truncated: false,
      time: "0.021",
      total: "0.030",
      memory: "8192",
    });
  };

  const provider = new OnlineCompilerProvider({
    apiKey: "oc_test_secret_key",
    fetchImpl: mockFetch,
  });

  for (const [language, expectedCompiler] of Object.entries({
    javascript: ONLINECOMPILER_COMPILERS.javascript,
    python: ONLINECOMPILER_COMPILERS.python,
    java: ONLINECOMPILER_COMPILERS.java,
    cpp: ONLINECOMPILER_COMPILERS.cpp,
  })) {
    const res = await provider.runSync({ language, code: "print('ok')" });
    assert.equal(res.success, true);
    assert.equal(res.compiler, expectedCompiler);
    assert.equal(res.output, "ok\n");
    assert.equal(res.timeMs, 21);
    assert.equal(res.memoryKb, 8192);
  }

  assert.deepEqual(seenCompilers, ["nodejs-24", "python-3.14", "openjdk-25", "g++-15"]);
  assert.ok(seenAuthHeaders.every((h) => h === "oc_test_secret_key"));
});

test("OnlineCompilerProvider handles valid execution with empty stdout", async () => {
  const provider = new OnlineCompilerProvider({
    apiKey: "oc_test_key",
    fetchImpl: async () =>
      makeJsonResponse({
        output: "",
        error: "",
        status: "success",
        exit_code: 0,
        signal: null,
        truncated: false,
        time: "0.010",
        memory: "4096",
      }),
  });

  const res = await provider.runSync({ language: "javascript", code: "const x = 1;" });
  assert.equal(res.success, true);
  assert.equal(res.verdict, "Accepted");
  assert.equal(res.output, "");
  assert.equal(res.error, "");
  assert.equal(res.exitCode, 0);
});

test("OnlineCompilerProvider handles user-code compilation/runtime and resource limit exits", async () => {
  const cases = [
    { exit_code: 1, error: "SyntaxError: unexpected token", expectedVerdict: "Execution Error" },
    { exit_code: 1, error: "Long runtime diagnostic", truncated: true, expectedVerdict: "Execution Error" },
    { exit_code: 124, error: "", expectedVerdict: "Time Limit Exceeded" },
    { exit_code: 137, error: "", expectedVerdict: "Memory Limit Exceeded" },
    { exit_code: 153, error: "", expectedVerdict: "Output Limit Exceeded" },
  ];

  for (const c of cases) {
    const provider = new OnlineCompilerProvider({
      apiKey: "oc_test_key",
      fetchImpl: async () =>
        makeJsonResponse({
          output: "",
          error: c.error,
          status: "error",
          exit_code: c.exit_code,
          signal: null,
          truncated: Boolean(c.truncated),
          time: "1.500",
          memory: "16384",
        }),
    });

    const res = await provider.runSync({ language: "python", code: "bad code" });
    assert.equal(res.success, false);
    assert.equal(res.verdict, c.expectedVerdict);
    assert.ok(res.error.length > 0);
  }
});

test("OnlineCompilerProvider throws ExecutionProviderError on missing credentials", async () => {
  const provider = new OnlineCompilerProvider({ apiKey: "" });
  await assert.rejects(
    () => provider.runSync({ language: "python", code: "print(1)" }),
    (err) => {
      assert.ok(err instanceof ExecutionProviderError);
      assert.equal(err.code, EXECUTION_ERROR_CODES.MISSING_CREDENTIALS);
      assert.equal(err.httpStatus, 500);
      return true;
    }
  );
});

test("OnlineCompilerProvider rejects unsupported languages, empty code, and invalid stdin", async () => {
  const provider = new OnlineCompilerProvider({
    apiKey: "oc_test_key",
    fetchImpl: async () => {
      throw new Error("Should not call fetch for invalid input");
    },
  });

  await assert.rejects(
    () => provider.runSync({ language: "rust", code: "fn main() {}" }),
    (err) => err.code === EXECUTION_ERROR_CODES.UNSUPPORTED_LANGUAGE && err.httpStatus === 400
  );

  await assert.rejects(
    () => provider.runSync({ language: "python", code: "   " }),
    (err) => err.code === EXECUTION_ERROR_CODES.INVALID_INPUT && err.httpStatus === 400
  );

  await assert.rejects(
    () => provider.runSync({ language: "python", code: "x".repeat(100_001) }),
    (err) => err.code === EXECUTION_ERROR_CODES.INVALID_INPUT && err.httpStatus === 400
  );

  await assert.rejects(
    () => provider.runSync({ language: "python", code: "print(1)", stdin: { bad: true } }),
    (err) => err.code === EXECUTION_ERROR_CODES.INVALID_INPUT && err.httpStatus === 400
  );
});

test("OnlineCompilerProvider maps request timeout to 504 TIMEOUT", async () => {
  const provider = new OnlineCompilerProvider({
    apiKey: "oc_test_key",
    syncTimeoutMs: 25,
    fetchImpl: (_url, options) =>
      new Promise((_, reject) => {
        options.signal.addEventListener("abort", () => {
          const err = new Error("Aborted");
          err.name = "AbortError";
          reject(err);
        });
      }),
  });

  await assert.rejects(
    () => provider.runSync({ language: "cpp", code: "int main(){while(1);}" }),
    (err) =>
      err instanceof ExecutionProviderError &&
      err.code === EXECUTION_ERROR_CODES.TIMEOUT &&
      err.httpStatus === 504
  );
});

test("OnlineCompilerProvider distinguishes rate limits vs monthly quota exhaustion", async () => {
  const rateLimitedProvider = new OnlineCompilerProvider({
    apiKey: "oc_test_key",
    fetchImpl: async () =>
      makeJsonResponse(
        { error: "Submission rate limit exceeded. Try again shortly." },
        { status: 429, headers: { "Retry-After": "12" } }
      ),
  });

  await assert.rejects(
    () => rateLimitedProvider.runSync({ language: "python", code: "print(1)" }),
    (err) =>
      err.code === EXECUTION_ERROR_CODES.RATE_LIMITED &&
      err.httpStatus === 429 &&
      err.retryAfterSeconds === 12
  );

  const quotaProvider = new OnlineCompilerProvider({
    apiKey: "oc_test_key",
    fetchImpl: async () =>
      makeJsonResponse(
        { error: "Monthly submission limit of 100,000 reached." },
        { status: 429 }
      ),
  });

  await assert.rejects(
    () => quotaProvider.runSync({ language: "python", code: "print(1)" }),
    (err) => err.code === EXECUTION_ERROR_CODES.QUOTA_EXHAUSTED && err.httpStatus === 429
  );
});

test("OnlineCompilerProvider maps provider auth failure to 503 (never 401) and redacts API key", async () => {
  const secretKey = "oc_very_secret_key_12345";
  const provider = new OnlineCompilerProvider({
    apiKey: secretKey,
    fetchImpl: async () =>
      makeJsonResponse({ error: `Invalid API key ${secretKey}` }, { status: 404 }),
  });

  await assert.rejects(
    () => provider.runSync({ language: "java", code: "class Main {}" }),
    (err) => {
      assert.equal(err.code, EXECUTION_ERROR_CODES.PROVIDER_AUTH_ERROR);
      assert.equal(err.httpStatus, 503);
      assert.ok(!err.message.includes(secretKey));
      return true;
    }
  );
});

test("OnlineCompilerProvider rejects malformed JSON, missing fields, and provider exit_code -1", async () => {
  const nonJsonProvider = new OnlineCompilerProvider({
    apiKey: "oc_test_key",
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      headers: new Headers(),
      text: async () => "<html>Bad Gateway</html>",
    }),
  });

  await assert.rejects(
    () => nonJsonProvider.runSync({ language: "python", code: "print(1)" }),
    (err) => err.code === EXECUTION_ERROR_CODES.MALFORMED_RESPONSE && err.httpStatus === 502
  );

  const rateLimitedProxy = new OnlineCompilerProvider({
    apiKey: "oc_test_key",
    fetchImpl: async () => new Response("<html>Rate limited</html>", {
      status: 429,
      headers: { "Retry-After": "12" },
    }),
  });
  await assert.rejects(
    () => rateLimitedProxy.runSync({ language: "python", code: "print(1)" }),
    (err) => err.code === EXECUTION_ERROR_CODES.RATE_LIMITED && err.retryAfterSeconds === 12
  );

  const incompleteProvider = new OnlineCompilerProvider({
    apiKey: "oc_test_key",
    fetchImpl: async () => makeJsonResponse({ unexpected: true }),
  });

  await assert.rejects(
    () => incompleteProvider.runSync({ language: "python", code: "print(1)" }),
    (err) => err.code === EXECUTION_ERROR_CODES.MALFORMED_RESPONSE && err.httpStatus === 502
  );

  const sideFailureProvider = new OnlineCompilerProvider({
    apiKey: "oc_test_key",
    fetchImpl: async () =>
      makeJsonResponse({
        output: "",
        error: "internal sandbox failure",
        status: "error",
        exit_code: -1,
      }),
  });

  await assert.rejects(
    () => sideFailureProvider.runSync({ language: "python", code: "print(1)" }),
    (err) => err.code === EXECUTION_ERROR_CODES.PROVIDER_UNAVAILABLE && err.httpStatus === 503
  );
});

test("OnlineCompilerProvider runTests supports public/hidden tests and normalizes verdicts", async () => {
  const provider = new OnlineCompilerProvider({
    apiKey: "oc_test_key",
    fetchImpl: async (_url, options) => {
      const body = JSON.parse(options.body);
      assert.equal(body.compiler, "g++-15");
      assert.equal(body.tests.length, 2);
      assert.equal(body.tests[1].hidden, true);
      return makeJsonResponse({
        verdict: "wrong_answer",
        score: 50,
        passed: 1,
        total: 2,
        compile_error: null,
        summary: "1 of 1 sample test passed. 0 of 1 hidden test passed.",
        tests: [
          {
            verdict: "accepted",
            hidden: false,
            time: "0.015",
            memory: "3200",
            exit_code: 0,
            signal: null,
            output: "3\n",
            error: "",
            truncated: false,
          },
          {
            verdict: "wrong_answer",
            hidden: false,
            output: "SHOULD_BE_STRIPPED",
            error: "SHOULD_BE_STRIPPED",
          },
        ],
      });
    },
  });

  const result = await provider.runTests({
    language: "cpp",
    code: "#include <iostream>\nint main(){return 0;}",
    tests: [
      { input: "1 2\n", expectedOutput: "3\n", isHidden: false },
      { input: "5 7\n", expectedOutput: "12\n", isHidden: true, weight: 2 },
    ],
    options: { scoring: "weighted", checker: "trim" },
  });

  assert.equal(result.success, false);
  assert.equal(result.status, "Wrong Answer");
  assert.equal(result.score, 50);
  assert.equal(result.passedCount, 1);
  assert.equal(result.totalCount, 2);
  assert.equal(result.tests[0].passed, true);
  assert.equal(result.tests[0].output, "3\n");
  assert.equal(result.tests[1].isHidden, true);
  assert.equal("output" in result.tests[1], false);
  assert.equal("error" in result.tests[1], false);
});

test("OnlineCompilerProvider recognizes an in-progress judging replay and rejects partial results", async () => {
  const args = {
    language: "python",
    code: "print(1)",
    tests: [{ expectedOutput: "1" }],
    options: { idempotencyKey: "attempt" },
  };
  const provider = new OnlineCompilerProvider({
    apiKey: "oc_test_key",
    fetchImpl: async (_url, { headers }) => {
      assert.equal(headers["Idempotency-Key"], "attempt");
      return makeJsonResponse({ status: "running" }, { status: 202 });
    },
  });
  await assert.rejects(
    () => provider.runTests(args),
    (err) => err.code === EXECUTION_ERROR_CODES.PROVIDER_UNAVAILABLE && err.retryAfterSeconds === 2
  );
  provider.fetchImpl = async () => makeJsonResponse({ verdict: "accepted", tests: [] });
  await assert.rejects(
    () => provider.runTests(args),
    (err) => err.code === EXECUTION_ERROR_CODES.MALFORMED_RESPONSE
  );
});

test("createExecutionProvider throws explicit error for unsupported provider name", () => {
  assert.throws(
    () => createExecutionProvider({ provider: "unknown-provider" }),
    (err) => err instanceof ExecutionProviderError && err.code === EXECUTION_ERROR_CODES.NOT_SUPPORTED
  );
});

test("OnlineCompilerProvider maps network failure to 503 PROVIDER_UNAVAILABLE and supports getUsage", async () => {
  const downProvider = new OnlineCompilerProvider({
    apiKey: "oc_test_key",
    fetchImpl: async () => {
      throw new TypeError("fetch failed");
    },
  });

  await assert.rejects(
    () => downProvider.runSync({ language: "python", code: "print(1)" }),
    (err) =>
      err instanceof ExecutionProviderError &&
      err.code === EXECUTION_ERROR_CODES.PROVIDER_UNAVAILABLE &&
      err.httpStatus === 503
  );

  const usageProvider = new OnlineCompilerProvider({
    apiKey: "oc_test_key",
    fetchImpl: async (url, opts) => {
      assert.ok(url.endsWith("/api/usage/"));
      assert.equal(opts.method, "GET");
      assert.equal(opts.headers.Authorization, "oc_test_key");
      return makeJsonResponse({
        month: "2026-11",
        submissions: 120,
        monthly_limit: 100000,
        remaining: 99880,
        resets_at: "2026-12-01T00:00:00Z",
        submissions_per_minute: 60,
        pending_submissions: 32,
        running_submissions: 4,
        max_memory_mb: 512,
        key: { submissions: 10, monthly_limit: null, remaining: null },
        max_processes: 16,
      });
    },
  });

  const usage = await usageProvider.getUsage();
  assert.equal(usage.provider, "onlinecompiler");
  assert.equal(usage.monthlyLimit, 100000);
  assert.equal(usage.remaining, 99880);
  assert.equal(usage.pendingLimit, 32);
  assert.deepEqual(usage.key, { used: 10, monthlyLimit: null, remaining: null });
});
