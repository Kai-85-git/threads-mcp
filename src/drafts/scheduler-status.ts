import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";

/** With reservations waiting, a gap this long means the scheduled task is not running. */
export const SCHEDULER_STALE_AFTER_MS = 10 * 60_000;
export const SCHEDULER_TASK_NAME = "IRIS Threads MCP Scheduler";

const statusSchema = z.object({
  lastRunAt: z.string(),
  ok: z.boolean(),
  lastSuccessAt: z.string().optional(),
  failingSince: z.string().optional(),
  consecutiveFailures: z.number().int().min(0),
  error: z.string().optional()
});

export type SchedulerStatus = z.infer<typeof statusSchema>;
export type SchedulerSummary = Partial<SchedulerStatus> & { scheduledCount: number; warning?: string };

export function schedulerStatusFile(directory: string): string {
  return join(directory, "scheduler-status.json");
}

/** Returns null when no run has been recorded yet. */
export async function readSchedulerStatus(directory: string): Promise<SchedulerStatus | null> {
  let text: string;
  try {
    text = await readFile(schedulerStatusFile(directory), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  return statusSchema.parse(JSON.parse(text));
}

async function replaceFile(temporary: string, target: string): Promise<void> {
  // On Windows a rename can fail for a moment while another process has the target open.
  for (let attempt = 0; ; attempt += 1) {
    try {
      await rename(temporary, target);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (attempt >= 4 || !["EPERM", "EBUSY", "EACCES"].includes(code ?? "")) throw error;
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
  }
}

/**
 * Records the result of one --run-due run. `error` must already be safe to show:
 * this project's own wording, numbers, and local paths only.
 */
export async function recordSchedulerRun(
  directory: string,
  outcome: { ok: true } | { ok: false; error: string },
  now: Date = new Date()
): Promise<SchedulerStatus> {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  // A damaged record must not stop the next one from being written.
  const previous = await readSchedulerStatus(directory).catch(() => null);
  const at = now.toISOString();
  const stillFailing = previous !== null && !previous.ok;
  const status: SchedulerStatus = outcome.ok
    ? { lastRunAt: at, ok: true, lastSuccessAt: at, consecutiveFailures: 0 }
    : {
        lastRunAt: at,
        ok: false,
        ...(previous?.lastSuccessAt ? { lastSuccessAt: previous.lastSuccessAt } : {}),
        failingSince: stillFailing && previous.failingSince ? previous.failingSince : at,
        consecutiveFailures: (stillFailing ? previous.consecutiveFailures : 0) + 1,
        error: outcome.error
      };

  const target = schedulerStatusFile(directory);
  const temporary = `${target}.${randomUUID()}.tmp`;
  try {
    const handle = await open(temporary, "wx", 0o600);
    try {
      await handle.writeFile(JSON.stringify(status, null, 2) + "\n");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await replaceFile(temporary, target);
  } finally {
    await unlink(temporary).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
  }
  return status;
}

function howToRun(platform: NodeJS.Platform): string {
  return platform === "win32"
    ? `Windowsのタスクが無効か、未登録の可能性があります。PowerShellで Enable-ScheduledTask -TaskName '${SCHEDULER_TASK_NAME}' を実行して有効にしてください。` +
      "未登録の場合は、先にリポジトリのフォルダーで powershell -ExecutionPolicy Bypass -File .\\scripts\\install-scheduler.ps1 を実行します。"
    : "リポジトリのフォルダーで node dist/src/index.js --run-due を、cronなどで1分ごとに実行する設定にしてください（READMEに例があります）。";
}

/**
 * What list_drafts and schedule_draft show about the scheduler.
 * Returns undefined when there is nothing to say: no reservation and no recorded run.
 * A warning is added only while a reservation is waiting.
 */
export function summarizeScheduler(
  status: SchedulerStatus | null,
  scheduledCount: number,
  options: { now?: number; platform?: NodeJS.Platform } = {}
): SchedulerSummary | undefined {
  if (!status && scheduledCount === 0) return undefined;
  const now = options.now ?? Date.now();
  const platform = options.platform ?? process.platform;
  const warnings: string[] = [];

  // With nothing reserved, a failing run holds nothing back. The record is still shown, without a warning.
  if (status && !status.ok && scheduledCount > 0) {
    warnings.push(
      `予約投稿の実行が ${status.failingSince ?? status.lastRunAt} から ${status.consecutiveFailures} 回続けて失敗しています。` +
      `原因: ${status.error ?? "記録されていません。"} ` +
      "これを解消するまで、予約した投稿は公開されません。トークンが原因の場合は、READMEの「トークンの取得と更新」の手順で入れ替えてください。"
    );
  }

  if (scheduledCount > 0) {
    if (!status) {
      warnings.push(`予約が ${scheduledCount} 件ありますが、予約投稿を実行した記録がありません。このままでは予約時刻になっても公開されません。${howToRun(platform)}`);
    } else if (!(now - Date.parse(status.lastRunAt) < SCHEDULER_STALE_AFTER_MS)) {
      warnings.push(`予約が ${scheduledCount} 件ありますが、${status.lastRunAt} を最後に10分以上、予約投稿が実行されていません。このままでは予約時刻になっても公開されません。${howToRun(platform)}`);
    }
  }

  return {
    scheduledCount,
    ...(status ?? {}),
    ...(warnings.length > 0 ? { warning: warnings.join(" ") } : {})
  };
}
