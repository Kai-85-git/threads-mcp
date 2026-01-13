import { z } from "zod";

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import type { ThreadsClient } from "../threads/client.js";
import { extractPaging } from "../threads/client.js";
import { fail, ok, threadMetricsSchema, userMetricsSchema } from "./common.js";

export function registerInsightTools(server: McpServer, deps: { client: ThreadsClient }): void {
  server.registerTool(
    "get_user_insights",
    {
      title: "Get User Insights",
      description: "Return official Threads account insights for the authenticated user or an explicit user ID.",
      inputSchema: z.object({
        userId: z.string().min(1).optional(),
        metrics: userMetricsSchema,
        breakdown: z.enum(["country", "city", "age", "gender"]).optional()
      })
    },
    async ({ userId, metrics, breakdown }) => {
      try {
        const response = await deps.client.getUserInsights(
          {
            metric: metrics,
            breakdown
          },
          userId
        );

        return ok({
          data: response.data,
          paging: extractPaging(response.paging)
        });
      } catch (error) {
        return fail(error, { userId, metrics, breakdown });
      }
    }
  );

  server.registerTool(
    "get_thread_insights",
    {
      title: "Get Thread Insights",
      description: "Return official Threads post insights for a specific thread ID.",
      inputSchema: z.object({
        threadId: z.string().min(1),
        metrics: threadMetricsSchema
      })
    },
    async ({ threadId, metrics }) => {
      try {
        const response = await deps.client.getThreadInsights(threadId, metrics);
        return ok({
          data: response.data,
          paging: extractPaging(response.paging)
        });
      } catch (error) {
        return fail(error, { threadId, metrics });
      }
    }
  );
}
