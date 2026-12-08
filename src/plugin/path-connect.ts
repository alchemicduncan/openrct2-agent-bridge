import {
  DirectionDelta,
  FLAT_RIDE_SPECS,
  FootpathSurfaceFlag,
  PathConstructFlag,
  RIDE_COLOUR_PALETTES,
  RideAppearanceTypeCode,
  tileToWorld,
} from "../protocol/constants.js";
import type { ValidBoothSlot } from "../protocol/entrances.js";
import { executeActionAsync, getSurfaceElement } from "./helpers.js";
import { executeHeightAwareFootpath } from "./path-router.js";

const LOW_THROUGHPUT_RIDE_TYPES = new Set<number>([
  12, // Launched Freefall
  18, // Boat Hire
  20, // Maze
  21, // Spiral Slide
  41, // Space Rings
  47, // Haunted House
  63, // Crooked House
  67, // Mini Golf
]);

/**
 * Compute optimal queue length in tiles (1..10) from actual ride capacity & throughput.
 * Each queue tile holds ~4 guests; keeping wait times under ~5-6 minutes prevents
 * "I've been queuing for ages" complaints while ensuring full trains/cycles!
 */
export function computeRecommendedQueueLength(
  ride: Ride | null,
  hints?: { rideType?: number; numTrains?: number; carsPerTrain?: number }
): number {
  const rideType = ride?.type ?? hints?.rideType ?? 0;

  if (ride && (ride.classification === "stall" || ride.classification === "facility")) {
    return 0;
  }

  if (LOW_THROUGHPUT_RIDE_TYPES.has(rideType)) {
    return 2;
  }

  // Estimate seats per car from loaded RideObject vehicles (masking bit 7 paired-seating flag)
  const vehList = ride?.object?.vehicles ?? [];
  let seatsPerCar = 0;
  if (vehList.length > 0) {
    seatsPerCar = (vehList[0].numSeats ?? 0) & 0x7f;
    if (seatsPerCar === 0 && vehList.length > 1) {
      seatsPerCar = (vehList[1].numSeats ?? 0) & 0x7f;
    }
  }

  // Flat rides: size by single-cycle seat capacity (minimum 3..5 tiles for healthy boarding!)
  if (FLAT_RIDE_SPECS[rideType] && !FLAT_RIDE_SPECS[rideType].is_stall) {
    if (seatsPerCar >= 24) return 5;
    if (seatsPerCar >= 12) return 4;
    return 3;
  }

  // Tracked rides & coasters: factor in train count, cars per train, seats per car, and ride time!
  const numTrains = Math.max(1, hints?.numTrains ?? (ride ? ride.vehicles.length : 1));
  const carsPerTrain = Math.max(
    1,
    hints?.carsPerTrain ??
      (ride?.object ? Math.max(ride.object.minCarsInTrain || 1, Math.min(ride.object.maxCarsInTrain || 4, 5)) : 4)
  );
  const effectiveSeatsPerCar = seatsPerCar > 0 ? seatsPerCar : 4;
  const totalSeats = numTrains * carsPerTrain * effectiveSeatsPerCar;

  // Target ~1.3 loads waiting in queue (~4 guests per tile), scaled down for long ride times (> 75s)
  const rideTimeSec = ride && ride.rideTime > 0 ? ride.rideTime : 60;
  const throughputFactor = rideTimeSec > 75 ? Math.max(0.55, 75 / rideTimeSec) : 1.0;
  const idealTiles = Math.round(((totalSeats * 1.3) / 4) * throughputFactor);

  // Every ride gets at least 3 tiles (2 for ultra-low-throughput); multi-train coasters scale to 5..10 tiles
  const maxForTrains = numTrains >= 3 ? 10 : numTrains >= 2 ? 8 : 5;
  return Math.max(3, Math.min(maxForTrains, idealTiles));
}

export function isQueueSurfaceObject(s: { flags: number; identifier?: string }): boolean {
  return (
    (s.flags & FootpathSurfaceFlag.IsQueue) !== 0 ||
    (typeof s.identifier === "string" && s.identifier.toLowerCase().includes("queue"))
  );
}

