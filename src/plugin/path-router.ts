/**
 * 3D height-aware A* footpath & bridge router + park path hygiene auditor.
 * Handles terrain elevation changes (ramps up/down), elevated bridges over tracks/water/paths,
 * automatic zone path surface/railing inheritance, atomic rollback on failure, and detection/cleanup
 * of stranded paths, orphan queues, and unused dead-end stubs.
 */

import {
  advanceTrackCursor,
  DirectionDelta,
  PathConstructFlag,
  tileToWorld,
  worldToTile,
} from "../protocol/constants.js";
import { executeActionAsync, getSurfaceElement, queryActionAsync } from "./helpers.js";
import { resolvePathStyleAt } from "./path-connect.js";

export interface RoutedPathStep {
  tile_x: number;
  tile_y: number;
  z: number;
  slope_type: 0 | 1;
  slope_direction: number;
}

export interface RouteFootpathOptions {
  start_x: number;
  start_y: number;
  start_z?: number;
  end_x?: number;
  end_y?: number;
  end_z?: number;
  connect_to_nearest_path?: boolean;
  is_queue?: boolean;
  surface_object?: number;
  railings_object?: number;
  max_tiles?: number;
  allow_bridges?: boolean;
  query_only?: boolean;
}

function getTileSurfaceInfo(
  tx: number,
  ty: number
): {
  owned: boolean;
  baseZ: number;
  slope: number;
  waterZ: number;
  minFlatZ: number;
} | null {
  if (tx < 1 || ty < 1 || tx >= map.size.x - 1 || ty >= map.size.y - 1) return null;
  const surf = getSurfaceElement(tx, ty);
  if (!surf) return null;
  let minFlatZ = surf.baseZ;
  if ((surf.slope & 0x0f) !== 0) {
    minFlatZ += 16;
    if ((surf.slope & 0x10) !== 0) minFlatZ += 16;
  }
  if (surf.waterHeight > 0 && surf.waterHeight > surf.baseZ) {
    // Always clear water by +16 (1 land step) so footpath bridges arch cleanly above lakes
    // AND Boat Hire boats can glide right underneath without being dammed!
    const minBridgeZ = surf.waterHeight + 16;
    if (minBridgeZ > minFlatZ) minFlatZ = minBridgeZ;
  }
  return {
    owned: surf.hasOwnership,
    baseZ: surf.baseZ,
    slope: surf.slope,
    waterZ: surf.waterHeight,
    minFlatZ,
  };
}

/**
 * Check if a footpath tile (flat or sloped) can plausibly sit at (tx, ty, baseZ).
 */
function canPlacePathTileAt(
  tx: number,
  ty: number,
  baseZ: number,
  slopeType: 0 | 1,
  slopeDir: number,
  allowBridges: boolean
): { ok: boolean; bridgeCost: number } {
  const surf = getTileSurfaceInfo(tx, ty);
  if (!surf || !surf.owned) return { ok: false, bridgeCost: 0 };

  if (slopeType === 0) {
    if (baseZ < surf.minFlatZ) return { ok: false, bridgeCost: 0 };
  } else {
    // Sloped tile rises from baseZ on (slopeDir+2)&3 to baseZ+16 on slopeDir.
    // It can sit directly on ground at surf.baseZ if ground slope matches or is below baseZ,
    // or above water.
    if (baseZ < surf.baseZ) return { ok: false, bridgeCost: 0 };
    if (surf.waterZ > surf.baseZ && baseZ < surf.waterZ + 16) return { ok: false, bridgeCost: 0 };
    // Don't allow sloped path clipping through a raised flat corner unless above minFlatZ or matching slope
    if (surf.slope !== 0 && baseZ === surf.baseZ) {
      // Exact OpenRCT2 slope corner bits:
      // dir 0 (-X high): corners N+W (bits 0,3 -> 9? Actually OpenRCT2 slope corners: bit0=N(top), bit1=E, bit2=S, bit3=W)
      // Allow terrain slope match tentatively; final query/execute validates exact corner geometry.
    } else if (baseZ < surf.minFlatZ && surf.slope !== 0) {
      return { ok: false, bridgeCost: 0 };
    }
  }

  const elevatedAboveGround = baseZ - surf.baseZ;
  if (!allowBridges && elevatedAboveGround > 16) {
    return { ok: false, bridgeCost: 0 };
  }
  if (elevatedAboveGround > 96) {
    // Avoid absurd sky-high bridges
    return { ok: false, bridgeCost: 0 };
  }

  // Check vertical clearance against existing tile elements
  const tile = map.getTile(tx, ty);
  const pathClearTop = baseZ + (slopeType === 1 ? 48 : 32);
  for (let i = 0; i < tile.numElements; i++) {
    const el = tile.getElement(i);
    if (el.isGhost || el.type === "surface") continue;
    if (el.type === "footpath" || el.type === "track" || el.type === "entrance" || el.type === "large_scenery") {
      if (baseZ < el.clearanceZ && pathClearTop > el.baseZ) {
        return { ok: false, bridgeCost: 0 };
      }
    }
  }

  // Prefer ground-level paths over unnecessary bridges/elevations
  const bridgeCost = elevatedAboveGround > 0 ? Math.floor(elevatedAboveGround / 16) * 4 : 0;
  return { ok: true, bridgeCost };
}

function getFootpathAtTile(tx: number, ty: number, z: number, allowQueue: boolean): FootpathElement | null {
  if (tx < 0 || ty < 0 || tx >= map.size.x || ty >= map.size.y) return null;
  const tile = map.getTile(tx, ty);
  for (let i = 0; i < tile.numElements; i++) {
    const el = tile.getElement(i);
    if (el.type === "footpath" && !el.isGhost && (allowQueue || !el.isQueue)) {
      if (el.baseZ === z) return el;
      if (el.slopeDirection !== null && el.baseZ + 16 === z) return el;
    }
  }
  return null;
}

interface SearchNode {
  x: number;
  y: number;
  z: number;
  g: number;
  f: number;
  steps: number;
  key: string;
}

/**
 * Plan a 3D height-aware footpath route (flat + up/down ramps + bridges) using A*.
 */
