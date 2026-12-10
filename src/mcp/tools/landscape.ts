import { z } from "zod";
import type { ToolRegistrarContext } from "./common.js";

export function registerLandscapeTools({ server, callBridge }: ToolRegistrarContext): void {
  server.tool(
    "list_available_surfaces",
    "List loaded terrain surface textures (grass, sand, dirt, rock, checkerboard, etc.) and cliff edge styles.",
    {},
    async () => callBridge("list_available_surfaces", {})
  );

  server.tool(
    "raise_land",
    "Raise terrain tiles in a rectangle by one land step (normal player landscaping action; costs cash and obeys scenario rules).",
    {
      x1: z.number().int(),
      y1: z.number().int(),
      x2: z.number().int(),
      y2: z.number().int(),
      selection_type: z.number().int().min(0).max(4).optional().describe("0..3=corner, 4=full tile (default 4)"),
    },
    async (args) => callBridge("raise_land", args)
  );

  server.tool(
    "lower_land",
    "Lower terrain tiles in a rectangle by one land step (normal player landscaping action; costs cash and obeys scenario rules).",
    {
      x1: z.number().int(),
      y1: z.number().int(),
      x2: z.number().int(),
      y2: z.number().int(),
      selection_type: z.number().int().min(0).max(4).optional().describe("0..3=corner, 4=full tile (default 4)"),
    },
    async (args) => callBridge("lower_land", args)
  );

  server.tool(
    "smooth_land",
    "Smooth/slope terrain tiles in a rectangle using the player mountain/smoothing tool.",
    {
      x1: z.number().int(),
      y1: z.number().int(),
      x2: z.number().int(),
      y2: z.number().int(),
      is_lowering: z.boolean().optional().describe("False to smooth upwards (default), true to smooth downwards"),
      selection_type: z.number().int().min(0).max(4).optional(),
    },
    async (args) => callBridge("smooth_land", args)
  );

  server.tool(
    "flatten_land",
    "Level a hilly tile rectangle (up to 12x12) to a uniform flat elevation using normal player landraise/landlower actions so flat rides, paths, or coaster stations fit cleanly.",
    {
      x1: z.number().int(),
      y1: z.number().int(),
      x2: z.number().int(),
      y2: z.number().int(),
      target_z: z
        .number()
        .int()
        .optional()
        .describe("Optional target world Z (multiple of 16; defaults to region median Z)"),
    },
    async (args) => callBridge("flatten_land", args)
  );

  server.tool(
    "paint_surface",
    "Paint terrain surface texture and/or cliff edge style over a tile rectangle (use list_available_surfaces for indices).",
    {
      x1: z.number().int(),
      y1: z.number().int(),
      x2: z.number().int(),
      y2: z.number().int(),
      surface_style: z
        .number()
        .int()
        .min(0)
        .max(255)
        .optional()
        .describe("Terrain surface index (omit to leave unchanged)"),
      edge_style: z
        .number()
        .int()
        .min(0)
        .max(255)
        .optional()
        .describe("Terrain cliff edge index (omit to leave unchanged)"),
    },
    async (args) => callBridge("paint_surface", args)
  );

  server.tool(
    "raise_water",
    "Raise water level in a tile basin rectangle (normal player water tool).",
    {
      x1: z.number().int(),
      y1: z.number().int(),
      x2: z.number().int(),
      y2: z.number().int(),
    },
    async (args) => callBridge("raise_water", args)
  );

  server.tool(
    "lower_water",
    "Lower water level in a tile basin rectangle (normal player water tool).",
    {
      x1: z.number().int(),
      y1: z.number().int(),
      x2: z.number().int(),
      y2: z.number().int(),
    },
    async (args) => callBridge("lower_water", args)
  );
}