export function isEditorOnlySurfaceObject(s: { flags: number }): boolean {
  return (s.flags & FootpathSurfaceFlag.ShowOnlyInScenarioEditor) !== 0;
}

/**
 * Scan nearby footpaths around (tileX, tileY) to inherit the zone's exact surface & railings.
 */
export function findNearbyPathStyle(
  tileX: number,
  tileY: number,
  isQueue: boolean,
  maxRadius = 10
): { surfaceObject: number | null; railingsObject: number | null } {
  let bestDist = Infinity;
  let bestSurface: number | null = null;
  let bestRailings: number | null = null;
  let nearestNormalRailings: number | null = null;
  let nearestNormalDist = Infinity;

  const minX = Math.max(1, tileX - maxRadius);
  const maxX = Math.min(map.size.x - 2, tileX + maxRadius);
  const minY = Math.max(1, tileY - maxRadius);
  const maxY = Math.min(map.size.y - 2, tileY + maxRadius);

  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const dist = Math.abs(x - tileX) + Math.abs(y - tileY);
      if (dist > bestDist && dist > nearestNormalDist) continue;
      const tile = map.getTile(x, y);
      for (let i = 0; i < tile.numElements; i++) {
        const el = tile.getElement(i);
        if (el.type !== "footpath" || el.isGhost) continue;
        if (el.isQueue === isQueue && el.surfaceObject !== null && dist < bestDist) {
          bestDist = dist;
          bestSurface = el.surfaceObject;
          bestRailings = el.railingsObject;
        }
        if (!el.isQueue && el.railingsObject !== null && dist < nearestNormalDist) {
          nearestNormalDist = dist;
          nearestNormalRailings = el.railingsObject;
        }
      }
    }
  }

  return {
    surfaceObject: bestSurface,
    railingsObject: bestRailings ?? nearestNormalRailings,
  };
}

/**
 * Find the most frequently used normal footpath surface & railings in the current park
 * (e.g. what the scenario already uses on Main Street).
 */
export function findDominantParkPathStyle(): {
  surfaceObject: number | null;
  railingsObject: number | null;
} {
  const surfCounts = new Map<number, number>();
  const railCounts = new Map<number, number>();
  const sx = map.size.x;
  const sy = map.size.y;
  for (let y = 1; y < sy - 1; y++) {
    for (let x = 1; x < sx - 1; x++) {
      const tile = map.getTile(x, y);
      for (let i = 0; i < tile.numElements; i++) {
        const el = tile.getElement(i);
        if (el.type === "footpath" && !el.isGhost && !el.isQueue) {
          if (el.surfaceObject !== null) {
            surfCounts.set(el.surfaceObject, (surfCounts.get(el.surfaceObject) ?? 0) + 1);
          }
          if (el.railingsObject !== null) {
            railCounts.set(el.railingsObject, (railCounts.get(el.railingsObject) ?? 0) + 1);
          }
        }
      }
    }
  }
  let topSurf: number | null = null;
  let topSurfCount = 0;
  for (const [id, count] of surfCounts.entries()) {
    if (count > topSurfCount) {
      topSurfCount = count;
      topSurf = id;
    }
  }
  let topRail: number | null = null;
  let topRailCount = 0;
  for (const [id, count] of railCounts.entries()) {
    if (count > topRailCount) {
      topRailCount = count;
      topRail = id;
    }
  }
  return { surfaceObject: topSurf, railingsObject: topRail };
}

export function resolveDefaultPathSurface(isQueue: boolean, rideId?: number): number {
  const surfaces = objectManager.getAllObjects("footpath_surface");
  if (surfaces.length === 0) return 0;
  if (isQueue) {
    const queueSurfs = surfaces.filter((s) => isQueueSurfaceObject(s) && !isEditorOnlySurfaceObject(s));
    if (queueSurfs.length > 0) {
      // Pick a varied real queue surface across rides (e.g. blue, red, yellow, green) instead of always index 0
      const pick = typeof rideId === "number" ? Math.abs(rideId) % queueSurfs.length : 0;
      return queueSurfs[pick].index;
    }
    const anyQueue = surfaces.find((s) => isQueueSurfaceObject(s));
    if (anyQueue) return anyQueue.index;
  } else {
    const normalSurfs = surfaces.filter((s) => !isQueueSurfaceObject(s) && !isEditorOnlySurfaceObject(s));
    if (normalSurfs.length > 0) return normalSurfs[0].index;
    const anyNormal = surfaces.find((s) => !isQueueSurfaceObject(s));
    if (anyNormal) return anyNormal.index;
  }
  return surfaces[0].index;
}

