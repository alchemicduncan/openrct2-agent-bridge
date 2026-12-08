import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { OpenRCT2Client, type OpenRCT2ClientOptions } from "../client/index.js";
import { TRACK_ELEM_TOKEN_BY_ID } from "../protocol/constants.js";
import type { BridgeMethodMap, BridgeMethodName } from "../protocol/methods.js";
import { PrebuiltTrackRepository } from "./prebuilt-designs.js";

function jsonText(value: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
  };
}

function errorText(err: unknown) {
  const msg = err instanceof Error ? err.message : String(err);
  return {
    isError: true,
    content: [{ type: "text" as const, text: `Error: ${msg}` }],
  };
}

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

  async function callBridge<M extends BridgeMethodName>(
    method: M,
    params: BridgeMethodMap[M]["params"],
    timeoutMs?: number
  ) {
    try {
      const res = await client.invoke(method, params, timeoutMs);
      return jsonText(res);
    } catch (err) {
      return errorText(err);
    }
  }

  // --- Status & Simulation ---
  server.tool(
    "ping_openrct2",
    "Check connectivity to the running OpenRCT2 Agent Bridge plugin, API version, current screen, and menu permission settings.",
    {},
    async () => callBridge("ping", {})
  );

  server.tool(
    "get_game_status",
    "Get current OpenRCT2 game mode, in-game date, pause/speed state, scenario status, and active Agent Bridge menu permissions.",
    {},
    async () => callBridge("get_game_status", {})
  );

  server.tool(
    "set_paused",
    "Pause or resume the game (requires Allow Agent Pause/Speed Control to be enabled in the Agent Bridge menu).",
    {
      paused: z.boolean().describe("True to pause, false to resume"),
      allow_build_while_paused: z.boolean().optional().describe("Optional: also toggle cheats.buildInPauseMode"),
    },
    async (args) => callBridge("set_paused", args)
  );

  server.tool(
    "set_speed",
    "Set simulation speed 1..4 (1=1x normal, 2=2x fast, 3=4x turbo, 4=8x hyper; 5..8 with debugging tools enabled). Requires time control permission.",
    {
      speed: z.number().int().min(1).max(8).describe("Game speed 1..8 (1=normal, 2=2x, 3=4x, 4=8x)"),
    },
    async (args) => callBridge("set_speed", args)
  );

  server.tool(
    "step_simulation",
    "Advance simulation by N ticks or N in-game days and return updated park summary plus events. Automatically stops early if scenario is won or failed (unless stop_on_scenario_end=false). Requires time control permission.",
    {
      ticks: z
        .number()
        .int()
        .min(1)
        .max(100000)
        .optional()
        .describe("Number of game ticks to advance (40 ticks = 1 real-time second at speed 1)"),
      days: z.number().int().min(1).max(365).optional().describe("Number of in-game days to advance"),
      speed: z
        .number()
        .int()
        .min(1)
        .max(8)
        .optional()
        .describe("Optional temporary speed 1..8 during step (1=1x, 2=2x, 3=4x, 4=8x)"),
      pause_after: z.boolean().optional().describe("Re-pause after step completes (default true)"),
      stop_on_scenario_end: z
        .boolean()
        .optional()
        .describe("Stop immediately if scenario becomes completed or failed (default true)"),
    },
    async (args) => callBridge("step_simulation", args, 120_000)
  );

  server.tool(
    "save_game",
    "Save the current park to disk.",
    {
      filename: z.string().min(1).describe("Save filename (e.g. 'agent-checkpoint.park')"),
    },
    async (args) => callBridge("save_game", args)
  );

  // --- Park, Finances, Research & Marketing ---
  server.tool(
    "get_park_summary",
    "Get comprehensive park overview: cash, loan, park rating, guests, entrance fee, scenario objective + live objective_progress tracker, weather, and recent park messages.",
    {},
    async () => callBridge("get_park_summary", {})
  );

  server.tool(
    "get_objective_progress",
    "Get exact real-time scenario objective progress: objective_type, human-readable summary, current_value vs target_value, percent_complete, months_remaining & urgency, park_rating vs required minimum, soft_cap_gap (for guest goals), qualifying vs non_qualifying_coasters (for coaster goals), loan_repaid status, and concrete recommended_actions to win the scenario before the deadline!",
    {},
    async () => callBridge("get_objective_progress", {})
  );

  server.tool(
    "get_finances",
    "Get detailed financial metrics and 16-month expenditure/income history across all categories.",
    {},
    async () => callBridge("get_finances", {})
  );

  server.tool(
    "get_research",
    "Get current research funding, priorities, progress, expected item, and invented/uninvented lists.",
    {},
    async () => callBridge("get_research", {})
  );

  server.tool(
    "set_park_open",
    "Open or close the park gates.",
    {
      open: z.boolean().describe("True to open the park, false to close"),
    },
    async (args) => callBridge("set_park_open", args)
  );

  server.tool(
    "set_entrance_fee",
    "Set park admission price in tenths of a dollar (e.g. 100 = $10.00).",
    {
      fee: z.number().int().min(0).max(2000).describe("Entrance fee in tenths of currency unit (10 = $1.00)"),
    },
    async (args) => callBridge("set_entrance_fee", args)
  );

  server.tool(
    "set_loan",
    "Adjust bank loan amount in tenths of currency unit (e.g. 100000 = $10,000).",
    {
      amount: z.number().int().min(0).describe("Target total bank loan amount"),
    },
    async (args) => callBridge("set_loan", args)
  );

  server.tool(
    "set_research",
    "Set research funding level (0=none, 1=min, 2=normal, 3=max) and active category priorities.",
    {
      funding: z.number().int().min(0).max(3).describe("0=none, 1=min, 2=normal, 3=max"),
      priorities: z
        .array(z.enum(["transport", "gentle", "rollercoaster", "thrill", "water", "shop", "scenery"]))
        .describe("Enabled research categories"),
    },
    async (args) => callBridge("set_research", args)
  );

  server.tool(
    "start_marketing",
    "Launch a park or ride advertising campaign.",
    {
      campaign_type: z
        .enum([
          "free_park_entry",
          "free_ride",
          "half_price_park_entry",
          "free_food_or_drink",
          "park_advert",
          "ride_advert",
        ])
        .describe("Campaign type"),
      item: z.number().int().optional().describe("Ride ID or shop item ID when applicable"),
      duration_weeks: z.number().int().min(1).max(6).describe("Duration in weeks (1..6)"),
    },
    async (args) => callBridge("start_marketing", args)
  );

  server.tool(
    "buy_land",
    "Purchase park land ownership for a rectangular tile region.",
    {
      x1: z.number().int().describe("Start tile X"),
      y1: z.number().int().describe("Start tile Y"),
      x2: z.number().int().describe("End tile X"),
      y2: z.number().int().describe("End tile Y"),
    },
    async (args) => callBridge("buy_land", args)
  );

  server.tool(
    "set_park_name",
    "Rename the park.",
    {
      name: z.string().min(1).describe("New park name"),
    },
    async (args) => callBridge("set_park_name", args)
  );

  server.tool(
    "buy_construction_rights",
    "Purchase overhead/underground construction rights for a rectangular tile region (e.g., to build coasters or bridges over roads/lakes).",
    {
      x1: z.number().int().describe("Start tile X"),
      y1: z.number().int().describe("Start tile Y"),
      x2: z.number().int().describe("End tile X"),
      y2: z.number().int().describe("End tile Y"),
    },
    async (args) => callBridge("buy_construction_rights", args)
  );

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

  server.tool(
    "list_prebuilt_track_designs",
    "List iconic pre-built RCT1/RCT2/OpenRCT2 track designs (.TD6/.TD7) compatible with the rides researched in THIS park! Returns design_id, name, ride_type, ride_object, excitement/intensity/nausea, footprint (space_x x space_y), num_trains, inversions, drops, and has_on_ride_photo. Great for placing thrilling, proven coasters, water rides, go-karts, and car rides without building from scratch!",
    {
      ride_type: z.number().int().optional().describe("Filter by OpenRCT2 ride_type ID"),
      category: z
        .enum(["rollercoaster", "gentle", "thrill", "water", "transport"])
        .optional()
        .describe("Filter by ride category"),
      max_width: z.number().int().min(1).max(100).optional().describe("Maximum footprint width in tiles"),
      max_height: z.number().int().min(1).max(100).optional().describe("Maximum footprint height in tiles"),
      min_excitement: z
        .number()
        .int()
        .min(0)
        .max(1500)
        .optional()
        .describe("Minimum excitement (fixed 2dp, e.g. 550 = 5.50)"),
      max_intensity: z
        .number()
        .int()
        .min(0)
        .max(1500)
        .optional()
        .describe("Maximum intensity (fixed 2dp, e.g. 850 = 8.50)"),
      max_cost: z
        .number()
        .int()
        .min(0)
        .optional()
        .describe("Maximum rough estimated cost in tenths of currency (e.g. 45000 = $4,500)"),
      affordable_only: z
        .boolean()
        .optional()
        .describe("Only return designs roughly affordable with current park cash (default false)"),
      search: z.string().optional().describe("Substring search on design or ride name"),
      all_designs: z.boolean().optional().describe("Include designs for unresearched ride types (default false)"),
      limit: z.number().int().min(1).max(100).optional().describe("Max designs to return (default 25)"),
    },
    async (args) => {
      try {
        const [avail, parkSummary] = await Promise.all([
          client.invoke("list_available_rides", { invented_only: true }),
          client.invoke("get_park_summary", {}),
        ]);
        const cash = parkSummary.cash;
        const loanHeadroom = Math.max(0, parkSummary.max_bank_loan - parkSummary.bank_loan);
        const noMoney = parkSummary.no_money;
        const matched = prebuiltRepo.listForPark(avail.rides, { ...args, limit: 100 });
        const decorated = matched
          .map(({ design, matched_ride }) => {
            // Rough pre-placement cost estimate in tenths of currency (exact cost verified via query_only/pre-flight!)
            const estimatedCost = design.track_elements.length * 650 + design.highest_drop_height * 350 + 800;
            return {
              design_id: design.design_id,
              name: design.name,
              ride_type: matched_ride ? matched_ride.primary_ride_type : design.ride_type,
              ride_object: matched_ride ? matched_ride.object_index : null,
              ride_object_name: matched_ride ? matched_ride.name : design.vehicle_dat_name,
              category: matched_ride ? matched_ride.category : "rollercoaster",
              excitement: design.excitement,
              intensity: design.intensity,
              nausea: design.nausea,
              space_x: design.space_x,
              space_y: design.space_y,
              num_trains: design.num_trains,
              cars_per_train: design.cars_per_train,
              inversions: design.inversions,
              drops: design.drops,
              highest_drop_height: design.highest_drop_height,
              has_on_ride_photo: design.has_on_ride_photo,
              has_block_brakes: design.has_block_brakes,
              piece_count: design.track_elements.length,
              estimated_cost: estimatedCost,
              affordable_now: noMoney || estimatedCost <= cash,
              affordable_with_loan: noMoney || estimatedCost <= cash + loanHeadroom,
            };
          })
          .filter((d) => {
            if (args.max_cost !== undefined && d.estimated_cost > args.max_cost) return false;
            if (args.affordable_only && !d.affordable_now) return false;
            return true;
          })
          .slice(0, args.limit ?? 25);

        return jsonText({
          current_cash: cash,
          loan_headroom: loanHeadroom,
          no_money: noMoney,
          total_indexed_designs: prebuiltRepo.getAll().length,
          count: decorated.length,
          designs: decorated,
        });
      } catch (err) {
        return errorText(err);
      }
    }
  );

  server.tool(
    "inspect_prebuilt_track_design",
    "Inspect a classic pre-built .TD6/.TD7 track design's exact symbolic track piece sequence, pacing, drop count, inversions, trains, and ratings for realistic custom coaster inspiration! Use this to study how iconic high-excitement RCT2 coasters structure their lift hills, drops, camelbacks, helices, inversions, and brake runs before designing your own original coaster with build_coaster.",
    {
      design_id: z.string().min(1).describe("design_id (or exact name) from list_prebuilt_track_designs"),
    },
    async (args) => {
      try {
        const design = prebuiltRepo.getById(args.design_id);
        if (!design) {
          return errorText(`Unknown pre-built design '${args.design_id}'. Call list_prebuilt_track_designs first.`);
        }
        // Run-length compress consecutive identical tokens for concise readable study
        const compressed: string[] = [];
        for (const el of design.track_elements) {
          const base = TRACK_ELEM_TOKEN_BY_ID[el.track_type] ?? `raw_${el.track_type}`;
          const tok = el.chain_lift ? `${base}[lift]` : base;
          const prev = compressed[compressed.length - 1];
          if (prev && (prev === tok || prev.startsWith(`${tok} x`))) {
            const count = prev.includes(" x") ? Number(prev.split(" x")[1]) + 1 : 2;
            compressed[compressed.length - 1] = `${tok} x${count}`;
          } else {
            compressed.push(tok);
          }
        }
        return jsonText({
          design_id: design.design_id,
          name: design.name,
          ride_type: design.ride_type,
          excitement: design.excitement,
          intensity: design.intensity,
          nausea: design.nausea,
          ride_length: design.ride_length,
          drops: design.drops,
          highest_drop_height: design.highest_drop_height,
          inversions: design.inversions,
          num_trains: design.num_trains,
          cars_per_train: design.cars_per_train,
          lift_hill_speed: design.lift_hill_speed,
          space_x: design.space_x,
          space_y: design.space_y,
          has_on_ride_photo: design.has_on_ride_photo,
          has_block_brakes: design.has_block_brakes,
          piece_count: design.track_elements.length,
          sequence_summary: compressed,
        });
      } catch (err) {
        return errorText(err);
      }
    }
  );

  server.tool(
    "place_prebuilt_track_design",
    "Place a real pre-built RCT2/OpenRCT2 track design (.TD6/.TD7 from list_prebuilt_track_designs) in ONE atomic call! Automatically searches owned park land across positions & all 4 rotations to find a zero-collision spot with buffer clearance (never builds in the way of existing rides/paths!), applies authentic track/vehicle colors, trains, lift speed, departure rules, music & photo pricing, and auto-connects exit footpath + sized queue line!",
    {
      design_id: z.string().min(1).describe("design_id (or exact name) from list_prebuilt_track_designs"),
      tile_x: z
        .number()
        .int()
        .optional()
        .describe("Optional preferred origin tile X (omit to auto-find best zero-collision spot)"),
      tile_y: z.number().int().optional().describe("Optional preferred origin tile Y"),
      z: z.number().int().optional().describe("Optional fixed world Z (omit to auto-elevate cleanly over terrain)"),
      direction: z.number().int().min(0).max(3).optional().describe("Optional preferred rotation 0..3"),
      near_tile_x: z.number().int().optional().describe("Optional zone anchor X to place near"),
      near_tile_y: z.number().int().optional().describe("Optional zone anchor Y to place near"),
      auto_find_spot: z
        .boolean()
        .optional()
        .describe("Automatically search nearby/park-wide zero-collision spots & rotations (default true)"),
      buffer: z
        .number()
        .int()
        .min(0)
        .max(4)
        .optional()
        .describe("Clearance tiles around existing rides/entrances (default 1)"),
      ride_type: z.number().int().optional().describe("Optional ride_type override"),
      ride_object: z.number().int().optional().describe("Optional ride_object override"),
      auto_connect_paths: z
        .boolean()
        .optional()
        .describe("Auto-connect exit footpath and sized queue line with Queue TVs (default true)"),
      queue_length: z
        .number()
        .int()
        .min(1)
        .max(12)
        .optional()
        .describe("Target queue line length in tiles (default 6)"),
      surface_object: z
        .number()
        .int()
        .optional()
        .describe(
          "Optional exit footpath surface index from list_available_paths (omit to auto-match adjacent zone path!)"
        ),
      queue_surface_object: z
        .number()
        .int()
        .optional()
        .describe(
          "Optional queue line surface index from list_available_paths (is_queue=true; omit to auto-pick real queue surface)"
        ),
      railings_object: z
        .number()
        .int()
        .optional()
        .describe(
          "Optional footpath/queue railings index from list_available_paths (omit to auto-match adjacent zone)"
        ),
      price: z
        .number()
        .int()
        .min(0)
        .max(2000)
        .optional()
        .describe("Optional ticket price in tenths of currency (e.g. 60 = $6.00)"),
      photo_price: z
        .number()
        .int()
        .min(0)
        .max(200)
        .optional()
        .describe("Optional on-ride photo price in tenths (default 25 = $2.50)"),
      music_enabled: z.boolean().optional().describe("Enable/disable ride music"),
      music_type: z.number().int().optional().describe("Music object_index from list_available_music"),
      entrance_style: z.number().int().optional().describe("Optional station entrance style override"),
      status: z
        .enum(["closed", "testing", "open"])
        .optional()
        .describe("Initial status after building (default 'open')"),
      name: z.string().optional().describe("Optional custom ride name (defaults to pre-built design name)"),
      query_only: z.boolean().optional().describe("Dry-run check cost and clearance without placing"),
    },
    async (args) => {
      try {
        const design = prebuiltRepo.getById(args.design_id);
        if (!design) {
          return errorText(
            `Unknown pre-built design '${args.design_id}'. Call list_prebuilt_track_designs first to see valid design_ids.`
          );
        }

        let rideType = args.ride_type;
        let rideObject = args.ride_object;
        if (rideType === undefined || rideObject === undefined) {
          const avail = await client.invoke("list_available_rides", { invented_only: true });
          const matched = prebuiltRepo.matchRideCatalogEntry(design, avail.rides);
          if (!matched) {
            return errorText(
              `Design '${design.name}' (ride_type=${design.ride_type}) is not currently researched/available in this park.`
            );
          }
          rideType = rideType ?? matched.primary_ride_type;
          rideObject = rideObject ?? matched.object_index;
        }

        const res = await client.invoke(
          "place_prebuilt_track",
          {
            ride_type: rideType,
            ride_object: rideObject,
            track_elements: design.track_elements,
            entrances: design.entrances,
            track_colours: design.track_colours,
            vehicle_colours: design.vehicle_colours,
            vehicle_colour_scheme: design.vehicle_colour_scheme,
            entrance_style: args.entrance_style,
            ride_mode: design.ride_mode,
            depart_flags: design.depart_flags,
            num_trains: design.num_trains,
            cars_per_train: design.cars_per_train,
            min_waiting_time: design.min_waiting_time,
            max_waiting_time: design.max_waiting_time,
            operation_setting: design.operation_setting,
            lift_hill_speed: design.lift_hill_speed,
            num_circuits: design.num_circuits,
            tile_x: args.tile_x,
            tile_y: args.tile_y,
            z: args.z,
            direction: args.direction,
            near_tile_x: args.near_tile_x,
            near_tile_y: args.near_tile_y,
            auto_find_spot: args.auto_find_spot,
            buffer: args.buffer,
            auto_connect_paths: args.auto_connect_paths,
            queue_length: args.queue_length,
            surface_object: args.surface_object,
            queue_surface_object: args.queue_surface_object,
            railings_object: args.railings_object,
            price: args.price,
            photo_price: args.photo_price,
            music_enabled: args.music_enabled,
            music_type: args.music_type,
            status: args.status,
            name: args.name ?? design.name,
            query_only: args.query_only,
          },
          30000
        );
        return jsonText({
          ...res,
          design_id: design.design_id,
          expected_ratings: {
            excitement: design.excitement,
            intensity: design.intensity,
            nausea: design.nausea,
          },
        });
      } catch (err) {
        return errorText(err);
      }
    }
  );

  server.tool(
    "get_track_segments",
    "Get OpenRCT2 TrackSegment geometry definitions (tokens, track groups, deltas, slopes, banks, inversion/helix flags) for building tracked rides/coasters.",
    {
      types: z.array(z.number().int()).optional().describe("Optional specific TrackElemType IDs"),
    },
    async (args) => callBridge("get_track_segments", args)
  );

  // --- Rides & Stalls ---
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

  server.tool(
    "build_coaster",
    "Build a thrilling closed-circuit coaster OR multi-station transport/specialty ride in ONE atomic call! Supports capability-aware presets ('auto', 'looper', 'corkscrew', 'twister', 'hyper_hills', 'figure_eight', 'helix_drop', 'wild_mouse', 'hills', 'out_and_back') OR custom piece scripts using ANY of OpenRCT2's 350 track elements & macros (including MULTIPLE `station:4` blocks for 2-4 station Miniature Railways, Monorails, & Chairlifts — automatically places entrance/exit booths, auto-connects queues & exits for EVERY station, auto-enables shuttle mode for 2-station point-to-point tracks, and runs 1 train per station on closed loops!).",
    {
      ride_type: z.number().int().describe("Coaster ride_type from list_available_rides"),
      ride_object: z.number().int().describe("Object index from list_available_rides"),
      tile_x: z.number().int().describe("Station start tile X"),
      tile_y: z.number().int().describe("Station start tile Y"),
      z: z
        .number()
        .int()
        .optional()
        .describe("Optional station world Z (defaults to tile surface Z; raise by +16/+32 for elevated stations)"),
      direction: z
        .number()
        .int()
        .min(0)
        .max(3)
        .optional()
        .describe("Initial travel direction 0=-X, 1=+Y, 2=+X, 3=-Y (default 0)"),
      preset: z
        .enum([
          "auto",
          "twister",
          "looper",
          "corkscrew",
          "hyper_hills",
          "figure_eight",
          "helix_drop",
          "wild_mouse",
          "hills",
          "out_and_back",
          "oval",
        ])
        .optional()
        .describe(
          "Thrilling coaster archetype (default 'auto' picks best exciting layout for this ride_type's special elements; vary presets across coasters!)"
        ),
      pieces: z
        .array(z.string())
        .optional()
        .describe(
          "Optional custom track tokens (all 350 TrackElemTypes + macros like loop_left, corkscrew_left, steep_drop:1, helix_right_down:1, banked_turn_right_3, s_bend_left, photo). Auto-closed when auto_close=true!"
        ),
      auto_close: z
        .boolean()
        .optional()
        .describe("Automatically compute exact 3D closing return track & brakes back into station (default true)"),
      allow_open_circuit: z
        .boolean()
        .optional()
        .describe(
          "Set true for open-circuit rides like tower rides (tower_base + tower_section), shuttle coasters, or Boat Hire docks"
        ),
      station_length: z
        .number()
        .int()
        .min(1)
        .max(8)
        .optional()
        .describe("Station length in tiles (default 5; use 1-2 for Mini Golf / Boat Hire)"),
      lift_height: z
        .number()
        .int()
        .min(1)
        .max(12)
        .optional()
        .describe("Lift hill height in 25-deg segments (default 7 for thrilling drops)"),
      turn_direction: z.enum(["left", "right"]).optional().describe("Primary circuit turn direction (default 'right')"),
      turn_radius: z
        .union([z.literal(1), z.literal(3), z.literal(5)])
        .optional()
        .describe("Turn radius in tiles (1, 3, or 5; auto-chosen from ride capabilities if omitted)"),
      banked_turns: z
        .boolean()
        .optional()
        .describe("Bank high-speed turns when supported (default true when ride supports banking)"),
      entrance_side: z
        .enum(["left", "right"])
        .optional()
        .describe("Side of station for entrance/exit booths (defaults to outside of loop)"),
      auto_connect_paths: z
        .boolean()
        .optional()
        .describe("Automatically connect exit footpath and sized entrance queue line to nearby paths (default true)"),
      queue_length: z
        .number()
        .int()
        .min(1)
        .max(12)
        .optional()
        .describe("Target queue line length in tiles (default 6 for coasters)"),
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
      track_colour_main: z.number().int().min(0).max(31).optional(),
      track_colour_additional: z.number().int().min(0).max(31).optional(),
      track_colour_supports: z.number().int().min(0).max(31).optional(),
      vehicle_colour_body: z.number().int().min(0).max(31).optional(),
      vehicle_colour_trim: z.number().int().min(0).max(31).optional(),
      entrance_style: z
        .number()
        .int()
        .optional()
        .describe("Station style index from list_available_paths.entrance_styles"),
      num_trains: z
        .number()
        .int()
        .min(1)
        .max(16)
        .optional()
        .describe(
          "Number of trains/vehicles (defaults to 2 when block-sectioned or 1 per station on multi-station loops!)"
        ),
      cars_per_train: z.number().int().min(1).max(12).optional().describe("Optional cars per train override"),
      mode: z
        .number()
        .int()
        .min(0)
        .max(36)
        .optional()
        .describe(
          "Optional explicit RideMode ID (e.g. 4=shuttle for 2-station point-to-point Monorail/Railway, 12=race for Go-Karts, 8=station_to_station for Chairlift)"
        ),
      block_sectioned: z
        .boolean()
        .optional()
        .describe(
          "Enable continuousCircuitBlockSectioned (mode=34) for safe multi-train operation when coaster has block_brakes + lift (default true)"
        ),
      auto_relocate: z
        .boolean()
        .optional()
        .describe(
          "If requested spot collides with existing rides/paths/edges, automatically rotate or shift to nearest zero-collision spot (default true)"
        ),
      buffer: z
        .number()
        .int()
        .min(0)
        .max(4)
        .optional()
        .describe("Clearance tiles around existing rides/entrances when relocating (default 1)"),
      operation: z
        .number()
        .int()
        .optional()
        .describe("Optional operating setting (e.g. launch speed, laps, time limit)"),
      num_circuits: z
        .number()
        .int()
        .min(1)
        .max(20)
        .optional()
        .describe("Number of circuits per ride (default 1; great for short thrilling coasters!)"),
      departure: z
        .number()
        .int()
        .optional()
        .describe("Departure flags bitmask (default 153 = wait 1/2 load + leave if another arrives + max wait)"),
      min_waiting_time: z.number().int().min(0).max(250).optional().describe("Minimum waiting time in seconds"),
      max_waiting_time: z
        .number()
        .int()
        .min(0)
        .max(250)
        .optional()
        .describe("Maximum waiting time in seconds (default 30)"),
      inspection_interval: z
        .number()
        .int()
        .min(0)
        .max(6)
        .optional()
        .describe("Inspection interval (default 1 = every 10 min)"),
      lift_hill_speed: z
        .number()
        .int()
        .min(1)
        .max(20)
        .optional()
        .describe("Chain lift speed in mph (auto-clamped safely to ride's min..max lift speed)"),
      music_enabled: z.boolean().optional().describe("Enable/disable ride music"),
      music_type: z.number().int().optional().describe("Music object_index from list_available_music"),
      photo_price: z
        .number()
        .int()
        .min(0)
        .max(200)
        .optional()
        .describe("On-ride photo price in tenths (default 25 = $2.50 when coaster includes a 'photo' section)"),
      price: z
        .number()
        .int()
        .min(0)
        .optional()
        .describe("Optional ticket price in tenths of currency (e.g. 50 = $5.00)"),
      status: z
        .enum(["closed", "testing", "open"])
        .optional()
        .describe("Initial status after building (default 'open')"),
      name: z.string().optional().describe("Optional custom coaster name"),
      query_only: z
        .boolean()
        .optional()
        .describe("If true, dry-run validate closure & clearances without keeping the coaster"),
    },
    async (args) => callBridge("build_coaster", args)
  );

  server.tool(
    "place_track_sequence",
    "Place (or dry-run query) a sequence of symbolic track pieces on an existing tracked ride in one call (e.g. ['station:4','flat:2','lift:3','right_turn_3','drop:3']).",
    {
      ride_id: z.number().int(),
      tile_x: z.number().int(),
      tile_y: z.number().int(),
      z: z.number().int(),
      direction: z.number().int().min(0).max(3),
      pieces: z
        .array(z.string())
        .min(1)
        .describe(
          "Symbolic track tokens (e.g. station:4, flat:2, lift:4, drop:4, climb:2, right_turn_3, left_turn_3, brakes)"
        ),
      ride_type: z.number().int().optional(),
      query_only: z.boolean().optional(),
    },
    async (args) => callBridge("place_track_sequence", args)
  );

  // --- Scenery & Landscaping ---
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

  // --- Landscaping & Water ---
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

  // --- Paths ---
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

  // --- Staff & Guests ---
  server.tool(
    "list_staff",
    "List all hired staff members with roles, positions, orders, and patrol coverage.",
    {},
    async () => callBridge("list_staff", {})
  );

  server.tool(
    "hire_staff",
    "Hire a handyman, mechanic, security guard, or entertainer and optionally place them at a specific tile.",
    {
      staff_type: z.enum(["handyman", "mechanic", "security", "entertainer"]),
      tile_x: z.number().int().optional(),
      tile_y: z.number().int().optional(),
      z: z.number().int().optional(),
    },
    async (args) => callBridge("hire_staff", args)
  );

  server.tool(
    "fire_staff",
    "Fire a staff member by entity ID.",
    {
      staff_id: z.number().int(),
    },
    async (args) => callBridge("fire_staff", args)
  );

  server.tool(
    "set_staff_orders",
    "Update bitmask orders for a handyman (1=sweep, 2=water, 4=bins, 8=mow) or mechanic (1=inspect, 2=fix).",
    {
      staff_id: z.number().int(),
      orders: z.number().int().min(0).max(255),
    },
    async (args) => callBridge("set_staff_orders", args)
  );

  server.tool(
    "set_staff_patrol",
    "Set, unset, or clear a staff member's patrol area rectangle in tile coordinates.",
    {
      staff_id: z.number().int(),
      x1: z.number().int(),
      y1: z.number().int(),
      x2: z.number().int(),
      y2: z.number().int(),
      mode: z.enum(["set", "unset", "clear"]).optional(),
    },
    async (args) => callBridge("set_staff_patrol", args)
  );

  server.tool(
    "move_peep",
    "Pick up and place a guest or staff entity onto a target tile.",
    {
      entity_id: z.number().int(),
      tile_x: z.number().int(),
      tile_y: z.number().int(),
      z: z.number().int().optional(),
    },
    async (args) => callBridge("move_peep", args)
  );

  server.tool(
    "set_staff_costume",
    "Change an entertainer's costume (peep animation object index, e.g. Panda, Tiger, Elephant, Roman, Gorilla, Pirate, Knight, Astronaut).",
    {
      staff_id: z.number().int(),
      costume: z.number().int().min(0),
    },
    async (args) => callBridge("set_staff_costume", args)
  );

  server.tool(
    "set_staff_name",
    "Rename a staff member.",
    {
      staff_id: z.number().int(),
      name: z.string().min(1),
    },
    async (args) => callBridge("set_staff_name", args)
  );

  server.tool(
    "get_guest_summary",
    "Get aggregate guest satisfaction metrics (happiness, hunger, thirst, nausea, toilet, cash, lost count, litter) and top 15 guest thoughts.",
    {},
    async () => callBridge("get_guest_summary", {})
  );

  server.tool(
    "list_guests",
    "List paginated individual guests optionally filtered by state (lost, hungry, thirsty, nauseous, unhappy).",
    {
      filter: z.enum(["all", "lost", "hungry", "thirsty", "nauseous", "unhappy"]).optional(),
      limit: z.number().int().min(1).max(100).optional(),
      offset: z.number().int().min(0).optional(),
    },
    async (args) => callBridge("list_guests", args)
  );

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
