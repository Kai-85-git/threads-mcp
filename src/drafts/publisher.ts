import { ThreadsClient } from "../threads/client.js";
import { SetupError } from "../threads/failures.js";
import type { Draft } from "./store.js";
import { DraftStore } from "./store.js";
import { createContainer } from "../tools/publishing.js";

/** Another run already holds the publisher lock. */
export class PublisherBusyError extends Error {
  constructor() {
    super("別の予約投稿の実行が進行中です。");
    this.name = "PublisherBusyError";
  }
}

export type PublishDueOptions = {
  /** Reservations later than this are not published. 0 or unset means no limit. */
  maxDelayMs?: number;
  now?: () => number;
};

function formatDelay(milliseconds: number): string {
  const minutes = Math.round(milliseconds / 60_000);
  return minutes % 60 === 0 ? `${minutes / 60}時間` : `${minutes}分`;
}

// A separate lock covers the entire publish attempt, including network waits.
export async function publishDueDrafts(
  store: DraftStore,
  client: ThreadsClient,
  options: PublishDueOptions = {}
): Promise<Draft[]> {
  let release: () => Promise<void>;
  try {
    release = await store.acquirePublisher();
  } catch (error) {
    if ((error as { code?: unknown }).code === "ELOCKED") throw new PublisherBusyError();
    throw error;
  }
  const results: Draft[] = [];
  try {
    for (const interrupted of await store.list("publishing")) {
      results.push(await store.change(interrupted.id, interrupted.revision, ["publishing"], (draft) => {
        draft.status = "needs_review";
        draft.error = "投稿処理が途中で終了しました。Threads側の公開状況を確認してください。";
      }));
    }

    const now = (options.now ?? Date.now)();
    const maxDelayMs = options.maxDelayMs ?? 0;
    const due: Draft[] = [];
    const scheduledDrafts = (await store.list("scheduled"))
      .filter((draft) => Date.parse(draft.scheduledAt!) <= now)
      .sort((a, b) => a.scheduledAt!.localeCompare(b.scheduledAt!));
    for (const scheduled of scheduledDrafts) {
      // Decided before any network call, so it also works while the token is missing or expired.
      // Otherwise every reservation that piled up would be published at once after recovery.
      if (maxDelayMs > 0 && now - Date.parse(scheduled.scheduledAt!) > maxDelayMs) {
        try {
          results.push(await store.change(scheduled.id, scheduled.revision, ["scheduled"], (draft) => {
            draft.status = "failed";
            draft.error = `予約時刻（${scheduled.scheduledAt}）から${formatDelay(maxDelayMs)}以上過ぎていたため、公開しませんでした。` +
              "公開する場合は、update_draft で下書きに戻してから、schedule_draft で日時を指定し直してください。";
          }));
        } catch {
          // Cancelled or edited in the meantime.
        }
        continue;
      }
      due.push(scheduled);
    }
    if (due.length === 0) return results;

    if (!client.config.accessToken) {
      throw new SetupError("THREADS_ACCESS_TOKEN が設定されていません。npm run auth:import でトークンを保存してください。");
    }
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
