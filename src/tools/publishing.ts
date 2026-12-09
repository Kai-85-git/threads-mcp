import { z } from "zod";

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import type { ThreadsClient } from "../threads/client.js";
import { fail, gifAttachmentSchema, ok, pollAttachmentSchema, replyControlSchema, textAttachmentSchema, textEntitySchema } from "./common.js";

const commonPublishFields = {
  text: z.string().max(500).optional(),
  replyControl: replyControlSchema.optional(),
  replyToId: z.string().min(1).optional(),
  quotePostId: z.string().min(1).optional(),
  topicTag: z.string().min(1).max(100).optional(),
  locationId: z.string().min(1).optional(),
  textEntities: z.array(textEntitySchema).optional(),
  allowlistedCountryCodes: z.array(z.string().regex(/^[A-Z]{2}$/)).min(1).max(50).optional()
};

const textPublishSchema = z.object({
  kind: z.literal("text"),
  ...commonPublishFields,
  linkAttachment: z.string().url().optional(),
  pollAttachment: pollAttachmentSchema.optional(),
  textAttachment: textAttachmentSchema.optional(),
  gifAttachment: gifAttachmentSchema.optional(),
  enableReplyApprovals: z.boolean().optional(),
  autoPublishText: z.boolean().optional(),
  isGhostPost: z.boolean().optional()
});

const imagePublishSchema = z.object({
  kind: z.literal("image"),
  ...commonPublishFields,
  imageUrl: z.string().url(),
  altText: z.string().max(1000).optional(),
  isSpoilerMedia: z.boolean().optional()
});

const videoPublishSchema = z.object({
  kind: z.literal("video"),
  ...commonPublishFields,
  videoUrl: z.string().url(),
  altText: z.string().max(1000).optional(),
  isSpoilerMedia: z.boolean().optional()
});

const carouselItemSchema = z.discriminatedUnion("mediaType", [
  z.object({
    mediaType: z.literal("image"),
    imageUrl: z.string().url(),
    altText: z.string().max(1000).optional(),
    isSpoilerMedia: z.boolean().optional()
  }),
  z.object({
    mediaType: z.literal("video"),
    videoUrl: z.string().url(),
    altText: z.string().max(1000).optional(),
    isSpoilerMedia: z.boolean().optional()
  })
]);

const carouselPublishSchema = z.object({
  kind: z.literal("carousel"),
  ...commonPublishFields,
  children: z.array(carouselItemSchema).min(2).max(10)
});

const replyPublishSchema = z.object({
  kind: z.literal("reply"),
  text: z.string().min(1).max(500),
  replyToId: z.string().min(1),
  replyControl: replyControlSchema.optional(),
  topicTag: z.string().min(1).max(100).optional(),
  locationId: z.string().min(1).optional(),
  textEntities: z.array(textEntitySchema).optional(),
  linkAttachment: z.string().url().optional(),
  pollAttachment: pollAttachmentSchema.optional(),
  textAttachment: textAttachmentSchema.optional(),
  gifAttachment: gifAttachmentSchema.optional(),
  enableReplyApprovals: z.boolean().optional(),
  autoPublishText: z.boolean().optional(),
  isGhostPost: z.boolean().optional()
});

export const publishThreadInputSchema = z.discriminatedUnion("kind", [
  textPublishSchema,
  imagePublishSchema,
  videoPublishSchema,
  carouselPublishSchema,
  replyPublishSchema
]).superRefine((value, ctx) => {
  if (value.kind !== "text") {
    return;
  }

  if (!value.text && !value.linkAttachment) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "text or linkAttachment is required for text posts",
      path: ["text"]
    });
  }

  if (value.linkAttachment && value.pollAttachment) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "linkAttachment is not compatible with pollAttachment",
      path: ["linkAttachment"]
    });
  }

  if (value.textAttachment && value.pollAttachment) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "textAttachment is not compatible with pollAttachment",
      path: ["textAttachment"]
    });
  }
});

export type PublishThreadInput = z.infer<typeof publishThreadInputSchema>;

