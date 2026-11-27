import {
  EXECUTION_ERROR_CODES,
  EXECUTION_LIMITS,
  ExecutionProvider,
  ExecutionProviderError,
  normalizeLanguage,
} from "./ExecutionProvider.js";

/**
 * Verified against https://api.onlinecompiler.io/openapi.json and /api/compilers/
 */
export const ONLINECOMPILER_COMPILERS = Object.freeze({
  javascript: "nodejs-24",
  python: "python-3.14",
  java: "openjdk-25",
  cpp: "g++-15",
});

const VERDICT_MAP = Object.freeze({
  accepted: "Accepted",
  wrong_answer: "Wrong Answer",
  compilation_error: "Compilation Error",
  time_limit_exceeded: "Time Limit Exceeded",
  memory_limit_exceeded: "Memory Limit Exceeded",
  output_limit_exceeded: "Output Limit Exceeded",
  runtime_error: "Runtime Error",
  internal_error: "Execution Service Error",
  checker_error: "Execution Service Error",
  problem_error: "Execution Service Error",
  incomplete: "Execution Service Error",
  skipped: "Skipped",
});

const parseDecimalToMs = (secondsValue) => {
  if (secondsValue === null || secondsValue === undefined || secondsValue === "") return null;
  const num = Number.parseFloat(secondsValue);
  return Number.isFinite(num) && num >= 0 ? Math.round(num * 1000) : null;
};

const parseDecimalToInt = (value) => {
  if (value === null || value === undefined || value === "") return null;
  const num = Number.parseFloat(value);
  return Number.isFinite(num) && num >= 0 ? Math.round(num) : null;
};

const parseRetryAfter = (headers) => {
  const raw = headers?.get?.("retry-after");
  if (!raw) return null;
  const seconds = Number.parseInt(raw, 10);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
};

/**
 * Hosted execution provider backed by OnlineCompiler.io REST API:
 * - POST /api/run-code-sync/ for raw synchronous execution
 * - POST /api/run-tests/ for testcase judging
 * - GET /api/usage/ for quota monitoring
 */
export class OnlineCompilerProvider extends ExecutionProvider {
  constructor({
    apiKey = "",
    baseUrl = "https://api.onlinecompiler.io",
    syncTimeoutMs = 20000,
    testsTimeoutMs = 45000,
    sandboxTimeLimitSec = 10,
    fetchImpl = globalThis.fetch,
  } = {}) {
    super("onlinecompiler");
    this.apiKey = typeof apiKey === "string" ? apiKey.trim() : "";
    this.baseUrl = (baseUrl || "https://api.onlinecompiler.io").replace(/\/+$/, "");
    this.syncTimeoutMs = syncTimeoutMs;
    this.testsTimeoutMs = testsTimeoutMs;
    this.sandboxTimeLimitSec = Math.min(
      Math.max(sandboxTimeLimitSec || 10, 1),
      EXECUTION_LIMITS.MAX_TIME_LIMIT_SEC
    );
    this.fetchImpl = fetchImpl;
  }

  _requireCredentials() {
    if (!this.apiKey) {
      throw new ExecutionProviderError("Code execution service credentials are not configured", {
        code: EXECUTION_ERROR_CODES.MISSING_CREDENTIALS,
        httpStatus: 500,
        isServiceError: true,
      });
    }
  }

  _resolveCompiler(language) {
    if (typeof language !== "string" || !language.trim()) {
      throw new ExecutionProviderError("Language is required", {
        code: EXECUTION_ERROR_CODES.INVALID_INPUT,
        httpStatus: 400,
        isServiceError: false,
      });
    }

    const canonical = normalizeLanguage(language);
    if (!canonical || !ONLINECOMPILER_COMPILERS[canonical]) {
      throw new ExecutionProviderError(`Unsupported language: ${language}`, {
        code: EXECUTION_ERROR_CODES.UNSUPPORTED_LANGUAGE,
        httpStatus: 400,
        isServiceError: false,
      });
    }

    return {
      language: canonical,
      compiler: ONLINECOMPILER_COMPILERS[canonical],
    };
  }

