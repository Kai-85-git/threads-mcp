import { ThreadsClient } from "../threads/client.js";
import { loadSchedulerConfig, loadThreadsConfig } from "../threads/config.js";
import { loadEnvFile, resolveEnvFilePath } from "../threads/env.js";
import { StageError, describeFailure, runStage } from "../threads/failures.js";
import { PublisherBusyError, publishDueDrafts } from "./publisher.js";
import { recordSchedulerRun } from "./scheduler-status.js";
import type { Draft } from "./store.js";
import { DraftStore, resolveDataDirectory } from "./store.js";

export type RunDueOptions = {
  env?: NodeJS.ProcessEnv;
  /** The settings file to read first. Pass null to use `env` as it is. */
  envFile?: string | null;
  now?: () => Date;
};

export type RunDueResult =
  | { outcome: "completed"; results: Draft[]; recorded: boolean }
  | { outcome: "skipped" }
  | { outcome: "failed"; error: string };

/**
 * One scheduler run (`--run-due`). The result is written to scheduler-status.json so that
 * list_drafts and schedule_draft can tell the user when reservations are not being published.
 */
export async function runDue(options: RunDueOptions = {}): Promise<RunDueResult> {
  const env = options.env ?? process.env;
  const envFile = options.envFile === undefined ? ".env" : options.envFile;
  const now = options.now ?? (() => new Date());
  let directory = resolveDataDirectory(env);

  try {
    const settings = await runStage("設定の読み込み", () => {
      if (envFile) loadEnvFile(envFile, env);
      directory = resolveDataDirectory(env);
      return { config: loadThreadsConfig(env), scheduler: loadSchedulerConfig(env) };
    });
    const results = await publishDueDrafts(new DraftStore(directory), new ThreadsClient(settings.config), {
      maxDelayMs: settings.scheduler.maxDelayMinutes * 60_000,
      now: () => now().getTime()
    });
    // The posts are already handled. A record that cannot be written must not hide that.
    const recorded = await recordSchedulerRun(directory, { ok: true }, now()).then(() => true, () => false);
    return { outcome: "completed", results, recorded };
  } catch (error) {
    // Another run is working on the reservations. That is not a failure, and it is not recorded.
    if (error instanceof PublisherBusyError) return { outcome: "skipped" };

    const cause = error instanceof StageError
      ? `${error.stage}に失敗しました。${describeFailure(error)}`
      : describeFailure(error);
    const message = envFile ? `${cause}（予約の実行が読む設定ファイル: ${resolveEnvFilePath(envFile)}）` : cause;
    await recordSchedulerRun(directory, { ok: false, error: message }, now()).catch(() => undefined);
    return { outcome: "failed", error: message };
  }
}