function serializeTextInput(input: z.infer<typeof textPublishSchema> | z.infer<typeof replyPublishSchema>) {
  return {
    mediaType: "TEXT",
    text: input.text,
    replyControl: input.replyControl,
    replyToId: input.replyToId,
    quotePostId: input.kind === "text" ? input.quotePostId : undefined,
    topicTag: input.topicTag,
    locationId: input.locationId,
    allowlistedCountryCodes: input.kind === "text" ? input.allowlistedCountryCodes : undefined,
    linkAttachment: input.linkAttachment,
    pollAttachment: input.pollAttachment
      ? {
          option_a: input.pollAttachment.optionA,
          option_b: input.pollAttachment.optionB,
          option_c: input.pollAttachment.optionC,
          option_d: input.pollAttachment.optionD
        }
      : undefined,
    textAttachment: input.textAttachment
      ? {
          plaintext: input.textAttachment.plaintext,
          link_attachment_url: input.textAttachment.linkAttachmentUrl,
          text_with_styling_info: input.textAttachment.textWithStylingInfo?.map((entry) => ({
            offset: entry.offset,
            length: entry.length,
            styling_info: entry.stylingInfo
          }))
        }
      : undefined,
    gifAttachment: input.gifAttachment
      ? {
          gif_id: input.gifAttachment.gifId,
          provider: input.gifAttachment.provider
        }
      : undefined,
    textEntities: input.textEntities?.map((entry) => ({
      entity_type: entry.entityType,
      offset: entry.offset,
      length: entry.length
    })),
    enableReplyApprovals: input.enableReplyApprovals,
    autoPublishText: input.autoPublishText,
    isGhostPost: input.isGhostPost
  };
}

function summarizeCreate(input: PublishThreadInput, containerId: string, extra?: Record<string, unknown>) {
  return {
    containerId,
    requestSummary: {
      kind: input.kind,
      replyToId: "replyToId" in input ? input.replyToId : undefined,
      quotePostId: "quotePostId" in input ? input.quotePostId : undefined,
      hasText: "text" in input ? Boolean(input.text) : false,
      topicTag: "topicTag" in input ? input.topicTag : undefined,
      locationId: "locationId" in input ? input.locationId : undefined,
      ...extra
    }
  };
}

export async function createContainer(client: ThreadsClient, input: PublishThreadInput) {
  if (input.kind === "text" || input.kind === "reply") {
    const payload = serializeTextInput(input);
    const result = await client.createMediaContainer(payload);
    return summarizeCreate(input, result.id);
  }

  if (input.kind === "image") {
    const result = await client.createMediaContainer({
      mediaType: "IMAGE",
      text: input.text,
      imageUrl: input.imageUrl,
      altText: input.altText,
      replyControl: input.replyControl,
      replyToId: input.replyToId,
      quotePostId: input.quotePostId,
      topicTag: input.topicTag,
      locationId: input.locationId,
      allowlistedCountryCodes: input.allowlistedCountryCodes,
      textEntities: input.textEntities?.map((entry) => ({
        entity_type: entry.entityType,
        offset: entry.offset,
        length: entry.length
      })),
      isSpoilerMedia: input.isSpoilerMedia
    });
    return summarizeCreate(input, result.id);
  }

  if (input.kind === "video") {
    const result = await client.createMediaContainer({
      mediaType: "VIDEO",
      text: input.text,
      videoUrl: input.videoUrl,
      altText: input.altText,
      replyControl: input.replyControl,
      replyToId: input.replyToId,
      quotePostId: input.quotePostId,
      topicTag: input.topicTag,
      locationId: input.locationId,
      allowlistedCountryCodes: input.allowlistedCountryCodes,
      textEntities: input.textEntities?.map((entry) => ({
        entity_type: entry.entityType,
        offset: entry.offset,
        length: entry.length
      })),
      isSpoilerMedia: input.isSpoilerMedia
    });
    return summarizeCreate(input, result.id);
  }

  const childContainerIds: string[] = [];
  for (const item of input.children) {
    const child = await client.createMediaContainer(
      item.mediaType === "image"
        ? {
            mediaType: "IMAGE",
            imageUrl: item.imageUrl,
            isCarouselItem: true,
            altText: item.altText,
            isSpoilerMedia: item.isSpoilerMedia
          }
        : {
            mediaType: "VIDEO",
            videoUrl: item.videoUrl,
            isCarouselItem: true,
            altText: item.altText,
            isSpoilerMedia: item.isSpoilerMedia
          }
    );
    childContainerIds.push(child.id);
  }

  const parent = await client.createMediaContainer({
    mediaType: "CAROUSEL",
    children: childContainerIds,
    text: input.text,
    replyControl: input.replyControl,
    replyToId: input.replyToId,
    quotePostId: input.quotePostId,
    topicTag: input.topicTag,
    locationId: input.locationId,
    allowlistedCountryCodes: input.allowlistedCountryCodes,
    textEntities: input.textEntities?.map((entry) => ({
      entity_type: entry.entityType,
      offset: entry.offset,
      length: entry.length
    }))
  });

  return summarizeCreate(input, parent.id, { childContainerIds });
}

