import { z } from "zod";

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import type { ThreadsClient } from "../threads/client.js";
import { extractPaging, toPaginationQuery } from "../threads/client.js";
import { defaultThreadFields, fail, ok, paginationSchema, threadFieldsSchema } from "./common.js";

export function registerReadingTools(server: McpServer, deps: { client: ThreadsClient }): void {
  server.registerTool(
    "get_threads",
    {
      title: "Get Threads",
      description: "Return a paginated list of Threads posts for a user. Defaults to the authenticated user.",
      inputSchema: paginationSchema.extend({
        userId: z.string().min(1).optional(),
        fields: threadFieldsSchema
      })
    },
    async ({ userId, fields, ...pagination }) => {
      try {
        const response = await deps.client.getThreads(
          {
            fields: fields ?? defaultThreadFields,
            ...toPaginationQuery(pagination)
          },
          userId
        );

        return ok({
          data: response.data,
          paging: extractPaging(response.paging)
        });
      } catch (error) {
        return fail(error, { userId });
      }
    }
  );

  server.registerTool(
    "get_thread",
    {
      title: "Get Thread",
      description: "Return a single Threads post by ID.",
      inputSchema: z.object({
        threadId: z.string().min(1),
        fields: threadFieldsSchema
      })
    },
    async ({ threadId, fields }) => {
      try {
        const thread = await deps.client.getThread(threadId, fields ?? defaultThreadFields);
        return ok({ thread });
      } catch (error) {
        return fail(error, { threadId });
      }
    }
  );
}
