import { ENV } from "../env.js";
import {
  EXECUTION_ERROR_CODES,
  EXECUTION_LIMITS,
  ExecutionProvider,
  ExecutionProviderError,
  SUPPORTED_LANGUAGES,
  normalizeLanguage,
} from "./ExecutionProvider.js";
import {
  ONLINECOMPILER_COMPILERS,
  OnlineCompilerProvider,
} from "./OnlineCompilerProvider.js";

let cachedProvider = null;

/**
 * Factory for creating an execution provider from explicit configuration.
 * Useful in tests and when swapping execution providers cleanly.
 */
export function createExecutionProvider({
  provider = ENV.EXECUTION_PROVIDER || "onlinecompiler",
  apiKey = ENV.ONLINECOMPILER_API_KEY,
  baseUrl = ENV.ONLINECOMPILER_BASE_URL,
  syncTimeoutMs = ENV.EXECUTION_TIMEOUT_MS,
  testsTimeoutMs = ENV.EXECUTION_TESTS_TIMEOUT_MS,
  sandboxTimeLimitSec = ENV.EXECUTION_SANDBOX_TIME_LIMIT_SEC,
  fetchImpl = globalThis.fetch,
} = {}) {
  const providerName = (provider || "").trim().toLowerCase();

  switch (providerName) {
    case "onlinecompiler":
      return new OnlineCompilerProvider({
        apiKey,
        baseUrl,
        syncTimeoutMs,
        testsTimeoutMs,
        sandboxTimeLimitSec,
        fetchImpl,
      });

    default:
      throw new ExecutionProviderError(`Unsupported execution provider: ${providerName || "none"}`, {
        code: EXECUTION_ERROR_CODES.NOT_SUPPORTED,
        httpStatus: 500,
        isServiceError: true,
      });
  }
}

/**
 * Return the singleton execution provider configured by environment variables.
 */
export function getExecutionProvider() {
  if (!cachedProvider) {
    cachedProvider = createExecutionProvider();
  }
  return cachedProvider;
}

export function resetExecutionProviderForTests() {
  cachedProvider = null;
}

export {
  EXECUTION_ERROR_CODES,
  EXECUTION_LIMITS,
  ExecutionProvider,
  ExecutionProviderError,
  ONLINECOMPILER_COMPILERS,
  OnlineCompilerProvider,
  SUPPORTED_LANGUAGES,
  normalizeLanguage,
};
