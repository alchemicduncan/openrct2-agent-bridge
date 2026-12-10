import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { OpenRCT2Client, type OpenRCT2ClientOptions } from "../client/index.js";
import { PrebuiltTrackRepository } from "./prebuilt-designs.js";
import { registerCoasterTools } from "./tools/coasters.js";
import { createToolRegistrarContext, type ToolRegistrar } from "./tools/common.js";
import { registerLandscapeTools } from "./tools/landscape.js";
import { registerMapTools } from "./tools/map.js";
import { registerParkTools } from "./tools/park.js";
import { registerPathTools } from "./tools/paths.js";
import { registerRideTools } from "./tools/rides.js";
import { registerSceneryTools } from "./tools/scenery.js";
import { registerStaffTools } from "./tools/staff.js";
import { registerVisualTools } from "./tools/visual.js";

const TOOL_REGISTRARS: readonly ToolRegistrar[] = [
  registerParkTools,
  registerMapTools,
  registerCoasterTools,
  registerRideTools,
  registerSceneryTools,
  registerLandscapeTools,
  registerPathTools,
  registerStaffTools,
  registerVisualTools,
];

/**
 * Creates an MCP server exposing OpenRCT2 Agent Bridge tools.
 * All tool and parameter names strictly follow Python snake_case identifiers
 * for full compatibility with Google Antigravity SDK / FastMCP.
 */
export function createOpenRCT2McpServer(clientOrOptions?: OpenRCT2Client | OpenRCT2ClientOptions): {
  server: McpServer;
  client: OpenRCT2Client;
} {
  const client = clientOrOptions instanceof OpenRCT2Client ? clientOrOptions : new OpenRCT2Client(clientOrOptions);

  const server = new McpServer({
    name: "openrct2-agent-bridge",
    version: "0.1.0",
  });
  const prebuiltRepo = new PrebuiltTrackRepository();
  const ctx = createToolRegistrarContext(server, client, prebuiltRepo);

  for (const register of TOOL_REGISTRARS) {
    register(ctx);
  }

  // --- MCP Resource ---
  server.resource("park_summary", "openrct2://park/summary", async (uri) => {
    const summary = await client.invoke("get_park_summary", {});
    return {
      contents: [
        {
          uri: uri.href,
          mimeType: "application/json",
          text: JSON.stringify(summary, null, 2),
        },
      ],
    };
  });

  return { server, client };
}