export function planHeightAwareFootpath(opts: RouteFootpathOptions): {
  ok: boolean;
  steps: RoutedPathStep[];
  connected_to?: { tile_x: number; tile_y: number; z: number };
  error_message?: string;
} {
  const sx = Math.trunc(opts.start_x);
  const sy = Math.trunc(opts.start_y);
  const startSurf = getTileSurfaceInfo(sx, sy);
  if (!startSurf || !startSurf.owned) {
    return { ok: false, steps: [], error_message: `Start tile (${sx},${sy}) is outside owned park.` };
  }

  // Determine exact start Z: if start tile already has a footpath, start from its elevation; else surface Z
  let sz = opts.start_z !== undefined ? Math.trunc(opts.start_z) : startSurf.minFlatZ;
  let startAlreadyHasPath = false;
  {
    const tile = map.getTile(sx, sy);
    for (let i = 0; i < tile.numElements; i++) {
      const el = tile.getElement(i);
      if (el.type === "footpath" && !el.isGhost) {
        if (opts.start_z === undefined || Math.abs(el.baseZ - opts.start_z) <= 16) {
          sz = el.baseZ;
          startAlreadyHasPath = true;
          break;
        }
      }
    }
  }

  const maxTiles = Math.max(2, Math.min(80, opts.max_tiles ?? 40));
  const allowBridges = opts.allow_bridges !== false;
  const connectToNearest =
    opts.connect_to_nearest_path === true || opts.end_x === undefined || opts.end_y === undefined;

  const targetX = opts.end_x !== undefined ? Math.trunc(opts.end_x) : sx;
  const targetY = opts.end_y !== undefined ? Math.trunc(opts.end_y) : sy;
  let targetZ: number | null = opts.end_z !== undefined ? Math.trunc(opts.end_z) : null;

  if (!connectToNearest) {
    const endSurf = getTileSurfaceInfo(targetX, targetY);
    if (!endSurf || !endSurf.owned) {
      return { ok: false, steps: [], error_message: `End tile (${targetX},${targetY}) is outside owned park.` };
    }
    if (targetZ === null) {
      const endTile = map.getTile(targetX, targetY);
      for (let i = 0; i < endTile.numElements; i++) {
        const el = endTile.getElement(i);
        if (el.type === "footpath" && !el.isGhost) {
          targetZ = el.baseZ;
          break;
        }
      }
      if (targetZ === null) targetZ = endSurf.minFlatZ;
    }
  }

  // If connecting to nearest path, pre-collect nearby normal paths for heuristic guidance
  const nearbyPaths: Array<{ x: number; y: number; z: number }> = [];
  if (connectToNearest) {
    const rad = Math.min(maxTiles, 30);
    for (let y = Math.max(1, sy - rad); y <= Math.min(map.size.y - 2, sy + rad); y++) {
      for (let x = Math.max(1, sx - rad); x <= Math.min(map.size.x - 2, sx + rad); x++) {
        if (x === sx && y === sy) continue;
        const t = map.getTile(x, y);
        for (let i = 0; i < t.numElements; i++) {
          const el = t.getElement(i);
          if (el.type === "footpath" && !el.isGhost && !el.isQueue) {
            nearbyPaths.push({ x, y, z: el.baseZ });
            break;
          }
        }
      }
    }
    if (nearbyPaths.length === 0) {
      return { ok: false, steps: [], error_message: "No existing normal footpath found within search range." };
    }
  }

  const heuristic = (x: number, y: number, z: number): number => {
    if (!connectToNearest) {
      const dz = targetZ !== null ? Math.abs(z - targetZ) / 16 : 0;
      return Math.abs(x - targetX) + Math.abs(y - targetY) + dz * 2;
    }
    let best = 999;
    for (let i = 0; i < nearbyPaths.length; i++) {
      const p = nearbyPaths[i];
      const d = Math.abs(x - p.x) + Math.abs(y - p.y) + Math.abs(z - p.z) / 8;
      if (d < best) best = d;
    }
    return best;
  };

  // Initial step: if start tile doesn't have a path yet, verify it can hold a flat tile
  const initialSteps: RoutedPathStep[] = [];
  if (!startAlreadyHasPath) {
    const startCheck = canPlacePathTileAt(sx, sy, sz, 0, 0, allowBridges);
    if (!startCheck.ok) {
      return {
        ok: false,
        steps: [],
        error_message: `Start tile (${sx},${sy},z=${sz}) cannot hold a footpath (obstructed or sloped).`,
      };
    }
    initialSteps.push({ tile_x: sx, tile_y: sy, z: sz, slope_type: 0, slope_direction: 0 });
  }

  // Trivial check: start already equals target
  if (!connectToNearest && sx === targetX && sy === targetY && (targetZ === null || sz === targetZ)) {
    return { ok: true, steps: initialSteps, connected_to: { tile_x: targetX, tile_y: targetY, z: sz } };
  }

  const startKey = `${sx},${sy},${sz}`;
  const open: SearchNode[] = [{ x: sx, y: sy, z: sz, g: 0, f: heuristic(sx, sy, sz), steps: 0, key: startKey }];
  const bestG = new Map<string, number>([[startKey, 0]]);
  const cameFrom = new Map<string, { prevKey: string; step: RoutedPathStep }>();

  let expansions = 0;
  const maxExpansions = 4500;

  while (open.length > 0 && expansions++ < maxExpansions) {
    // Pop lowest-f node
    let bestIdx = 0;
    for (let i = 1; i < open.length; i++) {
      if (open[i].f < open[bestIdx].f) bestIdx = i;
    }
    const cur = open[bestIdx];
    open[bestIdx] = open[open.length - 1];
    open.pop();

    if (cur.g > (bestG.get(cur.key) ?? Infinity)) continue;
    if (cur.steps >= maxTiles) continue;

    for (let d = 0; d < 4; d++) {
      const delta = DirectionDelta[d];
      const nx = cur.x + delta.dx;
      const ny = cur.y + delta.dy;
      if (nx < 1 || ny < 1 || nx >= map.size.x - 1 || ny >= map.size.y - 1) continue;

      // Check if neighbor already has a normal footpath at elevation cur.z!
      const existingAtCurZ = getFootpathAtTile(nx, ny, cur.z, false);
      if (connectToNearest && existingAtCurZ) {
        // Reached existing network cleanly!
        const steps = reconstructSteps(cur.key, cameFrom, initialSteps);
        return { ok: true, steps, connected_to: { tile_x: nx, tile_y: ny, z: cur.z } };
      }
      if (
        !connectToNearest &&
        nx === targetX &&
        ny === targetY &&
        existingAtCurZ &&
        (targetZ === null || cur.z === targetZ)
      ) {
        const steps = reconstructSteps(cur.key, cameFrom, initialSteps);
        return { ok: true, steps, connected_to: { tile_x: nx, tile_y: ny, z: cur.z } };
      }

      // 3 height transitions into (nx, ny):
      // A. Flat at cur.z
      const transitions: Array<{
        placeZ: number;
        exitZ: number;
        slopeType: 0 | 1;
        slopeDir: number;
        moveCost: number;
      }> = [
        { placeZ: cur.z, exitZ: cur.z, slopeType: 0, slopeDir: 0, moveCost: 1.0 },
        // B. Ramp UP: placed at cur.z sloping UP in direction d -> exits at cur.z + 16
        { placeZ: cur.z, exitZ: cur.z + 16, slopeType: 1, slopeDir: d, moveCost: 1.4 },
        // C. Ramp DOWN: placed at cur.z - 16 sloping UP in reverse dir (d+2)&3 -> enters at cur.z, exits at cur.z - 16
        { placeZ: cur.z - 16, exitZ: cur.z - 16, slopeType: 1, slopeDir: (d + 2) & 3, moveCost: 1.4 },
      ];

      for (const tr of transitions) {
        if (tr.placeZ < 16 || tr.exitZ < 16) continue;
        // If we are targeting exact (targetX, targetY, targetZ) with flat landing:
        const isExactGoal =
          !connectToNearest && nx === targetX && ny === targetY && (targetZ === null || tr.exitZ === targetZ);

        const check = canPlacePathTileAt(nx, ny, tr.placeZ, tr.slopeType, tr.slopeDir, allowBridges);
        if (!check.ok) continue;

        const step: RoutedPathStep = {
          tile_x: nx,
          tile_y: ny,
          z: tr.placeZ,
          slope_type: tr.slopeType,
          slope_direction: tr.slopeDir,
        };

        if (isExactGoal) {
          const steps = [...reconstructSteps(cur.key, cameFrom, initialSteps), step];
          return { ok: true, steps, connected_to: { tile_x: nx, tile_y: ny, z: tr.exitZ } };
        }

        // Prevent creating 2x2 double-wide path blobs (classic RCT2 peep pathfinding trap!)
        let doubleWidePenalty = 0;
        if (!opts.is_queue && tr.slopeType === 0) {
          for (const [ox, oy] of [
            [-1, -1],
            [0, -1],
            [-1, 0],
            [0, 0],
          ]) {
            const bx = nx + ox;
            const by = ny + oy;
            let count = 0;
            for (let dy = 0; dy <= 1; dy++) {
              for (let dx = 0; dx <= 1; dx++) {
                const cx = bx + dx;
                const cy = by + dy;
                if (cx === nx && cy === ny) {
                  count++;
                } else if (getFootpathAtTile(cx, cy, tr.placeZ, false)) {
                  count++;
                }
              }
            }
            if (count >= 4) {
              doubleWidePenalty = 18;
              break;
            }
          }
        }

        // Prevent immediate backtrack onto an already-occupied step in same (x,y)
        const nextKey = `${nx},${ny},${tr.exitZ}`;
        const ng = cur.g + tr.moveCost + check.bridgeCost + doubleWidePenalty;
        if (ng < (bestG.get(nextKey) ?? Infinity)) {
          bestG.set(nextKey, ng);
          cameFrom.set(nextKey, { prevKey: cur.key, step });
          open.push({
            x: nx,
            y: ny,
            z: tr.exitZ,
            g: ng,
            f: ng + heuristic(nx, ny, tr.exitZ),
            steps: cur.steps + 1,
            key: nextKey,
          });
        }
      }
    }
  }

  return {
    ok: false,
    steps: [],
    error_message: `Could not find a height-valid footpath route within ${maxTiles} tiles (explored ${expansions} states).`,
  };
}

