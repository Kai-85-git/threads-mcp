import { describe, expect, it, vi } from "vitest";

import { ThreadsClient } from "../src/threads/client.js";
import type { ThreadsConfig } from "../src/threads/types.js";
import { ThreadsApiError } from "../src/threads/types.js";

function makeConfig(overrides: Partial<ThreadsConfig> = {}): ThreadsConfig {
  return {
    accessToken: "token",
    apiBaseUrl: "https://graph.threads.net/v1.0",
    userId: "me",
    maxRetries: 2,
    retryBaseDelayMs: 1,
    timeoutMs: 5_000,
    publishStatusTimeoutMs: 1_000,
    publishStatusPollIntervalMs: 1,
    ...overrides
  };
}

describe("ThreadsClient", () => {
  it("injects authorization and access token", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: "me" }), {
        status: 200,
        headers: { "content-type": "application/json" }
      })
    );
    const client = new ThreadsClient(makeConfig(), fetchMock as typeof fetch);

    await client.getMe(["id"]);

    const [url, init] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect(url.toString()).toContain("access_token=token");
    expect(init.headers).toMatchObject({
      Authorization: "Bearer token"
    });
  });

  it("supports delete requests", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ success: true, deleted_id: "1" }), {
        status: 200,
        headers: { "content-type": "application/json" }
      })
    );
    const client = new ThreadsClient(makeConfig(), fetchMock as typeof fetch);

    const result = await client.deleteThread("1");

    const [, init] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect(init.method).toBe("DELETE");
    expect(result.success).toBe(true);
  });

  it("can call token endpoints without bearer auth", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ access_token: "app-token", token_type: "bearer" }), {
        status: 200,
        headers: { "content-type": "application/json" }
      })
    );
    const client = new ThreadsClient(makeConfig(), fetchMock as typeof fetch);

    await client.getAppAccessToken("app-id", "app-secret");

    const [url, init] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect(url.toString()).toContain("grant_type=client_credentials");
    expect(init.headers).not.toHaveProperty("Authorization");
  });

  it("retries transient failures", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: "temporary", code: 1, fbtrace_id: "T1" } }), {
          status: 500,
          headers: { "content-type": "application/json" }
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: "me" }), {
          status: 200,
          headers: { "content-type": "application/json" }
        })
      );

    const client = new ThreadsClient(makeConfig(), fetchMock as typeof fetch);
    const result = await client.getMe(["id"]);

    expect(result.id).toBe("me");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("serializes insight metrics as a comma-separated list", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: [] })));
    const client = new ThreadsClient(makeConfig(), fetchMock as typeof fetch);
    await client.getThreadInsights("post-1", ["views", "likes"]);
    expect(new URL(fetchMock.mock.calls[0][0]).searchParams.get("metric")).toBe("views,likes");
  });

  it("normalizes meta errors", async () => {
    const fetchMock = vi.fn().mockImplementation(async () =>
      new Response(
        JSON.stringify({
          error: {
            message: "Permissions error",
            type: "OAuthException",
            code: 10,
            fbtrace_id: "TRACE123"
          }
        }),
        {
          status: 403,
          headers: { "content-type": "application/json" }
        }
      )
    );

    const client = new ThreadsClient(makeConfig({ maxRetries: 0 }), fetchMock as typeof fetch);

    await expect(client.getPublishingLimit()).rejects.toBeInstanceOf(ThreadsApiError);

    try {
      await client.getPublishingLimit();
    } catch (error) {
      const apiError = error as ThreadsApiError;
      expect(apiError.code).toBe(10);
      expect(apiError.traceId).toBe("TRACE123");
      expect(apiError.isPermissionError).toBe(true);
    }
  });

  it("supports pagination helpers", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: [{ id: "1" }],
            paging: { cursors: { after: "cursor-1" } }
          }),
          {
            status: 200,
            headers: { "content-type": "application/json" }
          }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: [{ id: "2" }],
            paging: {}
          }),
          {
            status: 200,
            headers: { "content-type": "application/json" }
          }
        )
      );

    const client = new ThreadsClient(makeConfig(), fetchMock as typeof fetch);
    const ids: string[] = [];

    for await (const item of client.paginate<{ id: string }>("/me/threads", {}, { pageSize: 1, limit: 2 })) {
      ids.push(item.id);
    }

    expect(ids).toEqual(["1", "2"]);
  });
});
