import { z } from "zod";
import type { ToolRegistrarContext } from "./common.js";

export function registerStaffTools({ server, callBridge }: ToolRegistrarContext): void {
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
}
