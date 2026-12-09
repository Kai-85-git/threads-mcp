import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, unlink } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import lockfile from "proper-lockfile";
import { z } from "zod";

import { publishThreadInputSchema } from "../tools/publishing.js";

export const draftContentSchema = publishThreadInputSchema.refine(
  (content) => !("autoPublishText" in content && content.autoPublishText),
  "下書きではautoPublishTextを指定できません。"
);

export const draftStatusSchema = z.enum(["draft", "scheduled", "publishing", "published", "failed", "needs_review"]);
const draftSchema = z.object({
  id: z.string(),
  requestId: z.string(),
  revision: z.number().int().positive(),
  content: draftContentSchema,
  status: draftStatusSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
  scheduledAt: z.string().optional(),
  accountId: z.string().optional(),
  containerId: z.string().optional(),
  threadId: z.string().optional(),
  error: z.string().optional()
});
const stateSchema = z.object({ version: z.literal(1), drafts: z.array(draftSchema) });

export type Draft = z.infer<typeof draftSchema>;
export type DraftContent = z.infer<typeof draftContentSchema>;
type State = z.infer<typeof stateSchema>;

/** Where drafts and the scheduler's status are kept. */
export function resolveDataDirectory(env: NodeJS.ProcessEnv = process.env): string {
  return resolve(env.THREADS_DATA_DIR || join(homedir(), ".threads-mcp"));
}

export class DraftStore {
  readonly directory: string;
  private readonly file: string;

  constructor(directory = resolveDataDirectory()) {
    this.directory = resolve(directory);
    this.file = join(this.directory, "drafts.json");
  }

  private async transaction<T>(operation: (state: State) => T): Promise<T> {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const release = await lockfile.lock(this.file, {
      realpath: false,
      retries: { retries: 30, minTimeout: 20, maxTimeout: 100 }
    });
    try {
      let state: State;
      try {
        state = stateSchema.parse(JSON.parse(await readFile(this.file, "utf8")));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
          throw error;
        }
        state = { version: 1, drafts: [] };
      }
      const before = JSON.stringify(state);
      const result = operation(state);
      if (JSON.stringify(state) !== before) {
        const temporary = this.file + "." + randomUUID() + ".tmp";
        try {
          const handle = await open(temporary, "wx", 0o600);
          try {
            await handle.writeFile(JSON.stringify(state, null, 2) + "\n");
            await handle.sync();
          } finally {
            await handle.close();
          }
          await rename(temporary, this.file);
        } finally {
          await unlink(temporary).catch((error: NodeJS.ErrnoException) => {
            if (error.code !== "ENOENT") throw error;
          });
        }
      }
      return structuredClone(result);
    } finally {
      await release();
    }
  }

  async save(requestId: string, content: DraftContent): Promise<Draft> {
    const validated = draftContentSchema.parse(content);
    return this.transaction((state) => {
      const existing = state.drafts.find((draft) => draft.requestId === requestId);
      if (existing) {
        if (JSON.stringify(existing.content) !== JSON.stringify(validated)) {
          throw new Error("同じrequestIdには同じ内容を指定してください。");
        }
        return existing;
      }
      const now = new Date().toISOString();
      const draft: Draft = {
        id: randomUUID(), requestId, revision: 1, content: validated,
        status: "draft", createdAt: now, updatedAt: now
      };
      state.drafts.push(draft);
      return draft;
    });
  }

  async list(status?: Draft["status"]): Promise<Draft[]> {
    return this.transaction((state) => state.drafts.filter((draft) => !status || draft.status === status));
  }

  async get(id: string): Promise<Draft> {
    return this.transaction((state) => {
      const draft = state.drafts.find((entry) => entry.id === id);
      if (!draft) throw new Error("下書きが見つかりません。");
      return draft;
    });
  }

  async change(id: string, revision: number, allowed: Draft["status"][], update: (draft: Draft) => void): Promise<Draft> {
    return this.transaction((state) => {
      const draft = state.drafts.find((entry) => entry.id === id);
      if (!draft) throw new Error("下書きが見つかりません。");
      if (draft.revision !== revision) throw new Error("下書きが更新されています。取得し直して内容を確認してください。");
      if (!allowed.includes(draft.status)) throw new Error("現在の状態ではこの操作を実行できません。");
      update(draft);
      draft.revision += 1;
      draft.updatedAt = new Date().toISOString();
      return draft;
    });
  }

  async update(id: string, revision: number, content: DraftContent): Promise<Draft> {
    const validated = draftContentSchema.parse(content);
    return this.change(id, revision, ["draft", "failed"], (draft) => {
      draft.content = validated;
      draft.status = "draft";
      delete draft.error;
      delete draft.containerId;
      delete draft.scheduledAt;
      delete draft.accountId;
    });
  }

  async schedule(id: string, revision: number, scheduledAt: string, accountId: string): Promise<Draft> {
    z.string().datetime({ offset: true }).parse(scheduledAt);
    if (Date.parse(scheduledAt) <= Date.now()) throw new Error("予約日時は未来の日時を指定してください。");
    return this.change(id, revision, ["draft"], (draft) => {
      draft.status = "scheduled";
      draft.scheduledAt = new Date(scheduledAt).toISOString();
      draft.accountId = accountId;
    });
  }

  async cancel(id: string, revision: number): Promise<Draft> {
    return this.change(id, revision, ["scheduled"], (draft) => {
      draft.status = "draft";
      delete draft.scheduledAt;
      delete draft.accountId;
    });
  }

  async acquirePublisher(): Promise<() => Promise<void>> {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    return lockfile.lock(join(this.directory, "publisher"), { realpath: false });
  }
}
