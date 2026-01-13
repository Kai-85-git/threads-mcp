import { z } from "zod";

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import type { ThreadsClient } from "../threads/client.js";
import { extractPaging } from "../threads/client.js";
import { defaultLocationFields, fail, locationFieldsSchema, ok } from "./common.js";

export function registerLocationTools(server: McpServer, deps: { client: ThreadsClient }): void {
  server.registerTool(
    "search_locations",
    {
      title: "Search Locations",
      description: "Search Threads locations using the official location_search endpoint.",
      inputSchema: z.object({
        query: z.string().min(1),
        latitude: z.number().optional(),
        longitude: z.number().optional(),
        fields: locationFieldsSchema
      })
    },
    async ({ query, latitude, longitude, fields }) => {
      try {
        const response = await deps.client.searchLocations({
          q: query,
          latitude,
          longitude,
          fields: fields ?? defaultLocationFields
        });

        return ok({
          data: response.data,
          paging: extractPaging(response.paging)
        });
      } catch (error) {
        return fail(error, { query, latitude, longitude });
      }
    }
  );

  server.registerTool(
    "get_location",
    {
      title: "Get Location",
      description: "Retrieve a Threads location object by ID.",
      inputSchema: z.object({
        locationId: z.string().min(1),
        fields: locationFieldsSchema
      })
    },
    async ({ locationId, fields }) => {
      try {
        const location = await deps.client.getLocation(locationId, fields ?? defaultLocationFields);
        return ok({ location });
      } catch (error) {
        return fail(error, { locationId });
      }
    }
  );
}
