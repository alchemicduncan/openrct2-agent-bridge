import {
  StaffTypeCode,
  tileToWorld,
  worldToTile,
  type StaffTypeName,
} from "../../protocol/constants.js";
import { JsonRpcErrorCode } from "../../protocol/jsonrpc.js";
import type { StaffMemberInfo } from "../../protocol/methods.js";
import { BridgeRpcError, type BridgeState } from "../config.js";
import {
  executeActionAsync,
  requireNumber,
  requireString,
  resolveSurfaceZ,
} from "../helpers.js";

const DEFAULT_STAFF_ORDERS: Record<StaffTypeName, number> = {
  handyman: 1 | 2 | 4, // sweep + water flowers + empty bins (no mowing by default!)
  mechanic: 1 | 2,     // inspect + fix rides
  security: 0,
  entertainer: 0,
};

function defaultCostumeForStaff(staffType: StaffTypeName): number {
  if (staffType !== "entertainer") return 0;
  try {
    const anims = objectManager.getAllObjects("peep_animations");
    const ent = anims.find((a) => a.identifier.indexOf("entertainer") !== -1);
    if (ent) return ent.index;
  } catch {
    // ignore
  }
  return 0;
}

export function createStaffHandlers(state: BridgeState) {
  return {
    list_staff(): { staff: StaffMemberInfo[] } {
      state.requireReadable();
      const staffList = map.getAllEntities("staff").map((s) => {
        const tile = worldToTile(s.x, s.y);
        return {
          id: s.id ?? -1,
          name: s.name,
          staff_type: s.staffType,
          tile_x: tile.tile_x,
          tile_y: tile.tile_y,
          z: s.z,
          orders: s.orders,
          costume: s.costume,
          patrol_tile_count: s.patrolArea?.tiles?.length ?? 0,
        };
      });
      return { staff: staffList };
    },

    async hire_staff(params: Record<string, unknown>) {
      state.requireWritable();
      const staffTypeName = requireString(params, "staff_type") as StaffTypeName;
      const staffTypeCode = StaffTypeCode[staffTypeName];
      if (staffTypeCode === undefined) {
        throw new BridgeRpcError(JsonRpcErrorCode.InvalidParams, `Invalid staff_type: '${staffTypeName}'`);
      }

      const hasCoords = typeof params.tile_x === "number" && typeof params.tile_y === "number";
      // Always hire with autoPosition: true so the staff member is guaranteed spawned on the map.
      // When target coordinates are requested, we explicitly pickup -> place (OpenRCT2 requires
      // PeepPickupType::pickup before PeepPickupType::place).
      const res = await executeActionAsync("staffhire", {
        autoPosition: true,
        staffType: staffTypeCode,
        costumeIndex: defaultCostumeForStaff(staffTypeName),
        staffOrders: DEFAULT_STAFF_ORDERS[staffTypeName],
      });

      const peepId =
        typeof res.result?.peep === "number" ? (res.result.peep as number) : undefined;

      let tileX: number | undefined;
      let tileY: number | undefined;
      let z: number | undefined;
      let placed = res.ok;
      let placeError: string | undefined;

      if (res.ok && peepId !== undefined && hasCoords) {
        tileX = Math.trunc(params.tile_x as number);
        tileY = Math.trunc(params.tile_y as number);
        z = resolveSurfaceZ(tileX, tileY, typeof params.z === "number" ? params.z : undefined);
        const world = tileToWorld(tileX, tileY);
        const pickRes = await executeActionAsync("peeppickup", {
          type: 0, // PeepPickupType::pickup
          id: peepId,
          x: 0,
          y: 0,
          z: 0,
          playerId: 0,
        });
        if (pickRes.ok) {
          const placeRes = await executeActionAsync("peeppickup", {
            type: 2, // PeepPickupType::place
            id: peepId,
            x: world.x + 16,
            y: world.y + 16,
            z,
            playerId: 0,
          });
          if (!placeRes.ok) {
            // Cancel pickup so the staff member returns safely to their auto-positioned tile
            const staffEnt = map.getEntity(peepId);
            await executeActionAsync("peeppickup", {
              type: 1, // PeepPickupType::cancel
              id: peepId,
              x: staffEnt ? staffEnt.x : 0,
              y: 0,
              z: 0,
              playerId: 0,
            });
            placed = false;
            placeError = placeRes.error_message ?? "Could not place staff at target tile; left at auto-position";
          }
        } else {
          placed = false;
          placeError = pickRes.error_message ?? "Could not pick up newly hired staff; left at auto-position";
        }
      }

      state.recordActivity({
        method: "hire_staff",
        summary: res.ok
          ? `Hired ${staffTypeName} #${peepId ?? "?"}${placeError ? " (auto-pos)" : ""}`
          : res.error_message ?? "failed",
        ok: res.ok,
        tile_x: tileX,
        tile_y: tileY,
        z,
      });

      return { ...res, peep_id: peepId, placed, ...(placeError ? { place_error: placeError } : {}) };
    },

    async fire_staff(params: Record<string, unknown>) {
      state.requireWritable();
      const staffId = Math.trunc(requireNumber(params, "staff_id"));
      const res = await executeActionAsync("stafffire", { id: staffId });
      state.recordActivity({
        method: "fire_staff",
        summary: `Fired staff #${staffId}`,
        ok: res.ok,
      });
      return res;
    },

    async set_staff_orders(params: Record<string, unknown>) {
      state.requireWritable();
      const staffId = Math.trunc(requireNumber(params, "staff_id"));
      const orders = Math.trunc(requireNumber(params, "orders"));
      const res = await executeActionAsync("staffsetorders", { id: staffId, staffOrders: orders });
      state.recordActivity({
        method: "set_staff_orders",
        summary: `Staff #${staffId} orders=${orders}`,
        ok: res.ok,
      });
      return res;
    },

    async set_staff_patrol(params: Record<string, unknown>) {
      state.requireWritable();
      const staffId = Math.trunc(requireNumber(params, "staff_id"));
      const x1 = Math.trunc(requireNumber(params, "x1"));
      const y1 = Math.trunc(requireNumber(params, "y1"));
      const x2 = Math.trunc(requireNumber(params, "x2"));
      const y2 = Math.trunc(requireNumber(params, "y2"));
      const modeStr = typeof params.mode === "string" ? params.mode : "set";
      const mode = modeStr === "unset" ? 1 : modeStr === "clear" ? 2 : 0;

      const w1 = tileToWorld(Math.min(x1, x2), Math.min(y1, y2));
      const w2 = tileToWorld(Math.max(x1, x2), Math.max(y1, y2));
      const res = await executeActionAsync("staffsetpatrolarea", {
        id: staffId,
        x1: w1.x,
        y1: w1.y,
        x2: w2.x,
        y2: w2.y,
        mode,
      });
      state.recordActivity({
        method: "set_staff_patrol",
        summary: `Staff #${staffId} patrol ${modeStr}`,
        ok: res.ok,
        tile_x: Math.floor((x1 + x2) / 2),
        tile_y: Math.floor((y1 + y2) / 2),
      });
      return res;
    },

    async move_peep(params: Record<string, unknown>) {
      state.requireWritable();
      const entityId = Math.trunc(requireNumber(params, "entity_id"));
      const tileX = Math.trunc(requireNumber(params, "tile_x"));
      const tileY = Math.trunc(requireNumber(params, "tile_y"));
      const z = resolveSurfaceZ(tileX, tileY, typeof params.z === "number" ? params.z : undefined);
      const world = tileToWorld(tileX, tileY);

      const pickRes = await executeActionAsync("peeppickup", {
        type: 0, // PeepPickupType::pickup
        id: entityId,
        x: 0,
        y: 0,
        z: 0,
        playerId: 0,
      });
      if (!pickRes.ok) {
        return pickRes;
      }

      const placeRes = await executeActionAsync("peeppickup", {
        type: 2, // PeepPickupType::place
        id: entityId,
        x: world.x + 16,
        y: world.y + 16,
        z,
        playerId: 0,
      });

      state.recordActivity({
        method: "move_peep",
        summary: `Moved peep #${entityId}`,
        ok: placeRes.ok,
        tile_x: tileX,
        tile_y: tileY,
        z,
      });
      return placeRes;
    },

    async set_staff_costume(params: Record<string, unknown>) {
      state.requireWritable();
      const staffId = Math.trunc(requireNumber(params, "staff_id"));
      const costume = Math.trunc(requireNumber(params, "costume"));
      const res = await executeActionAsync("staffsetcostume", { id: staffId, costume });
      state.recordActivity({
        method: "set_staff_costume",
        summary: `Staff #${staffId} costume=${costume}`,
        ok: res.ok,
      });
      return res;
    },

    async set_staff_name(params: Record<string, unknown>) {
      state.requireWritable();
      const staffId = Math.trunc(requireNumber(params, "staff_id"));
      const name = requireString(params, "name").trim();
      const res = await executeActionAsync("staffsetname", { id: staffId, name });
      state.recordActivity({
        method: "set_staff_name",
        summary: `Staff #${staffId} -> '${name}'`,
        ok: res.ok,
      });
      return res;
    },
  };
}