function reconstructSteps(
  endKey: string,
  cameFrom: Map<string, { prevKey: string; step: RoutedPathStep }>,
  initialSteps: RoutedPathStep[]
): RoutedPathStep[] {
  const rev: RoutedPathStep[] = [];
  let k = endKey;
  while (cameFrom.has(k)) {
    const entry = cameFrom.get(k)!;
    rev.push(entry.step);
    k = entry.prevKey;
  }
  rev.reverse();
  return [...initialSteps, ...rev];
}

/**
 * Plan and execute a height-aware footpath/bridge connection atomically (rolls back placed tiles on failure!).
 */
export async function executeHeightAwareFootpath(opts: RouteFootpathOptions): Promise<{
  ok: boolean;
  placed_count: number;
  cost: number;
  surface_object?: number;
  railings_object?: number;
  steps: RoutedPathStep[];
  connected_to?: { tile_x: number; tile_y: number; z: number };
  rolled_back?: boolean;
  error_message?: string;
}> {
  const plan = planHeightAwareFootpath(opts);
  if (!plan.ok) {
    return { ok: false, placed_count: 0, cost: 0, steps: [], error_message: plan.error_message };
  }

  const isQueue = opts.is_queue === true;
  const refPt = plan.connected_to ?? { tile_x: opts.start_x, tile_y: opts.start_y };
  const style = resolvePathStyleAt(refPt.tile_x, refPt.tile_y, isQueue, {
    surfaceObject: opts.surface_object,
    railingsObject: opts.railings_object,
  });
  const constructFlags = isQueue ? PathConstructFlag.IsQueue : 0;

  let totalCost = 0;
  const placed: RoutedPathStep[] = [];

  for (let i = 0; i < plan.steps.length; i++) {
    const st = plan.steps[i];
    const w = tileToWorld(st.tile_x, st.tile_y);
    const args = {
      x: w.x,
      y: w.y,
      z: st.z,
      direction: 0xff,
      object: style.surfaceObject,
      railingsObject: style.railingsObject,
      slopeType: st.slope_type,
      slopeDirection: st.slope_direction,
      constructFlags,
    };
    const res = opts.query_only
      ? await queryActionAsync("footpathplace", args)
      : await executeActionAsync("footpathplace", args);

    if (!res.ok) {
      // Atomic rollback: never leave stranded partial path stubs behind!
      if (!opts.query_only) {
        for (let r = placed.length - 1; r >= 0; r--) {
          const p = placed[r];
          const pw = tileToWorld(p.tile_x, p.tile_y);
          await executeActionAsync("footpathremove", { x: pw.x, y: pw.y, z: p.z });
        }
      }
      return {
        ok: false,
        placed_count: 0,
        cost: 0,
        steps: plan.steps,
        rolled_back: !opts.query_only && placed.length > 0,
        error_message: `Step #${i} at (${st.tile_x},${st.tile_y},z=${st.z},slope=${st.slope_type}/${st.slope_direction}): ${res.error_message ?? "placement failed"}`,
      };
    }

    totalCost += res.cost ?? 0;
    placed.push(st);
  }

  return {
    ok: true,
    placed_count: placed.length,
    cost: totalCost,
    surface_object: style.surfaceObject,
    railings_object: style.railingsObject,
    steps: placed,
    connected_to: plan.connected_to,
  };
}

