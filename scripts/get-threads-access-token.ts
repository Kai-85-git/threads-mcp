#!/usr/bin/env node

import http from "node:http";
import process from "node:process";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";

import { loadEnvFile, resolveEnvFilePath, upsertEnvFile } from "../src/threads/env.js";
import { ThreadsClient } from "../src/threads/client.js";
import { previewToken } from "../src/threads/config.js";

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
  "threads_manage_replies",
  "threads_manage_insights",
  "threads_keyword_search",
  "threads_profile_discovery",
  "threads_location_tagging",
  "threads_delete"
].join(",");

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

    if (arg === "--env-file") {
      options.envFile = argv[index + 1] ?? options.envFile;
      index += 1;
      continue;
    }

    if (arg === "--redirect-uri") {
      options.redirectUri = argv[index + 1];
      index += 1;
      continue;
    }

    if (arg === "--scopes") {
      options.scopes = argv[index + 1];
      index += 1;
      continue;
    }

    throw new Error(`Unknown argument: ${arg}`);
  }

  return options;
}

function printHelp(): void {
  process.stdout.write(`Get a Threads long-lived user access token and save it into .env.

Usage:
  npm run auth:token
  npm run auth:token -- --redirect-uri http://127.0.0.1:8788/callback
  npm run auth:token -- --env-file .env.local --no-open

Required environment variables:
  THREADS_APP_ID
  THREADS_APP_SECRET

Optional environment variables:
  THREADS_REDIRECT_URI
  THREADS_SCOPES
`);
}

function requireEnv(name: string, value: string | undefined): string {
  if (!value) {
    throw new Error(`${name} is required. Set it in your shell or .env before running this script.`);
  }

  return value;
}

function maybeOpenBrowser(url: string, noOpen: boolean): void {
  if (noOpen) {
    return;
  }

  const platform = process.platform;
  const command = platform === "darwin"
    ? "open"
    : platform === "win32"
      ? "start"
      : "xdg-open";

  const child = spawn(command, [url], {
    detached: true,
    stdio: "ignore",
    shell: platform === "win32"
  });

  child.on("error", () => {
    process.stderr.write(`Could not open a browser automatically. Open this URL manually:\n${url}\n`);
  });
  child.unref();
}

function createCallbackServer(redirectUri: URL, expectedState: string): Promise<string> {
  if (redirectUri.protocol !== "http:") {
    throw new Error("The helper only supports http:// redirect URIs because it runs a local callback server.");
  }

  const hostname = redirectUri.hostname;
  if (!["127.0.0.1", "localhost"].includes(hostname)) {
    throw new Error("Use a local redirect URI such as http://127.0.0.1:8788/callback for this helper script.");
  }

  return new Promise((resolve, reject) => {
    const server = http.createServer((request, response) => {
      const requestUrl = new URL(request.url ?? "/", redirectUri.origin);
      if (requestUrl.pathname !== redirectUri.pathname) {
        response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        response.end("Not found");
        return;
      }

      const state = requestUrl.searchParams.get("state");
      const code = requestUrl.searchParams.get("code");
      const error = requestUrl.searchParams.get("error");
      const errorDescription = requestUrl.searchParams.get("error_description");

      if (error) {
        response.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
        response.end(`<h1>Threads authorization failed</h1><p>${errorDescription ?? error}</p>`);
        server.close();
        reject(new Error(`Authorization failed: ${errorDescription ?? error}`));
        return;
      }

      if (state !== expectedState) {
        response.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
        response.end("<h1>State mismatch</h1><p>Close this tab and retry.</p>");
        server.close();
        reject(new Error("State mismatch in OAuth callback."));
        return;
      }

      if (!code) {
        response.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
        response.end("<h1>Missing code</h1><p>Close this tab and retry.</p>");
        server.close();
        reject(new Error("Authorization callback did not include a code."));
        return;
      }

      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end("<h1>Threads token received</h1><p>You can close this tab.</p>");
      server.close();
      resolve(code);
    });

    server.on("error", reject);
    server.listen(Number(redirectUri.port || "80"), redirectUri.hostname);

    setTimeout(() => {
      server.close();
      reject(new Error("Timed out waiting for the Threads OAuth callback."));
    }, 5 * 60_000).unref();
  });
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  loadEnvFile(options.envFile);

  const envFilePath = resolveEnvFilePath(options.envFile);
  const clientId = requireEnv("THREADS_APP_ID", process.env.THREADS_APP_ID);
  const clientSecret = requireEnv("THREADS_APP_SECRET", process.env.THREADS_APP_SECRET);
  const redirectUri = options.redirectUri ?? process.env.THREADS_REDIRECT_URI ?? DEFAULT_REDIRECT_URI;
  const scopes = options.scopes ?? process.env.THREADS_SCOPES ?? DEFAULT_SCOPES;
  const redirectUrl = new URL(redirectUri);
  const state = randomUUID();

  const authUrl = new URL("https://threads.net/oauth/authorize");
  authUrl.searchParams.set("client_id", clientId);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("scope", scopes);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("state", state);

  process.stdout.write(`Waiting for Threads authorization callback on ${redirectUri}\n`);
  process.stdout.write(`If the browser does not open, use this URL:\n${authUrl.toString()}\n\n`);

  const codePromise = createCallbackServer(redirectUrl, state);
  maybeOpenBrowser(authUrl.toString(), options.noOpen);

  const code = await codePromise;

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
  const shortLived = await client.exchangeCodeForToken({
    clientId,
    clientSecret,
    code,
    redirectUri
  });

  process.stdout.write("Exchanging short-lived token for a long-lived token...\n");
  const longLived = await client.getLongLivedAccessToken(shortLived.access_token, clientSecret);

  upsertEnvFile(envFilePath, {
    THREADS_ACCESS_TOKEN: longLived.access_token,
    THREADS_APP_ID: clientId,
    THREADS_APP_SECRET: clientSecret,
    THREADS_REDIRECT_URI: redirectUri
  });

  process.stdout.write(`Saved THREADS_ACCESS_TOKEN to ${envFilePath}\n`);
  process.stdout.write(`Token preview: ${previewToken(longLived.access_token)}\n`);

  if (typeof longLived.expires_in === "number") {
    process.stdout.write(`Token expires in ${longLived.expires_in} seconds.\n`);
  }
}

main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});
