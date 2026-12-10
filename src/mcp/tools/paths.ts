import { z } from "zod";
import type { ToolRegistrarContext } from "./common.js";

export function registerPathTools({ server, callBridge }: ToolRegistrarContext): void {
  server.tool(
    "place_footpath",
    "Place (or query) a single footpath or queue tile.",
    {
      tile_x: z.number().int(),
      tile_y: z.number().int(),
      z: z.number().int().optional(),
      surface_object: z.number().int().optional(),
      railings_object: z.number().int().optional(),
      is_queue: z.boolean().optional(),
      slope_direction: z.number().int().min(0).max(3).optional(),
      query_only: z.boolean().optional(),
    },
    async (args) => callBridge("place_footpath", args)
  );

  server.tool(
    "place_footpath_line",
    "Place a footpath or queue connecting two tiles. Automatically uses 3D height-aware A* routing (ramps up/down & bridges over hills/water/tracks, atomic rollback on failure) and inherits the adjacent zone's footpath surface & railings when omitted!",
    {
      start_tile_x: z.number().int(),
      start_tile_y: z.number().int(),
      end_tile_x: z.number().int(),
      end_tile_y: z.number().int(),
      start_z: z.number().int().optional().describe("Optional explicit start world Z"),
      end_z: z.number().int().optional().describe("Optional explicit end world Z"),
      height_aware: z.boolean().optional().describe("Use 3D height-aware A* ramps & bridges (default true)"),
      allow_bridges: z.boolean().optional().describe("Allow elevated bridges over water/tracks/paths (default true)"),
      surface_object: z
        .number()
        .int()
        .optional()
        .describe("Optional footpath surface index from list_available_paths (omit to match adjacent zone)"),
      railings_object: z
        .number()
        .int()
        .optional()
        .describe("Optional railings index from list_available_paths (omit to match adjacent zone)"),
      is_queue: z.boolean().optional(),
    },
    async (args) => callBridge("place_footpath_line", args)
  );

  server.tool(
    "connect_footpath",
    "Smart 3D height-aware footpath & bridge router! Automatically computes exact OpenRCT2 flat tiles, up/down ramps (slope_direction), and elevated bridges over hills, water, or coaster tracks from (start_tile_x, start_tile_y, start_z) to either (end_tile_x, end_tile_y, end_z) OR the nearest existing park footpath (connect_to_nearest_path=true). Inherits adjacent zone path theme and rolls back atomically on failure so zero stranded paths are left behind!",
    {
      start_tile_x: z.number().int(),
      start_tile_y: z.number().int(),
      start_z: z
        .number()
        .int()
        .optional()
        .describe("Optional starting world Z (auto-detected from existing path or surface)"),
      end_tile_x: z
        .number()
        .int()
        .optional()
        .describe("Target tile X (omit with connect_to_nearest_path=true to link to nearest walkway)"),
      end_tile_y: z.number().int().optional().describe("Target tile Y"),
      end_z: z.number().int().optional().describe("Optional target world Z"),
      connect_to_nearest_path: z
        .boolean()
        .optional()
        .describe("Route to the nearest existing normal footpath instead of specific end coords"),
      is_queue: z.boolean().optional().describe("Build as a queue line instead of normal footpath (default false)"),
      surface_object: z
        .number()
        .int()
        .optional()
        .describe("Optional surface object_index (omit to inherit adjacent zone path / real queue)"),
      railings_object: z
        .number()
        .int()
        .optional()
        .describe("Optional railings object_index (omit to inherit adjacent zone)"),
      max_tiles: z.number().int().min(2).max(80).optional().describe("Max path tiles to route (default 40)"),
      allow_bridges: z
        .boolean()
        .optional()
        .describe("Allow elevated bridges over obstacles/water/tracks (default true)"),
      query_only: z.boolean().optional().describe("Dry-run check route & cost without placing"),
    },
    async (args) => callBridge("connect_footpath", args)
  );

  server.tool(
    "audit_park_hygiene",
    "Audit the park for visual clutter and pathing defects: stranded/disconnected footpaths unreachable from the park entrance, orphan queue tiles, unused dead-end path stubs, unconnected rides, and forgotten closed 0-customer rides. Run periodically and after major builds!",
    {},
    async () => callBridge("audit_park_hygiene", {})
  );

  server.tool(
    "cleanup_stranded_paths",
    "Clean up disconnected stranded footpath tiles, orphan queue lines, and (optionally) unused empty dead-end stubs found by audit_park_hygiene so the park stays spotless and guests never get lost.",
    {
      dry_run: z
        .boolean()
        .optional()
        .describe("Preview tiles that would be removed without deleting them (default false)"),
      remove_dead_end_stubs: z
        .boolean()
        .optional()
        .describe("Also remove degree-1 empty dead-end footpath stubs with no adjacent ride/stall (default false)"),
    },
    async (args) => callBridge("cleanup_stranded_paths", args)
  );

  server.tool(
    "remove_footpath",
    "Remove a footpath tile.",
    {
      tile_x: z.number().int(),
      tile_y: z.number().int(),
      z: z.number().int().optional(),
    },
    async (args) => callBridge("remove_footpath", args)
  );

  server.tool(
    "place_footpath_addition",
    "Place a bench, litter bin, lamp, or queue TV on an existing footpath tile.",
    {
      tile_x: z.number().int(),
      tile_y: z.number().int(),
      z: z.number().int().optional(),
      object_index: z.number().int().describe("Addition object_index from list_available_paths"),
    },
    async (args) => callBridge("place_footpath_addition", args)
  );

  server.tool(
    "place_banner",
    "Place a footpath banner/sign with optional custom text or no_entry=true (Do Not Enter sign for ride exit paths to prevent lost guests).",
    {
      tile_x: z.number().int(),
      tile_y: z.number().int(),
      z: z.number().int().optional(),
      direction: z.number().int().min(0).max(3).optional().describe("Edge direction 0..3 facing approaching guests"),
      object_index: z
        .number()
        .int()
        .optional()
        .describe("Optional banner object index from list_available_scenery(object_type='banner')"),
      primary_colour: z.number().int().min(0).max(31).optional(),
      text: z.string().optional().describe("Optional sign text (e.g. zone name or ride direction)"),
      no_entry: z.boolean().optional().describe("If true, marks banner as 'Do Not Enter' (ideal on ride exit paths)"),
    },
    async (args) => callBridge("place_banner", args)
  );

  server.tool(
    "remove_footpath_addition",
    "Remove a footpath addition (e.g. a smashed/vandalized bench, litter bin, lamp, or Queue TV) from a footpath tile before replacing it.",
    {
      tile_x: z.number().int(),
      tile_y: z.number().int(),
      z: z.number().int().optional(),
    },
    async (args) => callBridge("remove_footpath_addition", args)
  );

  server.tool(
    "remove_banner",
    "Remove a footpath banner/sign at a tile and edge direction (0..3).",
    {
      tile_x: z.number().int(),
      tile_y: z.number().int(),
      z: z.number().int().optional(),
      direction: z.number().int().min(0).max(3),
    },
    async (args) => callBridge("remove_banner", args)
  );
}