export interface TrappingBannerInfo {
  tile_x: number;
  tile_y: number;
  z: number;
  direction: number;
  ride_id: number;
  ride_name: string;
}

export interface HygieneAuditResult {
  park_entrance_count: number;
  reachable_path_count: number;
  scenery_tile_count: number;
  wall_tile_count: number;
  stranded_path_tiles: Array<{ tile_x: number; tile_y: number; z: number }>;
  orphan_queue_tiles: Array<{ tile_x: number; tile_y: number; z: number }>;
  dead_end_stubs: Array<{ tile_x: number; tile_y: number; z: number }>;
  double_wide_path_tiles: Array<{ tile_x: number; tile_y: number; z: number }>;
  trapping_banners: TrappingBannerInfo[];
  unconnected_rides: Array<{ ride_id: number; name: string; status: string; issue: string }>;
  closed_empty_rides: Array<{ ride_id: number; name: string; status: string; age: number }>;
  undecorated_rides: Array<{ ride_id: number; name: string; nearby_scenery: number }>;
  unhoused_stations: Array<{ ride_id: number; name: string }>;
}

function getNoEntryBlockedMask(tx: number, ty: number, z: number): number {
  let mask = 0;
  if (tx < 0 || ty < 0 || tx >= map.size.x || ty >= map.size.y) return 0;
  const tile = map.getTile(tx, ty);
  for (let i = 0; i < tile.numElements; i++) {
    const el = tile.getElement(i);
    if (el.type === "banner" && !el.isGhost && el.isNoEntry && Math.abs(el.baseZ - z) <= 16) {
      mask |= 1 << (el.direction & 3);
    }
  }
  return mask;
}

/**
 * Detect any `Do Not Enter` banner that prevents riders leaving a ride's exit booth
 * from escaping back to the park entrance! (Matches OpenRCT2 BannerSetStyleAction.cpp:
 * a no-entry banner at `direction` clears outgoing edge `1 << direction` on its tile.)
 */
export function findTrappingNoEntryBanners(): TrappingBannerInfo[] {
  const entranceKeys = new Set<string>();
  for (let y = 1; y < map.size.y - 1; y++) {
    for (let x = 1; x < map.size.x - 1; x++) {
      const tile = map.getTile(x, y);
      for (let i = 0; i < tile.numElements; i++) {
        const el = tile.getElement(i);
        if (!el.isGhost && el.type === "entrance" && el.object === 2) {
          for (const [dx, dy] of [
            [0, 0],
            [-1, 0],
            [1, 0],
            [0, -1],
            [0, 1],
          ]) {
            for (const fp of getAllFootpathsOnTile(x + dx, y + dy)) {
              if (Math.abs(fp.baseZ - el.baseZ) <= 16) {
                entranceKeys.add(`${x + dx},${y + dy},${fp.baseZ}`);
              }
            }
          }
        }
      }
    }
  }
  if (entranceKeys.size === 0) return [];

  const found: TrappingBannerInfo[] = [];
  const seenKey = new Set<string>();

  for (const ride of map.rides) {
    if (ride.classification === "stall" || ride.classification === "facility") continue;
    for (const st of ride.stations) {
      if (!st?.exit) continue;
      const bt = { x: Math.floor(st.exit.x / 32), y: Math.floor(st.exit.y / 32) };
      const outDir = (st.exit.direction + 2) & 3;
      const doorX = bt.x + DirectionDelta[outDir].dx;
      const doorY = bt.y + DirectionDelta[outDir].dy;

      // Directed BFS from exit doorway respecting Do Not Enter banners
      const visited = new Set<string>();
      const queue: Array<{ tx: number; ty: number; el: FootpathElement }> = [];
      for (const fp of getAllFootpathsOnTile(doorX, doorY)) {
        if (!fp.isQueue && Math.abs(fp.baseZ - st.exit.z) <= 16) {
          const k = `${doorX},${doorY},${fp.baseZ}`;
          visited.add(k);
          queue.push({ tx: doorX, ty: doorY, el: fp });
        }
      }
      if (queue.length === 0) continue;

      let escaped = false;
      const hitBanners: Array<{ tile_x: number; tile_y: number; z: number; direction: number }> = [];
      let head = 0;
      while (head < queue.length) {
        const cur = queue[head++];
        const curKey = `${cur.tx},${cur.ty},${cur.el.baseZ}`;
        if (entranceKeys.has(curKey)) {
          escaped = true;
          break;
        }
        const blockedMask = getNoEntryBlockedMask(cur.tx, cur.ty, cur.el.baseZ);
        for (let d = 0; d < 4; d++) {
          if (!footpathConnectsInDir(cur.el, d)) continue;
          if ((blockedMask & (1 << d)) !== 0) {
            hitBanners.push({ tile_x: cur.tx, tile_y: cur.ty, z: cur.el.baseZ, direction: d });
            continue;
          }
          const nx = cur.tx + DirectionDelta[d].dx;
          const ny = cur.ty + DirectionDelta[d].dy;
          const exitZ = footpathExitZ(cur.el, d);
          const opp = (d + 2) & 3;
          for (const nfp of getAllFootpathsOnTile(nx, ny)) {
            if (nfp.isQueue || !footpathConnectsInDir(nfp, opp)) continue;
            if (Math.abs(exitZ - footpathExitZ(nfp, opp)) <= 16) {
              const nk = `${nx},${ny},${nfp.baseZ}`;
              if (!visited.has(nk)) {
                visited.add(nk);
                queue.push({ tx: nx, ty: ny, el: nfp });
              }
            }
          }
        }
      }

      if (!escaped && hitBanners.length > 0) {
        for (const b of hitBanners) {
          const bk = `${b.tile_x},${b.tile_y},${b.z},${b.direction}`;
          if (!seenKey.has(bk)) {
            seenKey.add(bk);
            found.push({ ...b, ride_id: ride.id, ride_name: ride.name });
          }
        }
      }
    }
  }

  return found;
}

function getAllFootpathsOnTile(tx: number, ty: number): FootpathElement[] {
  const out: FootpathElement[] = [];
  if (tx < 0 || ty < 0 || tx >= map.size.x || ty >= map.size.y) return out;
  const tile = map.getTile(tx, ty);
  for (let i = 0; i < tile.numElements; i++) {
    const el = tile.getElement(i);
    if (el.type === "footpath" && !el.isGhost) out.push(el);
  }
  return out;
}

