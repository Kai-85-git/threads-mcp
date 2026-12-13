import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { decodeTokenInput, looksLikeThreadsToken, readSingleToken } from "../src/auth/token-input.js";
import { loadEnvFile, resolveEnvFilePath, upsertEnvFile } from "../src/threads/env.js";
import { loadThreadsConfig } from "../src/threads/config.js";
import { ThreadsClient } from "../src/threads/client.js";
import { SetupError, failureLines, runStage } from "../src/threads/failures.js";
import { restrictLocalAccessSync } from "../src/threads/permissions.js";

const USAGE = "使い方: npm run auth:import（入力ファイルを変える場合: npm run auth:import -- <入力ファイルのパス>）";
let envSaved = false;

function resolveInputPath(argument: string | undefined): string {
  if (argument === undefined) return path.join(os.homedir(), ".threads-mcp", "token-input.txt");
  // The path is printed when the file is missing, so a token must never be taken as a path.
  if (looksLikeThreadsToken(argument)) {
    throw new SetupError("引数にトークンらしい文字列が指定されています。トークンは引数に書かず、入力ファイルに保存してください。\n" + USAGE);
  }
  if (argument.startsWith("-")) {
    throw new SetupError("オプションは指定できません。引数に書けるのは入力ファイルのパスだけです。\n" + USAGE);
  }
  return path.resolve(argument);
}

async function main(): Promise<void> {
  const { input, token } = await runStage("入力ファイルの読み取り", () => {
    const input = resolveInputPath(process.argv[2]);
    if (!fs.existsSync(input)) {
      throw new SetupError(`入力ファイルがありません: ${input}\nMetaで発行したトークンをこのファイルに保存してから、もう一度実行してください。`);
    }
    restrictLocalAccessSync(input);
    return { input, token: readSingleToken(decodeTokenInput(fs.readFileSync(input)), input) };
  });

  const config = await runStage("現在の設定（.env）の読み込みと照合", () => {
    loadEnvFile();
    const config = loadThreadsConfig();
    if (token === config.accessToken) {
      throw new SetupError("入力ファイルのトークンは、現在設定しているものと同じです。Metaで発行し直してから保存してください。");
    }
    return config;
  });

  const client = new ThreadsClient({ ...config, accessToken: token, userId: "me" });
  const account = await runStage("新しいトークンでアカウントを確認（必要な権限: threads_basic）", async () => {
    const account = await client.getMe(["id", "username"]);
    if (config.userId !== "me" && account.id !== config.userId) {
      throw new SetupError("新しいトークンのThreadsアカウントが、現在設定しているアカウント（THREADS_USER_ID）と一致しません。アカウントを切り替える場合は、.env の THREADS_USER_ID を me にしてからやり直してください。");
    }
    return account;
  });
  const posts = await runStage("自分の投稿の読み取り（必要な権限: threads_basic）", () =>
    client.getThreads({ limit: 1, fields: ["id"] }));
  // Insights can only be read for an existing post. With no post yet, the check is skipped
  // and reported as null (not checked) rather than true.
  let insightsReadable: true | null = null;
  if (posts.data[0]) {
    await runStage("反応データの読み取り（必要な権限: threads_manage_insights）", () =>
      client.getThreadInsights(String(posts.data[0].id), ["views", "likes", "replies", "reposts", "quotes"]));
    insightsReadable = true;
  }

  let oldTokenStillValid: boolean | null = null;
  if (config.accessToken) {
    try { await new ThreadsClient(config).getMe(["id"]); oldTokenStillValid = true; }
    catch (error) {
      const e = error as { status?: number; code?: number };
      if (e.status === 401 || e.code === 190) oldTokenStillValid = false;
    }
  }

  await runStage(`.env への保存（${resolveEnvFilePath(".env")}）`, () => {
    upsertEnvFile(".env", { THREADS_ACCESS_TOKEN: token, THREADS_USER_ID: account.id });
    envSaved = true;
  });
  let inputCleared = true;
  try { fs.writeFileSync(input, "", { mode: 0o600 }); }
  catch { inputCleared = false; }
  process.stdout.write(JSON.stringify({ saved: true, username: account.username, postsReadable: true, insightsReadable, oldTokenStillValid, inputCleared }) + "\n");
  if (insightsReadable === null) {
    process.stdout.write("投稿がまだ1件もないため、反応データの読み取り（threads_manage_insights）は確認していません（insightsReadable: null）。\n");
  }
}

main().catch((error: unknown) => {
  // Never echo provider errors, token strings, or callback contents.
  // failureLines prints only this project's own wording, numbers, and local paths.
  const lines = [
    "トークンを設定できませんでした。",
    ...failureLines(error),
    envSaved ? ".env は新しいトークンに更新済みです。" : ".env は変更していません。現在の設定のままです。"
  ];
  process.stderr.write(lines.join("\n") + "\n");
  process.exitCode = 1;
});
