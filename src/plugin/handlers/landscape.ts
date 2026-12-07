import { tileToWorld } from "../../protocol/constants.js";
import type { SurfaceCatalogResult } from "../../protocol/methods.js";
import type { BridgeState } from "../config.js";
import { clamp, executeActionAsync, getSurfaceElement, requireNumber } from "../helpers.js";

const MAP_SELECT_FULL = 4;

function normalizeRange(x1: number, y1: number, x2: number, y2: number) {
  const minX = Math.min(Math.trunc(x1), Math.trunc(x2));
  const minY = Math.min(Math.trunc(y1), Math.trunc(y2));
  const maxX = Math.max(Math.trunc(x1), Math.trunc(x2));
  const maxY = Math.max(Math.trunc(y1), Math.trunc(y2));
  const w1 = tileToWorld(minX, minY);
  const w2 = tileToWorld(maxX, maxY);
  const centerX = Math.floor((minX + maxX) / 2);
  const centerY = Math.floor((minY + maxY) / 2);
  const center = tileToWorld(centerX, centerY);
  return { minX, minY, maxX, maxY, w1, w2, centerX, centerY, center };
}

export function createLandscapeHandlers(state: BridgeState) {
  return {
    list_available_surfaces(): SurfaceCatalogResult {
      state.requireReadable();
      const surfaces = objectManager.getAllObjects("terrain_surface").map((o) => ({
        object_index: o.index,
        identifier: o.identifier,
        name: o.name,
      }));
      const edges = objectManager.getAllObjects("terrain_edge").map((o) => ({
        object_index: o.index,
        identifier: o.identifier,
        name: o.name,
      }));
      return { surfaces, edges };
    },

    async raise_land(params: Record<string, unknown>) {
      state.requireWritable();
      const r = normalizeRange(
        requireNumber(params, "x1"),
        requireNumber(params, "y1"),
        requireNumber(params, "x2"),
        requireNumber(params, "y2")
      );
      const selectionType =
        typeof params.selection_type === "number"
          ? clamp(Math.trunc(params.selection_type), 0, 4)
          : MAP_SELECT_FULL;

      const res = await executeActionAsync("landraise", {
        x: r.center.x,
        y: r.center.y,
        x1: r.w1.x,
        y1: r.w1.y,
        x2: r.w2.x,
        y2: r.w2.y,
        selectionType,
      });
      state.recordActivity({
        method: "raise_land",
        summary: `Raise (${r.minX},${r.minY})-(${r.maxX},${r.maxY}) cost=${res.cost ?? 0}`,
        ok: res.ok,
        tile_x: r.centerX,
        tile_y: r.centerY,
      });
      return res;
    },

    async lower_land(params: Record<string, unknown>) {
      state.requireWritable();
      const r = normalizeRange(
        requireNumber(params, "x1"),
        requireNumber(params, "y1"),
        requireNumber(params, "x2"),
        requireNumber(params, "y2")
      );
      const selectionType =
        typeof params.selection_type === "number"
          ? clamp(Math.trunc(params.selection_type), 0, 4)
          : MAP_SELECT_FULL;

      const res = await executeActionAsync("landlower", {
        x: r.center.x,
        y: r.center.y,
        x1: r.w1.x,
        y1: r.w1.y,
        x2: r.w2.x,
        y2: r.w2.y,
        selectionType,
      });
      state.recordActivity({
        method: "lower_land",
        summary: `Lower (${r.minX},${r.minY})-(${r.maxX},${r.maxY}) cost=${res.cost ?? 0}`,
        ok: res.ok,
        tile_x: r.centerX,
        tile_y: r.centerY,
      });
      return res;
    },

    async smooth_land(params: Record<string, unknown>) {
      state.requireWritable();
      const r = normalizeRange(
        requireNumber(params, "x1"),
        requireNumber(params, "y1"),
        requireNumber(params, "x2"),
        requireNumber(params, "y2")
      );
      const isLowering = params.is_lowering === true;
      const selectionType =
        typeof params.selection_type === "number"
          ? clamp(Math.trunc(params.selection_type), 0, 4)
          : MAP_SELECT_FULL;

      const res = await executeActionAsync("landsmooth", {
        x: r.center.x,
        y: r.center.y,
        x1: r.w1.x,
        y1: r.w1.y,
        x2: r.w2.x,
        y2: r.w2.y,
        selectionType,
        isLowering,
      });
      state.recordActivity({
        method: "smooth_land",
        summary: `Smooth (${r.minX},${r.minY})-(${r.maxX},${r.maxY}) cost=${res.cost ?? 0}`,
        ok: res.ok,
        tile_x: r.centerX,
        tile_y: r.centerY,
      });
      return res;
    },

    async flatten_land(params: Record<string, unknown>) {
      state.requireWritable();
      const r = normalizeRange(
        requireNumber(params, "x1"),
        requireNumber(params, "y1"),
        requireNumber(params, "x2"),
        requireNumber(params, "y2")
      );
      // Cap rectangle size to avoid huge terraforming bills in a single call
      const maxSpan = 12;
      const clampedMaxX = Math.min(r.maxX, r.minX + maxSpan - 1);
      const clampedMaxY = Math.min(r.maxY, r.minY + maxSpan - 1);

      // Determine target Z (defaults to median surface baseZ in the rectangle, snapped to multiple of 16)
      let targetZ: number;
      if (typeof params.target_z === "number" && Number.isFinite(params.target_z)) {
        targetZ = Math.round(params.target_z / 16) * 16;
      } else {
        const heights: number[] = [];
        for (let ty = r.minY; ty <= clampedMaxY; ty++) {
          for (let tx = r.minX; tx <= clampedMaxX; tx++) {
            const surf = getSurfaceElement(tx, ty);
            if (surf) heights.push(surf.baseZ);
          }
        }
        heights.sort((a, b) => a - b);
        const med = heights.length > 0 ? heights[Math.floor(heights.length / 2)] : 112;
        targetZ = Math.round(med / 16) * 16;
      }

      let totalCost = 0;
      let stepsApplied = 0;
      let lastError: string | undefined;

      // Iteratively raise low tiles and lower high/sloped tiles using normal player landraise/landlower actions
      for (let pass = 0; pass < 12; pass++) {
        let changedInPass = false;
        for (let ty = r.minY; ty <= clampedMaxY; ty++) {
          for (let tx = r.minX; tx <= clampedMaxX; tx++) {
            const surf = getSurfaceElement(tx, ty);
            if (!surf) continue;
            if (surf.baseZ === targetZ && surf.slope === 0) continue;

            const w = tileToWorld(tx, ty);
            const action = surf.baseZ < targetZ ? "landraise" : "landlower";
            const res = await executeActionAsync(action, {
              x: w.x,
              y: w.y,
              x1: w.x,
              y1: w.y,
              x2: w.x,
              y2: w.y,
              selectionType: MAP_SELECT_FULL,
            });
            if (res.ok) {
              totalCost += res.cost ?? 0;
              stepsApplied++;
              changedInPass = true;
            } else {
              lastError = res.error_message;
            }
          }
        }
        if (!changedInPass) break;
      }

      // Check how many tiles in the region are now completely flat at targetZ
      let flatCount = 0;
      let totalTiles = 0;
      for (let ty = r.minY; ty <= clampedMaxY; ty++) {
        for (let tx = r.minX; tx <= clampedMaxX; tx++) {
          const surf = getSurfaceElement(tx, ty);
          if (!surf) continue;
          totalTiles++;
          if (surf.baseZ === targetZ && surf.slope === 0) flatCount++;
        }
      }

      const ok = flatCount === totalTiles && totalTiles > 0;
      state.recordActivity({
        method: "flatten_land",
        summary: `Flatten (${r.minX},${r.minY})-(${clampedMaxX},${clampedMaxY}) -> z=${targetZ} (${flatCount}/${totalTiles} flat, cost=${totalCost})`,
        ok: ok || stepsApplied > 0,
        tile_x: r.centerX,
        tile_y: r.centerY,
        z: targetZ,
      });

      return {
        ok,
        target_z: targetZ,
        flat_tiles: flatCount,
        total_tiles: totalTiles,
        steps_applied: stepsApplied,
        cost: totalCost,
        ...(lastError && !ok ? { error_message: lastError } : {}),
      };
    },

    async paint_surface(params: Record<string, unknown>) {
      state.requireWritable();
      const r = normalizeRange(
        requireNumber(params, "x1"),
        requireNumber(params, "y1"),
        requireNumber(params, "x2"),
        requireNumber(params, "y2")
      );
      const surfaceStyle =
        typeof params.surface_style === "number" ? Math.trunc(params.surface_style) : 0xffff;
      const edgeStyle =
        typeof params.edge_style === "number" ? Math.trunc(params.edge_style) : 0xffff;

      const res = await executeActionAsync("surfacesetstyle", {
        x1: r.w1.x,
        y1: r.w1.y,
        x2: r.w2.x,
        y2: r.w2.y,
        surfaceStyle,
        edgeStyle,
        surfaceColour1: 0,
        edgeColour1: 0,
      });
      state.recordActivity({
        method: "paint_surface",
        summary: `Paint (${r.minX},${r.minY})-(${r.maxX},${r.maxY}) cost=${res.cost ?? 0}`,
        ok: res.ok,
        tile_x: r.centerX,
        tile_y: r.centerY,
      });
      return res;
    },

    async raise_water(params: Record<string, unknown>) {
      state.requireWritable();
      const r = normalizeRange(
        requireNumber(params, "x1"),
        requireNumber(params, "y1"),
        requireNumber(params, "x2"),
        requireNumber(params, "y2")
      );
      const res = await executeActionAsync("waterraise", {
        x1: r.w1.x,
        y1: r.w1.y,
        x2: r.w2.x,
        y2: r.w2.y,
      });
      state.recordActivity({
        method: "raise_water",
        summary: `Raise water (${r.minX},${r.minY})-(${r.maxX},${r.maxY}) cost=${res.cost ?? 0}`,
        ok: res.ok,
        tile_x: r.centerX,
        tile_y: r.centerY,
      });
      return res;
    },

    async lower_water(params: Record<string, unknown>) {
      state.requireWritable();
      const r = normalizeRange(
        requireNumber(params, "x1"),
        requireNumber(params, "y1"),
        requireNumber(params, "x2"),
        requireNumber(params, "y2")
      );
      const res = await executeActionAsync("waterlower", {
        x1: r.w1.x,
        y1: r.w1.y,
        x2: r.w2.x,
        y2: r.w2.y,
      });
      state.recordActivity({
        method: "lower_water",
        summary: `Lower water (${r.minX},${r.minY})-(${r.maxX},${r.maxY}) cost=${res.cost ?? 0}`,
        ok: res.ok,
        tile_x: r.centerX,
        tile_y: r.centerY,
      });
      return res;
    },
  };
}