export function resolveDefaultRailings(): number {
  const railings = objectManager.getAllObjects("footpath_railings");
  return railings.length > 0 ? railings[0].index : 0;
}

/**
 * Context-aware path surface & railing resolver:
 * - Normal footpaths inherit the adjacent zone's exact surface & railings (or the park's dominant main-street path).
 * - Queue lines always pick a real queue surface (`flags & 8`, matching themed paths if present or varied per ride)
 *   and inherit the adjacent zone's railings so bridges/ramps match seamlessly.
 */
export function resolvePathStyleAt(
  tileX: number,
  tileY: number,
  isQueue: boolean,
  overrides?: {
    surfaceObject?: number;
    railingsObject?: number;
    rideId?: number;
  }
): { surfaceObject: number; railingsObject: number } {
  const surfaces = objectManager.getAllObjects("footpath_surface");
  const validIndex = (idx: number | null | undefined, wantQueue: boolean): number | null => {
    if (typeof idx !== "number") return null;
    const found = surfaces.find((s) => s.index === idx);
    if (!found) return null;
    if (wantQueue && !isQueueSurfaceObject(found)) return null;
    if (!wantQueue && isQueueSurfaceObject(found)) return null;
    return found.index;
  };

  let surfaceObject: number | null =
    typeof overrides?.surfaceObject === "number"
      ? (validIndex(Math.trunc(overrides.surfaceObject), isQueue) ?? Math.trunc(overrides.surfaceObject))
      : null;
  let railingsObject: number | null =
    typeof overrides?.railingsObject === "number" ? Math.trunc(overrides.railingsObject) : null;

  if (surfaceObject === null || railingsObject === null) {
    const nearbyNormal = findNearbyPathStyle(tileX, tileY, false, 10);

    if (isQueue) {
      // If adjacent normal path has a special themed queue (e.g. medieval, circuitboard, rainbow, pavement), match it!
      if (surfaceObject === null && nearbyNormal.surfaceObject !== null) {
        const normalObj = surfaces.find((s) => s.index === nearbyNormal.surfaceObject);
        const normId = normalObj?.identifier.toLowerCase() ?? "";
        for (const themeKey of ["medieval", "circuitboard", "rainbow", "pavement"]) {
          if (normId.includes(themeKey)) {
            const themedQueue = surfaces.find(
              (s) => isQueueSurfaceObject(s) && s.identifier.toLowerCase().includes(themeKey)
            );
            if (themedQueue) {
              surfaceObject = themedQueue.index;
              break;
            }
          }
        }
      }
      if (surfaceObject === null) {
        surfaceObject = resolveDefaultPathSurface(true, overrides?.rideId);
      }
      if (railingsObject === null) {
        railingsObject =
          nearbyNormal.railingsObject ?? findDominantParkPathStyle().railingsObject ?? resolveDefaultRailings();
      }
    } else {
      if (surfaceObject === null) {
        surfaceObject = validIndex(nearbyNormal.surfaceObject, false);
      }
      if (railingsObject === null) {
        railingsObject = nearbyNormal.railingsObject;
      }
      if (surfaceObject === null || railingsObject === null) {
        const dominant = findDominantParkPathStyle();
        if (surfaceObject === null) {
          surfaceObject = validIndex(dominant.surfaceObject, false) ?? resolveDefaultPathSurface(false);
        }
        if (railingsObject === null) {
          railingsObject = dominant.railingsObject ?? resolveDefaultRailings();
        }
      }
    }
  }

  return {
    surfaceObject: surfaceObject ?? resolveDefaultPathSurface(isQueue, overrides?.rideId),
    railingsObject: railingsObject ?? resolveDefaultRailings(),
  };
}