function footpathConnectsInDir(el: FootpathElement, dir: number): boolean {
  // OpenRCT2 edges bitmask: bit d (1 << d) indicates edge in Direction d (0=-X, 1=+Y, 2=+X, 3=-Y)
  return (el.edges & (1 << dir)) !== 0;
}

function footpathExitZ(el: FootpathElement, dir: number): number {
  if (el.slopeDirection !== null && el.slopeDirection === dir) {
    return el.baseZ + 16;
  }
  return el.baseZ;
}

function tileHasAdjStallOrBooth(tx: number, ty: number, z: number): boolean {
  for (let d = 0; d < 4; d++) {
    const nx = tx + DirectionDelta[d].dx;
    const ny = ty + DirectionDelta[d].dy;
    if (nx < 0 || ny < 0 || nx >= map.size.x || ny >= map.size.y) continue;
    const tile = map.getTile(nx, ny);
    for (let i = 0; i < tile.numElements; i++) {
      const el = tile.getElement(i);
      if (el.isGhost) continue;
      if (el.type === "entrance" && Math.abs(el.baseZ - z) <= 16) return true;
      if (el.type === "track" && Math.abs(el.baseZ - z) <= 16) {
        const ride = map.getRide(el.ride);
        if (ride && (ride.classification === "stall" || ride.classification === "facility")) {
          return true;
        }
      }
    }
  }
  return false;
}

export interface RideReachabilityCheck {
  park_entrance_count: number;
  has_entrance: boolean;
  has_exit: boolean;
  entrance_reachable: boolean;
  exit_reachable: boolean;
  reachable: boolean;
  reason?: string;
}

function collectParkEntranceReachablePaths(): {
  entrances: Array<{ tx: number; ty: number; z: number; dir: number }>;
  allPaths: Array<{ tx: number; ty: number; z: number; el: FootpathElement; owned: boolean }>;
  reachable: Set<string>;
  sceneryTileSet: Set<string>;
  wallTileSet: Set<string>;
} {
  const entrances: Array<{ tx: number; ty: number; z: number; dir: number }> = [];
  const allPaths: Array<{ tx: number; ty: number; z: number; el: FootpathElement; owned: boolean }> = [];
  const sceneryTileSet = new Set<string>();
  const wallTileSet = new Set<string>();

  for (let y = 1; y < map.size.y - 1; y++) {
    for (let x = 1; x < map.size.x - 1; x++) {
      const tile = map.getTile(x, y);
      let owned = false;
      let hasScenery = false;
      let hasWall = false;
      for (let i = 0; i < tile.numElements; i++) {
        const el = tile.getElement(i);
        if (el.type === "surface") owned = el.hasOwnership;
        if (el.isGhost) continue;
        if (el.type === "entrance" && el.object === 2) {
          entrances.push({ tx: x, ty: y, z: el.baseZ, dir: el.direction });
        } else if (el.type === "footpath") {
          allPaths.push({ tx: x, ty: y, z: el.baseZ, el, owned });
        } else if (el.type === "small_scenery" || el.type === "large_scenery" || el.type === "wall") {
          hasScenery = true;
          if (el.type === "wall") hasWall = true;
        }
      }
      if (owned && hasScenery) {
        sceneryTileSet.add(`${x},${y}`);
      }
      if (owned && hasWall) {
        wallTileSet.add(`${x},${y}`);
      }
    }
  }

  const reachable = new Set<string>();
  const bfsQueue: Array<{ tx: number; ty: number; el: FootpathElement }> = [];
  const enqueue = (tx: number, ty: number, el: FootpathElement) => {
    const key = `${tx},${ty},${el.baseZ}`;
    if (reachable.has(key)) return;
    reachable.add(key);
    bfsQueue.push({ tx, ty, el });
  };

  for (const ent of entrances) {
    for (const [dx, dy] of [
      [0, 0],
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
    ]) {
      const nx = ent.tx + dx;
      const ny = ent.ty + dy;
      for (const fp of getAllFootpathsOnTile(nx, ny)) {
        if (Math.abs(fp.baseZ - ent.z) <= 16) {
          enqueue(nx, ny, fp);
        }
      }
    }
  }

  let head = 0;
  while (head < bfsQueue.length) {
    const cur = bfsQueue[head++];
    for (let d = 0; d < 4; d++) {
      if (!footpathConnectsInDir(cur.el, d)) continue;
      const nx = cur.tx + DirectionDelta[d].dx;
      const ny = cur.ty + DirectionDelta[d].dy;
      const exitZ = footpathExitZ(cur.el, d);
      const opp = (d + 2) & 3;
      for (const nfp of getAllFootpathsOnTile(nx, ny)) {
        if (!footpathConnectsInDir(nfp, opp)) continue;
        const nEnterZ = footpathExitZ(nfp, opp);
        if (Math.abs(exitZ - nEnterZ) <= 16) {
          enqueue(nx, ny, nfp);
        }
      }
    }
  }

  return { entrances, allPaths, reachable, sceneryTileSet, wallTileSet };
}

/**
 * Matches OpenRCT2 `Vehicle.BoatHire.cpp::vehicle_boat_is_location_accessible` byte-for-byte:
 * a boat at `waterZ` can enter `(tx, ty)` iff surface has `waterHeight === waterZ` (deep water)
 * and NO non-ghost element vertically overlaps `(waterZ - 16, waterZ + 16)`.
 * (Elevated bridges at `baseZ >= waterZ + 16` pass cleanly!)
 */
function isBoatTileAccessible(tx: number, ty: number, waterZ: number): boolean {
  if (tx < 1 || ty < 1 || tx >= map.size.x - 1 || ty >= map.size.y - 1) return false;
  const surf = getSurfaceElement(tx, ty);
  if (!surf || surf.waterHeight !== waterZ || surf.baseZ >= waterZ) return false;
  const tile = map.getTile(tx, ty);
  for (let i = 0; i < tile.numElements; i++) {
    const el = tile.getElement(i);
    if (el.isGhost || el.type === "surface") continue;
    if (waterZ > el.baseZ - 16 && waterZ < el.clearanceZ + 16) {
      return false;
    }
  }
  return true;
}

/**
 * Verify that an open-circuit Boat Hire (`ride.type === 8`, `mode === 5`) has clear navigable water
 * in front of its dock exit AND behind its dock return point, connected by an unobstructed water loop
 * so guests can ALWAYS row back into the dock (never trapped forever on the lake!).
 */
