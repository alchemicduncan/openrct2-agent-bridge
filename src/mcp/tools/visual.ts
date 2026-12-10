import { z } from "zod";
import { errorText, type ToolRegistrarContext } from "./common.js";

export function registerVisualTools({ server, client, callBridge }: ToolRegistrarContext): void {
  // --- Visual & Camera ---
  server.tool(
    "capture_view",
    "Render an offscreen PNG snapshot centered on a tile (or full park if tile_x/tile_y omitted) and return the PNG image directly.",
    {
      tile_x: z.number().int().optional(),
      tile_y: z.number().int().optional(),
      width: z.number().int().min(64).max(2048).optional(),
      height: z.number().int().min(64).max(2048).optional(),
      zoom: z.number().int().min(-2).max(4).optional(),
      rotation: z.number().int().min(0).max(3).optional(),
      transparent: z.boolean().optional(),
      filename: z.string().optional(),
    },
    async (args) => {
      try {
        const { meta, filePath, buffer } = await client.captureImageBuffer(args);
        return {
          content: [
            {
              type: "image" as const,
              data: buffer.toString("base64"),
              mimeType: "image/png",
            },
            {
              type: "text" as const,
              text: JSON.stringify({ ...meta, file_path: filePath }, null, 2),
            },
          ],
        };
      } catch (err) {
        return errorText(err);
      }
    }
  );

  server.tool(
    "move_camera",
    "Pan the live GUI viewport to a tile (only takes effect if the user enabled Auto-Follow Camera in the Agent Bridge menu).",
    {
      tile_x: z.number().int(),
      tile_y: z.number().int(),
      z: z.number().int().optional(),
      rotation: z.number().int().min(0).max(3).optional(),
      zoom: z.number().int().min(-2).max(4).optional(),
    },
    async (args) => callBridge("move_camera", args)
  );

  // --- Raw Escape Hatch & Events ---
  server.tool(
    "raw_query_action",
    "Dry-run any OpenRCT2 Plugin API GameAction via context.queryAction without mutating state.",
    {
      action: z.string().min(1).describe("OpenRCT2 ActionType name, e.g. 'smallsceneryplace'"),
      args: z.record(z.unknown()).describe("Raw OpenRCT2 action arguments (world units x=tile*32, y=tile*32)"),
    },
    async (args) => callBridge("query_action", args)
  );

  server.tool(
    "raw_execute_action",
    "Execute any OpenRCT2 Plugin API GameAction directly via context.executeAction.",
    {
      action: z.string().min(1).describe("OpenRCT2 ActionType name, e.g. 'smallsceneryplace'"),
      args: z.record(z.unknown()).describe("Raw OpenRCT2 action arguments (world units x=tile*32, y=tile*32)"),
    },
    async (args) => callBridge("execute_action", args)
  );

  server.tool(
    "get_events",
    "Poll buffered in-game events (ride breakdowns, crashes, scenario status changes, map changes) since a sequence cursor.",
    {
      since_seq: z.number().int().min(0).optional(),
      limit: z.number().int().min(1).max(200).optional(),
    },
    async (args) => callBridge("get_events", args)
  );
}
