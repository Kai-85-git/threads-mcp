#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { loadThreadsConfig } from "./threads/config.js";
import { ThreadsClient } from "./threads/client.js";
import { loadEnvFile } from "./threads/env.js";
import { registerTools } from "./tools/index.js";
import { DraftStore } from "./drafts/store.js";
import { runDue } from "./drafts/run-due.js";
import { registerDraftTools } from "./tools/drafts.js";

// One scheduler run. It loads its own settings so that a broken setting is recorded too.
async function runDueOnce(): Promise<void> {
  const result = await runDue();
  if (result.outcome === "failed") {
    process.stderr.write(`予約投稿を実行できませんでした。${result.error}\n`);
    process.exitCode = 1;
    return;
  }
  if (result.outcome === "skipped") {
    process.stdout.write(JSON.stringify({ results: [], skipped: "another run is in progress" }) + "\n");
    return;
  }
  process.stdout.write(JSON.stringify({ results: result.results.map(({ id, status, threadId }) => ({ id, status, threadId })) }) + "\n");
  if (!result.recorded) {
    process.stderr.write("実行結果を scheduler-status.json に記録できませんでした。保存先のフォルダーに書き込めるか確認してください。\n");
  }
}

async function main(): Promise<void> {
  if (process.argv.includes("--run-due")) {
    await runDueOnce();
    return;
  }

  loadEnvFile();
  const config = loadThreadsConfig();
  const client = new ThreadsClient(config);
  const drafts = new DraftStore();

  const enableScheduling = process.argv.includes("--enable-scheduling");
  const server = new McpServer(
    {
      name: "threads-mcp",
      version: "0.0.0"
    },
    {
      instructions: [
        "Use save_draft for local drafts. Local drafts work before Threads authentication.",
        "Reuse requestId when retrying a save, and fetch the latest revision before updating.",
        "Threads API operations require THREADS_ACCESS_TOKEN.",
        "If a tool result contains scheduler.warning, tell the user what it says: scheduled posts are not being published until it is resolved.",
        ...(enableScheduling
          ? ["Use schedule_draft only when the user requests future publication. Fetch the latest revision before scheduling."]
          : [])
      ].join(" ")
    }
  );

  registerTools(server, { client, config }, {
    enableAuthTools: process.argv.includes("--enable-auth-tools"),
    enableWriteTools: process.argv.includes("--enable-write-tools")
  });
  registerDraftTools(server, drafts, client, enableScheduling);

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((error) => {
  const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});
