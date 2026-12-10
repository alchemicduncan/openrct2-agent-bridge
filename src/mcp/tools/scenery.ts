import { z } from "zod";
import type { ToolRegistrarContext } from "./common.js";

export function registerSceneryTools({ server, callBridge }: ToolRegistrarContext): void {
  server.tool(
    "place_small_scenery",
    "Place a small scenery object (tree, flower bed, bush, statue, lamp, fountain) on a tile.",
    {
      object_index: z.number().int().describe("Object index from list_available_scenery"),
      tile_x: z.number().int(),
      tile_y: z.number().int(),
      z: z.number().int().optional().describe("Optional world Z (defaults to tile surface Z)"),
      quadrant: z.number().int().min(0).max(3).optional().describe("Tile quadrant 0..3 (default 0)"),
      direction: z.number().int().min(0).max(3).optional().describe("Rotation 0..3 (default 0)"),
      primary_colour: z.number().int().min(0).max(31).optional(),
      secondary_colour: z.number().int().min(0).max(31).optional(),
      tertiary_colour: z.number().int().min(0).max(31).optional(),
      query_only: z.boolean().optional(),
    },
    async (args) => callBridge("place_small_scenery", args)
  );

  server.tool(
    "place_scenery_batch",
    "Place up to 64 small scenery items (trees, flowers, gardens, statues) around rides or paths in one call to boost excitement and park beauty.",
    {
      items: z
        .array(
          z.object({
            object_index: z.number().int(),
            tile_x: z.number().int(),
            tile_y: z.number().int(),
            z: z.number().int().optional(),
            quadrant: z.number().int().min(0).max(3).optional(),
            direction: z.number().int().min(0).max(3).optional(),
            primary_colour: z.number().int().min(0).max(31).optional(),
            secondary_colour: z.number().int().min(0).max(31).optional(),
          })
        )
        .min(1)
        .max(64),
    },
    async (args) => callBridge("place_scenery_batch", args)
  );

  server.tool(
    "place_large_scenery",
    "Place a multi-tile large scenery structure or statue.",
    {
      object_index: z.number().int().describe("Object index from list_available_scenery(object_type='large_scenery')"),
      tile_x: z.number().int(),
      tile_y: z.number().int(),
      z: z.number().int().optional(),
      direction: z.number().int().min(0).max(3).optional(),
      primary_colour: z.number().int().min(0).max(31).optional(),
      secondary_colour: z.number().int().min(0).max(31).optional(),
      tertiary_colour: z.number().int().min(0).max(31).optional(),
      query_only: z.boolean().optional(),
    },
    async (args) => callBridge("place_large_scenery", args)
  );

  server.tool(
    "place_wall",
    "Place a fence, hedge, or wall along a tile edge (0..3).",
    {
      object_index: z.number().int().describe("Object index from list_available_scenery(object_type='wall')"),
      tile_x: z.number().int(),
      tile_y: z.number().int(),
      z: z.number().int().optional(),
      edge: z.number().int().min(0).max(3).describe("Tile edge 0..3"),
      primary_colour: z.number().int().min(0).max(31).optional(),
      secondary_colour: z.number().int().min(0).max(31).optional(),
      tertiary_colour: z.number().int().min(0).max(31).optional(),
      query_only: z.boolean().optional(),
    },
    async (args) => callBridge("place_wall", args)
  );

  server.tool(
    "clear_scenery",
    "Clear trees, bushes, or other scenery from a tile rectangle (useful for clearing space before building a roller coaster).",
    {
      x1: z.number().int(),
      y1: z.number().int(),
      x2: z.number().int(),
      y2: z.number().int(),
      clear_small_scenery: z.boolean().optional().describe("Clear small scenery/trees (default true)"),
      clear_large_scenery: z.boolean().optional().describe("Clear large scenery (default true)"),
      clear_footpaths: z.boolean().optional().describe("Clear footpaths (default false)"),
      clear_walls: z.boolean().optional().describe("Clear walls/fences (default false)"),
      clear_path_additions: z.boolean().optional().describe("Clear benches/bins/lamps (default false)"),
    },
    async (args) => callBridge("clear_scenery", args)
  );

  server.tool(
    "decorate_ride",
    "Properly theme a ride (by ride_id) or park zone (x1,y1,x2,y2) in ONE cohesive call: auto-detects desert/snow/temperate biome, frames queues/paths with flowers & shrubs, places a focal fountain/statue, surrounds outer backdrop with biome-matched trees/rocks/themed props, and equips footpaths with alternating benches, litter bins, lamps, and Queue TVs.",
    {
      ride_id: z
        .number()
        .int()
        .optional()
        .describe("Target ride ID (automatically themes around the ride, its booths, and adjacent paths)"),
      x1: z.number().int().optional().describe("Optional area start X (used if ride_id omitted)"),
      y1: z.number().int().optional().describe("Optional area start Y (used if ride_id omitted)"),
      x2: z.number().int().optional().describe("Optional area end X (used if ride_id omitted)"),
      y2: z.number().int().optional().describe("Optional area end Y (used if ride_id omitted)"),
      style: z
        .enum(["garden", "forest", "plaza", "themed"])
        .optional()
        .describe("Theming layout style (default 'garden')"),
      scenery_group: z
        .string()
        .optional()
        .describe(
          "Optional scenery group theme substring from list_scenery_groups (e.g. 'pirate', 'medieval', 'egyptian', 'garden', 'trees')"
        ),
      density: z.enum(["light", "medium", "lush"]).optional().describe("Scenery density (default 'medium')"),
      add_path_furniture: z
        .boolean()
        .optional()
        .describe("Place alternating benches, litter bins, lamps on normal paths & Queue TVs on queues (default true)"),
      budget: z
        .number()
        .int()
        .min(500)
        .max(100000)
        .optional()
        .describe("Max budget in tenths of currency (default 10000 = $1,000)"),
    },
    async (args) => callBridge("decorate_ride", args)
  );

  server.tool(
    "build_station_building",
    "Build a full enclosed architectural station depot (exterior walls + front/back track portal headers + enclosed entrance/exit booth lobby + uniform flush roof) that a roller coaster, water ride, or transport ride STARTS INSIDE! Omit `station` to automatically house ALL stations (0..3) of a multi-station Miniature Railway, Monorail, or Chairlift. Auto-selects biome/theme-matched walls, roofs, and animated dark-ride track doors (on Ghost Train/Car Rides), leaves track entry/exit portals and guest doorways cleanly open, and protects cash reserves.",
    {
      ride_id: z
        .number()
        .int()
        .describe("Target tracked ride ID (coaster, railway, monorail, log flume, ghost train, etc.)"),
      station: z
        .number()
        .int()
        .min(0)
        .max(3)
        .optional()
        .describe("Optional single station index 0..3 (omit to house ALL stations on multi-station rides!)"),
      enclose_booths: z
        .boolean()
        .optional()
        .describe("Wrap entrance/exit booths and lobby tiles inside the rectangular station depot (default true)"),
      portal_headers: z
        .boolean()
        .optional()
        .describe("Place solid header wall courses above track entry/exit portals and booth doorways (default true)"),
      use_track_doors: z
        .boolean()
        .optional()
        .describe(
          "Install animated swinging track doors across portals when the ride supports them (e.g. Ghost Train, Car Ride; default true)"
        ),
      scenery_group: z
        .string()
        .optional()
        .describe("Optional scenery theme substring (e.g. 'egypt', 'medieval', 'mine', 'pirate', 'roman', 'wood')"),
      wall_object: z
        .number()
        .int()
        .optional()
        .describe("Optional explicit wall object index from list_available_scenery(object_type='wall')"),
      roof_object: z.number().int().optional().describe("Optional explicit roof small_scenery object index"),
      height_tiers: z.number().int().min(1).max(4).optional().describe("Wall stack height in tiers (default 2)"),
      primary_colour: z.number().int().min(0).max(31).optional().describe("Primary building color 0..31"),
      secondary_colour: z.number().int().min(0).max(31).optional().describe("Secondary building color 0..31"),
      budget: z.number().int().min(500).max(100000).optional().describe("Max budget in tenths of currency"),
    },
    async (args) => callBridge("build_station_building", args)
  );

  server.tool(
    "build_ride_building",
    "Build an enclosed multi-tier themed building that a ride GOES THROUGH or OPERATES INSIDE in ONE call! Supports: (1) 'track_passthrough' (default for tracked rides — builds a show building / mine shed / castle gatehouse / desert temple / train tunnel directly around a track section, auto-detecting entry & exit track portals with open tunnel mouths, foundation walls below elevated tracks, solid header walls above portals, animated doors on Ghost Trains/Car Rides, and a full flush roof — call twice on a long coaster to add multiple show buildings!); (2) 'station_hall' (encloses the station + booths + first launch/departure track tiles inside one grand hall the train bursts out of); (3) 'flat_ride' (default for flat rides — wraps a Carousel, Twister, Dodgems, Haunted House, etc. + booths inside an indoor hall!). Omit x1,y1,x2,y2 to auto-pick the best section!",
    {
      ride_id: z
        .number()
        .int()
        .describe("Target ride ID (coaster, log flume, railway, ghost train, car ride, or flat ride)"),
      mode: z
        .enum(["auto", "track_passthrough", "station_hall", "flat_ride"])
        .optional()
        .describe(
          "Building archetype: 'auto' (track_passthrough for tracked rides, flat_ride for flat rides), 'track_passthrough', 'station_hall' (station + launch/departure hall), or 'flat_ride' (indoor flat-ride hall)"
        ),
      x1: z
        .number()
        .int()
        .optional()
        .describe(
          "Optional explicit building rectangle start tile X (omit to auto-select best pass-through track section)"
        ),
      y1: z.number().int().optional().describe("Optional explicit building rectangle start tile Y"),
      x2: z.number().int().optional().describe("Optional explicit building rectangle end tile X"),
      y2: z.number().int().optional().describe("Optional explicit building rectangle end tile Y"),
      width: z
        .number()
        .int()
        .min(2)
        .max(7)
        .optional()
        .describe("Auto-selected pass-through building width in tiles (default 4)"),
      height: z
        .number()
        .int()
        .min(2)
        .max(7)
        .optional()
        .describe("Auto-selected pass-through building height in tiles (default 4)"),
      station: z
        .number()
        .int()
        .min(0)
        .max(3)
        .optional()
        .describe("Station index 0..3 when mode='station_hall' (default 0)"),
      use_track_doors: z
        .boolean()
        .optional()
        .describe("Install animated swinging doors across track portals when supported by the ride (default true)"),
      scenery_group: z
        .string()
        .optional()
        .describe("Optional scenery theme substring (e.g. 'egypt', 'medieval', 'mine', 'pirate', 'roman', 'spooky')"),
      wall_object: z.number().int().optional().describe("Optional explicit wall object index"),
      roof_object: z.number().int().optional().describe("Optional explicit roof small_scenery object index"),
      height_tiers: z.number().int().min(1).max(5).optional().describe("Wall stack height in tiers (default 2)"),
      primary_colour: z.number().int().min(0).max(31).optional().describe("Primary building color 0..31"),
      secondary_colour: z.number().int().min(0).max(31).optional().describe("Secondary building color 0..31"),
      budget: z.number().int().min(500).max(120000).optional().describe("Max budget in tenths of currency"),
    },
    async (args) => callBridge("build_ride_building", args)
  );

  server.tool(
    "build_themed_structure",
    "Construct custom themed park architecture in ONE call: 'landmark_building' (standalone multi-tier temple/tower/lodge/keep on x1..x2,y1..y2), 'pavilion' (walled + roofed food-court or stall cover leaving path sides open), 'gateway' (overhead zone banner + twin walled/roofed gatehouse towers flanking footpath tile_x,tile_y), or 'courtyard_enclosure' (walls/fences/hedges framing a plaza or landscape transition border with open path doorways).",
    {
      kind: z
        .enum(["landmark_building", "pavilion", "gateway", "courtyard_enclosure"])
        .describe("Structure archetype to construct"),
      x1: z
        .number()
        .int()
        .optional()
        .describe("Rectangle start tile X (for landmark_building, pavilion, courtyard_enclosure)"),
      y1: z.number().int().optional().describe("Rectangle start tile Y"),
      x2: z.number().int().optional().describe("Rectangle end tile X"),
      y2: z.number().int().optional().describe("Rectangle end tile Y"),
      tile_x: z.number().int().optional().describe("Footpath tile X (for gateway)"),
      tile_y: z.number().int().optional().describe("Footpath tile Y (for gateway)"),
      z: z.number().int().optional().describe("Optional world Z override (for gateway)"),
      direction: z
        .number()
        .int()
        .min(0)
        .max(3)
        .optional()
        .describe("Optional gateway banner axis direction 0..3 (auto-detected from path if omitted)"),
      text: z
        .string()
        .optional()
        .describe("Optional overhead banner text for gateway (e.g. 'OASIS PLAZA', 'CANYON RIDGE')"),
      scenery_group: z
        .string()
        .optional()
        .describe("Optional scenery theme substring (e.g. 'egypt', 'medieval', 'mine', 'pirate', 'roman', 'jungle')"),
      wall_object: z.number().int().optional().describe("Optional explicit wall object index"),
      roof_object: z.number().int().optional().describe("Optional explicit roof small_scenery object index"),
      height_tiers: z
        .number()
        .int()
        .min(1)
        .max(4)
        .optional()
        .describe("Wall stack height in tiers (default 2 for buildings/gateways, 1 for courtyard_enclosure)"),
      primary_colour: z.number().int().min(0).max(31).optional().describe("Primary color 0..31"),
      secondary_colour: z.number().int().min(0).max(31).optional().describe("Secondary color 0..31"),
      budget: z.number().int().min(500).max(100000).optional().describe("Max budget in tenths of currency"),
    },
    async (args) => callBridge("build_themed_structure", args)
  );

  server.tool(
    "build_food_court",
    "Build a complete themed 5x5 Food Court in ONE call: hollow 3x3 single-tile courtyard ring auto-connected to the main park walkway (zero double-wide 2x2 blobs!), centerpiece fountain/statue, up to 3-4 complementary researched stalls (Food, Drink, Restroom, Info/Souvenir) facing inward with pavilion walls & roof awnings, alternating benches/bins/lamps, and biome-matched corner trees & fencing. Omit tile_x/tile_y to auto-pick the best flat spot near paths!",
    {
      tile_x: z
        .number()
        .int()
        .optional()
        .describe("Optional top-left tile X of 5x5 area (omit to auto-find best clear flat spot near paths)"),
      tile_y: z.number().int().optional().describe("Optional top-left tile Y of 5x5 area"),
      scenery_group: z
        .string()
        .optional()
        .describe("Optional scenery theme substring (e.g. 'egypt', 'medieval', 'pirate', 'roman', 'mine')"),
      primary_colour: z.number().int().min(0).max(31).optional().describe("Primary pavilion color 0..31"),
      secondary_colour: z.number().int().min(0).max(31).optional().describe("Secondary pavilion color 0..31"),
      add_roofs: z.boolean().optional().describe("Cap food-court stalls with matching roof awnings (default true)"),
      budget: z.number().int().min(1000).max(100000).optional().describe("Max budget in tenths of currency"),
    },
    async (args) => callBridge("build_food_court", args)
  );

  server.tool(
    "build_garden_plaza",
    "Build a complete landscaped Formal Garden or Oasis Plaza (5x5 or 7x7) in ONE call: single-tile hollow loop walkway auto-connected to the park path network, hedged/walled perimeter with open doorway, centerpiece fountain/statue, symmetrical flower beds & biome-matched corner trees, plus benches, litter bins, and lamps for tired guests & Most Beautiful Park awards. Omit tile_x/tile_y to auto-pick the best flat spot near paths!",
    {
      tile_x: z
        .number()
        .int()
        .optional()
        .describe("Optional top-left tile X (omit to auto-find best clear flat spot near paths)"),
      tile_y: z.number().int().optional().describe("Optional top-left tile Y"),
      size: z
        .union([z.literal(5), z.literal(7)])
        .optional()
        .describe("Garden footprint: 5 (5x5, default) or 7 (7x7 grand garden)"),
      scenery_group: z.string().optional().describe("Optional scenery theme substring"),
      primary_colour: z.number().int().min(0).max(31).optional().describe("Primary hedge/wall color 0..31"),
      secondary_colour: z.number().int().min(0).max(31).optional().describe("Secondary color 0..31"),
      budget: z.number().int().min(500).max(100000).optional().describe("Max budget in tenths of currency"),
    },
    async (args) => callBridge("build_garden_plaza", args)
  );

  server.tool(
    "remove_small_scenery",
    "Surgically remove a single small scenery item (tree, flower, prop) at a tile without clearing surrounding scenery.",
    {
      tile_x: z.number().int(),
      tile_y: z.number().int(),
      z: z.number().int().optional(),
      object_index: z.number().int(),
      quadrant: z.number().int().min(0).max(3).optional(),
    },
    async (args) => callBridge("remove_small_scenery", args)
  );

  server.tool(
    "remove_large_scenery",
    "Surgically remove a single large scenery structure at a tile.",
    {
      tile_x: z.number().int(),
      tile_y: z.number().int(),
      z: z.number().int().optional(),
      direction: z.number().int().min(0).max(3),
      tile_index: z.number().int().optional(),
    },
    async (args) => callBridge("remove_large_scenery", args)
  );

  server.tool(
    "remove_wall",
    "Surgically remove a single wall, hedge, or fence along a tile edge (0..3).",
    {
      tile_x: z.number().int(),
      tile_y: z.number().int(),
      z: z.number().int().optional(),
      edge: z.number().int().min(0).max(3),
    },
    async (args) => callBridge("remove_wall", args)
  );
}
