import { z } from "zod";
import type { ToolRegistrarContext } from "./common.js";

export function registerMapTools({ server, callBridge }: ToolRegistrarContext): void {
  // --- Spatial & Terrain ---
  server.tool(
    "get_map_overview",
    "Get map dimensions, park entrance coordinates, owned land bounding box, and entity counts.",
    {},
    async () => callBridge("get_map_overview", {})
  );

  server.tool(
    "get_map_region",
    "Inspect a tile window (max 32x32) with an ASCII minimap and per-tile elevation, slope, ownership, paths, rides, and scenery.",
    {
      x: z.number().int().min(0).describe("Top-left tile X"),
      y: z.number().int().min(0).describe("Top-left tile Y"),
      width: z.number().int().min(1).max(32).describe("Region width in tiles (1..32)"),
      height: z.number().int().min(1).max(32).describe("Region height in tiles (1..32)"),
      detail: z.enum(["compact", "full"]).optional().describe("Compact tile summary or full element list"),
    },
    async (args) => callBridge("get_map_region", args)
  );

  server.tool(
    "find_buildable_area",
    "Scan owned park land to find clear buildable rectangles of size width x height (up to 20x20), ranked by proximity to existing paths or a target tile.",
    {
      width: z.number().int().min(1).max(20).describe("Required footprint width in tiles (1..20)"),
      height: z.number().int().min(1).max(20).describe("Required footprint height in tiles (1..20)"),
      near_tile_x: z.number().int().optional().describe("Optional preferred tile X"),
      near_tile_y: z.number().int().optional().describe("Optional preferred tile Y"),
      flat_only: z.boolean().optional().describe("Require flat uniform elevation (default true)"),
      near_path: z.boolean().optional().describe("Prefer spots adjacent to existing paths (default true)"),
      buffer: z
        .number()
        .int()
        .min(0)
        .max(4)
        .optional()
        .describe(
          "Clearance tiles around existing rides/entrances to avoid crowding (default 1 for footprints >=2x2, 0 for 1x1 stalls)"
        ),
      limit: z.number().int().min(1).max(50).optional().describe("Max candidates to return (default 10)"),
    },
    async (args) => callBridge("find_buildable_area", args)
  );

  server.tool(
    "get_path_connections",
    "Inspect connected neighboring footpath tiles from a given tile using OpenRCT2's PathNavigator.",
    {
      tile_x: z.number().int().describe("Tile X"),
      tile_y: z.number().int().describe("Tile Y"),
      z: z.number().int().optional().describe("Optional world Z (defaults to tile surface Z)"),
    },
    async (args) => callBridge("get_path_connections", args)
  );

  // --- Catalog ---
  server.tool(
    "list_available_rides",
    "List ALL buildable roller coasters, flat rides, water rides, transport rides, shops, and facilities loaded in this park with ride_type, ride_type_name, category, object_index, footprint, special_elements (loops, corkscrews, steep drops, helices, banked turns, photos, boosters, etc.), and rating requirements.",
    {
      invented_only: z.boolean().optional().describe("Only return researched items (default true)"),
      stalls_only: z.boolean().optional().describe("Only return 1x1 shops/stalls/facilities"),
      flat_rides_only: z.boolean().optional().describe("Only return non-stall flat rides"),
      coasters_only: z.boolean().optional().describe("Only return roller coasters"),
      category: z
        .enum(["rollercoaster", "gentle", "thrill", "water", "transport", "shop"])
        .optional()
        .describe("Optional category filter"),
    },
    async (args) => callBridge("list_available_rides", args)
  );

  server.tool(
    "get_ride_track_parts",
    "List EVERY OpenRCT2 track piece (out of all 350 TrackElemTypes) and compound macro supported by a specific ride_type (loops, corkscrews, zero-G rolls, steep 60°/90° drops, banked helices, sloped/banked turns, S-bends, on-ride photos, boosters, brakes, water splashes, etc.). Call this before designing a custom coaster!",
    {
      ride_type: z.number().int().describe("Ride type ID from list_available_rides"),
      include_extra: z.boolean().optional().describe("Also include extra/cheat track groups (default false)"),
      special_only: z
        .boolean()
        .optional()
        .describe(
          "Only return inversions, helices, banked/sloped turns, S-bends, photos, boosters, brakes (default false)"
        ),
    },
    async (args) => callBridge("get_ride_track_parts", args)
  );

  server.tool(
    "list_available_paths",
    "List ALL loaded footpath surfaces (with is_queue flag), railings, footpath additions (classified as bench, bin, lamp, queue_tv), and ride station entrance styles (Wooden, Jungle, Classical, Space, Abstract, etc.).",
    {},
    async () => callBridge("list_available_paths", {})
  );

  server.tool(
    "list_scenery_groups",
    "List ALL loaded OpenRCT2 scenery theme packs (e.g. Trees, Shrubs, Gardens, Pirate, Medieval, Egyptian, Sci-Fi, Spooky, Mine, Wonderland) with item counts and sample objects for cohesive zone theming.",
    {
      invented_only: z.boolean().optional().describe("Only return researched scenery groups (default true)"),
    },
    async (args) => callBridge("list_scenery_groups", args)
  );

  server.tool(
    "list_available_scenery",
    "List loaded small scenery, large scenery, walls/fences, banners, or ALL scenery objects with category (tree, flower, shrub, fountain_statue, prop_structure, wall_fence, sign_banner) and scenery_groups.",
    {
      object_type: z.enum(["small_scenery", "large_scenery", "wall", "banner", "all"]).optional(),
      invented_only: z.boolean().optional(),
      scenery_group: z
        .string()
        .optional()
        .describe("Optional theme pack filter substring (e.g. 'pirate', 'medieval', 'garden', 'tree')"),
      category: z
        .enum(["tree", "flower", "shrub", "fountain_statue", "prop_structure", "wall_fence", "sign_banner"])
        .optional(),
      limit: z.number().int().min(1).max(1000).optional(),
    },
    async (args) => callBridge("list_available_scenery", args)
  );

  server.tool(
    "list_available_music",
    "List ALL loaded OpenRCT2 ride music styles (e.g. Fairground, Rock, Pirate, Wild West, Horror, Techno, Gentle, Water, Medieval) with object_index for use with music_type on rides.",
    {},
    async () => callBridge("list_available_music", {})
  );
}
