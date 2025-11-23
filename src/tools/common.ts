import { z } from "zod";

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import type { ThreadsClient } from "../threads/client.js";
import type { ThreadsApiError, ThreadsConfig } from "../threads/types.js";

export type ToolDeps = {
  client: ThreadsClient;
  config: ThreadsConfig;
};

export const replyControlSchema = z.enum([
  "everyone",
  "accounts_you_follow",
  "mentioned_only",
  "parent_post_author_only",
  "followers_only"
]);

export const textEntitySchema = z.object({
  entityType: z.enum(["SPOILER"]),
  offset: z.number().int().min(0),
  length: z.number().int().positive()
});

export const pollAttachmentSchema = z
  .object({
    optionA: z.string().min(1),
    optionB: z.string().min(1),
    optionC: z.string().min(1).optional(),
    optionD: z.string().min(1).optional()
  })
  .strict();

export const textAttachmentStylingSchema = z.object({
  offset: z.number().int().min(0),
  length: z.number().int().positive(),
  stylingInfo: z.array(z.enum(["bold", "italic"])).min(1)
});

export const textAttachmentSchema = z
  .object({
    plaintext: z.string().min(1),
    linkAttachmentUrl: z.string().url().optional(),
    textWithStylingInfo: z.array(textAttachmentStylingSchema).optional()
  })
  .strict();

export const gifAttachmentSchema = z
  .object({
    gifId: z.string().min(1),
    provider: z.enum(["TENOR"])
  })
  .strict();

export const mediaItemBaseSchema = z.object({
  altText: z.string().max(1000).optional(),
  isSpoilerMedia: z.boolean().optional()
});

export const paginationSchema = z.object({
  limit: z.number().int().positive().max(100).optional(),
  before: z.string().optional(),
  after: z.string().optional(),
  since: z.string().optional(),
  until: z.string().optional(),
  reverse: z.boolean().optional()
});

export const searchTypeSchema = z.enum(["TOP", "RECENT"]);
export const approvalStatusSchema = z.enum(["pending", "ignored"]).optional();
export const locationFieldsSchema = z.array(z.string().min(1)).optional();

export const meFieldsSchema = z.array(z.string().min(1)).optional();
export const threadFieldsSchema = z.array(z.string().min(1)).optional();
export const threadMetricsSchema = z.array(z.enum(["views", "likes", "replies", "reposts", "quotes", "shares"])).min(1);
export const userMetricsSchema = z
  .array(z.enum(["views", "likes", "replies", "reposts", "quotes", "clicks", "followers_count", "follower_demographics"]))
  .min(1);

export const defaultMeFields = [
  "id",
  "username",
  "name",
  "is_verified",
  "threads_profile_picture_url",
  "threads_biography",
  "profile_picture_url",
  "recently_searched_keywords",
  "is_eligible_for_geo_gating"
];

export const defaultThreadFields = [
  "id",
  "media_product_type",
  "media_type",
  "media_url",
  "gif_url",
  "permalink",
  "owner",
  "username",
  "text",
  "timestamp",
  "shortcode",
  "thumbnail_url",
  "children",
  "is_quote_post",
  "quoted_post",
  "reposted_post",
  "has_replies",
  "alt_text",
  "link_attachment_url",
  "poll_attachment{option_a,option_b,option_c,option_d,option_a_votes_percentage,option_b_votes_percentage,option_c_votes_percentage,option_d_votes_percentage,expiration_timestamp}",
  "location_id",
  "topic_tag",
  "is_verified",
  "profile_picture_url"
];

export const defaultReplyFields = [
  "id",
  "text",
  "timestamp",
  "media_product_type",
  "media_type",
  "media_url",
  "gif_url",
  "permalink",
  "shortcode",
  "thumbnail_url",
  "username",
  "children",
  "is_quote_post",
  "quoted_post",
  "reposted_post",
  "alt_text",
  "link_attachment_url",
  "has_replies",
  "is_reply",
  "is_reply_owned_by_me",
  "root_post",
  "replied_to",
  "hide_status",
  "reply_audience",
  "poll_attachment{option_a,option_b,option_c,option_d,option_a_votes_percentage,option_b_votes_percentage,option_c_votes_percentage,option_d_votes_percentage,expiration_timestamp}",
  "location_id",
  "topic_tag",
  "is_verified",
  "profile_picture_url",
  "reply_approval_status"
];

export const defaultLocationFields = [
  "id",
  "address",
  "city",
  "country",
  "name",
  "latitude",
  "longitude",
  "postal_code"
];

export function ok<T extends Record<string, unknown>>(output: T) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(output, null, 2)
      }
    ],
    structuredContent: output
  };
}

export function fail(error: unknown, context?: Record<string, unknown>) {
  const base = normalizeError(error);
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(
          {
            error: base,
            ...(context ? { context } : {})
          },
          null,
          2
        )
      }
    ],
    structuredContent: {
      error: base,
      ...(context ? { context } : {})
    },
    isError: true
  };
}

export function normalizeError(error: unknown) {
  if (typeof error === "object" && error !== null && "name" in error && (error as { name?: string }).name === "ThreadsApiError") {
    const apiError = error as ThreadsApiError;
    return {
      name: apiError.name,
      message: apiError.message,
      status: apiError.status,
      code: apiError.code,
      subcode: apiError.subcode,
      type: apiError.type,
      traceId: apiError.traceId,
      isTransient: apiError.isTransient,
      isRateLimited: apiError.isRateLimited,
      isPermissionError: apiError.isPermissionError,
      isAuthError: apiError.isAuthError
    };
  }

  if (error instanceof Error) {
    return {
      name: error.name,
      message: error.message
    };
  }

  return {
    name: "Error",
    message: String(error)
  };
}

export function registerToolGroup(
  server: McpServer,
  register: (server: McpServer) => void
): void {
  register(server);
}
