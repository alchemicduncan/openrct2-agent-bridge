import { tileToWorld } from "../../protocol/constants.js";
import { JsonRpcErrorCode } from "../../protocol/jsonrpc.js";
import { BridgeRpcError, type BridgeState } from "../config.js";
import { clamp, executeActionAsync, queryActionAsync, requireNumber, resolveSurfaceZ } from "../helpers.js";
import { createArchitectureHandlers } from "./architecture.js";
import { createPlazaHandlers } from "./plazas.js";

function createPrimitiveSceneryHandlers(state: BridgeState) {
  return {
    async place_small_scenery(params: Record<string, unknown>) {
      const queryOnly = params.query_only === true;
      if (queryOnly) {
        state.requireReadable();
      } else {
        state.requireWritable();
      }

      const objectIndex = Math.trunc(requireNumber(params, "object_index"));
      const tileX = Math.trunc(requireNumber(params, "tile_x"));
      const tileY = Math.trunc(requireNumber(params, "tile_y"));
      const z = resolveSurfaceZ(tileX, tileY, typeof params.z === "number" ? params.z : undefined);
      const quadrant = typeof params.quadrant === "number" ? clamp(Math.trunc(params.quadrant), 0, 3) : 0;
      const direction = typeof params.direction === "number" ? Math.trunc(params.direction) & 3 : 0;
      const primaryColour = typeof params.primary_colour === "number" ? Math.trunc(params.primary_colour) : 0;
      const secondaryColour = typeof params.secondary_colour === "number" ? Math.trunc(params.secondary_colour) : 0;
      const tertiaryColour = typeof params.tertiary_colour === "number" ? Math.trunc(params.tertiary_colour) : 0;
      const world = tileToWorld(tileX, tileY);

      const actionArgs = {
        x: world.x,
        y: world.y,
        z,
        direction,
        object: objectIndex,
        quadrant,
        primaryColour,
        secondaryColour,
        tertiaryColour,
      };

      const res = queryOnly
        ? await queryActionAsync("smallsceneryplace", actionArgs)
        : await executeActionAsync("smallsceneryplace", actionArgs);

      if (!queryOnly) {
        state.recordActivity({
          method: "place_small_scenery",
          summary: `Scenery #${objectIndex} cost=${res.cost ?? 0}`,
          ok: res.ok,
          tile_x: tileX,
          tile_y: tileY,
          z,
        });
      }
      return res;
    },

    async place_scenery_batch(params: Record<string, unknown>) {
      state.requireWritable();
      const rawItems = params.items;
      if (!Array.isArray(rawItems) || rawItems.length === 0) {
        throw new BridgeRpcError(JsonRpcErrorCode.InvalidParams, "'items' must be a non-empty array");
      }
      const items = rawItems.slice(0, 64) as Array<Record<string, unknown>>;
      const results: Array<{ tile_x: number; tile_y: number; ok: boolean; error_message?: string }> = [];
      let placedCount = 0;
      let failedCount = 0;
      let totalCost = 0;
      let lastX: number | undefined;
      let lastY: number | undefined;

      for (const item of items) {
        const objectIndex = Math.trunc(requireNumber(item, "object_index"));
        const tileX = Math.trunc(requireNumber(item, "tile_x"));
        const tileY = Math.trunc(requireNumber(item, "tile_y"));
        const z = resolveSurfaceZ(tileX, tileY, typeof item.z === "number" ? item.z : undefined);
        const quadrant = typeof item.quadrant === "number" ? clamp(Math.trunc(item.quadrant), 0, 3) : 0;
        const direction = typeof item.direction === "number" ? Math.trunc(item.direction) & 3 : 0;
        const primaryColour = typeof item.primary_colour === "number" ? Math.trunc(item.primary_colour) : 0;
        const secondaryColour = typeof item.secondary_colour === "number" ? Math.trunc(item.secondary_colour) : 0;
        const world = tileToWorld(tileX, tileY);

        const res = await executeActionAsync("smallsceneryplace", {
          x: world.x,
          y: world.y,
          z,
          direction,
          object: objectIndex,
          quadrant,
          primaryColour,
          secondaryColour,
          tertiaryColour: 0,
        });
        if (res.ok) {
          placedCount++;
          totalCost += res.cost ?? 0;
          lastX = tileX;
          lastY = tileY;
          results.push({ tile_x: tileX, tile_y: tileY, ok: true });
        } else {
          failedCount++;
          results.push({
            tile_x: tileX,
            tile_y: tileY,
            ok: false,
            error_message: res.error_message,
          });
        }
      }

      state.recordActivity({
        method: "place_scenery_batch",
        summary: `Placed ${placedCount}/${items.length} scenery (cost=${totalCost})`,
        ok: placedCount > 0,
        tile_x: lastX,
        tile_y: lastY,
      });

      return {
        placed_count: placedCount,
        failed_count: failedCount,
        total_cost: totalCost,
        results,
      };
    },

    async place_large_scenery(params: Record<string, unknown>) {
      const queryOnly = params.query_only === true;
      if (queryOnly) {
        state.requireReadable();
      } else {
        state.requireWritable();
      }

      const objectIndex = Math.trunc(requireNumber(params, "object_index"));
      const tileX = Math.trunc(requireNumber(params, "tile_x"));
      const tileY = Math.trunc(requireNumber(params, "tile_y"));
      const z = resolveSurfaceZ(tileX, tileY, typeof params.z === "number" ? params.z : undefined);
      const direction = typeof params.direction === "number" ? Math.trunc(params.direction) & 3 : 0;
      const primaryColour = typeof params.primary_colour === "number" ? Math.trunc(params.primary_colour) : 0;
      const secondaryColour = typeof params.secondary_colour === "number" ? Math.trunc(params.secondary_colour) : 0;
      const tertiaryColour = typeof params.tertiary_colour === "number" ? Math.trunc(params.tertiary_colour) : 0;
      const world = tileToWorld(tileX, tileY);

      const actionArgs = {
        x: world.x,
        y: world.y,
        z,
        direction,
        object: objectIndex,
        primaryColour,
        secondaryColour,
        tertiaryColour,
      };

      const res = queryOnly
        ? await queryActionAsync("largesceneryplace", actionArgs)
        : await executeActionAsync("largesceneryplace", actionArgs);

      if (!queryOnly) {
        state.recordActivity({
          method: "place_large_scenery",
          summary: `Large scenery #${objectIndex} cost=${res.cost ?? 0}`,
          ok: res.ok,
          tile_x: tileX,
          tile_y: tileY,
          z,
        });
      }
      return res;
    },

    async place_wall(params: Record<string, unknown>) {
      const queryOnly = params.query_only === true;
      if (queryOnly) {
        state.requireReadable();
      } else {
        state.requireWritable();
      }

      const objectIndex = Math.trunc(requireNumber(params, "object_index"));
      const tileX = Math.trunc(requireNumber(params, "tile_x"));
      const tileY = Math.trunc(requireNumber(params, "tile_y"));
      const z = resolveSurfaceZ(tileX, tileY, typeof params.z === "number" ? params.z : undefined);
      const edge = Math.trunc(requireNumber(params, "edge")) & 3;
      const primaryColour = typeof params.primary_colour === "number" ? Math.trunc(params.primary_colour) : 0;
      const secondaryColour = typeof params.secondary_colour === "number" ? Math.trunc(params.secondary_colour) : 0;
      const tertiaryColour = typeof params.tertiary_colour === "number" ? Math.trunc(params.tertiary_colour) : 0;
      const world = tileToWorld(tileX, tileY);

      const actionArgs = {
        x: world.x,
        y: world.y,
        z,
        object: objectIndex,
        edge,
        primaryColour,
        secondaryColour,
        tertiaryColour,
      };

      const res = queryOnly
        ? await queryActionAsync("wallplace", actionArgs)
        : await executeActionAsync("wallplace", actionArgs);

      if (!queryOnly) {
        state.recordActivity({
          method: "place_wall",
          summary: `Wall #${objectIndex} edge=${edge}`,
          ok: res.ok,
          tile_x: tileX,
          tile_y: tileY,
          z,
        });
      }
      return res;
    },

    async clear_scenery(params: Record<string, unknown>) {
      state.requireWritable();
      const x1 = Math.trunc(requireNumber(params, "x1"));
      const y1 = Math.trunc(requireNumber(params, "y1"));
      const x2 = Math.trunc(requireNumber(params, "x2"));
      const y2 = Math.trunc(requireNumber(params, "y2"));

      let itemsToClear = 0;
      if (params.clear_small_scenery !== false) itemsToClear |= 1;
      if (params.clear_large_scenery !== false) itemsToClear |= 2;
      if (params.clear_footpaths === true) itemsToClear |= 4;
      if (params.clear_walls === true) itemsToClear |= 8;
      if (params.clear_path_additions === true) itemsToClear |= 16;

      const minX = Math.min(x1, x2);
      const minY = Math.min(y1, y2);
      const maxX = Math.max(x1, x2);
      const maxY = Math.max(y1, y2);
      const w1 = tileToWorld(minX, minY);
      const w2 = tileToWorld(maxX, maxY);
      const center = tileToWorld(Math.floor((minX + maxX) / 2), Math.floor((minY + maxY) / 2));

      const res = await executeActionAsync("clearscenery", {
        x: center.x,
        y: center.y,
        x1: w1.x,
        y1: w1.y,
        x2: w2.x,
        y2: w2.y,
        itemsToClear,
      });

      state.recordActivity({
        method: "clear_scenery",
        summary: `Clear (${minX},${minY})-(${maxX},${maxY}) cost=${res.cost ?? 0}`,
        ok: res.ok,
        tile_x: Math.floor((minX + maxX) / 2),
        tile_y: Math.floor((minY + maxY) / 2),
      });
      return res;
    },

    async remove_small_scenery(params: Record<string, unknown>) {
      state.requireWritable();
      const tileX = Math.trunc(requireNumber(params, "tile_x"));
      const tileY = Math.trunc(requireNumber(params, "tile_y"));
      const z = resolveSurfaceZ(tileX, tileY, typeof params.z === "number" ? params.z : undefined);
      const objectIndex = Math.trunc(requireNumber(params, "object_index"));
      const quadrant = typeof params.quadrant === "number" ? clamp(Math.trunc(params.quadrant), 0, 3) : 0;
      const world = tileToWorld(tileX, tileY);
      const res = await executeActionAsync("smallsceneryremove", {
        x: world.x,
        y: world.y,
        z,
        object: objectIndex,
        quadrant,
      });
      state.recordActivity({
        method: "remove_small_scenery",
        summary: `Removed small scenery #${objectIndex}`,
        ok: res.ok,
        tile_x: tileX,
        tile_y: tileY,
        z,
      });
      return res;
    },

    async remove_large_scenery(params: Record<string, unknown>) {
      state.requireWritable();
      const tileX = Math.trunc(requireNumber(params, "tile_x"));
      const tileY = Math.trunc(requireNumber(params, "tile_y"));
      const z = resolveSurfaceZ(tileX, tileY, typeof params.z === "number" ? params.z : undefined);
      const direction = Math.trunc(requireNumber(params, "direction")) & 3;
      const tileIndex = typeof params.tile_index === "number" ? Math.trunc(params.tile_index) : 0;
      const world = tileToWorld(tileX, tileY);
      const res = await executeActionAsync("largesceneryremove", {
        x: world.x,
        y: world.y,
        z,
        direction,
        tileIndex,
      });
      state.recordActivity({
        method: "remove_large_scenery",
        summary: `Removed large scenery at (${tileX},${tileY})`,
        ok: res.ok,
        tile_x: tileX,
        tile_y: tileY,
        z,
      });
      return res;
    },

    async remove_wall(params: Record<string, unknown>) {
      state.requireWritable();
      const tileX = Math.trunc(requireNumber(params, "tile_x"));
      const tileY = Math.trunc(requireNumber(params, "tile_y"));
      const z = resolveSurfaceZ(tileX, tileY, typeof params.z === "number" ? params.z : undefined);
      const edge = Math.trunc(requireNumber(params, "edge")) & 3;
      const world = tileToWorld(tileX, tileY);
      const res = await executeActionAsync("wallremove", {
        x: world.x,
        y: world.y,
        z,
        direction: edge,
      });
      state.recordActivity({
        method: "remove_wall",
        summary: `Removed wall edge=${edge} at (${tileX},${tileY})`,
        ok: res.ok,
        tile_x: tileX,
        tile_y: tileY,
        z,
      });
      return res;
    },
  };
}

export function createSceneryHandlers(state: BridgeState) {
  return {
    ...createPrimitiveSceneryHandlers(state),
    ...createArchitectureHandlers(state),
    ...createPlazaHandlers(state),
  };
}