export function checkBoatHireReturnLoop(rideId: number): {
  ok: boolean;
  closed_circuit?: boolean;
  launch_tile?: { tile_x: number; tile_y: number };
  return_entry_tile?: { tile_x: number; tile_y: number };
  navigable_water_tiles?: number;
  reason?: string;
} {
  const ride = map.getRide(rideId);
  if (!ride || ride.type !== 8 || ride.mode !== 5) {
    return { ok: true };
  }
  const stStart = ride.stations[0]?.start;
  if (!stStart) return { ok: true };

  // Collect all track elements of this Boat Hire ride
  const trackByTile = new Map<string, TrackElement[]>();
  const startCoord = worldToTile(stStart.x, stStart.y);
  let seedEl: TrackElement | null = null;
  for (let x = 1; x < map.size.x - 1; x++) {
    for (let y = 1; y < map.size.y - 1; y++) {
      const tile = map.getTile(x, y);
      for (let i = 0; i < tile.numElements; i++) {
        const el = tile.getElement(i);
        if (el.type === "track" && !el.isGhost && el.ride === rideId) {
          const k = `${x},${y}`;
          const arr = trackByTile.get(k) ?? [];
          arr.push(el);
          trackByTile.set(k, arr);
          if (x === startCoord.tile_x && y === startCoord.tile_y && el.baseZ === stStart.z) {
            seedEl = el;
          }
        }
      }
    }
  }
  if (!seedEl) return { ok: true };

  const waterZ = seedEl.baseZ;

  // Walk forward along the track from station[0] using exact OpenRCT2 segment geometry
  let fwdCur = {
    x: startCoord.tile_x * 32,
    y: startCoord.tile_y * 32,
    z: seedEl.baseZ,
    direction: seedEl.direction & 3,
  };
  let fwdEl: TrackElement | null = seedEl;
  const seenFwd = new Set<string>();
  let launchTile = { tile_x: startCoord.tile_x, tile_y: startCoord.tile_y };
  for (let step = 0; step < 256 && fwdEl; step++) {
    const tPos = worldToTile(fwdCur.x, fwdCur.y);
    const key = `${tPos.tile_x},${tPos.tile_y},${fwdCur.z},${fwdCur.direction & 3}`;
    if (seenFwd.has(key)) {
      // Closed guided track loop — boats always follow track back into station!
      return { ok: true, closed_circuit: true };
    }
    seenFwd.add(key);

    const seg = context.getTrackSegment(fwdEl.trackType);
    if (!seg) {
      const d = DirectionDelta[fwdCur.direction & 3];
      fwdCur = { x: fwdCur.x + d.dx * 32, y: fwdCur.y + d.dy * 32, z: fwdCur.z, direction: fwdCur.direction & 3 };
    } else {
      fwdCur = advanceTrackCursor(fwdCur, seg);
    }
    const nextTile = worldToTile(fwdCur.x, fwdCur.y);
    const nextEls = trackByTile.get(`${nextTile.tile_x},${nextTile.tile_y}`);
    const matched =
      nextEls?.find((e) => Math.abs(e.baseZ - fwdCur.z) <= 16 && (e.direction & 3) === (fwdCur.direction & 3)) ??
      nextEls?.find((e) => Math.abs(e.baseZ - fwdCur.z) <= 16) ??
      null;
    if (!matched) {
      launchTile = nextTile;
      fwdEl = null;
      break;
    }
    fwdEl = matched;
  }

  // Walk backward from station[0] to find the open back-end return tile (`returnPosition - dir`)
  let backTile = { tile_x: startCoord.tile_x, tile_y: startCoord.tile_y };
  let backDir = seedEl.direction & 3;
  const seenBack = new Set<string>([`${backTile.tile_x},${backTile.tile_y}`]);
  for (let step = 0; step < 128; step++) {
    const rev = DirectionDelta[(backDir + 2) & 3];
    const prevX = backTile.tile_x + rev.dx;
    const prevY = backTile.tile_y + rev.dy;
    const prevEls = trackByTile.get(`${prevX},${prevY}`);
    const prevMatch = prevEls?.find((e) => Math.abs(e.baseZ - waterZ) <= 16);
    if (!prevMatch || seenBack.has(`${prevX},${prevY}`)) {
      break;
    }
    seenBack.add(`${prevX},${prevY}`);
    backTile = { tile_x: prevX, tile_y: prevY };
    backDir = prevMatch.direction & 3;
  }
  const revOut = DirectionDelta[(backDir + 2) & 3];
  const returnEntryTile = { tile_x: backTile.tile_x + revOut.dx, tile_y: backTile.tile_y + revOut.dy };

  if (!isBoatTileAccessible(launchTile.tile_x, launchTile.tile_y, waterZ)) {
    return {
      ok: false,
      closed_circuit: false,
      launch_tile: launchTile,
      return_entry_tile: returnEntryTile,
      navigable_water_tiles: 0,
      reason: `Boat Hire launch tile (${launchTile.tile_x},${launchTile.tile_y}) in front of dock is NOT open navigable water at z=${waterZ} (blocked by land, booth, or low path/scenery).`,
    };
  }
  if (!isBoatTileAccessible(returnEntryTile.tile_x, returnEntryTile.tile_y, waterZ)) {
    return {
      ok: false,
      closed_circuit: false,
      launch_tile: launchTile,
      return_entry_tile: returnEntryTile,
      navigable_water_tiles: 0,
      reason: `Boat Hire return tile (${returnEntryTile.tile_x},${returnEntryTile.tile_y}) BEHIND dock is NOT open navigable water at z=${waterZ} — boats cannot row back into the dock! Clear/flood water behind the dock (or close the track into a guided loop).`,
    };
  }

  // BFS from launchTile across navigable lake water to verify boats can actually row around to returnEntryTile!
  const visited = new Set<string>([`${launchTile.tile_x},${launchTile.tile_y}`]);
  const q: Array<{ x: number; y: number }> = [{ x: launchTile.tile_x, y: launchTile.tile_y }];
  let reachedReturn = launchTile.tile_x === returnEntryTile.tile_x && launchTile.tile_y === returnEntryTile.tile_y;
  let head = 0;
  while (head < q.length && visited.size < 400) {
    const cur = q[head++];
    if (cur.x === returnEntryTile.tile_x && cur.y === returnEntryTile.tile_y) {
      reachedReturn = true;
    }
    for (let d = 0; d < 4; d++) {
      const nx = cur.x + DirectionDelta[d].dx;
      const ny = cur.y + DirectionDelta[d].dy;
      const nk = `${nx},${ny}`;
      if (visited.has(nk)) continue;
      if (!isBoatTileAccessible(nx, ny, waterZ)) continue;
      visited.add(nk);
      q.push({ x: nx, y: ny });
    }
  }

  if (!reachedReturn) {
    return {
      ok: false,
      closed_circuit: false,
      launch_tile: launchTile,
      return_entry_tile: returnEntryTile,
      navigable_water_tiles: visited.size,
      reason: `Boat Hire water loop is SEVERED: boats launching at (${launchTile.tile_x},${launchTile.tile_y}) have NO navigable water path back to dock return tile (${returnEntryTile.tile_x},${returnEntryTile.tile_y}) — likely dammed by a booth in water, water-level footpath, or narrow bank! Put both booths on the dry shoreline side, raise bridges to z>=${waterZ + 16}, widen the lake around the dock, or close Boat Hire into a guided track circuit.`,
    };
  }
  if (visited.size < 4) {
    return {
      ok: false,
      closed_circuit: false,
      launch_tile: launchTile,
      return_entry_tile: returnEntryTile,
      navigable_water_tiles: visited.size,
      reason: `Boat Hire lake is too tiny (${visited.size} navigable water tiles; need at least 4 connected open water tiles around the dock).`,
    };
  }

  return {
    ok: true,
    closed_circuit: false,
    launch_tile: launchTile,
    return_entry_tile: returnEntryTile,
    navigable_water_tiles: visited.size,
  };
}

