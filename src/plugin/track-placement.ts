/**
 * Fast zero-collision track footprint & clearance evaluator + smart multi-rotation spot finder.
 * Shared by both `build_coaster` (auto-relocate) and `place_prebuilt_track` (TD6/TD7 designs).
 * Matches OpenRCT2's `TrackDesign.cpp` cursor progression & `getPlaceZ` logic.
 */

import {
  DirectionDelta,
  HEIGHT_STEP_Z,
  TILE_SIZE,
  TrackElemType,
  advanceTrackCursor,
  rotateCoordsXY,
  tileToWorld,
  worldToTile,
} from "../protocol/constants.js";
import { tileHasFootpath } from "./path-connect.js";

export interface PlaceableTrackPiece {
  track_type: number;
  chain_lift?: boolean;
  inverted?: boolean;
  colour_scheme?: number;
  brake_speed?: number;
  seat_rotation?: number;
  label?: string;
}

export interface PlaceableEntrance {
  tile_x: number; // relative to track origin at dir=0
  tile_y: number;
  z_steps: number; // relative height steps (8 units each)
  direction: number; // relative to placement direction
  is_exit: boolean;
}

export interface EvaluatedPlacement {
  ok: boolean;
  tile_x: number;
  tile_y: number;
  z: number;
  direction: number;
  z_lift: number;
  buffer_conflicts: number;
  nearest_path_dist: number;
  score: number;
  reason?: string;
}

function getSurfaceClearanceZ(tileX: number, tileY: number): { owned: boolean; minZ: number; surfaceZ: number } {
  if (tileX < 1 || tileY < 1 || tileX >= map.size.x - 1 || tileY >= map.size.y - 1) {
    return { owned: false, minZ: 0, surfaceZ: 0 };
  }
  const tile = map.getTile(tileX, tileY);
  for (let i = 0; i < tile.numElements; i++) {
    const el = tile.getElement(i);
    if (el.type === "surface") {
      let minZ = el.baseZ;
      if ((el.slope & 0x0f) !== 0) {
        minZ += 16;
        if ((el.slope & 0x10) !== 0) {
          minZ += 16;
        }
      }
      if (el.waterHeight > 0 && el.waterHeight > minZ) {
        minZ = el.waterHeight;
      }
      return { owned: el.hasOwnership, minZ, surfaceZ: el.baseZ };
    }
  }
  return { owned: false, minZ: 0, surfaceZ: 0 };
}

function isStationTrack(trackType: number): boolean {
  return (
    trackType === TrackElemType.BeginStation ||
    trackType === TrackElemType.MiddleStation ||
    trackType === TrackElemType.EndStation
  );
}

/**
 * Collect normal footpaths once per search for fast Manhattan distance scoring.
 */
export function collectParkFootpaths(): Array<{ x: number; y: number; z: number }> {
  const paths: Array<{ x: number; y: number; z: number }> = [];
  const sx = map.size.x;
  const sy = map.size.y;
  for (let y = 1; y < sy - 1; y++) {
    for (let x = 1; x < sx - 1; x++) {
      const tile = map.getTile(x, y);
      for (let i = 0; i < tile.numElements; i++) {
        const el = tile.getElement(i);
        if (el.type === "footpath" && !el.isGhost && !el.isQueue) {
          paths.push({ x, y, z: el.baseZ });
          break;
        }
      }
    }
  }
  return paths;
}

export function getOwnedParkBounds(): { minX: number; maxX: number; minY: number; maxY: number } | null {
  let minX = map.size.x;
  let maxX = -1;
  let minY = map.size.y;
  let maxY = -1;
  for (let y = 1; y < map.size.y - 1; y++) {
    for (let x = 1; x < map.size.x - 1; x++) {
      const tile = map.getTile(x, y);
      for (let i = 0; i < tile.numElements; i++) {
        const el = tile.getElement(i);
        if (el.type === "surface") {
          if (el.hasOwnership) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
          break;
        }
      }
    }
  }
  if (maxX < minX) return null;
  return { minX, maxX, minY, maxY };
}

interface FootprintBlock {
  tx: number;
  ty: number;
  relZ: number;
  isGroundLocked: boolean;
}

/**
 * Evaluate whether placing `pieces` + `entrances` starting at `(tileX, tileY, direction)`
 * is owned, collision-free, and how well buffered / close to footpaths it is.
 */
