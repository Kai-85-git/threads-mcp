#!/usr/bin/env node

import fs from "node:fs";
import process from "node:process";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";

import { loadEnvFile, resolveEnvFilePath, upsertEnvFile } from "../src/threads/env.js";
import { ThreadsClient } from "../src/threads/client.js";
import { SetupError, failureLines, hasErrorCode, runStage } from "../src/threads/failures.js";
import { waitForAuthorizationCode } from "../src/auth/callback.js";

type CliOptions = {
  envFile: string;
  redirectUri?: string;
  scopes?: string;
  noOpen: boolean;
};

const DEFAULT_REDIRECT_URI = "http://127.0.0.1:8788/callback";
const DEFAULT_SCOPES = [
  "threads_basic",
  "threads_content_publish",
  "threads_read_replies",
  "threads_manage_insights",
].join(",");

// Shown when the helper starts and in --help. Keep it in step with README and .env.example.
const CALLBACK_NOTICE = `注意: このスクリプトは、このPCの http://127.0.0.1 または http://localhost でコールバックを受け取ります。
Metaは、このURLをアプリに登録させない場合があります。登録できないときはこのスクリプトを使わず、
Metaの画面で発行したトークンを npm run auth:import で取り込んでください（READMEの「トークンの取得と更新」）。

Note: this helper receives the callback on http://127.0.0.1 or http://localhost on this PC.
Meta may refuse to register that URL for your app. If it does, do not use this helper:
generate a token in the Meta dashboard and import it with "npm run auth:import" (see the README).
`;
const SETTINGS_PAGE = "Metaのアプリの Use Cases → Threads → Customize → Settings";
let envSaved = false;

function optionValue(argv: string[], index: number, example: string): string {
  const value = argv[index + 1];
  if (value === undefined || value.startsWith("--")) {
    throw new SetupError(`${argv[index]} には値が必要です。例: ${argv[index]} ${example}`);
  }
  return value;
}

// Only an option name is echoed. Anything else on the command line could be a secret.
function printableArgument(arg: string): string {
  const name = arg.split("=", 1)[0];
  return /^--?[A-Za-z][A-Za-z0-9-]*$/.test(name) ? name : "（オプション名ではない文字列）";
}

function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = {
    envFile: ".env",
    noOpen: false
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    if (arg === "--help" || arg === "-h") {
      printHelp();
      process.exit(0);
    }

    if (arg === "--no-open") {
      options.noOpen = true;
      continue;
    }

    // --env-path is the documented name. Node.js reads --env-file itself, even after the script
    // name, and exits before this script starts when the file is missing. It still works here
    // when the file exists, so it stays accepted.
    if (arg === "--env-path" || arg === "--env-file") {
      options.envFile = optionValue(argv, index, ".env.local");
      index += 1;
      continue;
    }

    if (arg === "--redirect-uri") {
      options.redirectUri = optionValue(argv, index, DEFAULT_REDIRECT_URI);
      index += 1;
      continue;
    }

    if (arg === "--scopes") {
      options.scopes = optionValue(argv, index, "threads_basic,threads_content_publish");
      index += 1;
      continue;
    }

    throw new SetupError(
      `不明な引数です: ${printableArgument(arg)}\n` +
      `値は空白で区切って指定します（例: --redirect-uri ${DEFAULT_REDIRECT_URI}）。使える引数は npm run auth:token -- --help で確認できます。`
    );
  }

  return options;
}

function printHelp(): void {
  process.stdout.write(`Get a Threads long-lived user access token and save it into .env.

Usage:
  npm run auth:token
  npm run auth:token -- --redirect-uri http://127.0.0.1:8788/callback
  npm run auth:token -- --env-path .env.local --no-open

Options:
  --redirect-uri <url>  Callback URL registered for your app (default: ${DEFAULT_REDIRECT_URI})
  --env-path <file>     Settings file to read and to save the token into (default: .env)
  --scopes <list>       Comma-separated scopes to request
  --no-open             Do not open the browser automatically

Required environment variables:
  THREADS_APP_ID
  THREADS_APP_SECRET

Optional environment variables:
  THREADS_REDIRECT_URI
  THREADS_SCOPES

${CALLBACK_NOTICE}`);
}

function requireEnv(name: string, value: string | undefined, envFilePath: string): string {
  if (!value) {
    const where = fs.existsSync(envFilePath)
      ? `${envFilePath} に ${name}=... の形で保存してください。`
      : `設定ファイルがありません: ${envFilePath}\nこのファイルを作り、${name}=... の形で保存してください。`;
    throw new SetupError(`${name} が設定されていません。値は ${SETTINGS_PAGE} にあります。\n${where}`);
  }

  return value;
}

function parseRedirectUri(value: string): URL {
  try {
    return new URL(value);
  } catch {
    // The value is not echoed, in line with how other settings are reported.
    throw new SetupError(`リダイレクトURI（THREADS_REDIRECT_URI または --redirect-uri）がURLとして正しくありません。例: ${DEFAULT_REDIRECT_URI}`);
  }
}

