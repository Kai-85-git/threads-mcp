import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DraftStore } from "../src/drafts/store.js";
import { publishDueDrafts } from "../src/drafts/publisher.js";
import { ThreadsClient } from "../src/threads/client.js";
import { loadThreadsConfig } from "../src/threads/config.js";

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});
async function makeStore(): Promise<DraftStore> {
  const directory = await mkdtemp(join(tmpdir(), "threads-drafts-"));
  directories.push(directory);
  return new DraftStore(directory);
}

describe("local drafts and publishing", () => {
  it("persists without a token and makes repeated saves idempotent", async () => {
    const store = await makeStore();
    const draft = await store.save("save-1", { kind: "text", text: "下書きのテスト" });
    expect(await new DraftStore(store.directory).get(draft.id)).toEqual(draft);
    expect((await store.save("save-1", draft.content)).id).toBe(draft.id);
    await expect(store.save("save-1", { kind: "text", text: "別の内容" })).rejects.toThrow();
    expect((await store.list()).length).toBe(1);
    expect(loadThreadsConfig({}).accessToken).toBe("");
  });

  it("serializes concurrent edits across separate store instances", async () => {
    const first = await makeStore();
    const second = new DraftStore(first.directory);
    const draft = await first.save("edit-1", { kind: "text", text: "before" });
    const results = await Promise.allSettled([
      first.update(draft.id, 1, { kind: "text", text: "first" }),
      second.update(draft.id, 1, { kind: "text", text: "second" })
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect((await first.get(draft.id)).revision).toBe(2);
  });

  it("requires an explicit timezone and supports cancelling a reservation", async () => {
    const store = await makeStore();
    const draft = await store.save("schedule-1", { kind: "text", text: "scheduled" });
    await expect(store.schedule(draft.id, 1, "2099-01-01T09:00:00", "account")).rejects.toThrow();
    const reserved = await store.schedule(draft.id, 1, "2099-01-01T09:00:00+09:00", "account");
    expect(reserved.scheduledAt).toBe("2099-01-01T00:00:00.000Z");
    const cancelled = await store.cancel(reserved.id, reserved.revision);
    expect(cancelled.status).toBe("draft");
    expect(cancelled.scheduledAt).toBeUndefined();
  });

  it("sends a due job once and stops after an uncertain publish response", async () => {
    const store = await makeStore();
    let publishes = 0;
    let creates = 0;
    let dropResponse = false;
    const server = createServer((request, response) => {
      const path = new URL(request.url!, "http://localhost").pathname;
      response.setHeader("content-type", "application/json");
      if (request.method === "POST" && path.endsWith("/threads_publish")) {
        publishes += 1;
        if (dropResponse) {
          request.socket.destroy();
        } else {
          response.end(JSON.stringify({ id: "published-post" }));
        }
      } else if (request.method === "POST") {
        creates += 1;
        response.end(JSON.stringify({ id: "container" }));
      } else if (path.endsWith("/container")) {
        response.end(JSON.stringify({ id: "container", status: "FINISHED" }));
      } else {
        response.end(JSON.stringify({ id: "account" }));
      }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;
    const client = new ThreadsClient(loadThreadsConfig({
      THREADS_ACCESS_TOKEN: "mock-token",
      THREADS_API_BASE_URL: "http://127.0.0.1:" + port + "/v1.0"
    }));
    try {
      async function addDueJob(requestId: string, accountId = "account") {
        const draft = await store.save(requestId, { kind: "text", text: "fixture" });
        return store.change(draft.id, 1, ["draft"], (entry) => {
          entry.accountId = accountId;
          entry.scheduledAt = "2020-01-01T00:00:00.000Z";
          entry.status = "scheduled";
        });
      }
      const job = await addDueJob("publish-1");
      const concurrent = await Promise.allSettled([publishDueDrafts(store, client), publishDueDrafts(store, client)]);
      expect(concurrent.some((result) => result.status === "fulfilled")).toBe(true);
      expect((await store.get(job.id)).threadId).toBe("published-post");
      await publishDueDrafts(store, client);
      expect(publishes).toBe(1);

      dropResponse = true;
      const uncertain = await addDueJob("publish-2");
      await publishDueDrafts(store, client);
      expect((await store.get(uncertain.id)).status).toBe("needs_review");
      await publishDueDrafts(store, client);
      expect(publishes).toBe(2);

      const otherAccount = await addDueJob("publish-3", "different-account");
      await publishDueDrafts(store, client);
      expect((await store.get(otherAccount.id)).status).toBe("failed");
      expect(creates).toBe(2);

      const interrupted = await addDueJob("publish-4");
      await store.change(interrupted.id, interrupted.revision, ["scheduled"], (entry) => {
        entry.status = "publishing";
      });
      await publishDueDrafts(store, client);
      expect((await store.get(interrupted.id)).status).toBe("needs_review");
      expect(publishes).toBe(2);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
