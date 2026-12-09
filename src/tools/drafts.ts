import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ThreadsClient } from "../threads/client.js";
import { readSchedulerStatus, summarizeScheduler } from "../drafts/scheduler-status.js";
import type { SchedulerSummary } from "../drafts/scheduler-status.js";
import { DraftStore, draftContentSchema, draftStatusSchema } from "../drafts/store.js";
import { fail, ok } from "./common.js";

const identity = { draftId: z.string().uuid(), revision: z.number().int().positive() };

// Extra information for the user. A problem reading it must never fail the tool itself.
async function schedulerSummary(store: DraftStore): Promise<{ scheduler?: SchedulerSummary }> {
  try {
    const [status, scheduled] = await Promise.all([readSchedulerStatus(store.directory), store.list("scheduled")]);
    const scheduler = summarizeScheduler(status, scheduled.length);
    return scheduler ? { scheduler } : {};
  } catch {
    return {};
  }
}

export function registerDraftTools(
  server: McpServer,
  store: DraftStore,
  client: ThreadsClient,
  enableScheduling = false
): void {
  server.registerTool("save_draft", {
    title: "Save Local Threads Draft",
    description: "PC内に下書きを保存します。同じ処理の再試行では同じrequestIdを指定してください。",
    inputSchema: z.object({ requestId: z.string().min(1).max(100), content: draftContentSchema })
  }, async ({ requestId, content }) => {
    try {
      return ok({ draft: await store.save(requestId, content) });
    } catch (error) {
      return fail(error);
    }
  });

  server.registerTool("get_draft", {
    title: "Get Local Threads Draft", description: "保存した下書きと現在の状態を取得します。",
    annotations: { readOnlyHint: true },
    inputSchema: z.object({ draftId: identity.draftId })
  }, async ({ draftId }) => {
    try {
      return ok({ draft: await store.get(draftId) });
    } catch (error) {
      return fail(error);
    }
  });

  server.registerTool("list_drafts", {
    title: "List Local Threads Drafts", description: "PC内の下書き・予約・公開結果の一覧を取得します。結果に scheduler.warning があるときは、予約投稿が実行されていません。内容をユーザーに伝えてください。",
    annotations: { readOnlyHint: true },
    inputSchema: z.object({ status: draftStatusSchema.optional() })
  }, async ({ status }) => {
    try {
      const drafts = await store.list(status);
      return ok({ drafts, ...(await schedulerSummary(store)) });
    } catch (error) {
      return fail(error);
    }
  });

  server.registerTool("update_draft", {
    title: "Update Local Threads Draft", description: "取得したrevisionを指定して下書き全体を更新します。",
    inputSchema: z.object({ ...identity, content: draftContentSchema })
  }, async ({ draftId, revision, content }) => {
    try {
      return ok({ draft: await store.update(draftId, revision, content) });
    } catch (error) {
      return fail(error);
    }
  });

  if (!enableScheduling) return;

  server.registerTool("schedule_draft", {
    title: "Schedule Threads Draft",
    description: "確認済みの下書きを指定日時に公開する予約を保存します。日時は2026-11-09T09:00:00+09:00の形式です。Windowsの実行タスクは通常無効です。ユーザーが予約投稿を実際に使うときに有効にしてください。結果に scheduler.warning があるときは、このままでは公開されません。内容をユーザーに伝えてください。",
    inputSchema: z.object({ ...identity, scheduledAt: z.string().datetime({ offset: true }) })
  }, async ({ draftId, revision, scheduledAt }) => {
    try {
      const account = await client.getMe(["id"]);
      await client.getPublishingLimit();
      const draft = await store.schedule(draftId, revision, scheduledAt, account.id);
      return ok({ draft, ...(await schedulerSummary(store)) });
    } catch (error) {
      return fail(error);
    }
  });

  server.registerTool("cancel_scheduled_draft", {
    title: "Cancel Scheduled Threads Draft", description: "公開処理が始まる前に予約を取り消し、下書きに戻します。",
    inputSchema: z.object(identity)
  }, async ({ draftId, revision }) => {
    try {
      return ok({ draft: await store.cancel(draftId, revision) });
    } catch (error) {
      return fail(error);
    }
  });
}
