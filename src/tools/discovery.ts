import { z } from "zod";

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import type { ThreadsClient } from "../threads/client.js";
import { extractPaging, toPaginationQuery } from "../threads/client.js";
import { defaultThreadFields, fail, ok, paginationSchema, searchTypeSchema, threadFieldsSchema } from "./common.js";

export function registerDiscoveryTools(server: McpServer, deps: { client: ThreadsClient }): void {
  server.registerTool(
    "search_threads",
    {
      title: "Search Threads",
      description: "Search public Threads posts by keyword using the official keyword_search endpoint.",
      inputSchema: paginationSchema.extend({
        query: z.string().min(1),
        searchType: searchTypeSchema.default("TOP"),
        fields: threadFieldsSchema
      })
    },
    async ({ query, searchType, fields, ...pagination }) => {
      try {
        const response = await deps.client.searchThreads({
          q: query,
          searchType,
          fields: fields ?? defaultThreadFields,
          ...toPaginationQuery(pagination)
        });

        return ok({
          data: response.data,
          paging: extractPaging(response.paging)
        });
      } catch (error) {
        return fail(error, { query, searchType });
      }
    }
  );

  server.registerTool(
    "get_mentions",
    {
      title: "Get Mentions",
      description: "Return Threads posts in which the authenticated user is mentioned.",
      inputSchema: paginationSchema.extend({
        fields: threadFieldsSchema
      })
    },
    async ({ fields, ...pagination }) => {
      try {
        const response = await deps.client.getMentions({
          fields: fields ?? defaultThreadFields,
          ...toPaginationQuery(pagination)
        });

        return ok({
          data: response.data,
          paging: extractPaging(response.paging)
        });
      } catch (error) {
        return fail(error);
      }
    }
  );
}
