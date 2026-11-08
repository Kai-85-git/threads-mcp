import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadEnvFile, upsertEnvFile } from "../src/threads/env.js";
import { loadThreadsConfig } from "../src/threads/config.js";
import { ThreadsClient } from "../src/threads/client.js";
import { restrictLocalAccessSync } from "../src/threads/permissions.js";

async function main(): Promise<void> {
  const input = path.resolve(process.argv[2] || path.join(os.homedir(), ".threads-mcp", "token-input.txt"));
  restrictLocalAccessSync(input);
  const bytes = fs.readFileSync(input);
  const text = bytes[0] === 0xff && bytes[1] === 0xfe ? bytes.subarray(2).toString("utf16le") : bytes.toString("utf8");
  const tokens = [...new Set(text.match(/(?:THAA|EAA)[A-Za-z0-9_-]{40,}/g) || [])];
  if (tokens.length !== 1) throw new Error("入力ファイルに新しいThreadsトークンを1つだけ保存してください。");
  const token = tokens[0];
  loadEnvFile();
  const config = loadThreadsConfig();
  if (token === config.accessToken) throw new Error("現在と同じトークンです。Metaで再発行してから保存してください。");
  const client = new ThreadsClient({ ...config, accessToken: token, userId: "me" });
  const account = await client.getMe(["id", "username"]);
  if (config.userId !== "me" && account.id !== config.userId) throw new Error("現在設定しているThreadsアカウントと一致しません。設定は変更していません。");
  const posts = await client.getThreads({ limit: 1, fields: ["id"] });
  if (posts.data[0]) await client.getThreadInsights(String(posts.data[0].id), ["views", "likes", "replies", "reposts", "quotes"]);
  let oldTokenStillValid: boolean | null = null;
  if (config.accessToken) {
    try { await new ThreadsClient(config).getMe(["id"]); oldTokenStillValid = true; }
    catch (error) {
      const e = error as { status?: number; code?: number };
      if (e.status === 401 || e.code === 190) oldTokenStillValid = false;
    }
  }
  upsertEnvFile(".env", { THREADS_ACCESS_TOKEN: token, THREADS_USER_ID: account.id });
  let inputCleared = true;
  try { fs.writeFileSync(input, "", { mode: 0o600 }); }
  catch { inputCleared = false; }
  process.stdout.write(JSON.stringify({ saved: true, username: account.username, postsReadable: true, insightsReadable: true, oldTokenStillValid, inputCleared }) + "\n");
}

main().catch(() => {
  // Never echo provider errors, token strings, or callback contents.
  process.stderr.write("トークンを設定できませんでした。入力・アカウント・必要な権限を確認してください。現在の設定は保持しています。\n");
  process.exitCode = 1;
});
