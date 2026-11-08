import { ThreadsClient } from "../threads/client.js";
import type { Draft } from "./store.js";
import { DraftStore } from "./store.js";
import { createContainer } from "../tools/publishing.js";

// A separate lock covers the entire publish attempt, including network waits.
export async function publishDueDrafts(store: DraftStore, client: ThreadsClient): Promise<Draft[]> {
  const release = await store.acquirePublisher();
  const results: Draft[] = [];
  try {
    for (const interrupted of await store.list("publishing")) {
      results.push(await store.change(interrupted.id, interrupted.revision, ["publishing"], (draft) => {
        draft.status = "needs_review";
        draft.error = "投稿処理が途中で終了しました。Threads側の公開状況を確認してください。";
      }));
    }

    const due = (await store.list("scheduled"))
      .filter((draft) => Date.parse(draft.scheduledAt!) <= Date.now())
      .sort((a, b) => a.scheduledAt!.localeCompare(b.scheduledAt!));
    if (due.length === 0) return results;

    const account = await client.getMe(["id"]);
    // A timed-out write must never be retried automatically.
    const writer = new ThreadsClient({ ...client.config, userId: account.id, maxRetries: 0 });
    for (const scheduled of due) {
      let current: Draft;
      try {
        current = await store.change(scheduled.id, scheduled.revision, ["scheduled"], (draft) => {
          if (draft.accountId !== account.id) {
            draft.status = "failed";
            draft.error = "予約時と現在のThreadsアカウントが異なります。";
          } else {
            draft.status = "publishing";
          }
        });
      } catch {
        // Cancellation or editing can win the race before this worker claims it.
        continue;
      }
      if (current.status === "failed") {
        results.push(current);
        continue;
      }

      let publishStarted = false;
      try {
        const container = await createContainer(writer, current.content);
        current = await store.change(current.id, current.revision, ["publishing"], (draft) => {
          draft.containerId = container.containerId;
        });
        await writer.waitForContainerReady(container.containerId);
        publishStarted = true;
        const published = await writer.publishThread(container.containerId);
        current = await store.change(current.id, current.revision, ["publishing"], (draft) => {
          draft.status = "published";
          draft.threadId = published.id;
        });
      } catch {
        current = await store.change(current.id, current.revision, ["publishing"], (draft) => {
          draft.status = publishStarted ? "needs_review" : "failed";
          draft.error = publishStarted
            ? "公開の結果を確認できません。Threads側を確認してから再投稿してください。"
            : "公開前の準備に失敗しました。認証と画像・動画のURLを確認してください。";
        });
      }
      results.push(current);
    }
    return results;
  } finally {
    await release();
  }
}