export function getDefaultEntranceStyle(): number {
  try {
    const styles = objectManager.getAllObjects("station");
    if (styles.length > 0) return styles[0].index;
  } catch {
    // fallback
  }
  return 0;
}

export function findQueueTvAdditionIndex(): number | null {
  try {
    const additions = objectManager.getAllObjects("footpath_addition");
    const tv = additions.find((a) => {
      const n = `${a.name} ${a.identifier}`.toLowerCase();
      return n.includes("tv") || n.includes("queue") || n.includes("qtv");
    });
    return tv ? tv.index : null;
  } catch {
    return null;
  }
}

export function tileHasFootpath(tileX: number, tileY: number, rideZ: number, allowQueue: boolean): boolean {
  if (tileX < 0 || tileY < 0 || tileX >= map.size.x || tileY >= map.size.y) return false;
  const tile = map.getTile(tileX, tileY);
  for (let i = 0; i < tile.numElements; i++) {
    const el = tile.getElement(i);
    if (el.type === "footpath" && !el.isGhost && Math.abs(el.baseZ - rideZ) <= 16) {
      if (allowQueue || !el.isQueue) return true;
    }
  }
  return false;
}

export function isFlatOwnedClearForPath(tileX: number, tileY: number, rideZ: number): boolean {
  if (tileX < 1 || tileY < 1 || tileX >= map.size.x - 1 || tileY >= map.size.y - 1) return false;
  const surf = getSurfaceElement(tileX, tileY);
  if (!surf || !surf.hasOwnership || surf.slope !== 0 || surf.waterHeight > surf.baseZ) return false;
  if (Math.abs(surf.baseZ - rideZ) > 16) return false;
  const tile = map.getTile(tileX, tileY);
  for (let i = 0; i < tile.numElements; i++) {
    const el = tile.getElement(i);
    if (el.type === "surface" || el.isGhost) continue;
    if (
      el.type === "track" ||
      el.type === "entrance" ||
      el.type === "large_scenery" ||
      el.type === "wall" ||
      el.type === "footpath"
    ) {
      return false;
    }
  }
  return true;
}

function touchesNormalPath(tileX: number, tileY: number, rideZ: number): boolean {
  for (let d = 0; d < 4; d++) {
    const nx = tileX + DirectionDelta[d].dx;
    const ny = tileY + DirectionDelta[d].dy;
    if (tileHasFootpath(nx, ny, rideZ, false)) return true;
  }
  return false;
}

