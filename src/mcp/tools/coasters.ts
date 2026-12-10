import { z } from "zod";
import { TRACK_ELEM_TOKEN_BY_ID } from "../../protocol/constants.js";
import { errorText, jsonText, type ToolRegistrarContext } from "./common.js";

export function registerCoasterTools({ server, client, prebuiltRepo, callBridge }: ToolRegistrarContext): void {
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
}
