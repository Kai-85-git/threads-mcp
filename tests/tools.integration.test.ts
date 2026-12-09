import { describe, expect, it, vi } from "vitest";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { ThreadsApiError } from "../src/threads/types.js";
import { registerDraftTools } from "../src/tools/drafts.js";
import { registerTools } from "../src/tools/index.js";

describe("tool registration", () => {
  const readTools = [
    "get_me", "get_profile", "get_profile_threads", "get_publishing_limit",
    "get_threads", "get_thread", "get_replies", "get_thread_conversation", "get_pending_replies",
    "get_user_insights", "get_thread_insights", "search_threads", "get_mentions",
    "search_locations", "get_location", "get_oembed", "validate_setup"
  ];
  const authTools = [
    "exchange_code_for_token", "get_long_lived_access_token", "refresh_access_token", "get_app_access_token"
  ];
  const writeTools = [
    "create_thread_container", "publish_thread", "create_and_publish_thread", "repost_thread",
    "delete_thread", "manage_reply", "manage_pending_reply"
  ];
  const draftTools = ["save_draft", "get_draft", "list_drafts", "update_draft"];
  const schedulingTools = ["schedule_draft", "cancel_scheduled_draft"];

  it.each([
    { options: {}, enableScheduling: false, extraTools: [] },
    { options: { enableAuthTools: true }, enableScheduling: false, extraTools: authTools },
    { options: { enableWriteTools: true }, enableScheduling: false, extraTools: writeTools },
    { options: {}, enableScheduling: true, extraTools: schedulingTools }
  ])("registers only the expected tools for $options and scheduling=$enableScheduling", ({
    options, enableScheduling, extraTools
  }) => {
    const registerTool = vi.fn();
    const fakeServer = {
      registerTool
    } as unknown as McpServer;

    registerTools(fakeServer, {
      client: {} as never,
      config: {} as never
    }, options);
    registerDraftTools(fakeServer, {} as never, {} as never, enableScheduling);

    const names = registerTool.mock.calls.map((call) => call[0]);
    expect(names.sort()).toEqual([...readTools, ...draftTools, ...extraTools].sort());
  });

  it("supports create then publish", async () => {
    const registerTool = vi.fn();
    const fakeServer = {
      registerTool
    } as unknown as McpServer;
    const client = {
      createMediaContainer: vi.fn().mockResolvedValue({ id: "container-1" }),
      waitForContainerReady: vi.fn().mockResolvedValue({ id: "container-1", status: "FINISHED" }),
      publishThread: vi.fn().mockResolvedValue({ id: "thread-1" })
    };

    registerTools(fakeServer, {
      client: client as never,
      config: {} as never
    }, { enableWriteTools: true });

    const handlers = new Map(registerTool.mock.calls.map((call) => [call[0], call[2]]));
    const createResult = await handlers.get("create_thread_container")({
      content: { kind: "text", text: "hello" }
    });
    const publishResult = await handlers.get("publish_thread")({
      creationId: "container-1"
    });

    expect(createResult.structuredContent.containerId).toBe("container-1");
    expect(publishResult.structuredContent.threadId).toBe("thread-1");
  });

  it("supports create_and_publish_thread", async () => {
    const registerTool = vi.fn();
    const fakeServer = {
      registerTool
    } as unknown as McpServer;
    const client = {
      createMediaContainer: vi.fn().mockResolvedValue({ id: "container-2" }),
      waitForContainerReady: vi.fn().mockResolvedValue({ id: "container-2", status: "FINISHED" }),
      publishThread: vi.fn().mockResolvedValue({ id: "thread-2" })
    };

    registerTools(fakeServer, {
      client: client as never,
      config: {} as never
    }, { enableWriteTools: true });

    const handlers = new Map(registerTool.mock.calls.map((call) => [call[0], call[2]]));
    const result = await handlers.get("create_and_publish_thread")({
      content: { kind: "reply", text: "reply", replyToId: "parent-1" }
    });

    expect(result.structuredContent.containerId).toBe("container-2");
    expect(result.structuredContent.threadId).toBe("thread-2");
  });

  it("supports fetching replies and moderating a reply", async () => {
    const registerTool = vi.fn();
    const fakeServer = {
      registerTool
    } as unknown as McpServer;
    const client = {
      getReplies: vi.fn().mockResolvedValue({
        data: [{ id: "reply-1" }],
        paging: { cursors: { after: "cursor-1" } }
      }),
      manageReply: vi.fn().mockResolvedValue({ success: true })
    };

    registerTools(fakeServer, {
      client: client as never,
      config: {} as never
    }, { enableWriteTools: true });

    const handlers = new Map(registerTool.mock.calls.map((call) => [call[0], call[2]]));
    const replies = await handlers.get("get_replies")({
      threadId: "thread-1"
    });
    const moderation = await handlers.get("manage_reply")({
      replyId: "reply-1",
      action: "hide"
    });

    expect(replies.structuredContent.data).toHaveLength(1);
    expect(moderation.structuredContent.success).toBe(true);
  });

  it("supports user and thread insights", async () => {
    const registerTool = vi.fn();
    const fakeServer = {
      registerTool
    } as unknown as McpServer;
    const client = {
      getUserInsights: vi.fn().mockResolvedValue({
        data: [{ name: "followers_count" }],
        paging: {}
      }),
      getThreadInsights: vi.fn().mockResolvedValue({
        data: [{ name: "views" }],
        paging: {}
      })
    };

    registerTools(fakeServer, {
      client: client as never,
      config: {} as never
    });

    const handlers = new Map(registerTool.mock.calls.map((call) => [call[0], call[2]]));
    const userInsights = await handlers.get("get_user_insights")({
      metrics: ["followers_count"]
    });
    const threadInsights = await handlers.get("get_thread_insights")({
      threadId: "thread-1",
      metrics: ["views"]
    });

    expect(userInsights.structuredContent.data[0].name).toBe("followers_count");
    expect(threadInsights.structuredContent.data[0].name).toBe("views");
  });

  it("surfaces missing scopes in validate_setup", async () => {
    const registerTool = vi.fn();
    const fakeServer = {
      registerTool
    } as unknown as McpServer;
    const client = {
      getMe: vi.fn().mockResolvedValue({ id: "me", username: "tester" }),
      getPublishingLimit: vi.fn().mockRejectedValue(
        new ThreadsApiError({
          message: "missing publish scope",
          status: 403,
          code: 10,
          traceId: "TRACE-PUBLISH"
        })
      ),
      probeReadRepliesScope: vi.fn().mockResolvedValue(undefined),
      searchThreads: vi.fn().mockResolvedValue({ data: [], paging: {} }),
      getProfileThreads: vi.fn().mockResolvedValue({ data: [], paging: {} }),
      searchLocations: vi.fn().mockResolvedValue({ data: [], paging: {} }),
      getUserInsights: vi.fn().mockRejectedValue(
        new ThreadsApiError({
          message: "missing insights scope",
          status: 403,
          code: 10,
          traceId: "TRACE-INSIGHTS"
        })
      )
    };

    registerTools(fakeServer, {
      client: client as never,
      config: {
        accessToken: "token",
        apiBaseUrl: "https://graph.threads.net/v1.0",
        userId: "me",
        maxRetries: 0,
        retryBaseDelayMs: 1,
        timeoutMs: 1_000,
        publishStatusTimeoutMs: 1_000,
        publishStatusPollIntervalMs: 1_000
      } as never
    });

    const handlers = new Map(registerTool.mock.calls.map((call) => [call[0], call[2]]));
    const result = await handlers.get("validate_setup")({});

    expect(result.structuredContent.scopeChecks.threads_basic.status).toBe("available");
    expect(result.structuredContent.scopeChecks.threads_content_publish.status).toBe("missing");
    expect(result.structuredContent.scopeChecks.threads_read_replies.status).toBe("available");
    expect(result.structuredContent.scopeChecks.threads_manage_insights.status).toBe("missing");
    expect(result.structuredContent.scopeChecks.threads_keyword_search.status).toBe("available");
    expect(result.structuredContent.scopeChecks.threads_profile_discovery.status).toBe("available");
    expect(result.structuredContent.scopeChecks.threads_location_tagging.status).toBe("available");
    expect(result.structuredContent.scopeChecks.app_credentials.status).toBe("unverified");
  });
});
