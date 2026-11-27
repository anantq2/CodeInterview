import {
  EXECUTION_ERROR_CODES,
  ExecutionProviderError,
  getExecutionProvider,
} from "../lib/execution/index.js";

/**
 * Factory for the raw code execution handler (`POST /api/code/execute`).
 * Preserves the `{ success, output, error }` frontend contract used by
 * ProblemPage and SessionPage collaborative coding while delegating execution
 * to the configured provider abstraction.
 */
export function createExecuteCodeHandler(providerResolver = getExecutionProvider) {
  return async function executeCode(req, res) {
    const { language, code, stdin = "" } = req.body || {};

    if (!language || typeof language !== "string") {
      return res.status(400).json({
        success: false,
        code: EXECUTION_ERROR_CODES.INVALID_INPUT,
        error: "Language is required",
      });
    }

    if (typeof code !== "string" || code.trim().length === 0) {
      return res.status(400).json({
        success: false,
        code: EXECUTION_ERROR_CODES.INVALID_INPUT,
        error: "Code is required",
      });
    }

    if (stdin !== undefined && stdin !== null && typeof stdin !== "string") {
      return res.status(400).json({
        success: false,
        code: EXECUTION_ERROR_CODES.INVALID_INPUT,
        error: "Invalid stdin: expected a string",
      });
    }

    try {
      const provider = providerResolver();
      const result = await provider.runSync({
        language,
        code,
        stdin: stdin ?? "",
      });

      if (!result.success) {
        return res.status(200).json({
          success: false,
          output: result.output || "",
          error: result.error || result.output || "Execution failed",
          meta: {
            provider: provider.name,
            language: result.language,
            verdict: result.verdict,
            exitCode: result.exitCode,
            signal: result.signal,
            truncated: result.truncated,
            timeMs: result.timeMs,
            memoryKb: result.memoryKb,
          },
        });
      }

      return res.status(200).json({
        success: true,
        output: result.output || "No output",
        meta: {
          provider: provider.name,
          language: result.language,
          verdict: result.verdict,
          exitCode: result.exitCode,
          truncated: result.truncated,
          timeMs: result.timeMs,
          memoryKb: result.memoryKb,
        },
      });
    } catch (error) {
      if (error instanceof ExecutionProviderError) {
        if (error.retryAfterSeconds) {
          res.setHeader("Retry-After", String(error.retryAfterSeconds));
        }
        return res.status(error.httpStatus).json({
          success: false,
          code: error.code,
          error: error.message,
        });
      }

      console.error("Unexpected error in executeCode:", error?.message || error);
      return res.status(500).json({
        success: false,
        code: EXECUTION_ERROR_CODES.PROVIDER_UNAVAILABLE,
        error: "Failed to execute code",
      });
    }
  };
}

/**
 * Factory for querying execution provider quota and account limits (`GET /api/code/usage`).
 */
export function createGetExecutionUsageHandler(providerResolver = getExecutionProvider) {
  return async function getExecutionUsage(req, res) {
    try {
      const provider = providerResolver();
      const usage = await provider.getUsage();
      return res.status(200).json({ success: true, usage });
    } catch (error) {
      if (error instanceof ExecutionProviderError) {
        if (error.retryAfterSeconds) {
          res.setHeader("Retry-After", String(error.retryAfterSeconds));
        }
        return res.status(error.httpStatus).json({
          success: false,
          code: error.code,
          error: error.message,
        });
      }

      console.error("Unexpected error in getExecutionUsage:", error?.message || error);
      return res.status(500).json({
        success: false,
        code: EXECUTION_ERROR_CODES.PROVIDER_UNAVAILABLE,
        error: "Failed to fetch execution usage",
      });
    }
  };
}

export const executeCode = createExecuteCodeHandler();
export const getExecutionUsage = createGetExecutionUsageHandler();
