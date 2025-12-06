import { z } from "zod";

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import type { ThreadsClient } from "../threads/client.js";
import { defaultMeFields, defaultThreadFields, fail, meFieldsSchema, ok, paginationSchema, threadFieldsSchema } from "./common.js";
import { extractPaging, toPaginationQuery } from "../threads/client.js";

export function registerProfileTools(server: McpServer, deps: { client: ThreadsClient }): void {
  server.registerTool(
    "get_me",
    {
      title: "Get Me",
      description: "Return the authenticated Threads profile.",
      inputSchema: z.object({
        fields: meFieldsSchema
      })
    },
    async ({ fields }) => {
      try {
        const profile = await deps.client.getMe(fields ?? defaultMeFields);
        return ok({ profile });
      } catch (error) {
        return fail(error);
      }
    }
  );

  server.registerTool(
    "get_profile",
    {
      title: "Get Profile",
      description: "Look up a public Threads profile by exact username.",
      inputSchema: z.object({
        username: z.string().min(1)
      })
    },
    async ({ username }) => {
      try {
        const profile = await deps.client.getProfileByUsername(username);
        return ok({ profile });
      } catch (error) {
        return fail(error, { username });
      }
    }
  );

  server.registerTool(
    "get_profile_threads",
    {
      title: "Get Profile Threads",
      description: "Return a paginated list of public posts for an exact Threads username.",
      inputSchema: paginationSchema.extend({
        username: z.string().min(1),
        fields: threadFieldsSchema
      })
    },
    async ({ username, fields, ...pagination }) => {
      try {
        const response = await deps.client.getProfileThreads(username, {
          fields: fields ?? defaultThreadFields,
          ...toPaginationQuery(pagination)
        });
        return ok({
          data: response.data,
          paging: extractPaging(response.paging)
        });
      } catch (error) {
        return fail(error, { username });
      }
    }
  );

  server.registerTool(
    "get_publishing_limit",
    {
      title: "Get Publishing Limit",
      description: "Return the current Threads publishing quota information for the authenticated account.",
      inputSchema: z.object({})
    },
    async () => {
      try {
        const limit = await deps.client.getPublishingLimit();
        return ok({ publishingLimit: limit });
      } catch (error) {
        return fail(error);
      }
    }
  );
}