export function registerPublishingTools(server: McpServer, deps: { client: ThreadsClient }): void {
  server.registerTool(
    "create_thread_container",
    {
      title: "Create Thread Container",
      description: "Create a Threads media container using only officially documented publish parameters. Put the post in `content` and choose its type with `content.kind` (text, image, video, carousel, or reply). Example: {\"content\": {\"kind\": \"text\", \"text\": \"Hello\"}}",
      // MCP clients are only told about object schemas, so the union is nested under one key.
      inputSchema: z.object({ content: publishThreadInputSchema })
    },
    async ({ content }) => {
      try {
        return ok(await createContainer(deps.client, content));
      } catch (error) {
        return fail(error);
      }
    }
  );

  server.registerTool(
    "publish_thread",
    {
      title: "Publish Thread",
      description: "Publish a previously created Threads media container.",
      inputSchema: z.object({
        creationId: z.string().min(1)
      })
    },
    async ({ creationId }) => {
      try {
        await deps.client.waitForContainerReady(creationId);
        const result = await deps.client.publishThread(creationId);
        return ok({
          creationId,
          threadId: result.id
        });
      } catch (error) {
        return fail(error, { creationId });
      }
    }
  );

  server.registerTool(
    "create_and_publish_thread",
    {
      title: "Create And Publish Thread",
      description: "Create a Threads container and then publish it, returning both IDs. Put the post in `content` and choose its type with `content.kind` (text, image, video, carousel, or reply). Example: {\"content\": {\"kind\": \"text\", \"text\": \"Hello\"}}",
      inputSchema: z.object({
        content: publishThreadInputSchema.superRefine((value, ctx) => {
          if ((value.kind === "text" || value.kind === "reply") && value.autoPublishText) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: "autoPublishText cannot be used with create_and_publish_thread because this tool already performs the publish step",
              path: ["autoPublishText"]
            });
          }
        })
      })
    },
    async ({ content }) => {
      try {
        const container = await createContainer(deps.client, content);
        await deps.client.waitForContainerReady(container.containerId);
        const publishResult = await deps.client.publishThread(container.containerId);

        return ok({
          ...container,
          threadId: publishResult.id
        });
      } catch (error) {
        return fail(error);
      }
    }
  );

  server.registerTool(
    "repost_thread",
    {
      title: "Repost Thread",
      description: "Create a repost container for a published Threads post and publish it immediately.",
      inputSchema: z.object({
        threadId: z.string().min(1)
      })
    },
    async ({ threadId }) => {
      try {
        const container = await deps.client.createRepostContainer(threadId);
        await deps.client.waitForContainerReady(container.id);
        const publishResult = await deps.client.publishThread(container.id);

        return ok({
          sourceThreadId: threadId,
          containerId: container.id,
          threadId: publishResult.id
        });
      } catch (error) {
        return fail(error, { threadId });
      }
    }
  );
}