function touchesExistingQueue(tileX: number, tileY: number, rideZ: number): boolean {
  for (let d = 0; d < 4; d++) {
    const nx = tileX + DirectionDelta[d].dx;
    const ny = tileY + DirectionDelta[d].dy;
    if (nx < 0 || ny < 0 || nx >= map.size.x || ny >= map.size.y) continue;
    const tile = map.getTile(nx, ny);
    for (let i = 0; i < tile.numElements; i++) {
      const el = tile.getElement(i);
      if (el.type === "footpath" && !el.isGhost && el.isQueue && Math.abs(el.baseZ - rideZ) <= 16) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Find a clean, non-self-touching queue path from `(startX, startY)` that ends adjacent to
 * an existing non-queue footpath, preferring length close to `targetLen` while avoiding
 * premature side-connections to regular footpaths or existing queues.
 */
function findSizedQueuePath(
  startX: number,
  startY: number,
  rideZ: number,
  targetLen: number,
  maxDist: number
): Array<{ x: number; y: number }> | null {
  const maxLen = Math.max(targetLen + 3, maxDist);

  // If the doorway tile already touches a regular footpath, OpenRCT2 auto-connects it directly
  if (touchesNormalPath(startX, startY, rideZ)) {
    return [{ x: startX, y: startY }];
  }

  // First compute shortest distance to any normal path via BFS (for heuristic guidance)
  const normalPaths: Array<{ x: number; y: number }> = [];
  const rad = maxLen + 2;
  for (let x = Math.max(1, startX - rad); x <= Math.min(map.size.x - 2, startX + rad); x++) {
    for (let y = Math.max(1, startY - rad); y <= Math.min(map.size.y - 2, startY + rad); y++) {
      if (tileHasFootpath(x, y, rideZ, false)) normalPaths.push({ x, y });
    }
  }
  if (normalPaths.length === 0) return null;

  const distToPath = (x: number, y: number): number => {
    let best = 999;
    for (const p of normalPaths) {
      const d = Math.abs(p.x - x) + Math.abs(p.y - y);
      if (d < best) best = d;
    }
    return best;
  };

  let bestPath: Array<{ x: number; y: number }> | null = null;
  let bestScore = Infinity;
  let statesExplored = 0;
  const maxStates = 600;

  const current: Array<{ x: number; y: number }> = [{ x: startX, y: startY }];
  const inPath = new Set<string>([`${startX},${startY}`]);

  const countPathNeighbors = (x: number, y: number): number => {
    let c = 0;
    for (let d = 0; d < 4; d++) {
      if (inPath.has(`${x + DirectionDelta[d].dx},${y + DirectionDelta[d].dy}`)) c++;
    }
    return c;
  };

  const dfs = () => {
    if (statesExplored++ > maxStates) return;
    const len = current.length;
    const tip = current[len - 1];

    if (touchesNormalPath(tip.x, tip.y, rideZ)) {
      const diff = Math.abs(len - targetLen);
      // Prefer hitting targetLen (at least 2..5 tiles!) rather than stopping too short
      const sc = diff * 10 + (len < targetLen ? 4 : 0);
      if (sc < bestScore) {
        bestScore = sc;
        bestPath = current.slice();
      }
      // Don't extend past a tile that already touches the main path
      return;
    }

    if (len >= maxLen) return;
    // Prune if even straight line to nearest path exceeds maxLen
    if (len + distToPath(tip.x, tip.y) - 1 > maxLen) return;

    // Order neighbors: if we're still shorter than targetLen, explore cleanly; once close, steer toward path
    const nexts: Array<{ x: number; y: number; sortKey: number }> = [];
    for (let d = 0; d < 4; d++) {
      const nx = tip.x + DirectionDelta[d].dx;
      const ny = tip.y + DirectionDelta[d].dy;
      const key = `${nx},${ny}`;
      if (inPath.has(key)) continue;
      if (!isFlatOwnedClearForPath(nx, ny, rideZ)) continue;
      if (touchesExistingQueue(nx, ny, rideZ)) continue;
      // Never fold next to an earlier queue tile (must only touch current tip!)
      if (countPathNeighbors(nx, ny) !== 1) continue;

      const dPath = distToPath(nx, ny);
      const remainingWanted = targetLen - (len + 1);
      // Prefer tiles whose distance to path matches remaining desired queue length
      const sortKey = Math.abs(dPath - Math.max(1, remainingWanted + 1));
      nexts.push({ x: nx, y: ny, sortKey });
    }
    nexts.sort((a, b) => a.sortKey - b.sortKey);

    for (const n of nexts) {
      const key = `${n.x},${n.y}`;
      current.push({ x: n.x, y: n.y });
      inPath.add(key);
      dfs();
      inPath.delete(key);
      current.pop();
      if (bestScore === 0) return;
    }
  };

  dfs();
  return bestPath;
}

/**
 * Connect a ride entrance (`isQueue=true`) or exit (`isQueue=false`) booth doorway tile
 * to the nearest existing non-queue footpath. For entrances, supports `targetQueueLength`
 * (e.g. 3 for flat rides, 6 for coasters) and optional Queue TV placement.
 */
export async function autoConnectBoothPath(
  slot: Pick<ValidBoothSlot, "path_tile_x" | "path_tile_y">,
  isQueue: boolean,
  rideZ: number,
  options?: {
    maxDist?: number;
    targetQueueLength?: number;
    placeQueueTvs?: boolean;
    surfaceObject?: number;
    railingsObject?: number;
    rideId?: number;
  }
): Promise<{
  connected: boolean;
  cost: number;
  tiles_placed: number;
  surface_object?: number;
  railings_object?: number;
}> {
  const maxDist = options?.maxDist ?? 12;
  const targetQueueLength = options?.targetQueueLength ?? (isQueue ? 3 : 1);
  const startX = slot.path_tile_x;
  const startY = slot.path_tile_y;

  // Already opens directly onto an existing footpath!
  if (tileHasFootpath(startX, startY, rideZ, isQueue)) {
    return { connected: true, cost: 0, tiles_placed: 0 };
  }

  let tilesToPlace: Array<{ x: number; y: number }> | null = null;
  let reachedNetwork = false;

  const startIsFlatClear = isFlatOwnedClearForPath(startX, startY, rideZ);

  // For queues with desired length > 1 on flat ground, try clean sized-queue search first
  if (startIsFlatClear && isQueue && targetQueueLength > 1) {
    const sized = findSizedQueuePath(startX, startY, rideZ, targetQueueLength, maxDist);
    if (sized && sized.length > 0) {
      tilesToPlace = sized;
      reachedNetwork = true;
    }
  }

  // Fallback (and primary path for exits): shortest bounded flat BFS to nearest non-queue footpath
  if (!tilesToPlace && startIsFlatClear) {
    const startKey = `${startX},${startY}`;
    const parent = new Map<string, string | null>();
    const queue: Array<{ x: number; y: number; dist: number }> = [{ x: startX, y: startY, dist: 0 }];
    parent.set(startKey, null);

    let targetKey: string | null = null;
    let head = 0;
    while (head < queue.length) {
      const cur = queue[head++];
      if (cur.dist >= maxDist) continue;

      for (let d = 0; d < 4; d++) {
        const nx = cur.x + DirectionDelta[d].dx;
        const ny = cur.y + DirectionDelta[d].dy;
        const nKey = `${nx},${ny}`;
        if (parent.has(nKey)) continue;

        if (tileHasFootpath(nx, ny, rideZ, false)) {
          parent.set(nKey, `${cur.x},${cur.y}`);
          targetKey = nKey;
          break;
        }

        if (cur.dist + 1 < maxDist && isFlatOwnedClearForPath(nx, ny, rideZ)) {
          parent.set(nKey, `${cur.x},${cur.y}`);
          queue.push({ x: nx, y: ny, dist: cur.dist + 1 });
        }
      }
      if (targetKey) break;
    }

    if (targetKey) {
      const pts: Array<{ x: number; y: number }> = [];
      let curKey = parent.get(targetKey) ?? null;
      while (curKey !== null) {
        const [xs, ys] = curKey.split(",");
        pts.push({ x: Number(xs), y: Number(ys) });
        curKey = parent.get(curKey) ?? null;
      }
      pts.reverse();
      tilesToPlace = pts;
      reachedNetwork = true;
    }
  }

  // If flat BFS couldn't reach a walkway (e.g. elevated coaster station, sloped terrain, or bridge needed),
  // ALWAYS invoke our 3D height-aware A* ramp/bridge router!
  if (!tilesToPlace) {
    const routed = await executeHeightAwareFootpath({
      start_x: startX,
      start_y: startY,
      start_z: rideZ,
      connect_to_nearest_path: true,
      is_queue: isQueue,
      surface_object: options?.surfaceObject,
      railings_object: options?.railingsObject,
      max_tiles: Math.max(maxDist + 12, 24),
      allow_bridges: true,
    });
    if (routed.ok && routed.placed_count > 0) {
      return {
        connected: true,
        cost: routed.cost,
        tiles_placed: routed.placed_count,
        surface_object: routed.surface_object,
        railings_object: routed.railings_object,
      };
    }
    if (!startIsFlatClear) {
      return { connected: false, cost: 0, tiles_placed: 0 };
    }
    // No existing footpath within range: lay starter stub of 1 tile on flat clear tile
    tilesToPlace = [{ x: startX, y: startY }];
    reachedNetwork = false;
  }

  const endPt = tilesToPlace[tilesToPlace.length - 1] ?? { x: startX, y: startY };
  const resolvedStyle = resolvePathStyleAt(endPt.x, endPt.y, isQueue, {
    surfaceObject: options?.surfaceObject,
    railingsObject: options?.railingsObject,
    rideId: options?.rideId,
  });
  const surfaceObject = resolvedStyle.surfaceObject;
  const railingsObject = resolvedStyle.railingsObject;
  const constructFlags = isQueue ? PathConstructFlag.IsQueue : 0;

  let totalCost = 0;
  let placed = 0;
  let allOk = true;
  const placedTiles: Array<{ x: number; y: number; z: number }> = [];

  for (const pt of tilesToPlace) {
    const surf = getSurfaceElement(pt.x, pt.y);
    if (!surf) {
      allOk = false;
      break;
    }
    const world = tileToWorld(pt.x, pt.y);
    const res = await executeActionAsync("footpathplace", {
      x: world.x,
      y: world.y,
      z: surf.baseZ,
      direction: 0xff,
      object: surfaceObject,
      railingsObject,
      slopeType: 0,
      slopeDirection: 0,
      constructFlags,
    });
    if (res.ok) {
      totalCost += res.cost ?? 0;
      placed++;
      placedTiles.push({ x: pt.x, y: pt.y, z: surf.baseZ });
    } else {
      allOk = false;
      break;
    }
  }

  // Optionally add Queue TVs on longer queues (>= 4 tiles)
  if (isQueue && options?.placeQueueTvs !== false && placedTiles.length >= 4) {
    const tvIdx = findQueueTvAdditionIndex();
    if (tvIdx !== null) {
      for (let i = 1; i < placedTiles.length; i += 3) {
        const pt = placedTiles[i];
        const w = tileToWorld(pt.x, pt.y);
        const tvRes = await executeActionAsync("footpathadditionplace", {
          x: w.x,
          y: w.y,
          z: pt.z,
          object: tvIdx,
        });
        if (tvRes.ok) totalCost += tvRes.cost ?? 0;
      }
    }
  }

  return { connected: reachedNetwork && allOk, cost: totalCost, tiles_placed: placed };
}

export interface RideAppearanceOptions {
  track_main?: number;
  track_additional?: number;
  track_supports?: number;
  vehicle_body?: number;
  vehicle_trim?: number;
  vehicle_tertiary?: number;
  vehicle_colour_scheme?: number;
  entrance_style?: number;
  colour_scheme_index?: number;
}

export async function applyRideAppearance(rideId: number, opts: RideAppearanceOptions): Promise<void> {
  const schemeIdx = opts.colour_scheme_index ?? 0;
  const pairs: Array<[number, number | undefined]> = [
    [RideAppearanceTypeCode.track_main, opts.track_main],
    [RideAppearanceTypeCode.track_additional, opts.track_additional],
    [RideAppearanceTypeCode.track_supports, opts.track_supports],
    [RideAppearanceTypeCode.vehicle_body, opts.vehicle_body],
    [RideAppearanceTypeCode.vehicle_trim, opts.vehicle_trim],
    [RideAppearanceTypeCode.vehicle_tertiary, opts.vehicle_tertiary],
    [RideAppearanceTypeCode.vehicle_colour_scheme, opts.vehicle_colour_scheme],
    [RideAppearanceTypeCode.entrance_style, opts.entrance_style],
  ];

  for (const [typeCode, val] of pairs) {
    if (typeof val === "number") {
      await executeActionAsync("ridesetappearance", {
        ride: rideId,
        type: typeCode,
        value: Math.trunc(val),
        index: schemeIdx,
      });
    }
  }
}

export function pickDefaultPaletteForRide(rideId: number, rideType: number) {
  // Classic wood palette for wooden coasters (52, 53, 97, 100)
  if (rideType === 52 || rideType === 53 || rideType === 97 || rideType === 100) {
    return RIDE_COLOUR_PALETTES[6];
  }
  return RIDE_COLOUR_PALETTES[Math.abs(rideId) % RIDE_COLOUR_PALETTES.length];
}
