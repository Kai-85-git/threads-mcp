import { z } from "zod";

import type { ThreadsConfig } from "./types.js";

const envSchema = z.object({
  THREADS_ACCESS_TOKEN: z.string().min(1, "THREADS_ACCESS_TOKEN is required"),
  THREADS_APP_ID: z.string().optional(),
  THREADS_APP_SECRET: z.string().optional(),
  THREADS_API_BASE_URL: z.string().url().default("https://graph.threads.net/v1.0"),
  THREADS_USER_ID: z.string().default("me"),
  THREADS_MAX_RETRIES: z.coerce.number().int().min(0).default(3),
  THREADS_RETRY_BASE_DELAY_MS: z.coerce.number().int().min(100).default(500),
  THREADS_TIMEOUT_MS: z.coerce.number().int().min(1000).default(30_000),
  THREADS_PUBLISH_STATUS_TIMEOUT_MS: z.coerce.number().int().min(1000).default(120_000),
  THREADS_PUBLISH_STATUS_POLL_INTERVAL_MS: z.coerce.number().int().min(250).default(2_000)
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

export function previewToken(token: string): string {
  if (token.length <= 8) {
    return `${token.slice(0, 2)}***`;
  }

  return `${token.slice(0, 4)}...${token.slice(-4)}`;
}