/**
 * Verify whether a ride's entrance and exit booths are both reachable on foot from the park entrance
 * (and for open-lake Boat Hire rides, that boats can actually row back into the dock!).
 * Prevents opening stranded/isolated rides that cause mass lost-guest cascades and Park Rating crashes.
 */
export function checkRideReachability(rideId: number): RideReachabilityCheck {
  const ride = map.getRide(rideId);
  const { entrances, reachable } = collectParkEntranceReachablePaths();
  if (!ride) {
    return {
      park_entrance_count: entrances.length,
      has_entrance: false,
      has_exit: false,
      entrance_reachable: false,
      exit_reachable: false,
      reachable: false,
      reason: `Ride #${rideId} not found`,
    };
  }
  if (ride.classification === "stall" || ride.classification === "facility" || entrances.length === 0) {
    return {
      park_entrance_count: entrances.length,
      has_entrance: true,
      has_exit: true,
      entrance_reachable: true,
      exit_reachable: true,
      reachable: true,
    };
  }
  const isBoothReachable = (booth: CoordsXYZD): boolean => {
    const bt = { x: Math.floor(booth.x / 32), y: Math.floor(booth.y / 32) };
    const outDir = (booth.direction + 2) & 3;
    const doorX = bt.x + DirectionDelta[outDir].dx;
    const doorY = bt.y + DirectionDelta[outDir].dy;
    for (const fp of getAllFootpathsOnTile(doorX, doorY)) {
      if (Math.abs(fp.baseZ - booth.z) <= 16 && reachable.has(`${doorX},${doorY},${fp.baseZ}`)) {
        return true;
      }
    }
    return false;
  };

  // Check ALL active stations (critical for multi-station transport rides like Railways, Monorails, Chairlifts!)
  const activeStations = ride.stations
    .map((st, idx) => ({ st, idx }))
    .filter((entry) => entry.st && (entry.st.start !== null || entry.st.entrance !== null || entry.st.exit !== null));
  if (activeStations.length === 0) {
    return {
      park_entrance_count: entrances.length,
      has_entrance: false,
      has_exit: false,
      entrance_reachable: false,
      exit_reachable: false,
      reachable: false,
      reason: "no active stations found",
    };
  }

  let allHasEnt = true;
  let allHasEx = true;
  let allEntOk = true;
  let allExOk = true;
  const issues: string[] = [];
  for (const { st, idx } of activeStations) {
    const label = activeStations.length > 1 ? `Station ${idx} ` : "";
    if (!st.entrance) {
      allHasEnt = false;
      allEntOk = false;
      issues.push(`${label}missing entrance booth`);
    } else if (!isBoothReachable(st.entrance)) {
      allEntOk = false;
      issues.push(`${label}entrance queue not connected to park entrance`);
    }
    if (!st.exit) {
      allHasEx = false;
      allExOk = false;
      issues.push(`${label}missing exit booth`);
    } else if (!isBoothReachable(st.exit)) {
      allExOk = false;
      issues.push(`${label}exit path not connected to park entrance`);
    }
  }

  // Also verify Boat Hire navigable water return loop so boats can NEVER get trapped on a severed lake!
  const boatCheck = checkBoatHireReturnLoop(rideId);
  if (!boatCheck.ok && boatCheck.reason) {
    issues.push(boatCheck.reason);
  }

  return {
    park_entrance_count: entrances.length,
    has_entrance: allHasEnt,
    has_exit: allHasEx,
    entrance_reachable: allEntOk,
    exit_reachable: allExOk,
    reachable: allEntOk && allExOk && boatCheck.ok,
    reason: issues.length > 0 ? issues.join("; ") : undefined,
  };
}

/**
 * Audit the park for stranded footpaths, orphan queues, unused dead-end stubs,
 * disconnected rides, and forgotten closed rides.
 */
