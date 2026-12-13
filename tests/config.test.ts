import { describe, expect, it } from "vitest";
import { ZodError } from "zod";

import { loadThreadsConfig } from "../src/threads/config.js";

describe("loadThreadsConfig", () => {
  it("uses the default for a setting left empty, as in a `NAME=` line of .env", () => {
    const defaults = loadThreadsConfig({});
    const blank = loadThreadsConfig({
      THREADS_API_BASE_URL: "",
      THREADS_USER_ID: "",
      THREADS_MAX_RETRIES: "",
      THREADS_RETRY_BASE_DELAY_MS: "",
      THREADS_TIMEOUT_MS: "  ",
      THREADS_PUBLISH_STATUS_TIMEOUT_MS: "",
      THREADS_PUBLISH_STATUS_POLL_INTERVAL_MS: ""
    });

    expect(blank).toEqual(defaults);
    expect(defaults).toMatchObject({
      apiBaseUrl: "https://graph.threads.net/v1.0",
      userId: "me",
      maxRetries: 3,
      retryBaseDelayMs: 500,
      timeoutMs: 30_000,
      publishStatusTimeoutMs: 120_000,
      publishStatusPollIntervalMs: 2_000
    });
  });

  it("keeps a value that was written, including 0 retries", () => {
    const config = loadThreadsConfig({
      THREADS_MAX_RETRIES: "0",
      THREADS_TIMEOUT_MS: "45000",
      THREADS_USER_ID: "100001"
    });

    expect(config).toMatchObject({ maxRetries: 0, timeoutMs: 45_000, userId: "100001" });
  });

  it("still rejects a value that is not a number or is out of range", () => {
    expect(() => loadThreadsConfig({ THREADS_TIMEOUT_MS: "soon" })).toThrow(ZodError);
    expect(() => loadThreadsConfig({ THREADS_TIMEOUT_MS: "0" })).toThrow(ZodError);
    expect(() => loadThreadsConfig({ THREADS_API_BASE_URL: "not a url" })).toThrow(ZodError);
  });
});
