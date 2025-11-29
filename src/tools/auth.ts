import { z } from "zod";

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import type { ThreadsClient } from "../threads/client.js";
import type { ThreadsConfig } from "../threads/types.js";
import { fail, ok } from "./common.js";

function requireAppCredentials(config: ThreadsConfig, clientId?: string, clientSecret?: string) {
  const resolvedClientId = clientId ?? config.appId;
  const resolvedClientSecret = clientSecret ?? config.appSecret;

  if (!resolvedClientId || !resolvedClientSecret) {
    throw new Error("Threads app credentials are required. Provide clientId/clientSecret or set THREADS_APP_ID and THREADS_APP_SECRET.");
  }

  return {
    clientId: resolvedClientId,
    clientSecret: resolvedClientSecret
  };
}

export function registerAuthTools(
  server: McpServer,
  deps: {
    client: ThreadsClient;
    config: ThreadsConfig;
  }
): void {
  server.registerTool(
    "exchange_code_for_token",
    {
      title: "Exchange Code For Token",
      description: "Exchange a Threads authorization code for a short-lived user access token.",
      inputSchema: z.object({
        code: z.string().min(1),
        redirectUri: z.string().url(),
        clientId: z.string().min(1).optional(),
        clientSecret: z.string().min(1).optional()
      })
    },
    async ({ code, redirectUri, clientId, clientSecret }) => {
      try {
        const credentials = requireAppCredentials(deps.config, clientId, clientSecret);
        const token = await deps.client.exchangeCodeForToken({
          code,
          redirectUri,
          clientId: credentials.clientId,
          clientSecret: credentials.clientSecret
        });
        return ok({ token });
      } catch (error) {
        return fail(error);
      }
    }
  );

  server.registerTool(
    "get_long_lived_access_token",
    {
      title: "Get Long Lived Access Token",
      description: "Exchange a short-lived Threads user access token for a long-lived token.",
      inputSchema: z.object({
        shortLivedAccessToken: z.string().min(1),
        clientSecret: z.string().min(1).optional()
      })
    },
    async ({ shortLivedAccessToken, clientSecret }) => {
      try {
        const credentials = requireAppCredentials(deps.config, undefined, clientSecret);
        const token = await deps.client.getLongLivedAccessToken(shortLivedAccessToken, credentials.clientSecret);
        return ok({ token });
      } catch (error) {
        return fail(error);
      }
    }
  );

  server.registerTool(
    "refresh_access_token",
    {
      title: "Refresh Access Token",
      description: "Refresh an unexpired long-lived Threads user access token.",
      inputSchema: z.object({
        longLivedAccessToken: z.string().min(1)
      })
    },
    async ({ longLivedAccessToken }) => {
      try {
        const token = await deps.client.refreshAccessToken(longLivedAccessToken);
        return ok({ token });
      } catch (error) {
        return fail(error);
      }
    }
  );

  server.registerTool(
    "get_app_access_token",
    {
      title: "Get App Access Token",
      description: "Get a Threads app access token using client credentials.",
      inputSchema: z.object({
        clientId: z.string().min(1).optional(),
        clientSecret: z.string().min(1).optional()
      })
    },
    async ({ clientId, clientSecret }) => {
      try {
        const credentials = requireAppCredentials(deps.config, clientId, clientSecret);
        const token = await deps.client.getAppAccessToken(credentials.clientId, credentials.clientSecret);
        return ok({ token });
      } catch (error) {
        return fail(error);
      }
    }
  );
}
