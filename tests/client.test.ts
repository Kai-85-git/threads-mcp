import { describe, expect, it, vi } from "vitest";

import { ThreadsClient, extractPaging } from "../src/threads/client.js";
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
  it("uses bearer authentication without putting a token in the URL", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: "me" }), {
        status: 200,
        headers: { "content-type": "application/json" }
      })
    );
    const client = new ThreadsClient(makeConfig(), fetchMock as typeof fetch);

    await client.getMe(["id"]);

    const [url, init] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect(url.searchParams.has("access_token")).toBe(false);
    expect(init.headers).toMatchObject({
      Authorization: "Bearer token"
    });
  });

  it("reads a numeric post ID without losing precision", async () => {
    const id = "18397562482057936123";
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ id })));
    const client = new ThreadsClient(makeConfig(), fetchMock as typeof fetch);

    await expect(client.getThread(id, ["id"])).resolves.toEqual({ id });
    expect(new URL(fetchMock.mock.calls[0][0]).pathname).toBe(`/v1.0/${id}`);
  });

  it.each([
    "refresh_access_token",
    "refresh_access_token?grant_type=th_refresh_token",
    "../refresh_access_token?grant_type=th_refresh_token",
    "123/../refresh_access_token",
    "123%2f..%2frefresh_access_token",
    "123\n"
  ])("rejects a nonnumeric ID before calling the API (%j)", async (id) => {
    const fetchMock = vi.fn();
    const client = new ThreadsClient(makeConfig(), fetchMock as typeof fetch);

    await expect(client.getThread(id, [])).rejects.toMatchObject({ status: 400 });
    await expect(client.getThreads({}, id)).rejects.toMatchObject({ status: 400 });
    await expect(client.getThreadInsights(id, ["views"])).rejects.toMatchObject({ status: 400 });
    await expect(client.getLocation(id, [])).rejects.toMatchObject({ status: 400 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("removes credentials and untrusted origins from pagination URLs", () => {
    const paging = extractPaging({
      cursors: { after: "cursor-1" },
      next: "https://name:password@graph.threads.net/v1.0/me/threads?after=cursor-1&access_token=private-token&client_secret=private-secret&code=private-code",
      previous: "https://untrusted.example/?access_token=private-token"
    });
    expect(paging.after).toBe("cursor-1");
    expect(paging.next).toBe("https://graph.threads.net/v1.0/me/threads?after=cursor-1");
    expect(paging.previous).toBeUndefined();
    expect(JSON.stringify(paging)).not.toContain("private-");
    expect(JSON.stringify(paging)).not.toContain("password");
  });

  it("redacts a credential echoed in an API error", async () => {
    const secret = "audit-private-token-value";
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: { message: `Invalid credential ${secret}`, code: 190 } }), { status: 400, headers: { "content-type": "application/json" } }));
    const client = new ThreadsClient(makeConfig({ accessToken: secret }), fetchMock as typeof fetch);
    try { await client.getMe(["id"]); throw new Error("Expected authentication failure"); }
    catch (error) {
      expect(error).toBeInstanceOf(ThreadsApiError);
      expect((error as Error).message).not.toContain(secret);
      expect((error as Error).message).toContain("[REDACTED]");
    }
  });

  it.each(["network", "server"])("never retries a write after a %s failure", async (failure) => {
    const fetchMock = vi.fn().mockImplementation(async () => {
      if (failure === "network") throw new TypeError("connection lost after write");
      return new Response(JSON.stringify({ error: { message: "temporary", code: 1 } }), { status: 500 });
    });
    const client = new ThreadsClient(makeConfig(), fetchMock as typeof fetch);
    await expect(client.createMediaContainer({ mediaType: "TEXT", text: "test", autoPublishText: true })).rejects.toBeInstanceOf(ThreadsApiError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("never retries a delete after a lost response", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError("connection lost"));
    const client = new ThreadsClient(makeConfig(), fetchMock as typeof fetch);
    await expect(client.deleteThread("1")).rejects.toBeInstanceOf(ThreadsApiError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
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
    await client.getThreadInsights("123456", ["views", "likes"]);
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
