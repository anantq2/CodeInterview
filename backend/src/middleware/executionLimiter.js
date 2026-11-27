import { ENV } from "../lib/env.js";

const GLOBAL_WINDOW_MS = 60_000;

export function createExecutionLimiter({
  windowMs = ENV.EXECUTION_RATE_LIMIT_WINDOW_MS,
  maxRequests = ENV.EXECUTION_RATE_LIMIT_MAX,
  maxConcurrent = ENV.EXECUTION_MAX_CONCURRENT_PER_USER,
  globalRequestsPerMinute = ENV.EXECUTION_GLOBAL_REQUESTS_PER_MINUTE,
  maxGlobalConcurrent = ENV.EXECUTION_MAX_CONCURRENT_GLOBAL,
} = {}) {
  const requestLog = new Map();
  const inFlight = new Map();
  let globalRequests = [];
  let globalInFlight = 0;
  let nextPruneAt = 0;

  const reject = (res, code, error, retryAfterSeconds) => {
    res.setHeader("Retry-After", String(retryAfterSeconds));
    return res.status(429).json({ success: false, code, error });
  };

  const retryAfter = (oldest, window, now) =>
    Math.max(1, Math.ceil((oldest + window - now) / 1000));

  // Share the counters across all users of this limiter in this Node process.
  return (handler) => async (req, res) => {
    const userKey = req.auth?.()?.userId || req.user?.clerkId || req.user?._id?.toString();
    if (!userKey) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const now = Date.now();
    const cutoff = now - windowMs;
    if (now >= nextPruneAt) {
      for (const [key, timestamps] of requestLog) {
        if (timestamps.at(-1) <= cutoff) requestLog.delete(key);
      }
      nextPruneAt = now + windowMs;
    }

    const recent = (requestLog.get(userKey) || []).filter((ts) => ts > cutoff);
    if (recent.length >= maxRequests) {
      return reject(res, "RATE_LIMITED", "Too many requests. Please try again shortly.",
        retryAfter(recent[0], windowMs, now));
    }

    globalRequests = globalRequests.filter((ts) => ts > now - GLOBAL_WINDOW_MS);
    if (globalRequests.length >= globalRequestsPerMinute) {
      return reject(res, "RATE_LIMITED", "Code execution service is busy. Please try again shortly.",
        retryAfter(globalRequests[0], GLOBAL_WINDOW_MS, now));
    }

    const activeCount = inFlight.get(userKey) || 0;
    if (activeCount >= maxConcurrent || globalInFlight >= maxGlobalConcurrent) {
      return reject(res, "CONCURRENCY_LIMIT", "Too many concurrent requests. Please try again shortly.", 2);
    }

    if (res.destroyed) return;
    recent.push(now);
    requestLog.set(userKey, recent);
    globalRequests.push(now);
    inFlight.set(userKey, activeCount + 1);
    globalInFlight += 1;
    try {
      return await handler(req, res);
    } finally {
      // The provider call can outlive the client connection.
      const remaining = inFlight.get(userKey) - 1;
      if (remaining === 0) inFlight.delete(userKey);
      else inFlight.set(userKey, remaining);
      globalInFlight -= 1;
    }
  };
}
