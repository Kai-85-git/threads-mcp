import { z } from "zod";

import type { ThreadsConfig } from "./types.js";

// An empty value means "use the default", as in a line of .env left as `NAME=`.
// Without this, Number("") is 0: retries would be turned off and the other numbers rejected.
const blankAsUnset = (value: unknown) => (typeof value === "string" && value.trim() === "" ? undefined : value);

const envSchema = z.object({
  THREADS_ACCESS_TOKEN: z.string().default(""),
  THREADS_APP_ID: z.string().optional(),
  THREADS_APP_SECRET: z.string().optional(),
  THREADS_API_BASE_URL: z.preprocess(blankAsUnset, z.string().url().default("https://graph.threads.net/v1.0")),
  THREADS_USER_ID: z.preprocess(blankAsUnset, z.string().default("me")),
  THREADS_MAX_RETRIES: z.preprocess(blankAsUnset, z.coerce.number().int().min(0).default(3)),
  THREADS_RETRY_BASE_DELAY_MS: z.preprocess(blankAsUnset, z.coerce.number().int().min(100).default(500)),
  THREADS_TIMEOUT_MS: z.preprocess(blankAsUnset, z.coerce.number().int().min(1000).default(30_000)),
  THREADS_PUBLISH_STATUS_TIMEOUT_MS: z.preprocess(blankAsUnset, z.coerce.number().int().min(1000).default(120_000)),
  THREADS_PUBLISH_STATUS_POLL_INTERVAL_MS: z.preprocess(blankAsUnset, z.coerce.number().int().min(250).default(2_000))
});

export function loadThreadsConfig(env: NodeJS.ProcessEnv = process.env): ThreadsConfig {
  const parsed = envSchema.parse(env);

  return {
    accessToken: parsed.THREADS_ACCESS_TOKEN,
    appId: parsed.THREADS_APP_ID,
    appSecret: parsed.THREADS_APP_SECRET,
    apiBaseUrl: parsed.THREADS_API_BASE_URL.replace(/\/+$/, ""),
    userId: parsed.THREADS_USER_ID,
    maxRetries: parsed.THREADS_MAX_RETRIES,
    retryBaseDelayMs: parsed.THREADS_RETRY_BASE_DELAY_MS,
    timeoutMs: parsed.THREADS_TIMEOUT_MS,
    publishStatusTimeoutMs: parsed.THREADS_PUBLISH_STATUS_TIMEOUT_MS,
    publishStatusPollIntervalMs: parsed.THREADS_PUBLISH_STATUS_POLL_INTERVAL_MS
  };
}

// Left empty, this would become 0 and silently remove the limit.
const schedulerEnvSchema = z.object({
  THREADS_SCHEDULE_MAX_DELAY_MINUTES: z.preprocess(blankAsUnset, z.coerce.number().int().min(0).default(1440))
});

/** Settings used only by the scheduled run (`--run-due`). */
export function loadSchedulerConfig(env: NodeJS.ProcessEnv = process.env): { maxDelayMinutes: number } {
  const parsed = schedulerEnvSchema.parse(env);
  // 0 turns the limit off.
  return { maxDelayMinutes: parsed.THREADS_SCHEDULE_MAX_DELAY_MINUTES };
}

export function previewToken(token: string): string {
  return token ? "[REDACTED]" : "[NOT SET]";
}
