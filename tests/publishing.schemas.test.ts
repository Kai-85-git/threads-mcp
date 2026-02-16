import { describe, expect, it } from "vitest";

import { publishThreadInputSchema } from "../src/tools/publishing.js";

describe("publishThreadInputSchema", () => {
  it("accepts a text post", () => {
    const parsed = publishThreadInputSchema.parse({
      kind: "text",
      text: "hello threads",
      quotePostId: "987",
      allowlistedCountryCodes: ["US", "NL"]
    });

    expect(parsed.kind).toBe("text");
  });

  it("accepts an image post", () => {
    const parsed = publishThreadInputSchema.parse({
      kind: "image",
      imageUrl: "https://example.com/image.jpg"
    });

    expect(parsed.kind).toBe("image");
  });

  it("accepts a video post", () => {
    const parsed = publishThreadInputSchema.parse({
      kind: "video",
      videoUrl: "https://example.com/video.mp4"
    });

    expect(parsed.kind).toBe("video");
  });

  it("accepts a carousel post", () => {
    const parsed = publishThreadInputSchema.parse({
      kind: "carousel",
      children: [
        {
          mediaType: "image",
          imageUrl: "https://example.com/1.jpg"
        },
        {
          mediaType: "video",
          videoUrl: "https://example.com/2.mp4"
        }
      ]
    });

    expect(parsed.kind).toBe("carousel");
  });

  it("accepts a reply post", () => {
    const parsed = publishThreadInputSchema.parse({
      kind: "reply",
      text: "reply body",
      replyToId: "123"
    });

    expect(parsed.kind).toBe("reply");
  });

  it("rejects text without text or link attachment", () => {
    const result = publishThreadInputSchema.safeParse({
      kind: "text"
    });

    expect(result.success).toBe(false);
  });

  it("rejects incompatible link and poll attachments", () => {
    const result = publishThreadInputSchema.safeParse({
      kind: "text",
      linkAttachment: "https://example.com",
      pollAttachment: {
        optionA: "a",
        optionB: "b"
      }
    });

    expect(result.success).toBe(false);
  });

  it("rejects a carousel with fewer than two items", () => {
    const result = publishThreadInputSchema.safeParse({
      kind: "carousel",
      children: [
        {
          mediaType: "image",
          imageUrl: "https://example.com/1.jpg"
        }
      ]
    });

    expect(result.success).toBe(false);
  });
});
