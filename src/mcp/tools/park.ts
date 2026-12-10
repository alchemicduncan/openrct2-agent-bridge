import { z } from "zod";
import type { ToolRegistrarContext } from "./common.js";

export function registerParkTools({ server, callBridge }: ToolRegistrarContext): void {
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
}
