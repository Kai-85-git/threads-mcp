import { z } from "zod";

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import type { ThreadsClient } from "../threads/client.js";
import { extractPaging, toPaginationQuery } from "../threads/client.js";
import { approvalStatusSchema, defaultReplyFields, fail, ok, paginationSchema, threadFieldsSchema } from "./common.js";

export function registerReplyTools(
  server: McpServer,
  deps: { client: ThreadsClient },
  enableWriteTools = false
): void {
  server.registerTool(
    "get_replies",
    {
      title: "Get Replies",
      description: "Return the top-level replies for a Threads post.",
      inputSchema: paginationSchema.extend({
        threadId: z.string().min(1),
        fields: threadFieldsSchema
      })
    },
    async ({ threadId, fields, ...pagination }) => {
      try {
        const response = await deps.client.getReplies(threadId, {
          fields: fields ?? defaultReplyFields,
          ...toPaginationQuery(pagination)
        });

        return ok({
          data: response.data,
          paging: extractPaging(response.paging)
        });
      } catch (error) {
        return fail(error, { threadId });
      }
    }
  );

  server.registerTool(
    "get_thread_conversation",
    {
      title: "Get Thread Conversation",
      description: "Return a flattened paginated conversation for a Threads post, including nested replies.",
      inputSchema: paginationSchema.extend({
        threadId: z.string().min(1),
        fields: threadFieldsSchema
      })
    },
    async ({ threadId, fields, ...pagination }) => {
      try {
        const response = await deps.client.getConversation(threadId, {
          fields: fields ?? defaultReplyFields,
          ...toPaginationQuery(pagination)
        });

        return ok({
          data: response.data,
          paging: extractPaging(response.paging)
        });
      } catch (error) {
        return fail(error, { threadId });
      }
    }
  );

  server.registerTool(
    "get_pending_replies",
    {
      title: "Get Pending Replies",
      description: "Return pending or ignored replies for a Threads post.",
      inputSchema: paginationSchema.extend({
        threadId: z.string().min(1),
        approvalStatus: approvalStatusSchema,
        fields: threadFieldsSchema
      })
    },
    async ({ threadId, approvalStatus, fields, ...pagination }) => {
      try {
        const response = await deps.client.getPendingReplies(threadId, {
          fields: fields ?? defaultReplyFields,
          approvalStatus,
          ...toPaginationQuery(pagination)
        });

        return ok({
          data: response.data,
          paging: extractPaging(response.paging)
        });
      } catch (error) {
        return fail(error, { threadId, approvalStatus });
      }
    }
  );

  if (!enableWriteTools) return;

  server.registerTool(
    "manage_reply",
    {
      title: "Manage Reply",
      description: "Hide or unhide a top-level reply using the official manage_reply endpoint.",
      inputSchema: z.object({
        replyId: z.string().min(1),
        action: z.enum(["hide", "unhide"])
      })
    },
    async ({ replyId, action }) => {
      try {
        const result = await deps.client.manageReply(replyId, action === "hide");
        return ok({
          replyId,
          action,
          success: result.success
        });
      } catch (error) {
        return fail(error, { replyId, action });
      }
    }
  );

  server.registerTool(
    "manage_pending_reply",
    {
      title: "Manage Pending Reply",
      description: "Approve or ignore a pending Threads reply.",
      inputSchema: z.object({
        replyId: z.string().min(1),
        action: z.enum(["approve", "ignore"])
      })
    },
    async ({ replyId, action }) => {
      try {
        const result = await deps.client.managePendingReply(replyId, action === "approve");
        return ok({
          replyId,
          action,
          success: result.success
        });
      } catch (error) {
        return fail(error, { replyId, action });
      }
    }
  );
}
