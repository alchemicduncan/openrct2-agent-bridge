import { PathConstructFlag, tileToWorld } from "../../protocol/constants.js";
import type { BridgeState } from "../config.js";
import {
  executeActionAsync,
  getSurfaceElement,
  queryActionAsync,
  requireNumber,
  resolveSurfaceZ,
} from "../helpers.js";
import { resolvePathStyleAt } from "../path-connect.js";
import { auditParkHygiene, executeHeightAwareFootpath, findTrappingNoEntryBanners } from "../path-router.js";

export function createPathHandlers(state: BridgeState) {
  return {
    async place_footpath(params: Record<string, unknown>) {
      const queryOnly = params.query_only === true;
      if (queryOnly) {
        state.requireReadable();
      } else {
        state.requireWritable();
      }

      const tileX = Math.trunc(requireNumber(params, "tile_x"));
      const tileY = Math.trunc(requireNumber(params, "tile_y"));
      const z = resolveSurfaceZ(tileX, tileY, typeof params.z === "number" ? params.z : undefined);
      const isQueue = params.is_queue === true;
      const style = resolvePathStyleAt(tileX, tileY, isQueue, {
        surfaceObject: typeof params.surface_object === "number" ? Math.trunc(params.surface_object) : undefined,
        railingsObject: typeof params.railings_object === "number" ? Math.trunc(params.railings_object) : undefined,
      });
      const surfaceObject = style.surfaceObject;
      const railingsObject = style.railingsObject;

      const hasSlope = typeof params.slope_direction === "number";
      const slopeType = hasSlope ? 1 : 0;
      const slopeDirection = hasSlope ? (Math.trunc(params.slope_direction as number) & 3) : 0;
      const constructFlags = isQueue ? PathConstructFlag.IsQueue : 0;

      const world = tileToWorld(tileX, tileY);
      const actionArgs = {
        x: world.x,
        y: world.y,
        z,
        direction: 0xff,
        object: surfaceObject,
        railingsObject,
        slopeType,
        slopeDirection,
        constructFlags,
      };

      const res = queryOnly
        ? await queryActionAsync("footpathplace", actionArgs)
        : await executeActionAsync("footpathplace", actionArgs);

      if (!queryOnly) {
        state.recordActivity({
          method: "place_footpath",
          summary: `${isQueue ? "Queue" : "Path"} z=${z}`,
          ok: res.ok,
          tile_x: tileX,
          tile_y: tileY,
          z,
        });
      }
      return res;
    },

    async place_footpath_line(params: Record<string, unknown>) {
      state.requireWritable();
      const startX = Math.trunc(requireNumber(params, "start_tile_x"));
      const startY = Math.trunc(requireNumber(params, "start_tile_y"));
      const endX = Math.trunc(requireNumber(params, "end_tile_x"));
      const endY = Math.trunc(requireNumber(params, "end_tile_y"));
      const isQueue = params.is_queue === true;
      const heightAware = params.height_aware !== false;
      const explicitSurface =
        typeof params.surface_object === "number" ? Math.trunc(params.surface_object) : undefined;
      const explicitRailings =
        typeof params.railings_object === "number" ? Math.trunc(params.railings_object) : undefined;

      // Use 3D height-aware A* router by default so hills, elevation changes, and bridges connect seamlessly!
      if (heightAware) {
        const routed = await executeHeightAwareFootpath({
          start_x: startX,
          start_y: startY,
          start_z: typeof params.start_z === "number" ? Math.trunc(params.start_z) : undefined,
          end_x: endX,
          end_y: endY,
          end_z: typeof params.end_z === "number" ? Math.trunc(params.end_z) : undefined,
          is_queue: isQueue,
          surface_object: explicitSurface,
          railings_object: explicitRailings,
          max_tiles: Math.max(24, Math.abs(endX - startX) + Math.abs(endY - startY) + 16),
          allow_bridges: params.allow_bridges !== false,
        });
        if (routed.ok) {
          state.recordActivity({
            method: "place_footpath_line",
            summary: `Routed ${routed.placed_count} height-aware ${isQueue ? "queue" : "path"} tiles`,
            ok: true,
            tile_x: startX,
            tile_y: startY,
          });
          return {
            ok: true,
            placed_count: routed.placed_count,
            failed_count: 0,
            cost: routed.cost,
            surface_object: routed.surface_object,
            railings_object: routed.railings_object,
            height_aware: true,
            steps: routed.steps.map((s) => ({ ...s, ok: true })),
          };
        }
      }

      const style = resolvePathStyleAt(startX, startY, isQueue, {
        surfaceObject: explicitSurface,
        railingsObject: explicitRailings,
      });
      const surfaceObject = style.surfaceObject;
      const railingsObject = style.railingsObject;
      const constructFlags = isQueue ? PathConstructFlag.IsQueue : 0;

      // Build L-shaped tile list from start to end (capped at 64 tiles per call)
      const coords: Array<{ x: number; y: number }> = [];
      let cx = startX;
      let cy = startY;
      coords.push({ x: cx, y: cy });
      while (cx !== endX && coords.length < 64) {
        cx += cx < endX ? 1 : -1;
        coords.push({ x: cx, y: cy });
      }
      while (cy !== endY && coords.length < 64) {
        cy += cy < endY ? 1 : -1;
        coords.push({ x: cx, y: cy });
      }

      const steps: Array<{ tile_x: number; tile_y: number; z: number; ok: boolean; error_message?: string }> = [];
      let placedCount = 0;
      let failedCount = 0;

      for (const pt of coords) {
        const surf = getSurfaceElement(pt.x, pt.y);
        if (!surf) {
          failedCount++;
          steps.push({ tile_x: pt.x, tile_y: pt.y, z: 0, ok: false, error_message: "Out of bounds" });
          continue;
        }
        const z = surf.baseZ;
        const world = tileToWorld(pt.x, pt.y);
        const res = await executeActionAsync("footpathplace", {
          x: world.x,
          y: world.y,
          z,
          direction: 0xff,
          object: surfaceObject,
          railingsObject,
          slopeType: 0,
          slopeDirection: 0,
          constructFlags,
        });
        if (res.ok) {
          placedCount++;
          steps.push({ tile_x: pt.x, tile_y: pt.y, z, ok: true });
        } else {
          failedCount++;
          steps.push({
            tile_x: pt.x,
            tile_y: pt.y,
            z,
            ok: false,
            error_message: res.error_message,
          });
        }
      }

      state.recordActivity({
        method: "place_footpath_line",
        summary: `Placed ${placedCount}/${coords.length} ${isQueue ? "queue" : "path"} tiles`,
        ok: placedCount > 0,
        tile_x: endX,
        tile_y: endY,
      });

      return { placed_count: placedCount, failed_count: failedCount, steps };
    },

    async remove_footpath(params: Record<string, unknown>) {
      state.requireWritable();
      const tileX = Math.trunc(requireNumber(params, "tile_x"));
      const tileY = Math.trunc(requireNumber(params, "tile_y"));
      const z = resolveSurfaceZ(tileX, tileY, typeof params.z === "number" ? params.z : undefined);
      const world = tileToWorld(tileX, tileY);
      const res = await executeActionAsync("footpathremove", { x: world.x, y: world.y, z });
      state.recordActivity({
        method: "remove_footpath",
        summary: `Removed path z=${z}`,
        ok: res.ok,
        tile_x: tileX,
        tile_y: tileY,
        z,
      });
      return res;
    },

    async place_footpath_addition(params: Record<string, unknown>) {
      state.requireWritable();
      const tileX = Math.trunc(requireNumber(params, "tile_x"));
      const tileY = Math.trunc(requireNumber(params, "tile_y"));
      const z = resolveSurfaceZ(tileX, tileY, typeof params.z === "number" ? params.z : undefined);
      const objectIndex = Math.trunc(requireNumber(params, "object_index"));
      const world = tileToWorld(tileX, tileY);
      const res = await executeActionAsync("footpathadditionplace", {
        x: world.x,
        y: world.y,
        z,
        object: objectIndex,
      });
      state.recordActivity({
        method: "place_footpath_addition",
        summary: `Path addition #${objectIndex}`,
        ok: res.ok,
        tile_x: tileX,
        tile_y: tileY,
        z,
      });
      return res;
    },

    async place_banner(params: Record<string, unknown>) {
      state.requireWritable();
      const tileX = Math.trunc(requireNumber(params, "tile_x"));
      const tileY = Math.trunc(requireNumber(params, "tile_y"));
      const z = resolveSurfaceZ(tileX, tileY, typeof params.z === "number" ? params.z : undefined);
      const direction = typeof params.direction === "number" ? Math.trunc(params.direction) & 3 : 0;
      const banners = objectManager.getAllObjects("banner");
      const objectIndex =
        typeof params.object_index === "number"
          ? Math.trunc(params.object_index)
          : banners.length > 0
            ? banners[0].index
            : 0;
      const primaryColour = typeof params.primary_colour === "number" ? Math.trunc(params.primary_colour) : 0;
      const world = tileToWorld(tileX, tileY);

      let finalDir = direction;
      let autoFlipped = false;
      let res = await executeActionAsync("bannerplace", {
        x: world.x,
        y: world.y,
        z,
        direction: finalDir,
        object: objectIndex,
        primaryColour,
      });

      let bannerId =
        typeof res.result?.bannerIndex === "number" ? (res.result.bannerIndex as number) : undefined;
      if (res.ok && bannerId !== undefined) {
        if (typeof params.text === "string" && params.text.trim().length > 0) {
          await executeActionAsync("bannersetname", { id: bannerId, name: params.text.trim() });
        }
        if (params.no_entry === true) {
          await executeActionAsync("bannersetstyle", { id: bannerId, type: 2, parameter: 1 });
          // Safety check: NEVER allow a Do Not Enter banner to trap exiting riders at a ride exit!
          const traps = findTrappingNoEntryBanners().filter(
            (tb) => tb.tile_x === tileX && tb.tile_y === tileY && Math.abs(tb.z - z) <= 16
          );
          if (traps.length > 0) {
            await executeActionAsync("bannerremove", { x: world.x, y: world.y, z, direction: finalDir });
            const flippedDir = (finalDir + 2) & 3;
            const retryRes = await executeActionAsync("bannerplace", {
              x: world.x,
              y: world.y,
              z,
              direction: flippedDir,
              object: objectIndex,
              primaryColour,
            });
            const retryId =
              typeof retryRes.result?.bannerIndex === "number" ? (retryRes.result.bannerIndex as number) : undefined;
            if (retryRes.ok && retryId !== undefined) {
              if (typeof params.text === "string" && params.text.trim().length > 0) {
                await executeActionAsync("bannersetname", { id: retryId, name: params.text.trim() });
              }
              await executeActionAsync("bannersetstyle", { id: retryId, type: 2, parameter: 1 });
              const stillTraps = findTrappingNoEntryBanners().filter(
                (tb) => tb.tile_x === tileX && tb.tile_y === tileY && Math.abs(tb.z - z) <= 16
              );
              if (stillTraps.length > 0) {
                await executeActionAsync("bannerremove", { x: world.x, y: world.y, z, direction: flippedDir });
                return {
                  ok: false,
                  error_message: `Refused Do Not Enter banner at (${tileX},${tileY}): both directions would strand exiting riders from ${traps.map((t) => t.ride_name).join(", ")}.`,
                };
              }
              res = retryRes;
              bannerId = retryId;
              finalDir = flippedDir;
              autoFlipped = true;
            } else {
              return {
                ok: false,
                error_message: `Refused Do Not Enter banner at (${tileX},${tileY},dir=${direction}): it would strand exiting riders from ${traps.map((t) => t.ride_name).join(", ")}.`,
              };
            }
          }
        }
      }

      state.recordActivity({
        method: "place_banner",
        summary: `${params.no_entry === true ? "No-Entry " : ""}Banner at (${tileX},${tileY},dir=${finalDir}${autoFlipped ? ",auto-flipped" : ""})`,
        ok: res.ok,
        tile_x: tileX,
        tile_y: tileY,
        z,
      });
      return { ...res, banner_id: bannerId, direction: finalDir, auto_flipped: autoFlipped };
    },

    async remove_footpath_addition(params: Record<string, unknown>) {
      state.requireWritable();
      const tileX = Math.trunc(requireNumber(params, "tile_x"));
      const tileY = Math.trunc(requireNumber(params, "tile_y"));
      const z = resolveSurfaceZ(tileX, tileY, typeof params.z === "number" ? params.z : undefined);
      const world = tileToWorld(tileX, tileY);
      const res = await executeActionAsync("footpathadditionremove", {
        x: world.x,
        y: world.y,
        z,
      });
      state.recordActivity({
        method: "remove_footpath_addition",
        summary: `Removed path addition at (${tileX},${tileY})`,
        ok: res.ok,
        tile_x: tileX,
        tile_y: tileY,
        z,
      });
      return res;
    },

    async remove_banner(params: Record<string, unknown>) {
      state.requireWritable();
      const tileX = Math.trunc(requireNumber(params, "tile_x"));
      const tileY = Math.trunc(requireNumber(params, "tile_y"));
      const z = resolveSurfaceZ(tileX, tileY, typeof params.z === "number" ? params.z : undefined);
      const direction = Math.trunc(requireNumber(params, "direction")) & 3;
      const world = tileToWorld(tileX, tileY);
      const res = await executeActionAsync("bannerremove", {
        x: world.x,
        y: world.y,
        z,
        direction,
      });
      state.recordActivity({
        method: "remove_banner",
        summary: `Removed banner at (${tileX},${tileY})`,
        ok: res.ok,
        tile_x: tileX,
        tile_y: tileY,
        z,
      });
      return res;
    },

    async connect_footpath(params: Record<string, unknown>) {
      const queryOnly = params.query_only === true;
      if (queryOnly) {
        state.requireReadable();
      } else {
        state.requireWritable();
      }
      const startX = Math.trunc(requireNumber(params, "start_tile_x"));
      const startY = Math.trunc(requireNumber(params, "start_tile_y"));
      const res = await executeHeightAwareFootpath({
        start_x: startX,
        start_y: startY,
        start_z: typeof params.start_z === "number" ? Math.trunc(params.start_z) : undefined,
        end_x: typeof params.end_tile_x === "number" ? Math.trunc(params.end_tile_x) : undefined,
        end_y: typeof params.end_tile_y === "number" ? Math.trunc(params.end_tile_y) : undefined,
        end_z: typeof params.end_z === "number" ? Math.trunc(params.end_z) : undefined,
        connect_to_nearest_path: params.connect_to_nearest_path === true,
        is_queue: params.is_queue === true,
        surface_object: typeof params.surface_object === "number" ? Math.trunc(params.surface_object) : undefined,
        railings_object: typeof params.railings_object === "number" ? Math.trunc(params.railings_object) : undefined,
        max_tiles: typeof params.max_tiles === "number" ? Math.trunc(params.max_tiles) : 40,
        allow_bridges: params.allow_bridges !== false,
        query_only: queryOnly,
      });
      if (!queryOnly) {
        state.recordActivity({
          method: "connect_footpath",
          summary: res.ok
            ? `Connected ${res.placed_count} tiles (cost=${res.cost})`
            : res.error_message ?? "route failed",
          ok: res.ok,
          tile_x: startX,
          tile_y: startY,
        });
      }
      return res;
    },

    audit_park_hygiene() {
      state.requireReadable();
      return auditParkHygiene();
    },

    async cleanup_stranded_paths(params: Record<string, unknown>) {
      const dryRun = params.dry_run === true;
      if (dryRun) {
        state.requireReadable();
      } else {
        state.requireWritable();
      }
      const removeDeadEndStubs = params.remove_dead_end_stubs === true;
      const audit = auditParkHygiene();

      const targets: Array<{ tile_x: number; tile_y: number; z: number; reason: string }> = [
        ...audit.stranded_path_tiles.map((t) => ({ ...t, reason: "stranded_path" })),
        ...audit.orphan_queue_tiles.map((t) => ({ ...t, reason: "orphan_queue" })),
      ];
      if (removeDeadEndStubs) {
        for (const t of audit.dead_end_stubs) {
          targets.push({ ...t, reason: "dead_end_stub" });
        }
      }

      if (dryRun) {
        return {
          ok: true,
          dry_run: true,
          would_remove_count: targets.length,
          targets,
          unconnected_rides: audit.unconnected_rides,
          closed_empty_rides: audit.closed_empty_rides,
        };
      }

      let removedCount = 0;
      for (const t of targets) {
        const w = tileToWorld(t.tile_x, t.tile_y);
        const res = await executeActionAsync("footpathremove", { x: w.x, y: w.y, z: t.z });
        if (res.ok) removedCount++;
      }

      // Also automatically free any guests trapped at ride exits by reversed Do Not Enter banners!
      let removedBanners = 0;
      for (const tb of audit.trapping_banners) {
        const w = tileToWorld(tb.tile_x, tb.tile_y);
        const bRes = await executeActionAsync("bannerremove", {
          x: w.x,
          y: w.y,
          z: tb.z,
          direction: tb.direction,
        });
        if (bRes.ok) removedBanners++;
      }

      state.recordActivity({
        method: "cleanup_stranded_paths",
        summary: `Removed ${removedCount}/${targets.length} stranded/orphan paths and ${removedBanners} trapping banners`,
        ok: true,
      });
      return {
        ok: true,
        removed_count: removedCount,
        removed_trapping_banners: removedBanners,
        attempted_count: targets.length,
        unconnected_rides: audit.unconnected_rides,
        closed_empty_rides: audit.closed_empty_rides,
      };
    },
  };
}
