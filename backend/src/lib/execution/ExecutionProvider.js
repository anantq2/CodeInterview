export const SUPPORTED_LANGUAGES = Object.freeze(["javascript", "python", "java", "cpp"]);

export const LANGUAGE_ALIASES = Object.freeze({
  js: "javascript",
  nodejs: "javascript",
  py: "python",
  python3: "python",
  "c++": "cpp",
});

export const EXECUTION_LIMITS = Object.freeze({
  MAX_CODE_BYTES: 100_000,
  MAX_STDIN_BYTES: 5_242_880,
  MAX_TESTS_PER_REQUEST: 32,
  MAX_TIME_LIMIT_SEC: 30,
});

export const EXECUTION_ERROR_CODES = Object.freeze({
  MISSING_CREDENTIALS: "MISSING_CREDENTIALS",
  INVALID_INPUT: "INVALID_INPUT",
  UNSUPPORTED_LANGUAGE: "UNSUPPORTED_LANGUAGE",
  PROVIDER_AUTH_ERROR: "PROVIDER_AUTH_ERROR",
  RATE_LIMITED: "RATE_LIMITED",
  QUOTA_EXHAUSTED: "QUOTA_EXHAUSTED",
  TIMEOUT: "TIMEOUT",
  PROVIDER_UNAVAILABLE: "PROVIDER_UNAVAILABLE",
  MALFORMED_RESPONSE: "MALFORMED_RESPONSE",
  NOT_SUPPORTED: "NOT_SUPPORTED",
});

/**
 * Normalize a language identifier to one of the canonical platform keys.
 * Returns null if the input is not a string or not supported.
 */
export function normalizeLanguage(language) {
  if (typeof language !== "string") return null;
  const cleaned = language.trim().toLowerCase();
  if (!cleaned) return null;
  const canonical = LANGUAGE_ALIASES[cleaned] || cleaned;
  return SUPPORTED_LANGUAGES.includes(canonical) ? canonical : null;
}

/**
 * Sanitized error thrown by execution providers so controllers can map
 * infrastructure / quota / validation failures to safe HTTP responses
 * without leaking credentials or provider internals.
 */
export class ExecutionProviderError extends Error {
  constructor(
    message,
    {
      code = EXECUTION_ERROR_CODES.PROVIDER_UNAVAILABLE,
      httpStatus = 503,
      retryAfterSeconds = null,
      isServiceError = true,
    } = {}
  ) {
    super(message);
    this.name = "ExecutionProviderError";
    this.code = code;
    this.httpStatus = httpStatus;
    this.retryAfterSeconds = retryAfterSeconds;
    this.isServiceError = isServiceError;
  }
}

/**
 * Base contract for hosted sandbox code execution providers.
 */
export class ExecutionProvider {
  constructor(name) {
    this.name = name;
  }

  getSupportedLanguages() {
    return [...SUPPORTED_LANGUAGES];
  }

  async runSync() {
    throw new ExecutionProviderError("runSync is not implemented by this provider", {
      code: EXECUTION_ERROR_CODES.NOT_SUPPORTED,
      httpStatus: 501,
    });
  }

  async runTests() {
    throw new ExecutionProviderError("runTests is not implemented by this provider", {
      code: EXECUTION_ERROR_CODES.NOT_SUPPORTED,
      httpStatus: 501,
    });
  }

  async getUsage() {
    throw new ExecutionProviderError("getUsage is not supported by this provider", {
      code: EXECUTION_ERROR_CODES.NOT_SUPPORTED,
      httpStatus: 501,
    });
  }
}
