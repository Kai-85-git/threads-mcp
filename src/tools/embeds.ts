import { z } from "zod";

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import type { ThreadsClient } from "../threads/client.js";
import type { ThreadsConfig } from "../threads/types.js";
import { fail, ok } from "./common.js";

export function registerEmbedTools(
  server: McpServer,
  deps: {
    client: ThreadsClient;
    config: ThreadsConfig;
  }
): void {
  server.registerTool(
    "get_oembed",
    {
      title: "Get oEmbed",
      description: "Retrieve oEmbed metadata for a Threads post URL.",
      inputSchema: z.object({
        url: z.string().url(),
        appAccessToken: z.string().min(1).optional()
      })
    },
    async ({ url, appAccessToken }) => {
      try {
        const token =
          appAccessToken ??
          (deps.config.appId && deps.config.appSecret
            ? (await deps.client.getAppAccessToken(deps.config.appId, deps.config.appSecret)).access_token
            : undefined);

        if (!token) {
          throw new Error("An app access token is required for oEmbed. Provide appAccessToken or set THREADS_APP_ID and THREADS_APP_SECRET.");
        }

        const oembed = await deps.client.getOEmbed(url, token);
        return ok({ oembed });
      } catch (error) {
        return fail(error, { url });
      }
    }
  );
}