  _validateCode(code) {
    if (typeof code !== "string" || code.trim().length === 0) {
      throw new ExecutionProviderError("Source code is required", {
        code: EXECUTION_ERROR_CODES.INVALID_INPUT,
        httpStatus: 400,
        isServiceError: false,
      });
    }

    if (code.includes("\0")) {
      throw new ExecutionProviderError("Source code contains invalid NUL characters", {
        code: EXECUTION_ERROR_CODES.INVALID_INPUT,
        httpStatus: 400,
        isServiceError: false,
      });
    }

    const byteLength = Buffer.byteLength(code, "utf8");
    if (byteLength > EXECUTION_LIMITS.MAX_CODE_BYTES) {
      throw new ExecutionProviderError(
        `Source code exceeds maximum allowed size of ${EXECUTION_LIMITS.MAX_CODE_BYTES} bytes`,
        {
          code: EXECUTION_ERROR_CODES.INVALID_INPUT,
          httpStatus: 400,
          isServiceError: false,
        }
      );
    }
  }

  _validateStdin(stdin) {
    if (stdin === undefined || stdin === null) return "";
    if (typeof stdin !== "string") {
      throw new ExecutionProviderError("Standard input must be a string", {
        code: EXECUTION_ERROR_CODES.INVALID_INPUT,
        httpStatus: 400,
        isServiceError: false,
      });
    }
    if (stdin.includes("\0")) {
      throw new ExecutionProviderError("Standard input contains invalid NUL characters", {
        code: EXECUTION_ERROR_CODES.INVALID_INPUT,
        httpStatus: 400,
        isServiceError: false,
      });
    }
    if (Buffer.byteLength(stdin, "utf8") > EXECUTION_LIMITS.MAX_STDIN_BYTES) {
      throw new ExecutionProviderError(
        `Standard input exceeds maximum allowed size of ${EXECUTION_LIMITS.MAX_STDIN_BYTES} bytes`,
        {
          code: EXECUTION_ERROR_CODES.INVALID_INPUT,
          httpStatus: 400,
          isServiceError: false,
        }
      );
    }
    return stdin;
  }

  _sanitizeMessage(message, fallback) {
    if (typeof message !== "string" || !message.trim()) return fallback;
    let sanitized = message.trim();
    if (this.apiKey) {
      sanitized = sanitized.split(this.apiKey).join("[REDACTED]");
    }
    return sanitized;
  }

  async _requestJson(path, { method = "POST", body = null, timeoutMs, extraHeaders = {} }) {
    this._requireCredentials();

    if (typeof this.fetchImpl !== "function") {
      throw new ExecutionProviderError("HTTP client is not available for code execution", {
        code: EXECUTION_ERROR_CODES.PROVIDER_UNAVAILABLE,
        httpStatus: 503,
        isServiceError: true,
      });
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers: {
          // Bare key required by OnlineCompiler.io (Bearer prefix is rejected by REST docs)
          Authorization: this.apiKey,
          ...(body !== null ? { "Content-Type": "application/json" } : {}),
          ...extraHeaders,
        },
        signal: controller.signal,
        ...(body !== null ? { body: JSON.stringify(body) } : {}),
      });

      const rawText = await response.text();
      let payload = null;
      if (rawText) {
        try {
          payload = JSON.parse(rawText);
        } catch {
          if (!response.ok) this._handleHttpError(response.status, response.headers, null);
          throw new ExecutionProviderError(
            "Received malformed JSON response from execution provider",
            {
              code: EXECUTION_ERROR_CODES.MALFORMED_RESPONSE,
              httpStatus: 502,
              isServiceError: true,
            }
          );
        }
      }

      if (!response.ok) {
        this._handleHttpError(response.status, response.headers, payload);
      }

