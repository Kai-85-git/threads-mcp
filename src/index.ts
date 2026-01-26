#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { loadThreadsConfig } from "./threads/config.js";
import { ThreadsClient } from "./threads/client.js";
import { loadEnvFile } from "./threads/env.js";
import { registerTools } from "./tools/index.js";

async function main(): Promise<void> {
  loadEnvFile();
  const config = loadThreadsConfig();
  const client = new ThreadsClient(config);

  const server = new McpServer(
    {
      name: "threads-mcp",
      version: "0.0.0"
    },
    {
      instructions:
        "Use these tools only for officially supported Threads API operations. Prefer validate_setup before write operations when access or scopes are uncertain. Publishing is a container-based workflow: create_thread_container, then publish_thread, or use create_and_publish_thread."
    }
  );

  registerTools(server, { client, config });

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((error) => {
  const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});
