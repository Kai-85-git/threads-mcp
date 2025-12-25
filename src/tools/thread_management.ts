import { z } from "zod";

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import type { ThreadsClient } from "../threads/client.js";
import { fail, ok } from "./common.js";

export function registerThreadManagementTools(server: McpServer, deps: { client: ThreadsClient }): void {
  server.registerTool(
    "delete_thread",
    {
      title: "Delete Thread",
      description: "Delete a Threads post owned by the authenticated user.",
      inputSchema: z.object({
        threadId: z.string().min(1)
      })
    },
    async ({ threadId }) => {
      try {
        const result = await deps.client.deleteThread(threadId);
        return ok({
          threadId,
          ...result
        });
      } catch (error) {
        return fail(error, { threadId });
      }
    }
  );
}
