import express from "express";
import { protectRoute } from "../middleware/protectRoute.js";
import { createExecutionLimiter } from "../middleware/executionLimiter.js";
import { executeCode, getExecutionUsage } from "../controllers/codeExecutionController.js";
import { ENV } from "../lib/env.js";
import { EXECUTION_LIMITS } from "../lib/execution/ExecutionProvider.js";

// A UTF-8 byte can occupy six bytes in escaped JSON (e.g. "\u0001").
const executeJson = express.json({
  limit: 6 * (EXECUTION_LIMITS.MAX_CODE_BYTES + EXECUTION_LIMITS.MAX_STDIN_BYTES) + 1024,
});

export function createCodeExecutionRouter({
  authenticate = protectRoute,
  execute = executeCode,
  usage = getExecutionUsage,
  usageAdminIds = ENV.EXECUTION_USAGE_ADMIN_IDS,
  limitExecute = createExecutionLimiter(),
  limitUsage = createExecutionLimiter({
    windowMs: 60_000,
    maxRequests: 3,
    maxConcurrent: 1,
    globalRequestsPerMinute: 6,
    maxGlobalConcurrent: 1,
  }),
} = {}) {
  const router = express.Router();
  const allowedUsageIds = new Set(usageAdminIds);

  router.post("/execute", authenticate, executeJson, limitExecute(execute), (error, _req, res, next) => {
    if (error.type === "entity.too.large") {
      return res.status(413).json({
        success: false,
        code: "INVALID_INPUT",
        error: "Execution request body is too large",
      });
    }
    if (error.type === "entity.parse.failed") {
      return res.status(400).json({
        success: false,
        code: "INVALID_INPUT",
        error: "Malformed execution request JSON",
      });
    }
    return next(error);
  });

  router.get("/usage", (req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    const userId = req.auth?.()?.userId;
    if (!userId) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }
    if (!allowedUsageIds.has(userId)) {
      return res.status(403).json({ success: false, error: "Forbidden" });
    }
    return next();
  }, limitUsage(usage));

  return router;
}

export default createCodeExecutionRouter();