export function auditParkHygiene(): HygieneAuditResult {
  const { entrances, allPaths, reachable, sceneryTileSet, wallTileSet } = collectParkEntranceReachablePaths();

  const strandedPaths: Array<{ tile_x: number; tile_y: number; z: number }> = [];
  const orphanQueues: Array<{ tile_x: number; tile_y: number; z: number }> = [];
  const deadEndStubs: Array<{ tile_x: number; tile_y: number; z: number }> = [];
  const doubleWidePaths: Array<{ tile_x: number; tile_y: number; z: number }> = [];
  const normalPathSet = new Set<string>();

  for (const p of allPaths) {
    if (p.owned && !p.el.isQueue && p.el.slopeDirection === null) {
      normalPathSet.add(`${p.tx},${p.ty},${p.z}`);
    }
  }

  for (const p of allPaths) {
    if (!p.owned) continue;
    const key = `${p.tx},${p.ty},${p.z}`;
    const isReachable = reachable.has(key);

    if (p.el.isQueue) {
      if (!isReachable || p.el.ride === null) {
        orphanQueues.push({ tile_x: p.tx, tile_y: p.ty, z: p.z });
      }
      continue;
    }

    if (!isReachable && entrances.length > 0) {
      strandedPaths.push({ tile_x: p.tx, tile_y: p.ty, z: p.z });
      continue;
    }

    // Detect 2x2 double-wide path blocks (top-left corner of any 2x2 normal path square)
    if (
      p.el.slopeDirection === null &&
      normalPathSet.has(`${p.tx + 1},${p.ty},${p.z}`) &&
      normalPathSet.has(`${p.tx},${p.ty + 1},${p.z}`) &&
      normalPathSet.has(`${p.tx + 1},${p.ty + 1},${p.z}`)
    ) {
      doubleWidePaths.push({ tile_x: p.tx, tile_y: p.ty, z: p.z });
    }

    // Check for unused degree-1 dead-end stubs with no stall, ride booth, or queue attached
    let deg = 0;
    for (let d = 0; d < 4; d++) {
      if (footpathConnectsInDir(p.el, d)) deg++;
    }
    if (deg <= 1 && !tileHasAdjStallOrBooth(p.tx, p.ty, p.z)) {
      deadEndStubs.push({ tile_x: p.tx, tile_y: p.ty, z: p.z });
    }
  }

  // Check rides for disconnected entrance/exit or forgotten closed/testing rides
  const unconnectedRides: Array<{ ride_id: number; name: string; status: string; issue: string }> = [];
  const closedEmptyRides: Array<{ ride_id: number; name: string; status: string; age: number }> = [];

  for (const ride of map.rides) {
    if ((ride.status === "closed" || ride.status === "testing") && ride.totalCustomers === 0) {
      closedEmptyRides.push({ ride_id: ride.id, name: ride.name, status: ride.status, age: ride.age });
    }
    if (ride.classification === "stall" || ride.classification === "facility") continue;

    const activeSts = ride.stations
      .map((st, idx) => ({ st, idx }))
      .filter((e) => e.st && (e.st.start !== null || e.st.entrance !== null || e.st.exit !== null));
    if (activeSts.length === 0) continue;

    const checkBoothReachable = (booth: CoordsXYZD): boolean => {
      const bt = { x: Math.floor(booth.x / 32), y: Math.floor(booth.y / 32) };
      const outDir = (booth.direction + 2) & 3;
      const dx = DirectionDelta[outDir].dx;
      const dy = DirectionDelta[outDir].dy;
      const doorX = bt.x + dx;
      const doorY = bt.y + dy;
      for (const fp of getAllFootpathsOnTile(doorX, doorY)) {
        if (Math.abs(fp.baseZ - booth.z) <= 16 && reachable.has(`${doorX},${doorY},${fp.baseZ}`)) {
          return true;
        }
      }
      return false;
    };

    const rideIssues: string[] = [];
    for (const { st, idx } of activeSts) {
      const lbl = activeSts.length > 1 ? `Station ${idx} ` : "";
      if (!st.entrance || !st.exit) {
        rideIssues.push(!st.entrance ? `${lbl}missing entrance booth` : `${lbl}missing exit booth`);
        continue;
      }
      if (entrances.length > 0) {
        const entOk = checkBoothReachable(st.entrance);
        const exOk = checkBoothReachable(st.exit);
        if (!entOk || !exOk) {
          rideIssues.push(
            !entOk && !exOk
              ? `${lbl}entrance & exit not connected`
              : !entOk
                ? `${lbl}entrance not connected`
                : `${lbl}exit not connected`
          );
        }
      }
    }
    const boatAudit = checkBoatHireReturnLoop(ride.id);
    if (!boatAudit.ok && boatAudit.reason) {
      rideIssues.push(boatAudit.reason);
    }
    if (ride.status === "open" && ride.age >= 2 && ride.totalCustomers === 0 && ride.vehicles.length > 0) {
      // Catch any ride running 2+ months with 0 completed riders (e.g. stalled coaster or stuck Boat Hire!)
      const hasRidersOnBoard = ride.vehicles.some((vId) => {
        const v = map.getEntity(vId);
        return v && v.type === "car" && (v as Car).peeps.some((p) => p !== null);
      });
      if (hasRidersOnBoard) {
        rideIssues.push(`ride open for ${ride.age} months with riders STUCK on board and 0 completed customers`);
      }
    }
    if (rideIssues.length > 0) {
      unconnectedRides.push({
        ride_id: ride.id,
        name: ride.name,
        status: ride.status,
        issue: rideIssues.join("; "),
      });
    }
  }

  const trappingBanners = findTrappingNoEntryBanners();
  for (const tb of trappingBanners) {
    unconnectedRides.push({
      ride_id: tb.ride_id,
      name: tb.ride_name,
      status: map.getRide(tb.ride_id)?.status ?? "open",
      issue: `exit riders TRAPPED by Do Not Enter banner at (${tb.tile_x},${tb.tile_y},dir=${tb.direction})`,
    });
  }

  // Flag open non-stall rides with very sparse surrounding scenery (< 4 scenery tiles within 5 tiles of station)
  // AND tracked rides whose station has no custom architectural walls/building enclosure yet!
  const undecoratedRides: Array<{ ride_id: number; name: string; nearby_scenery: number }> = [];
  const unhousedStations: Array<{ ride_id: number; name: string }> = [];
  for (const ride of map.rides) {
    if (ride.status !== "open" || ride.classification === "stall" || ride.classification === "facility") {
      continue;
    }
    const st = ride.stations[0]?.start;
    if (!st) continue;
    const cx = Math.floor(st.x / 32);
    const cy = Math.floor(st.y / 32);
    let nearby = 0;
    for (let dx = -5; dx <= 5; dx++) {
      for (let dy = -5; dy <= 5; dy++) {
        if (sceneryTileSet.has(`${cx + dx},${cy + dy}`)) nearby++;
      }
    }
    if (nearby < 4) {
      undecoratedRides.push({ ride_id: ride.id, name: ride.name, nearby_scenery: nearby });
    }
    if ((ride.stations[0]?.length ?? 0) >= 2) {
      let hasStationWall = false;
      for (let dx = -2; dx <= 2 && !hasStationWall; dx++) {
        for (let dy = -2; dy <= 2 && !hasStationWall; dy++) {
          if (wallTileSet.has(`${cx + dx},${cy + dy}`)) hasStationWall = true;
        }
      }
      if (!hasStationWall) {
        unhousedStations.push({ ride_id: ride.id, name: ride.name });
      }
    }
  }

  return {
    park_entrance_count: entrances.length,
    reachable_path_count: reachable.size,
    scenery_tile_count: sceneryTileSet.size,
    wall_tile_count: wallTileSet.size,
    stranded_path_tiles: strandedPaths.slice(0, 100),
    orphan_queue_tiles: orphanQueues.slice(0, 100),
    dead_end_stubs: deadEndStubs.slice(0, 100),
    double_wide_path_tiles: doubleWidePaths.slice(0, 100),
    trapping_banners: trappingBanners,
    unconnected_rides: unconnectedRides,
    closed_empty_rides: closedEmptyRides,
    undecorated_rides: undecoratedRides.slice(0, 20),
    unhoused_stations: unhousedStations.slice(0, 15),
  };
}