export function evaluateTrackPlacement(
  tileX: number,
  tileY: number,
  direction: number,
  pieces: PlaceableTrackPiece[],
  entrances: PlaceableEntrance[],
  opts: {
    fixedZ?: number;
    buffer?: number;
    nearX?: number;
    nearY?: number;
    paths?: Array<{ x: number; y: number; z: number }>;
    maxZLift?: number;
  } = {}
): EvaluatedPlacement {
  const dir = direction & 3;
  const originSurface = getSurfaceClearanceZ(tileX, tileY);
  if (!originSurface.owned) {
    return {
      ok: false,
      tile_x: tileX,
      tile_y: tileY,
      z: originSurface.minZ,
      direction: dir,
      z_lift: 0,
      buffer_conflicts: 0,
      nearest_path_dist: 999,
      score: 1e9,
      reason: "Origin tile not owned by park",
    };
  }

  const baseOriginZ = opts.fixedZ !== undefined ? Math.trunc(opts.fixedZ) : originSurface.minZ;
  const originWorld = tileToWorld(tileX, tileY);
  let cursor = { x: originWorld.x, y: originWorld.y, z: 0, direction: dir };

  const blocks: FootprintBlock[] = [];
  const occupiedTileKeys = new Set<number>();
  const mapW = map.size.x;
  let requiredZLift = 0;

  for (let i = 0; i < pieces.length; i++) {
    const piece = pieces[i];
    const seg = context.getTrackSegment(piece.track_type);
    if (!seg) {
      return {
        ok: false,
        tile_x: tileX,
        tile_y: tileY,
        z: baseOriginZ,
        direction: dir,
        z_lift: 0,
        buffer_conflicts: 0,
        nearest_path_dist: 999,
        score: 1e9,
        reason: `Unknown track segment ${piece.track_type}`,
      };
    }

    const tempRelZ = cursor.z - seg.beginZ;
    const groundLocked = isStationTrack(piece.track_type);
    const segElems = seg.elements;
    const curDir3 = cursor.direction & 3;

    for (let e = 0; e < segElems.length; e++) {
      const el = segElems[e];
      const rot = rotateCoordsXY(el.x, el.y, curDir3);
      const wx = cursor.x + rot.x;
      const wy = cursor.y + rot.y;
      const tileCoord = worldToTile(wx, wy);
      const surf = getSurfaceClearanceZ(tileCoord.tile_x, tileCoord.tile_y);
      if (!surf.owned) {
        return {
          ok: false,
          tile_x: tileX,
          tile_y: tileY,
          z: baseOriginZ,
          direction: dir,
          z_lift: 0,
          buffer_conflicts: 0,
          nearest_path_dist: 999,
          score: 1e9,
          reason: `Track tile (${tileCoord.tile_x},${tileCoord.tile_y}) outside owned park`,
        };
      }
      const blockRelZ = tempRelZ + el.z;
      const neededLift = surf.minZ - (baseOriginZ + blockRelZ);
      if (neededLift > requiredZLift) {
        requiredZLift = neededLift;
      }
      blocks.push({
        tx: tileCoord.tile_x,
        ty: tileCoord.tile_y,
        relZ: blockRelZ,
        isGroundLocked: groundLocked,
      });
      occupiedTileKeys.add(tileCoord.tile_y * mapW + tileCoord.tile_x);
    }

    cursor = advanceTrackCursor(cursor, seg);
  }

  // Also check entrance & exit booth tiles
  const rotatedBooths: Array<{ tx: number; ty: number; relZ: number; is_exit: boolean }> = [];
  for (const ent of entrances) {
    const rot = rotateCoordsXY(ent.tile_x * TILE_SIZE, ent.tile_y * TILE_SIZE, dir);
    const tileCoord = worldToTile(originWorld.x + rot.x, originWorld.y + rot.y);
    const surf = getSurfaceClearanceZ(tileCoord.tile_x, tileCoord.tile_y);
    if (!surf.owned) {
      return {
        ok: false,
        tile_x: tileX,
        tile_y: tileY,
        z: baseOriginZ,
        direction: dir,
        z_lift: 0,
        buffer_conflicts: 0,
        nearest_path_dist: 999,
        score: 1e9,
        reason: `Booth tile (${tileCoord.tile_x},${tileCoord.tile_y}) outside owned park`,
      };
    }
    const relZ = ent.z_steps * HEIGHT_STEP_Z;
    const neededLift = surf.minZ - (baseOriginZ + relZ);
    if (neededLift > requiredZLift) {
      requiredZLift = neededLift;
    }
    rotatedBooths.push({ tx: tileCoord.tile_x, ty: tileCoord.tile_y, relZ, is_exit: ent.is_exit });
    blocks.push({
      tx: tileCoord.tile_x,
      ty: tileCoord.tile_y,
      relZ,
      isGroundLocked: true,
    });
    occupiedTileKeys.add(tileCoord.tile_y * mapW + tileCoord.tile_x);
  }

  // Round required lift up to 8-unit OpenRCT2 height step
  const zLift = requiredZLift > 0 ? Math.ceil(requiredZLift / HEIGHT_STEP_Z) * HEIGHT_STEP_Z : 0;
  if (opts.fixedZ !== undefined && zLift > 0) {
    return {
      ok: false,
      tile_x: tileX,
      tile_y: tileY,
      z: baseOriginZ,
      direction: dir,
      z_lift: zLift,
      buffer_conflicts: 0,
      nearest_path_dist: 999,
      score: 1e9,
      reason: `Terrain requires +${zLift} Z lift above fixed Z=${baseOriginZ}`,
    };
  }
  const maxZLift = opts.maxZLift ?? 48;
  if (zLift > maxZLift) {
    return {
      ok: false,
      tile_x: tileX,
      tile_y: tileY,
      z: baseOriginZ + zLift,
      direction: dir,
      z_lift: zLift,
      buffer_conflicts: 0,
      nearest_path_dist: 999,
      score: 1e9,
      reason: `Terrain too steep (requires +${zLift} Z lift)`,
    };
  }

  const finalZ = baseOriginZ + zLift;

  // Check collisions with existing rides, entrances, paths, and large scenery
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    const absZ = finalZ + b.relZ;
    const tile = map.getTile(b.tx, b.ty);
    for (let e = 0; e < tile.numElements; e++) {
      const el = tile.getElement(e);
      if (el.isGhost) continue;
      if (el.type === "track" || el.type === "entrance" || el.type === "footpath" || el.type === "large_scenery") {
        // Strict clearance check: booths & stations cannot share tiles with any other ride/path;
        // elevated track cannot intersect within vertical clearance envelope.
        if (b.isGroundLocked) {
          return {
            ok: false,
            tile_x: tileX,
            tile_y: tileY,
            z: finalZ,
            direction: dir,
            z_lift: zLift,
            buffer_conflicts: 0,
            nearest_path_dist: 999,
            score: 1e9,
            reason: `Station/booth collides with ${el.type} at (${b.tx},${b.ty})`,
          };
        }
        const elBase = el.baseZ;
        const elClear = el.clearanceZ;
        if (absZ < elClear + 8 && absZ + 32 > elBase) {
          return {
            ok: false,
            tile_x: tileX,
            tile_y: tileY,
            z: finalZ,
            direction: dir,
            z_lift: zLift,
            buffer_conflicts: 0,
            nearest_path_dist: 999,
            score: 1e9,
            reason: `Track collides with ${el.type} at (${b.tx},${b.ty},z=${absZ})`,
          };
        }
      }
    }
  }

  // Soft buffer check: prefer spots that leave `buffer` clear tiles around existing rides/entrances/paths
  const buffer = opts.buffer ?? 1;
  let bufferConflicts = 0;
  if (buffer > 0) {
    const checkedNeighbors = new Set<number>();
    for (const key of occupiedTileKeys) {
      const ty = Math.floor(key / mapW);
      const tx = key - ty * mapW;
      for (let dy = -buffer; dy <= buffer; dy++) {
        for (let dx = -buffer; dx <= buffer; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = tx + dx;
          const ny = ty + dy;
          if (nx < 1 || ny < 1 || nx >= map.size.x - 1 || ny >= map.size.y - 1) continue;
          const nkey = ny * mapW + nx;
          if (occupiedTileKeys.has(nkey) || checkedNeighbors.has(nkey)) continue;
          checkedNeighbors.add(nkey);
          const ntile = map.getTile(nx, ny);
          for (let e = 0; e < ntile.numElements; e++) {
            const el = ntile.getElement(e);
            if (el.isGhost) continue;
            if (el.type === "track" || el.type === "entrance") {
              bufferConflicts++;
              break;
            }
          }
        }
      }
    }
  }

  // Distance to nearest normal footpath (from first entrance booth or origin)
  const refTile = rotatedBooths.find((b) => !b.is_exit) ?? { tx: tileX, ty: tileY, relZ: 0 };
  let nearestPathDist = 999;
  const paths = opts.paths;
  if (paths && paths.length > 0) {
    const refZ = finalZ + refTile.relZ;
    for (let i = 0; i < paths.length; i++) {
      const p = paths[i];
      if (Math.abs(p.z - refZ) > 32) continue;
      const d = Math.abs(p.x - refTile.tx) + Math.abs(p.y - refTile.ty);
      if (d < nearestPathDist) nearestPathDist = d;
    }
  } else {
    // Quick local scan if caller didn't pre-collect paths
    for (let dy = -10; dy <= 10; dy++) {
      for (let dx = -10; dx <= 10; dx++) {
        const d = Math.abs(dx) + Math.abs(dy);
        if (d >= nearestPathDist) continue;
        if (tileHasFootpath(refTile.tx + dx, refTile.ty + dy, finalZ + refTile.relZ, false)) {
          nearestPathDist = d;
        }
      }
    }
  }

  const nearDist =
    opts.nearX !== undefined && opts.nearY !== undefined
      ? Math.abs(tileX - opts.nearX) + Math.abs(tileY - opts.nearY)
      : 0;

  // Lower score is better: heavily avoid crowding other rides and high terrain stilts; reward path proximity!
  const score =
    bufferConflicts * 25 +
    zLift * 3 +
    Math.min(nearestPathDist, 40) * 2 +
    nearDist * 1.5;

  return {
    ok: true,
    tile_x: tileX,
    tile_y: tileY,
    z: finalZ,
    direction: dir,
    z_lift: zLift,
    buffer_conflicts: bufferConflicts,
    nearest_path_dist: nearestPathDist,
    score,
  };
}

