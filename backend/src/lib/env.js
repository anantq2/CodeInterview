import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// dotenv v17 — load .env file (won't override existing env vars from platform like Render/Railway)
dotenv.config({ path: path.resolve(__dirname, "../../.env"), quiet: true });

const parsePositiveInt = (value, fallback) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

export const ENV = {
  PORT: process.env.PORT,
  DB_URL: process.env.DB_URL,
  NODE_ENV: process.env.NODE_ENV,
  CLIENT_URL: process.env.CLIENT_URL,
  CLIENT_URLS: process.env.CLIENT_URLS,
  ALLOW_VERCEL_PREVIEWS: process.env.ALLOW_VERCEL_PREVIEWS,
  INNGEST_EVENT_KEY: process.env.INNGEST_EVENT_KEY,
  INNGEST_SIGNING_KEY: process.env.INNGEST_SIGNING_KEY,
  STREAM_API_KEY: process.env.STREAM_API_KEY,
  STREAM_API_SECRET: process.env.STREAM_API_SECRET,

  // Code execution provider configuration
  EXECUTION_PROVIDER: (process.env.EXECUTION_PROVIDER || "onlinecompiler").trim().toLowerCase(),
  ONLINECOMPILER_API_KEY: process.env.ONLINECOMPILER_API_KEY || "",
  ONLINECOMPILER_BASE_URL: process.env.ONLINECOMPILER_BASE_URL || "https://api.onlinecompiler.io",
  EXECUTION_TIMEOUT_MS: parsePositiveInt(process.env.EXECUTION_TIMEOUT_MS, 20000),
  EXECUTION_TESTS_TIMEOUT_MS: parsePositiveInt(process.env.EXECUTION_TESTS_TIMEOUT_MS, 45000),
  EXECUTION_SANDBOX_TIME_LIMIT_SEC: parsePositiveInt(
    process.env.EXECUTION_SANDBOX_TIME_LIMIT_SEC,
    10
  ),
  EXECUTION_RATE_LIMIT_WINDOW_MS: parsePositiveInt(
    process.env.EXECUTION_RATE_LIMIT_WINDOW_MS,
    60000
  ),
  EXECUTION_RATE_LIMIT_MAX: parsePositiveInt(process.env.EXECUTION_RATE_LIMIT_MAX, 20),
  EXECUTION_MAX_CONCURRENT_PER_USER: parsePositiveInt(
    process.env.EXECUTION_MAX_CONCURRENT_PER_USER,
    2
  ),
  EXECUTION_GLOBAL_REQUESTS_PER_MINUTE: parsePositiveInt(
    process.env.EXECUTION_GLOBAL_REQUESTS_PER_MINUTE,
    45
  ),
  EXECUTION_MAX_CONCURRENT_GLOBAL: parsePositiveInt(
    process.env.EXECUTION_MAX_CONCURRENT_GLOBAL,
    3
  ),
  EXECUTION_USAGE_ADMIN_IDS: (process.env.EXECUTION_USAGE_ADMIN_IDS || "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean),

  // Deprecated JDoodle credentials (retained temporarily for rollback only)
  JDOODLE_CLIENT_ID: process.env.JDOODLE_CLIENT_ID,
  JDOODLE_CLIENT_SECRET: process.env.JDOODLE_CLIENT_SECRET,
};