      if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
        throw new ExecutionProviderError("Received invalid response structure from execution provider", {
          code: EXECUTION_ERROR_CODES.MALFORMED_RESPONSE,
          httpStatus: 502,
          isServiceError: true,
        });
      }

      return payload;
    } catch (error) {
      if (error instanceof ExecutionProviderError) {
        throw error;
      }

      if (error?.name === "AbortError") {
        throw new ExecutionProviderError("Code execution request timed out", {
          code: EXECUTION_ERROR_CODES.TIMEOUT,
          httpStatus: 504,
          isServiceError: true,
        });
      }

      throw new ExecutionProviderError("Code execution service is currently unavailable", {
        code: EXECUTION_ERROR_CODES.PROVIDER_UNAVAILABLE,
        httpStatus: 503,
        isServiceError: true,
      });
    } finally {
      clearTimeout(timeout);
    }
  }

  _handleHttpError(status, headers, payload) {
    const upstreamError = this._sanitizeMessage(payload?.error, "");
    const retryAfterSeconds = parseRetryAfter(headers);

    if (status === 400) {
      throw new ExecutionProviderError(upstreamError || "Invalid execution request", {
        code: EXECUTION_ERROR_CODES.INVALID_INPUT,
        httpStatus: 400,
        isServiceError: false,
      });
    }

    // Never surface 401 to the client because frontend axios redirects on 401 thinking Clerk expired.
    // OnlineCompiler.io returns 403 for missing/wrong key type/origin and 404 for invalid/inactive key.
    if (status === 401 || status === 403 || status === 404) {
      throw new ExecutionProviderError(
        "Code execution service authentication failed. Please contact support.",
        {
          code: EXECUTION_ERROR_CODES.PROVIDER_AUTH_ERROR,
          httpStatus: 503,
          isServiceError: true,
        }
      );
    }

    if (status === 429) {
      const lower = upstreamError.toLowerCase();
      const isMonthlyQuota =
        !retryAfterSeconds &&
        (lower.includes("monthly") || lower.includes("allowance") || lower.includes("quota"));

      if (isMonthlyQuota) {
        throw new ExecutionProviderError(
          "Monthly code execution quota has been exhausted. Please try again later.",
          {
            code: EXECUTION_ERROR_CODES.QUOTA_EXHAUSTED,
            httpStatus: 429,
            isServiceError: true,
          }
        );
      }

      throw new ExecutionProviderError(
        "Code execution service is busy or rate limited. Please try again shortly.",
        {
          code: EXECUTION_ERROR_CODES.RATE_LIMITED,
          httpStatus: 429,
          retryAfterSeconds: retryAfterSeconds || 2,
          isServiceError: true,
        }
      );
    }

    if (status === 409) {
      throw new ExecutionProviderError(
        upstreamError || "Duplicate submission conflict with different payload",
        {
          code: EXECUTION_ERROR_CODES.INVALID_INPUT,
          httpStatus: 409,
          isServiceError: false,
        }
      );
    }

    throw new ExecutionProviderError("Code execution service is temporarily unavailable", {
      code: EXECUTION_ERROR_CODES.PROVIDER_UNAVAILABLE,
      httpStatus: 503,
      isServiceError: true,
    });
  }

  /**
   * Synchronous single-program execution via POST /api/run-code-sync/.
   */
  async runSync({ language, code, stdin = "", timeLimitSeconds } = {}) {
    const { language: canonicalLang, compiler } = this._resolveCompiler(language);
    this._validateCode(code);
    const normalizedStdin = this._validateStdin(stdin);

    const effectiveTimeLimit =
      typeof timeLimitSeconds === "number" &&
      timeLimitSeconds > 0 &&
      timeLimitSeconds <= EXECUTION_LIMITS.MAX_TIME_LIMIT_SEC
        ? timeLimitSeconds
        : this.sandboxTimeLimitSec;

    const payload = await this._requestJson("/api/run-code-sync/", {
      method: "POST",
      timeoutMs: this.syncTimeoutMs,
      body: {
        compiler,
        code,
        input: normalizedStdin,
        time_limit: effectiveTimeLimit,
      },
    });

    if (
      typeof payload.status !== "string" ||
      typeof payload.exit_code !== "number" ||
      typeof payload.output !== "string" ||
      typeof payload.error !== "string"
    ) {
      throw new ExecutionProviderError("Malformed run result from execution provider", {
        code: EXECUTION_ERROR_CODES.MALFORMED_RESPONSE,
        httpStatus: 502,
        isServiceError: true,
      });
    }

    // Per OpenAPI docs: exit_code === -1 means the run failed on the provider side.
    if (payload.exit_code === -1) {
      throw new ExecutionProviderError("Code execution failed due to a sandbox provider error", {
        code: EXECUTION_ERROR_CODES.PROVIDER_UNAVAILABLE,
        httpStatus: 503,
        isServiceError: true,
      });
    }

    const timeMs = parseDecimalToMs(payload.time);
    const memoryKb = parseDecimalToInt(payload.memory);
    const isSuccess = payload.status === "success" && payload.exit_code === 0;

    if (isSuccess) {
      return {
        success: true,
        language: canonicalLang,
        compiler,
        verdict: "Accepted",
        output: payload.output,
        error: payload.error,
        exitCode: payload.exit_code,
        signal: payload.signal ?? null,
        truncated: Boolean(payload.truncated),
        timeMs,
        memoryKb,
      };
    }

    // Distinguish documented sandbox termination codes without guessing compile vs runtime on generic exits.
    let verdict = "Execution Error";
    let fallbackMessage = "Execution failed";
    if (payload.exit_code === 124) {
      verdict = "Time Limit Exceeded";
      fallbackMessage = "Time limit exceeded";
    } else if (payload.exit_code === 137) {
      verdict = "Memory Limit Exceeded";
      fallbackMessage = "Memory limit exceeded";
    } else if (payload.exit_code === 153) {
      verdict = "Output Limit Exceeded";
      fallbackMessage = "Output limit exceeded";
    }

    const sanitizedStderr = this._sanitizeMessage(payload.error, "");
    const errorMessage = sanitizedStderr || this._sanitizeMessage(payload.output, "") || fallbackMessage;

    return {
      success: false,
      language: canonicalLang,
      compiler,
      verdict,
      output: payload.output,
      error: errorMessage,
      exitCode: payload.exit_code,
      signal: payload.signal ?? null,
      truncated: Boolean(payload.truncated),
      timeMs,
      memoryKb,
    };
  }

  /**
   * Testcase-based evaluation via POST /api/run-tests/.
   */
  async runTests({ language, code, tests, options = {} } = {}) {
    const { language: canonicalLang, compiler } = this._resolveCompiler(language);
    this._validateCode(code);

    if (!Array.isArray(tests) || tests.length === 0) {
      throw new ExecutionProviderError("At least one test case is required", {
        code: EXECUTION_ERROR_CODES.INVALID_INPUT,
        httpStatus: 400,
        isServiceError: false,
      });
    }

    if (tests.length > EXECUTION_LIMITS.MAX_TESTS_PER_REQUEST) {
      throw new ExecutionProviderError(
        `Too many test cases (max ${EXECUTION_LIMITS.MAX_TESTS_PER_REQUEST} per request)`,
        {
          code: EXECUTION_ERROR_CODES.INVALID_INPUT,
          httpStatus: 400,
          isServiceError: false,
        }
      );
    }

    const formattedTests = tests.map((test, index) => {
      const expected = test?.expectedOutput ?? test?.expected_output;
      if (typeof expected !== "string" || expected.includes("\0")) {
        throw new ExecutionProviderError(`Test case #${index + 1} has invalid expectedOutput`, {
          code: EXECUTION_ERROR_CODES.INVALID_INPUT,
          httpStatus: 400,
          isServiceError: false,
        });
      }
      const input = this._validateStdin(test?.input ?? "");
      const weight = typeof test?.weight === "number" && test.weight > 0 ? test.weight : 1;

      return {
        input,
        expected_output: expected,
        hidden: Boolean(test?.hidden ?? test?.isHidden),
        weight,
        ...(Array.isArray(test?.args) ? { args: test.args } : {}),
      };
    });

    const requestBody = {
      compiler,
      code,
      tests: formattedTests,
      ...(options.checker ? { checker: options.checker } : {}),
      ...(typeof options.tolerance === "number" ? { tolerance: options.tolerance } : {}),
      ...(options.scoring ? { scoring: options.scoring } : {}),
      ...(typeof options.timeLimitSeconds === "number"
        ? { time_limit: options.timeLimitSeconds }
        : {}),
      ...(typeof options.memoryLimitMb === "number" ? { memory_limit: options.memoryLimitMb } : {}),
      ...(typeof options.stopOnFailure === "boolean"
        ? { stop_on_failure: options.stopOnFailure }
        : {}),
    };

    const extraHeaders = {};
    if (typeof options.idempotencyKey === "string" && options.idempotencyKey.trim()) {
      extraHeaders["Idempotency-Key"] = options.idempotencyKey.trim();
    }

    const payload = await this._requestJson("/api/run-tests/", {
      method: "POST",
      timeoutMs: this.testsTimeoutMs,
      body: requestBody,
      extraHeaders,
    });

    if (payload.status === "running" || payload.status === "pending") {
      throw new ExecutionProviderError("Test evaluation is still in progress", {
        code: EXECUTION_ERROR_CODES.PROVIDER_UNAVAILABLE,
        httpStatus: 503,
        retryAfterSeconds: 2,
      });
    }

    if (
      typeof payload.verdict !== "string" ||
      !Array.isArray(payload.tests) ||
      payload.tests.length !== formattedTests.length
    ) {
      throw new ExecutionProviderError("Malformed test evaluation response from execution provider", {
        code: EXECUTION_ERROR_CODES.MALFORMED_RESPONSE,
        httpStatus: 502,
        isServiceError: true,
      });
    }

    if (payload.verdict === "internal_error" || payload.verdict === "incomplete") {
      throw new ExecutionProviderError("Execution provider failed to complete judging", {
        code: EXECUTION_ERROR_CODES.PROVIDER_UNAVAILABLE,
        httpStatus: 503,
        isServiceError: true,
      });
    }

    const overallStatus = VERDICT_MAP[payload.verdict] || "Execution Service Error";

    const normalizedTests = payload.tests.map((testResult, idx) => {
      const isHidden = formattedTests[idx].hidden || Boolean(testResult?.hidden);
      const rawVerdict = testResult?.verdict || "internal_error";
      const mappedVerdict = VERDICT_MAP[rawVerdict] || "Execution Service Error";
      const passed = rawVerdict === "accepted";

      // Never expose output, error, or internals for hidden test cases.
      if (isHidden) {
        return {
          testCaseIndex: idx,
          verdict: mappedVerdict,
          passed,
          isHidden: true,
        };
      }

      return {
        testCaseIndex: idx,
        verdict: mappedVerdict,
        passed,
        isHidden: false,
        output: typeof testResult?.output === "string" ? testResult.output : "",
        error: this._sanitizeMessage(testResult?.error, ""),
        exitCode: typeof testResult?.exit_code === "number" ? testResult.exit_code : null,
        signal: testResult?.signal ?? null,
        timeMs: parseDecimalToMs(testResult?.time),
        memoryKb: parseDecimalToInt(testResult?.memory),
        truncated: Boolean(testResult?.truncated),
      };
    });

    return {
      success: overallStatus === "Accepted",
      language: canonicalLang,
      compiler,
      status: overallStatus,
      score: typeof payload.score === "number" ? payload.score : 0,
      passedCount: typeof payload.passed === "number" ? payload.passed : 0,
      totalCount: typeof payload.total === "number" ? payload.total : normalizedTests.length,
      compileError: this._sanitizeMessage(payload.compile_error, "") || null,
      summary: typeof payload.summary === "string" ? payload.summary : "",
      tests: normalizedTests,
    };
  }

  /**
   * Fetch current monthly quota and account limits via GET /api/usage/.
   */
  async getUsage() {
    const payload = await this._requestJson("/api/usage/", {
      method: "GET",
      timeoutMs: Math.min(this.syncTimeoutMs, 10000),
    });

    return {
      provider: this.name,
      month: payload.month ?? null,
      used: typeof payload.submissions === "number" ? payload.submissions : null,
      monthlyLimit: typeof payload.monthly_limit === "number" ? payload.monthly_limit : null,
      remaining: typeof payload.remaining === "number" ? payload.remaining : null,
      resetsAt: payload.resets_at ?? null,
      submissionsPerMinute:
        typeof payload.submissions_per_minute === "number" ? payload.submissions_per_minute : null,
      pendingLimit:
        typeof payload.pending_submissions === "number" ? payload.pending_submissions : null,
      runningLimit:
        typeof payload.running_submissions === "number" ? payload.running_submissions : null,
      maxMemoryMb: typeof payload.max_memory_mb === "number" ? payload.max_memory_mb : null,
      maxProcesses: typeof payload.max_processes === "number" ? payload.max_processes : null,
      key: payload.key
        ? {
            used: payload.key.submissions ?? null,
            monthlyLimit: payload.key.monthly_limit ?? null,
            remaining: payload.key.remaining ?? null,
          }
        : null,
    };
  }
}