/**
 * Search for collision-free candidate placements across positions and all 4 rotations.
 */
export function findTrackPlacementCandidates(
  pieces: PlaceableTrackPiece[],
  entrances: PlaceableEntrance[],
  opts: {
    preferredX?: number;
    preferredY?: number;
    preferredDir?: number;
    nearX?: number;
    nearY?: number;
    buffer?: number;
    maxCandidates?: number;
    maxZLift?: number;
  } = {}
): EvaluatedPlacement[] {
  const maxCandidates = opts.maxCandidates ?? 8;
  const paths = collectParkFootpaths();
  const valid: EvaluatedPlacement[] = [];
  const seen = new Set<string>();

  const trySpot = (tx: number, ty: number, dir: number) => {
    const key = `${tx},${ty},${dir & 3}`;
    if (seen.has(key)) return;
    seen.add(key);
    const ev = evaluateTrackPlacement(tx, ty, dir, pieces, entrances, {
      buffer: opts.buffer ?? 1,
      nearX: opts.nearX ?? opts.preferredX,
      nearY: opts.nearY ?? opts.preferredY,
      paths,
      maxZLift: opts.maxZLift ?? 48,
    });
    if (ev.ok) {
      valid.push(ev);
    }
  };

  // 1. Expanding rings around preferred or near tile
  const anchorX = opts.preferredX ?? opts.nearX;
  const anchorY = opts.preferredY ?? opts.nearY;
  const dirOrder =
    opts.preferredDir !== undefined
      ? [opts.preferredDir & 3, (opts.preferredDir + 1) & 3, (opts.preferredDir + 2) & 3, (opts.preferredDir + 3) & 3]
      : [0, 1, 2, 3];

  if (anchorX !== undefined && anchorY !== undefined) {
    for (const d of dirOrder) trySpot(anchorX, anchorY, d);
    for (let radius = 2; radius <= 28 && valid.length < maxCandidates * 3; radius += 2) {
      for (let dx = -radius; dx <= radius; dx += 2) {
        for (const dy of [-radius, radius]) {
          for (const d of dirOrder) trySpot(anchorX + dx, anchorY + dy, d);
        }
      }
      for (let dy = -radius + 2; dy <= radius - 2; dy += 2) {
        for (const dx of [-radius, radius]) {
          for (const d of dirOrder) trySpot(anchorX + dx, anchorY + dy, d);
        }
      }
    }
  }

  // 2. Map-wide owned grid scan if we still need more/better options
  if (valid.length < maxCandidates) {
    const bounds = getOwnedParkBounds();
    if (bounds) {
      const span = Math.max(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY);
      const step = span > 80 ? 4 : span > 45 ? 3 : 2;
      for (let ty = bounds.minY + 1; ty <= bounds.maxY - 1; ty += step) {
        for (let tx = bounds.minX + 1; tx <= bounds.maxX - 1; tx += step) {
          for (const d of dirOrder) {
            trySpot(tx, ty, d);
          }
          if (valid.length >= 60) break;
        }
        if (valid.length >= 60) break;
      }
    }
  }

  valid.sort((a, b) => a.score - b.score);
  return valid.slice(0, maxCandidates);
}
