import fs from "node:fs";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { runDue } from "../src/drafts/run-due.js";
import {
  readSchedulerStatus, recordSchedulerRun, schedulerStatusFile, summarizeScheduler
} from "../src/drafts/scheduler-status.js";
import { DraftStore } from "../src/drafts/store.js";
import { loadSchedulerConfig } from "../src/threads/config.js";
import { describeFailure } from "../src/threads/failures.js";
import { registerDraftTools } from "../src/tools/drafts.js";

const PROVIDER_TEXT = "PROVIDER-WORDING Error validating access token: Session has expired";
const HOUR = 60 * 60_000;

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function makeStore(): Promise<DraftStore> {
  const directory = await mkdtemp(join(tmpdir(), "threads-scheduler-"));
  cleanups.push(() => rm(directory, { recursive: true, force: true }));
  return new DraftStore(directory);
}

// A stand-in for the Threads API. Nothing in these tests reaches the real service.
async function startApi() {
  const state = { rejectToken: false, creates: 0, publishes: 0, requests: 0 };
  const server: Server = createServer((request, response) => {
    state.requests += 1;
    const path = new URL(request.url!, "http://localhost").pathname;
    response.setHeader("content-type", "application/json");
    if (state.rejectToken) {
      response.statusCode = 401;
      response.end(JSON.stringify({ error: { message: PROVIDER_TEXT, type: "OAuthException", code: 190, fbtrace_id: "TRACE-PROVIDER-WORDING" } }));
    } else if (request.method === "POST" && path.endsWith("/threads_publish")) {
      state.publishes += 1;
      response.end(JSON.stringify({ id: "900" + state.publishes }));
    } else if (request.method === "POST") {
      state.creates += 1;
      response.end(JSON.stringify({ id: "123456" }));
    } else if (path.endsWith("/123456")) {
      response.end(JSON.stringify({ id: "123456", status: "FINISHED" }));
    } else {
      response.end(JSON.stringify({ id: "100001" }));
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const port = (server.address() as { port: number }).port;
  return { state, baseUrl: `http://127.0.0.1:${port}/v1.0` };
}

function makeEnv(store: DraftStore, overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    THREADS_DATA_DIR: store.directory,
    THREADS_ACCESS_TOKEN: "mock-token",
    THREADS_MAX_RETRIES: "0",
    ...overrides
  };
}

async function addReservation(store: DraftStore, requestId: string, lateByMs: number) {
  const draft = await store.save(requestId, { kind: "text", text: `fixture ${requestId}` });
  return store.change(draft.id, 1, ["draft"], (entry) => {
    entry.accountId = "100001";
    entry.scheduledAt = new Date(Date.now() - lateByMs).toISOString();
    entry.status = "scheduled";
  });
}

// envFile: null keeps every run away from the .env in the working directory.
const run = (env: NodeJS.ProcessEnv, now?: () => Date) => runDue({ env, envFile: null, now });

describe("recording scheduler runs", () => {
  it("records the failure, keeps the reservation, and counts repeats when no token is set", async () => {
    const store = await makeStore();
    const job = await addReservation(store, "no-token", 60_000);
    const env = makeEnv(store, { THREADS_ACCESS_TOKEN: "" });
    const firstRun = new Date();
    const secondRun = new Date(firstRun.getTime() + 60_000);

    const first = await run(env, () => firstRun);
    expect(first.outcome).toBe("failed");
    let status = await readSchedulerStatus(store.directory);
    expect(status).toMatchObject({
      ok: false,
      consecutiveFailures: 1,
      lastRunAt: firstRun.toISOString(),
      failingSince: firstRun.toISOString()
    });
    expect(status).not.toHaveProperty("lastSuccessAt");
    expect(status?.error).toContain("THREADS_ACCESS_TOKEN");
    expect((await store.get(job.id)).status).toBe("scheduled");

    await run(env, () => secondRun);
    status = await readSchedulerStatus(store.directory);
    expect(status).toMatchObject({
      ok: false,
      consecutiveFailures: 2,
      lastRunAt: secondRun.toISOString(),
      failingSince: firstRun.toISOString()
    });
    expect((await store.get(job.id)).status).toBe("scheduled");
  });

  it("keeps the provider's wording out of the record, then publishes and clears the warning after recovery", async () => {
    const store = await makeStore();
    const api = await startApi();
    const job = await addReservation(store, "rejected", 60_000);
    const env = makeEnv(store, { THREADS_API_BASE_URL: api.baseUrl });

    api.state.rejectToken = true;
    const failed = await run(env);
    expect(failed.outcome).toBe("failed");
    const failing = await readSchedulerStatus(store.directory);
    expect(failing?.ok).toBe(false);
    expect(failing?.error).toContain("HTTP 401、code 190");
    const stored = await readFile(schedulerStatusFile(store.directory), "utf8");
    for (const text of [stored, JSON.stringify(failed)]) {
      expect(text).not.toContain("PROVIDER-WORDING");
      expect(text).not.toContain("Session has expired");
      expect(text).not.toContain("mock-token");
    }
    expect((await store.get(job.id)).status).toBe("scheduled");
    expect(summarizeScheduler(failing, 1)?.warning).toContain("1 回続けて失敗しています");

    api.state.rejectToken = false;
    const recovered = await run(env);
    expect(recovered.outcome).toBe("completed");
    expect(await store.get(job.id)).toMatchObject({ status: "published", threadId: "9001" });
    const healthy = await readSchedulerStatus(store.directory);
    expect(healthy).toMatchObject({ ok: true, consecutiveFailures: 0 });
    expect(healthy?.lastSuccessAt).toBe(healthy?.lastRunAt);
    expect(healthy).not.toHaveProperty("failingSince");
    expect(healthy).not.toHaveProperty("error");
    expect(summarizeScheduler(healthy, 0)).not.toHaveProperty("warning");
  });

  it("records a settings problem by item name", async () => {
    const store = await makeStore();
    const result = await run(makeEnv(store, { THREADS_TIMEOUT_MS: "PRIVATE-VALUE" }));

    expect(result.outcome).toBe("failed");
    const status = await readSchedulerStatus(store.directory);
    expect(status?.ok).toBe(false);
    expect(status?.error).toContain("設定の読み込みに失敗しました");
    expect(status?.error).toContain("THREADS_TIMEOUT_MS");
    expect(status?.error).not.toContain("PRIVATE-VALUE");
  });

  it("does not record a run that another run's lock kept from starting", async () => {
    const store = await makeStore();
    await addReservation(store, "locked", 60_000);
    const env = makeEnv(store, { THREADS_ACCESS_TOKEN: "" });

    const release = await store.acquirePublisher();
    try {
      expect((await run(env)).outcome).toBe("skipped");
      expect(await readSchedulerStatus(store.directory)).toBeNull();

      const before = await recordSchedulerRun(store.directory, { ok: true }, new Date("2026-12-01T00:00:00.000Z"));
      expect((await run(env)).outcome).toBe("skipped");
      expect(await readSchedulerStatus(store.directory)).toEqual(before);
    } finally {
      await release();
    }
  });

  it("writes the record through a temporary file that only the owner can read", async () => {
    const store = await makeStore();
    await recordSchedulerRun(store.directory, { ok: false, error: "理由" });
    await recordSchedulerRun(store.directory, { ok: true });

    expect((await readdir(store.directory)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
    if (process.platform !== "win32") {
      expect(fs.statSync(schedulerStatusFile(store.directory)).mode & 0o777).toBe(0o600);
    }
  });
});

describe("reservations that are too late", () => {
  it("fails a reservation 72 hours late and publishes one that is 1 hour late", async () => {
    const store = await makeStore();
    const api = await startApi();
    const stale = await addReservation(store, "late-72h", 72 * HOUR);
    const recent = await addReservation(store, "late-1h", HOUR);

    const result = await run(makeEnv(store, { THREADS_API_BASE_URL: api.baseUrl }));

    expect(result.outcome).toBe("completed");
    const failed = await store.get(stale.id);
    expect(failed.status).toBe("failed");
    expect(failed.error).toContain("24時間以上過ぎていた");
    expect(failed.error).toContain("update_draft");
    expect((await store.get(recent.id)).status).toBe("published");
    expect(api.state.publishes).toBe(1);

    // The reason tells the user how to recover, and that path works.
    const restored = await store.update(failed.id, failed.revision, failed.content);
    expect(restored.status).toBe("draft");
    expect(restored.error).toBeUndefined();
  });

  it("applies the limit without contacting Threads, even when the token is missing", async () => {
    const store = await makeStore();
    const api = await startApi();
    const stale = await addReservation(store, "late-no-token", 72 * HOUR);

    const result = await run(makeEnv(store, { THREADS_API_BASE_URL: api.baseUrl, THREADS_ACCESS_TOKEN: "" }));

    expect(result.outcome).toBe("completed");
    expect((await store.get(stale.id)).status).toBe("failed");
    expect(api.state.requests).toBe(0);
  });

  it("publishes a reservation 72 hours late when the limit is 0", async () => {
    const store = await makeStore();
    const api = await startApi();
    const stale = await addReservation(store, "late-unlimited", 72 * HOUR);

    await run(makeEnv(store, { THREADS_API_BASE_URL: api.baseUrl, THREADS_SCHEDULE_MAX_DELAY_MINUTES: "0" }));

    expect((await store.get(stale.id)).status).toBe("published");
  });

  it("reads the limit from the environment, treating an empty value as the default", () => {
    expect(loadSchedulerConfig({}).maxDelayMinutes).toBe(1440);
    expect(loadSchedulerConfig({ THREADS_SCHEDULE_MAX_DELAY_MINUTES: "" }).maxDelayMinutes).toBe(1440);
    expect(loadSchedulerConfig({ THREADS_SCHEDULE_MAX_DELAY_MINUTES: "0" }).maxDelayMinutes).toBe(0);
    expect(loadSchedulerConfig({ THREADS_SCHEDULE_MAX_DELAY_MINUTES: "90" }).maxDelayMinutes).toBe(90);

    let caught: unknown;
    try { loadSchedulerConfig({ THREADS_SCHEDULE_MAX_DELAY_MINUTES: "tomorrow" }); } catch (error) { caught = error; }
    expect(describeFailure(caught)).toBe("値の形式が正しくありません（項目: THREADS_SCHEDULE_MAX_DELAY_MINUTES）。");
  });
});

describe("what the user is told", () => {
  const now = Date.parse("2026-12-01T12:00:00.000Z");
  const okAt = (minutesAgo: number) => ({
    lastRunAt: new Date(now - minutesAgo * 60_000).toISOString(),
    ok: true,
    lastSuccessAt: new Date(now - minutesAgo * 60_000).toISOString(),
    consecutiveFailures: 0
  });

  it("says nothing when there is no reservation and no recorded run", () => {
    expect(summarizeScheduler(null, 0)).toBeUndefined();
  });

  it("warns when reservations exist but no run was ever recorded", () => {
    const windows = summarizeScheduler(null, 2, { now, platform: "win32" });
    expect(windows?.scheduledCount).toBe(2);
    expect(windows?.warning).toContain("実行した記録がありません");
    expect(windows?.warning).toContain("Enable-ScheduledTask -TaskName 'IRIS Threads MCP Scheduler'");

    const other = summarizeScheduler(null, 2, { now, platform: "linux" });
    expect(other?.warning).toContain("node dist/src/index.js --run-due");
    expect(other?.warning).not.toContain("Enable-ScheduledTask");
  });

  it("warns when the last recorded run is 10 minutes old or more, but not before", () => {
    expect(summarizeScheduler(okAt(11), 1, { now, platform: "win32" })?.warning).toContain("10分以上、予約投稿が実行されていません");
    expect(summarizeScheduler(okAt(10), 1, { now, platform: "darwin" })?.warning).toContain("--run-due");
    expect(summarizeScheduler(okAt(9), 1, { now })).not.toHaveProperty("warning");
    expect(summarizeScheduler(okAt(600), 0, { now })).not.toHaveProperty("warning");
  });

  it("explains a failing scheduler: since when, how often, why, and the consequence", () => {
    const summary = summarizeScheduler({
      lastRunAt: new Date(now - 60_000).toISOString(),
      ok: false,
      failingSince: "2026-12-01T09:00:00.000Z",
      consecutiveFailures: 180,
      error: "Threads APIに認証を拒否されました（HTTP 401、code 190）。"
    }, 1, { now });

    expect(summary?.warning).toContain("2026-12-01T09:00:00.000Z から 180 回続けて失敗しています");
    expect(summary?.warning).toContain("原因: Threads APIに認証を拒否されました（HTTP 401、code 190）。");
    expect(summary?.warning).toContain("解消するまで、予約した投稿は公開されません");
    expect(summary).toMatchObject({ ok: false, consecutiveFailures: 180, scheduledCount: 1 });
  });

  it("shows a failing record without a warning while nothing is reserved", () => {
    const failing = {
      lastRunAt: new Date(now - 30 * 24 * HOUR).toISOString(),
      ok: false,
      failingSince: "2026-11-01T09:00:00.000Z",
      consecutiveFailures: 3,
      error: "Threads APIに認証を拒否されました（HTTP 401、code 190）。"
    };

    const idle = summarizeScheduler(failing, 0, { now, platform: "win32" });
    expect(idle).not.toHaveProperty("warning");
    expect(idle).toMatchObject({ ok: false, consecutiveFailures: 3, scheduledCount: 0, error: failing.error });

    // The warning comes back as soon as something is reserved.
    const waiting = summarizeScheduler(failing, 1, { now, platform: "win32" });
    expect(waiting?.warning).toContain("3 回続けて失敗しています");
    expect(waiting?.warning).toContain("10分以上、予約投稿が実行されていません");
  });
});

describe("scheduler information in tool results", () => {
  function registerWith(store: DraftStore) {
    const registerTool = vi.fn();
    const client = {
      getMe: vi.fn().mockResolvedValue({ id: "100001" }),
      getPublishingLimit: vi.fn().mockResolvedValue({})
    };
    registerDraftTools({ registerTool } as unknown as McpServer, store, client as never, true);
    return new Map(registerTool.mock.calls.map((call) => [call[0], call[2]]));
  }

  it("adds scheduler to schedule_draft and list_drafts only when there is something to say", async () => {
    const store = await makeStore();
    const tools = registerWith(store);

    const empty = await tools.get("list_drafts")({});
    expect(empty.structuredContent).not.toHaveProperty("scheduler");

    const draft = await store.save("tool-1", { kind: "text", text: "予約のテスト" });
    const scheduled = await tools.get("schedule_draft")({
      draftId: draft.id,
      revision: draft.revision,
      scheduledAt: new Date(Date.now() + 24 * HOUR).toISOString()
    });
    expect(scheduled.isError).toBeUndefined();
    expect(scheduled.structuredContent.draft.status).toBe("scheduled");
    expect(scheduled.structuredContent.scheduler.warning).toContain("実行した記録がありません");

    await recordSchedulerRun(store.directory, { ok: false, error: "Threads APIに認証を拒否されました（HTTP 401、code 190）。" });
    const failing = await tools.get("list_drafts")({ status: "draft" });
    expect(failing.structuredContent.drafts).toEqual([]);
    expect(failing.structuredContent.scheduler).toMatchObject({ ok: false, consecutiveFailures: 1, scheduledCount: 1 });
    expect(failing.structuredContent.scheduler.warning).toContain("1 回続けて失敗しています");

    await recordSchedulerRun(store.directory, { ok: true });
    const healthy = await tools.get("list_drafts")({});
    expect(healthy.structuredContent.scheduler).toMatchObject({ ok: true, scheduledCount: 1 });
    expect(healthy.structuredContent.scheduler).not.toHaveProperty("warning");
  });

  it("does not warn in list_drafts about a failing run when no draft is scheduled", async () => {
    const store = await makeStore();
    const tools = registerWith(store);
    await store.save("tool-idle", { kind: "text", text: "下書きのまま" });
    await recordSchedulerRun(store.directory, { ok: false, error: "THREADS_ACCESS_TOKEN が設定されていません。" });

    const result = await tools.get("list_drafts")({});

    expect(result.structuredContent.drafts).toHaveLength(1);
    expect(result.structuredContent.scheduler).toMatchObject({ ok: false, consecutiveFailures: 1, scheduledCount: 0 });
    expect(result.structuredContent.scheduler).not.toHaveProperty("warning");
  });

  it("still returns the drafts when the scheduler record cannot be read", async () => {
    const store = await makeStore();
    const tools = registerWith(store);
    await store.save("tool-2", { kind: "text", text: "下書き" });
    await writeFile(schedulerStatusFile(store.directory), "{ this is not JSON");

    const result = await tools.get("list_drafts")({});

    expect(result.isError).toBeUndefined();
    expect(result.structuredContent.drafts).toHaveLength(1);
    expect(result.structuredContent).not.toHaveProperty("scheduler");
  });
});
