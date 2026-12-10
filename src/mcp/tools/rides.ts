import { z } from "zod";
import type { ToolRegistrarContext } from "./common.js";

export function registerRideTools({ server, callBridge }: ToolRegistrarContext): void {
  server.tool(
    "list_rides",
    "List all currently built rides, shops, and facilities with status, ratings, profit, prices, reliability, and station coordinates.",
    {},
    async () => callBridge("list_rides", {})
  );

  server.tool(
    "get_ride_details",
    "Get detailed telemetry and track piece count for a single ride by ID.",
    {
      ride_id: z.number().int().describe("Ride ID"),
    },
    async (args) => callBridge("get_ride_details", args)
  );

  server.tool(
    "build_stall",
    "Build a 1x1 shop, food/drink stall, toilet, ATM, first aid, or info kiosk atomically (auto-faces adjacent footpath by default; rolls back on placement failure).",
    {
      ride_type: z.number().int().describe("Ride type ID from list_available_rides"),
      ride_object: z.number().int().describe("Object index from list_available_rides"),
      tile_x: z.number().int().describe("Target tile X"),
      tile_y: z.number().int().describe("Target tile Y"),
      z: z.number().int().optional().describe("Optional world Z (defaults to tile surface Z)"),
      direction: z
        .number()
        .int()
        .min(0)
        .max(3)
        .optional()
        .describe("Optional explicit facing direction 0..3; omit to auto-face adjacent footpath"),
      auto_face_path: z
        .boolean()
        .optional()
        .describe("Auto-detect adjacent footpath facing direction (default true when direction omitted)"),
      price: z.number().int().min(0).optional().describe("Optional item price in tenths of currency"),
      open: z.boolean().optional().describe("Open immediately after placement (default true)"),
      name: z.string().optional().describe("Optional custom name"),
    },
    async (args) => callBridge("build_stall", args)
  );

  server.tool(
    "build_flat_ride",
    "Build a flat ride plus its entrance and exit booths atomically (rolls back on any failure). RECOMMENDED: omit entrance/exit coordinates to automatically pick valid adjacent perimeter tiles facing nearby footpaths, set exact inward-facing directions, and auto-connect queue/exit paths (auto_connect_paths=true by default). Explicit coordinates are strictly validated against OpenRCT2's perimeter connection edges so detached or mis-facing booths are impossible.",
    {
      ride_type: z.number().int().describe("Ride type ID from list_available_rides"),
      ride_object: z.number().int().describe("Object index from list_available_rides"),
      tile_x: z.number().int().describe("Origin/center tile X"),
      tile_y: z.number().int().describe("Origin/center tile Y"),
      z: z.number().int().optional().describe("Optional world Z (defaults to surface Z)"),
      direction: z.number().int().min(0).max(3).optional().describe("Rotation 0..3"),
      track_type: z.number().int().optional().describe("Optional explicit TrackElemType override"),
      entrance_tile_x: z
        .number()
        .int()
        .optional()
        .describe("Optional entrance booth tile X (omit to auto-place on best adjacent perimeter tile)"),
      entrance_tile_y: z
        .number()
        .int()
        .optional()
        .describe("Optional entrance booth tile Y (omit to auto-place on best adjacent perimeter tile)"),
      entrance_direction: z
        .number()
        .int()
        .min(0)
        .max(3)
        .optional()
        .describe("Optional hint (exact inward-facing direction is always enforced automatically)"),
      exit_tile_x: z
        .number()
        .int()
        .optional()
        .describe("Optional exit booth tile X (omit to auto-place on best adjacent perimeter tile)"),
      exit_tile_y: z
        .number()
        .int()
        .optional()
        .describe("Optional exit booth tile Y (omit to auto-place on best adjacent perimeter tile)"),
      exit_direction: z
        .number()
        .int()
        .min(0)
        .max(3)
        .optional()
        .describe("Optional hint (exact inward-facing direction is always enforced automatically)"),
      auto_connect_paths: z
        .boolean()
        .optional()
        .describe(
          "Automatically connect entrance (sized queue) and exit (shortest footpath) booths to nearby footpaths (default true)"
        ),
      queue_length: z
        .number()
        .int()
        .min(1)
        .max(8)
        .optional()
        .describe("Target queue line length in tiles for this flat ride (default 3; recommended 2-4 for flat rides)"),
      surface_object: z
        .number()
        .int()
        .optional()
        .describe("Optional exit footpath surface index (omit to auto-match adjacent zone path)"),
      queue_surface_object: z
        .number()
        .int()
        .optional()
        .describe("Optional queue surface index (is_queue=true from list_available_paths)"),
      railings_object: z
        .number()
        .int()
        .optional()
        .describe("Optional railings index (omit to auto-match adjacent zone)"),
      track_colour_main: z
        .number()
        .int()
        .min(0)
        .max(31)
        .optional()
        .describe("Optional primary color 0..31 (defaults to curated vibrant palette)"),
      track_colour_additional: z.number().int().min(0).max(31).optional(),
      track_colour_supports: z.number().int().min(0).max(31).optional(),
      vehicle_colour_body: z.number().int().min(0).max(31).optional(),
      vehicle_colour_trim: z.number().int().min(0).max(31).optional(),
      entrance_style: z
        .number()
        .int()
        .optional()
        .describe("Optional station/entrance style index from list_available_paths"),
      mode: z
        .number()
        .int()
        .optional()
        .describe(
          "Optional ride mode ID (e.g. 16=rotation, 17=forward, 18=backward, 19/24=Motion Simulator film, 20/25/26=3D Cinema film, 22/27/28=Top Spin intensity)"
        ),
      operation: z
        .number()
        .int()
        .optional()
        .describe(
          "Optional operating setting (rotations, swings, laps, time limit — clamped to ride's valid operating_range!)"
        ),
      departure: z
        .number()
        .int()
        .optional()
        .describe("Optional departure flags bitmask (default 137 = wait 1/2 load + max wait)"),
      min_waiting_time: z.number().int().min(0).max(250).optional().describe("Minimum waiting time in seconds"),
      max_waiting_time: z
        .number()
        .int()
        .min(0)
        .max(250)
        .optional()
        .describe("Maximum waiting time in seconds (default 25)"),
      inspection_interval: z
        .number()
        .int()
        .min(0)
        .max(6)
        .optional()
        .describe("Mechanic inspection interval (1=10m, 2=20m default)"),
      music_enabled: z.boolean().optional().describe("Enable/disable ride music"),
      music_type: z.number().int().optional().describe("Music object_index from list_available_music"),
      price: z.number().int().min(0).optional().describe("Optional ticket price in tenths"),
      open: z.boolean().optional().describe("Open immediately (default true)"),
      name: z.string().optional().describe("Optional custom name"),
    },
    async (args) => callBridge("build_flat_ride", args)
  );

  server.tool(
    "create_tracked_ride",
    "Create an empty tracked ride/coaster record before placing track pieces via place_track_piece.",
    {
      ride_type: z.number().int(),
      ride_object: z.number().int(),
      entrance_object: z.number().int().optional(),
      colour1: z.number().int().optional(),
      colour2: z.number().int().optional(),
      inspection_interval: z.number().int().min(0).max(6).optional(),
    },
    async (args) => callBridge("create_tracked_ride", args)
  );

  server.tool(
    "place_track_piece",
    "Place (or dry-run query) a single track segment on a ride and receive the next cursor position.",
    {
      ride_id: z.number().int(),
      tile_x: z.number().int(),
      tile_y: z.number().int(),
      z: z.number().int(),
      direction: z.number().int().min(0).max(3),
      track_type: z.number().int(),
      ride_type: z.number().int().optional(),
      brake_speed: z.number().int().optional(),
      chain_lift: z.boolean().optional(),
      query_only: z.boolean().optional(),
    },
    async (args) => callBridge("place_track_piece", args)
  );

  server.tool(
    "remove_track_piece",
    "Remove a track segment at the specified tile and Z.",
    {
      tile_x: z.number().int(),
      tile_y: z.number().int(),
      z: z.number().int(),
      direction: z.number().int().min(0).max(3),
      track_type: z.number().int(),
      sequence: z.number().int().optional(),
    },
    async (args) => callBridge("remove_track_piece", args)
  );

  server.tool(
    "place_ride_entrance_exit",
    "Place an entrance or exit booth for a ride station. Strictly validates that (tile_x, tile_y) is adjacent to a valid OpenRCT2 connection edge (rejecting detached tiles with valid_slots) and automatically enforces the exact inward-facing direction.",
    {
      ride_id: z.number().int(),
      station: z.number().int().min(0).max(3).optional(),
      tile_x: z.number().int(),
      tile_y: z.number().int(),
      direction: z
        .number()
        .int()
        .min(0)
        .max(3)
        .optional()
        .describe("Optional hint (exact inward-facing direction is automatically enforced from the ride edge)"),
      is_exit: z.boolean(),
    },
    async (args) => callBridge("place_ride_entrance_exit", args)
  );

  server.tool(
    "set_ride_status",
    "Set a ride's operating status: closed, open, testing, or simulating.",
    {
      ride_id: z.number().int(),
      status: z.enum(["closed", "open", "testing", "simulating"]),
    },
    async (args) => callBridge("set_ride_status", args)
  );

  server.tool(
    "set_ride_price",
    "Set primary or secondary admission/item price for a ride or stall (in tenths of currency).",
    {
      ride_id: z.number().int(),
      price: z.number().int().min(0).max(2000),
      is_primary_price: z.boolean().optional(),
    },
    async (args) => callBridge("set_ride_price", args)
  );

  server.tool(
    "set_ride_setting",
    "Adjust a ride setting such as inspectionInterval, minWaitingTime, maxWaitingTime, liftHillSpeed, mode, or departure.",
    {
      ride_id: z.number().int(),
      setting: z.enum([
        "mode",
        "departure",
        "minWaitingTime",
        "maxWaitingTime",
        "operation",
        "inspectionInterval",
        "music",
        "musicType",
        "liftHillSpeed",
        "numCircuits",
        "rideType",
      ]),
      value: z.number().int(),
    },
    async (args) => callBridge("set_ride_setting", args)
  );

  server.tool(
    "demolish_ride",
    "Demolish or renew an existing ride or stall.",
    {
      ride_id: z.number().int(),
      renew: z.boolean().optional().describe("If true, renew/refurbish instead of demolish"),
    },
    async (args) => callBridge("demolish_ride", args)
  );

  server.tool(
    "set_ride_appearance",
    "Customize a ride's track colors, support colors, train/vehicle colors, vehicle color scheme, and station entrance style (e.g. Wooden, Jungle, Space, Classical).",
    {
      ride_id: z.number().int(),
      track_colour_main: z.number().int().min(0).max(31).optional(),
      track_colour_additional: z.number().int().min(0).max(31).optional(),
      track_colour_supports: z.number().int().min(0).max(31).optional(),
      vehicle_colour_body: z.number().int().min(0).max(31).optional(),
      vehicle_colour_trim: z.number().int().min(0).max(31).optional(),
      vehicle_colour_tertiary: z.number().int().min(0).max(31).optional(),
      vehicle_colour_scheme: z.number().int().min(0).max(2).optional().describe("0=all same, 1=per train, 2=per car"),
      entrance_style: z
        .number()
        .int()
        .optional()
        .describe("Station style index from list_available_paths.entrance_styles"),
      colour_scheme_index: z.number().int().min(0).max(3).optional(),
    },
    async (args) => callBridge("set_ride_appearance", args)
  );

  server.tool(
    "build_queue_line",
    "Build a clean, properly-sized non-branching queue line from a ride's entrance booth doorway to the nearest regular footpath (with automatic Queue TVs on longer queues). Recommended lengths: 2-4 tiles for flat rides, 5-8 tiles for roller coasters.",
    {
      ride_id: z.number().int(),
      station: z.number().int().min(0).max(3).optional(),
      target_length: z
        .number()
        .int()
        .min(1)
        .max(12)
        .optional()
        .describe("Target queue tiles (defaults to 6 for coasters, 3 for flat rides)"),
      max_distance: z.number().int().min(2).max(16).optional(),
      place_queue_tvs: z
        .boolean()
        .optional()
        .describe("Add Queue TVs automatically when queue >= 4 tiles (default true)"),
      queue_surface_object: z
        .number()
        .int()
        .optional()
        .describe("Optional queue surface index (is_queue=true from list_available_paths)"),
      railings_object: z.number().int().optional().describe("Optional railings index (omit to match adjacent zone)"),
    },
    async (args) => callBridge("build_queue_line", args)
  );

  server.tool(
    "get_valid_booth_slots",
    "Return all exact OpenRCT2-valid adjacent entrance/exit booth tiles and inward-facing directions for a ride station (0..3). Essential for multi-station transport rides, mazes, boat hire docks, and custom tracked rides.",
    {
      ride_id: z.number().int(),
      station: z.number().int().min(0).max(3).optional().describe("Station index 0..3 (default 0)"),
    },
    async (args) => callBridge("get_valid_booth_slots", args)
  );

  server.tool(
    "set_ride_vehicles",
    "Configure number of trains/vehicles (e.g. Go-Karts, coasters, trains, Mini Golf players), cars per train, or vehicle subtype for a ride.",
    {
      ride_id: z.number().int(),
      num_trains: z
        .number()
        .int()
        .min(1)
        .max(32)
        .optional()
        .describe("Number of trains or individual vehicles (e.g. 2-3 coaster trains, 12 go-karts)"),
      cars_per_train: z.number().int().min(1).max(32).optional().describe("Number of cars per train"),
      ride_object: z.number().int().optional().describe("Optional ride vehicle object index"),
      colour: z.number().int().min(0).max(31).optional(),
    },
    async (args) => callBridge("set_ride_vehicles", args)
  );

  server.tool(
    "set_ride_name",
    "Rename an existing ride or stall.",
    {
      ride_id: z.number().int(),
      name: z.string().min(1),
    },
    async (args) => callBridge("set_ride_name", args)
  );

  server.tool(
    "place_maze_tile",
    "Place a Hedge Maze tile belonging to a maze ride created with create_tracked_ride.",
    {
      ride_id: z.number().int(),
      tile_x: z.number().int(),
      tile_y: z.number().int(),
      z: z.number().int().optional(),
      maze_entry: z.number().int().min(0).max(65535).optional().describe("16-bit maze wall bitmask (default 65535)"),
    },
    async (args) => callBridge("place_maze_tile", args)
  );

  server.tool(
    "carve_maze_path",
    "Build, move, or fill Hedge Maze corridors using OpenRCT2's maze carving tool (mazesettrack).",
    {
      ride_id: z.number().int(),
      tile_x: z.number().int(),
      tile_y: z.number().int(),
      z: z.number().int().optional(),
      direction: z.number().int().min(0).max(3).optional(),
      mode: z.enum(["build", "move", "fill"]).optional().describe("Carve mode: build (default), move, or fill"),
      is_initial_placement: z.boolean().optional(),
    },
    async (args) => callBridge("carve_maze_path", args)
  );

  server.tool(
    "remove_ride_entrance_exit",
    "Remove a ride station's entrance or exit booth (so you can relocate it cleanly without demolishing the ride).",
    {
      ride_id: z.number().int(),
      station: z.number().int().min(0).max(3).optional(),
      tile_x: z
        .number()
        .int()
        .optional()
        .describe("Optional booth tile X (auto-detected from ride station if omitted)"),
      tile_y: z
        .number()
        .int()
        .optional()
        .describe("Optional booth tile Y (auto-detected from ride station if omitted)"),
      is_exit: z.boolean(),
    },
    async (args) => callBridge("remove_ride_entrance_exit", args)
  );

  server.tool(
    "set_track_brake_speed",
    "Adjust the speed setting on an existing brake or booster track piece without rebuilding the ride.",
    {
      tile_x: z.number().int(),
      tile_y: z.number().int(),
      z: z.number().int().optional(),
      track_type: z.number().int().describe("TrackElemType (e.g. 99=brakes, 100=booster, 216=block_brakes)"),
      brake_speed: z.number().int().min(0).max(30),
    },
    async (args) => callBridge("set_track_brake_speed", args)
  );

  server.tool(
    "set_ride_colour_scheme",
    "Paint an individual track segment on a ride with alternate color scheme index (0..3).",
    {
      tile_x: z.number().int(),
      tile_y: z.number().int(),
      z: z.number().int().optional(),
      direction: z.number().int().min(0).max(3),
      track_type: z.number().int(),
      colour_scheme: z.number().int().min(0).max(3),
    },
    async (args) => callBridge("set_ride_colour_scheme", args)
  );
}
