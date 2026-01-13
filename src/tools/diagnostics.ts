import { z } from "zod";

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { previewToken } from "../threads/config.js";
import type { ThreadsClient } from "../threads/client.js";
import type { ScopeCheck, ThreadsConfig, ValidateSetupResult } from "../threads/types.js";
import { ThreadsApiError } from "../threads/types.js";
import { defaultMeFields, fail, ok } from "./common.js";

function missingScopeDetail(error: ThreadsApiError, scope: string): ScopeCheck {
  return {
    status: "missing",
    detail: `The token appears to be missing ${scope} or the app does not have access to the probed endpoint.`,
    traceId: error.traceId
  };
}

export function registerDiagnosticTools(
  server: McpServer,
  deps: {
    client: ThreadsClient;
    config: ThreadsConfig;
  }
): void {
  server.registerTool(
    "validate_setup",
    {
      title: "Validate Setup",
      description: "Validate the Threads token, account access, and infer supported scope families using safe endpoint probes.",
      inputSchema: z.object({})
    },
    async () => {
      try {
        const result: ValidateSetupResult = {
          tokenConfigured: Boolean(deps.config.accessToken),
          apiBaseUrl: deps.config.apiBaseUrl,
          userId: deps.config.userId,
          appIdConfigured: Boolean(deps.config.appId),
          appSecretConfigured: Boolean(deps.config.appSecret),
          tokenDiagnostics: {
            present: Boolean(deps.config.accessToken),
            preview: deps.config.accessToken ? previewToken(deps.config.accessToken) : null
          },
          account: {
            ok: false
          },
          scopeChecks: {
            threads_basic: {
              status: "unverified",
              detail: "Not checked"
            },
            threads_content_publish: {
              status: "unverified",
              detail: "Not checked"
            },
            threads_read_replies: {
              status: "unverified",
              detail: "Not checked"
            },
            threads_manage_replies: {
              status: "unverified",
              detail: "No safe non-destructive probe is performed for manage_reply in v1."
            },
            threads_manage_insights: {
              status: "unverified",
              detail: "Not checked"
            },
            threads_keyword_search: {
              status: "unverified",
              detail: "Not checked"
            },
            threads_profile_discovery: {
              status: "unverified",
              detail: "Not checked"
            },
            threads_location_tagging: {
              status: "unverified",
              detail: "Not checked"
            },
            app_credentials: {
              status: deps.config.appId && deps.config.appSecret ? "available" : "unverified",
              detail:
                deps.config.appId && deps.config.appSecret
                  ? "THREADS_APP_ID and THREADS_APP_SECRET are configured."
                  : "THREADS_APP_ID and THREADS_APP_SECRET are not both configured."
            }
          }
        };

        try {
          const me = await deps.client.getMe(defaultMeFields);
          result.account = {
            ok: true,
            id: me.id,
            username: me.username
          };
          result.scopeChecks.threads_basic = {
            status: "available",
            detail: "Authenticated profile lookup succeeded."
          };
        } catch (error) {
          if (error instanceof ThreadsApiError) {
            result.account = {
              ok: false,
              error: error.message,
              traceId: error.traceId
            };
            result.scopeChecks.threads_basic = missingScopeDetail(error, "threads_basic");
          } else {
            throw error;
          }
        }

        try {
          await deps.client.getPublishingLimit();
          result.scopeChecks.threads_content_publish = {
            status: "available",
            detail: "Publishing limit probe succeeded."
          };
        } catch (error) {
          if (error instanceof ThreadsApiError && error.isPermissionError) {
            result.scopeChecks.threads_content_publish = missingScopeDetail(error, "threads_content_publish");
          } else {
            throw error;
          }
        }

        try {
          await deps.client.probeReadRepliesScope();
          result.scopeChecks.threads_read_replies = {
            status: "available",
            detail: "Reply listing probe succeeded."
          };
        } catch (error) {
          if (error instanceof ThreadsApiError && error.isPermissionError) {
            result.scopeChecks.threads_read_replies = missingScopeDetail(error, "threads_read_replies");
          } else {
            throw error;
          }
        }

        try {
          await deps.client.getUserInsights({
            metric: ["followers_count"]
          });
          result.scopeChecks.threads_manage_insights = {
            status: "available",
            detail: "User insights probe succeeded."
          };
        } catch (error) {
          if (error instanceof ThreadsApiError && error.isPermissionError) {
            result.scopeChecks.threads_manage_insights = missingScopeDetail(error, "threads_manage_insights");
          } else {
            throw error;
          }
        }

        try {
          await deps.client.searchThreads({
            q: "threads",
            searchType: "TOP",
            limit: 1,
            fields: ["id"]
          });
          result.scopeChecks.threads_keyword_search = {
            status: "available",
            detail: "Keyword search probe succeeded."
          };
        } catch (error) {
          if (error instanceof ThreadsApiError && error.isPermissionError) {
            result.scopeChecks.threads_keyword_search = missingScopeDetail(error, "threads_keyword_search");
          } else {
            throw error;
          }
        }

        try {
          await deps.client.getProfileThreads("threads", {
            fields: ["id"],
            limit: 1
          });
          result.scopeChecks.threads_profile_discovery = {
            status: "available",
            detail: "Public profile posts probe succeeded."
          };
        } catch (error) {
          if (error instanceof ThreadsApiError && error.isPermissionError) {
            result.scopeChecks.threads_profile_discovery = missingScopeDetail(error, "threads_profile_discovery");
          } else {
            throw error;
          }
        }

        try {
          await deps.client.searchLocations({
            q: "Menlo Park",
            fields: ["id"],
            latitude: 37.4529598,
            longitude: -122.1817252
          });
          result.scopeChecks.threads_location_tagging = {
            status: "available",
            detail: "Location search probe succeeded."
          };
        } catch (error) {
          if (error instanceof ThreadsApiError && error.isPermissionError) {
            result.scopeChecks.threads_location_tagging = missingScopeDetail(error, "threads_location_tagging");
          } else {
            throw error;
          }
        }

        return ok(result);
      } catch (error) {
        return fail(error);
      }
    }
  );
}