function maybeOpenBrowser(url: string, noOpen: boolean): void {
  if (noOpen) {
    return;
  }

  const platform = process.platform;
  const command = platform === "darwin"
    ? "open"
    : platform === "win32"
      ? "rundll32.exe"
      : "xdg-open";

  const child = spawn(command, platform === "win32" ? ["url.dll,FileProtocolHandler", url] : [url], {
    detached: true,
    windowsHide: true,
    stdio: "ignore",
    shell: false
  });

  child.on("error", () => {
    process.stderr.write(`Could not open a browser automatically. Open this URL manually:\n${url}\n`);
  });
  child.unref();
}

async function main(): Promise<void> {
  const options = await runStage("引数の確認", () => parseArgs(process.argv.slice(2)));
  process.stdout.write(`${CALLBACK_NOTICE}\n`);
  const envFilePath = resolveEnvFilePath(options.envFile);

  const { clientId, clientSecret, redirectUri, scopes, redirectUrl } = await runStage("設定の読み込み（.env と環境変数）", () => {
    loadEnvFile(options.envFile);
    const clientId = requireEnv("THREADS_APP_ID", process.env.THREADS_APP_ID, envFilePath);
    const clientSecret = requireEnv("THREADS_APP_SECRET", process.env.THREADS_APP_SECRET, envFilePath);
    // `||`, not `??`: a line left as `NAME=` in .env means "use the default".
    const redirectUri = options.redirectUri ?? (process.env.THREADS_REDIRECT_URI?.trim() || DEFAULT_REDIRECT_URI);
    const scopes = options.scopes ?? (process.env.THREADS_SCOPES?.trim() || DEFAULT_SCOPES);
    return { clientId, clientSecret, redirectUri, scopes, redirectUrl: parseRedirectUri(redirectUri) };
  });
  const state = randomUUID();

  const authUrl = new URL("https://threads.net/oauth/authorize");
  authUrl.searchParams.set("client_id", clientId);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("scope", scopes);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("state", state);

  // The browser opens only after the local port is ready, so a busy port is reported first.
  const code = await runStage(
    "このPCでThreadsからのコールバックを待つ",
    () => waitForAuthorizationCode(redirectUrl, state, {
      onListening: () => {
        process.stdout.write(`Waiting for Threads authorization callback on ${redirectUri}\n`);
        process.stdout.write(`If the browser does not open, use this URL:\n${authUrl.toString()}\n\n`);
        maybeOpenBrowser(authUrl.toString(), options.noOpen);
      }
    }),
    (error) => hasErrorCode(error, "EADDRINUSE")
      ? "そのポートを使っているプログラムを終了するか、--redirect-uri で別のポートのURLを指定し、Metaにも同じURLを登録してください。"
      : undefined
  );

  const client = new ThreadsClient({
    accessToken: "",
    appId: clientId,
    appSecret: clientSecret,
    apiBaseUrl: "https://graph.threads.net/v1.0",
    userId: "me",
    maxRetries: 3,
    retryBaseDelayMs: 500,
    timeoutMs: 30_000,
    publishStatusTimeoutMs: 120_000,
    publishStatusPollIntervalMs: 2_000
  });

  process.stdout.write("Exchanging authorization code for a short-lived token...\n");
  const shortLived = await runStage(
    "認可コードを短期トークンに交換",
    () => client.exchangeCodeForToken({
      clientId,
      clientSecret,
      code,
      redirectUri
    }),
    `THREADS_APP_ID・THREADS_APP_SECRET・リダイレクトURIの3つが、${SETTINGS_PAGE} の内容と一致しているか確認してください。リダイレクトURIは1文字でも違うと拒否されます。`
  );

  process.stdout.write("Exchanging short-lived token for a long-lived token...\n");
  const longLived = await runStage(
    "短期トークンを長期トークンに交換",
    () => client.getLongLivedAccessToken(shortLived.access_token, clientSecret),
    `THREADS_APP_SECRET が ${SETTINGS_PAGE} の内容と一致しているか確認してください。`
  );

  await runStage(`.env への保存（${envFilePath}）`, () => {
    upsertEnvFile(envFilePath, {
      THREADS_ACCESS_TOKEN: longLived.access_token,
      THREADS_APP_ID: clientId,
      THREADS_APP_SECRET: clientSecret,
      THREADS_REDIRECT_URI: redirectUri
    });
    envSaved = true;
  });

  process.stdout.write(`Saved THREADS_ACCESS_TOKEN to ${envFilePath}\n`);

  if (typeof longLived.expires_in === "number") {
    process.stdout.write(`Token expires in ${longLived.expires_in} seconds.\n`);
  }
}

main().catch((error: unknown) => {
  // Never echo provider errors, token strings, or callback contents.
  // failureLines prints only this project's own wording, numbers, and local paths.
  const lines = [
    "Threadsのトークンを取得できませんでした。",
    ...failureLines(error),
    envSaved ? "設定ファイルは更新済みです。" : "設定ファイルは変更していません。"
  ];
  process.stderr.write(lines.join("\n") + "\n");
  process.exitCode = 1;
});
