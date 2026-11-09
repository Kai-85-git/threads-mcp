#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { loadThreadsConfig } from "./threads/config.js";
import { ThreadsClient } from "./threads/client.js";
import { loadEnvFile } from "./threads/env.js";
import { registerTools } from "./tools/index.js";
import { DraftStore } from "./drafts/store.js";
import { publishDueDrafts } from "./drafts/publisher.js";
import { registerDraftTools } from "./tools/drafts.js";

async function main(): Promise<void> {
  loadEnvFile();
  const config = loadThreadsConfig();
  const client = new ThreadsClient(config);
  const drafts = new DraftStore();

  if (process.argv.includes("--run-due")) {
    const results = await publishDueDrafts(drafts, client);
    process.stdout.write(JSON.stringify({ results: results.map(({ id, status, threadId }) => ({ id, status, threadId })) }) + "\n");
    return;
  }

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
