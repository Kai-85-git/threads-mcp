import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import type { ToolDeps } from "./common.js";
import { registerAuthTools } from "./auth.js";
import { registerDiagnosticTools } from "./diagnostics.js";
import { registerDiscoveryTools } from "./discovery.js";
import { registerEmbedTools } from "./embeds.js";
import { registerInsightTools } from "./insights.js";
import { registerLocationTools } from "./locations.js";
import { registerProfileTools } from "./profiles.js";
import { registerPublishingTools } from "./publishing.js";
import { registerReadingTools } from "./reading.js";
import { registerReplyTools } from "./replies.js";
import { registerThreadManagementTools } from "./thread_management.js";

export function registerTools(server: McpServer, deps: ToolDeps): void {
  registerAuthTools(server, deps);
  registerProfileTools(server, deps);
  registerPublishingTools(server, deps);
  registerReadingTools(server, deps);
  registerReplyTools(server, deps);
  registerInsightTools(server, deps);
  registerDiscoveryTools(server, deps);
  registerLocationTools(server, deps);
  registerThreadManagementTools(server, deps);
  registerEmbedTools(server, deps);
  registerDiagnosticTools(server, deps);
}
