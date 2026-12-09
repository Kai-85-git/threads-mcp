import { afterEach, describe, expect, it, vi } from "vitest";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { registerDraftTools } from "../src/tools/drafts.js";
import { registerTools } from "../src/tools/index.js";

type JsonSchema = {
  type?: string;
  const?: unknown;
  enum?: unknown[];
  properties?: Record<string, JsonSchema>;
  anyOf?: JsonSchema[];
  oneOf?: JsonSchema[];
  allOf?: JsonSchema[];
};

const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  await Promise.all(closers.splice(0).map((close) => close()));
});

// Connects a real server to a real client, so the test sees what an MCP client is told.
async function connect(threadsClient: Record<string, unknown> = {}) {
  const server = new McpServer({ name: "threads-mcp-test", version: "0.0.0" });
  registerTools(server, { client: threadsClient as never, config: {} as never }, {
    enableAuthTools: true,
    enableWriteTools: true
  });
  registerDraftTools(server, {} as never, threadsClient as never, true);

  const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "threads-mcp-test-client", version: "0.0.0" });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  closers.push(async () => {
    await client.close();
    await server.close();
  });
  return client;
}

function variantsOf(schema: JsonSchema | undefined): JsonSchema[] {
  return schema?.oneOf ?? schema?.anyOf ?? [];
}

function kindOf(variant: JsonSchema): unknown {
  const kind = variant.properties?.kind;
  return kind?.const ?? kind?.enum?.[0];
}

describe("tools/list as seen by an MCP client", () => {
  it("advertises every tool input as a plain object", async () => {
    const client = await connect();
    const { tools } = await client.listTools();

    expect(tools.length).toBeGreaterThan(30);
    for (const tool of tools) {
      const schema = tool.inputSchema as JsonSchema;
      expect(schema.type, tool.name).toBe("object");
      for (const keyword of ["anyOf", "oneOf", "allOf"]) {
        expect(schema, `${tool.name} must not use ${keyword} at the top level`).not.toHaveProperty(keyword);
      }
    }
  });

  it("leaves properties empty only for the tools that take no arguments", async () => {
    const client = await connect();
    const { tools } = await client.listTools();

    const withoutProperties = tools
      .filter((tool) => Object.keys((tool.inputSchema as JsonSchema).properties ?? {}).length === 0)
      .map((tool) => tool.name)
      .sort();

    expect(withoutProperties).toEqual(["get_publishing_limit", "validate_setup"]);
  });

  it.each(["create_thread_container", "create_and_publish_thread"])(
    "tells the client about content.kind and the media fields of %s",
    async (name) => {
      const client = await connect();
      const { tools } = await client.listTools();
      const tool = tools.find((entry) => entry.name === name);
      const content = (tool?.inputSchema as JsonSchema).properties?.content;
      const variants = variantsOf(content);

      expect(variants.map(kindOf).sort()).toEqual(["carousel", "image", "reply", "text", "video"]);
      const image = variants.find((variant) => kindOf(variant) === "image");
      expect(image?.properties).toHaveProperty("imageUrl");
      expect(tool?.description).toContain("content.kind");
    }
  );

  it("accepts the advertised shape and rejects the old top-level shape", async () => {
    const createMediaContainer = vi.fn().mockResolvedValue({ id: "container-1" });
    const client = await connect({ createMediaContainer });

    const accepted = await client.callTool({
      name: "create_thread_container",
      arguments: { content: { kind: "text", text: "hello" } }
    });
    expect(accepted.isError).toBeFalsy();
    expect(accepted.structuredContent).toMatchObject({ containerId: "container-1" });

    const rejected = await client.callTool({
      name: "create_thread_container",
      arguments: { kind: "text", text: "hello" }
    });
    expect(rejected.isError).toBe(true);
    expect(createMediaContainer).toHaveBeenCalledTimes(1);
  });

  it("keeps rejecting autoPublishText for create_and_publish_thread inside content", async () => {
    const createMediaContainer = vi.fn().mockResolvedValue({ id: "container-2" });
    const client = await connect({ createMediaContainer });

    const result = await client.callTool({
      name: "create_and_publish_thread",
      arguments: { content: { kind: "text", text: "hello", autoPublishText: true } }
    });

    expect(result.isError).toBe(true);
    expect(createMediaContainer).not.toHaveBeenCalled();
  });
});
