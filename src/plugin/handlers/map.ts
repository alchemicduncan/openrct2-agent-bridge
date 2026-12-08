import { tileToWorld, worldToTile } from "../../protocol/constants.js";
import type {
  BuildableCandidate,
  CompactTileInfo,
  FindBuildableAreaResult,
  MapOverviewResult,
  MapRegionResult,
  PathConnectionsResult,
} from "../../protocol/methods.js";
import type { BridgeState } from "../config.js";
import { clamp, getSurfaceElement, requireNumber, resolveSurfaceZ } from "../helpers.js";

const MAX_REGION_DIM = 32;

function serializeElement(el: TileElement): Record<string, unknown> {
  const base: Record<string, unknown> = {
    type: el.type,
    base_height: el.baseHeight,
    base_z: el.baseZ,
    clearance_height: el.clearanceHeight,
    clearance_z: el.clearanceZ,
    is_ghost: el.isGhost,
  };
  if (el.type === "surface") {
    base.slope = el.slope;
    base.water_height = el.waterHeight;
    base.has_ownership = el.hasOwnership;
    base.has_construction_rights = el.hasConstructionRights;
    base.land_for_sale = (el.ownership & 8) !== 0;
    base.construction_rights_for_sale = (el.ownership & 4) !== 0;
  } else if (el.type === "footpath") {
    base.is_queue = el.isQueue;
    base.edges = el.edges;
    base.slope_direction = el.slopeDirection;
    base.ride = el.ride;
    base.station = el.station;
    base.addition = el.addition;
    base.surface_object = el.surfaceObject;
    base.railings_object = el.railingsObject;
  } else if (el.type === "track") {
    base.ride = el.ride;
    base.ride_type = el.rideType;
    base.track_type = el.trackType;
    base.direction = el.direction;
    base.sequence = el.sequence;
    base.station = el.station;
  } else if (el.type === "entrance") {
    base.object = el.object;
    base.direction = el.direction;
    base.ride = el.ride;
    base.station = el.station;
    base.sequence = el.sequence;
  } else if (el.type === "small_scenery" || el.type === "large_scenery" || el.type === "wall") {
    base.object = el.object;
    base.direction = el.direction;
  }
  return base;
}

function summarizeTile(tx: number, ty: number, full: boolean): CompactTileInfo {
  const tile = map.getTile(tx, ty);
  let surfaceZ = 0;
  let slope = 0;
  let waterHeight = 0;
  let owned = false;
  let constructionRights = false;
  let landForSale = false;
  let rightsForSale = false;
  let hasPath = false;
  let hasQueue = false;
  let hasRide = false;
  const rideIds: number[] = [];
  let hasScenery = false;
  let hasEntrance = false;
  const elements: Array<Record<string, unknown>> | undefined = full ? [] : undefined;

  for (let i = 0; i < tile.numElements; i++) {
    const el = tile.getElement(i);
    if (full && elements) {
      elements.push(serializeElement(el));
    }
    if (el.isGhost) continue;
    if (el.type === "surface") {
      surfaceZ = el.baseZ;
      slope = el.slope;
      waterHeight = el.waterHeight;
      owned = el.hasOwnership;
      constructionRights = el.hasConstructionRights;
      landForSale = (el.ownership & 8) !== 0;
      rightsForSale = (el.ownership & 4) !== 0;
    } else if (el.type === "footpath") {
      hasPath = true;
      if (el.isQueue) hasQueue = true;
    } else if (el.type === "track") {
      hasRide = true;
      if (rideIds.indexOf(el.ride) === -1) rideIds.push(el.ride);
    } else if (el.type === "entrance") {
      hasEntrance = true;
      if (el.ride >= 0 && rideIds.indexOf(el.ride) === -1) rideIds.push(el.ride);
    } else if (el.type === "small_scenery" || el.type === "large_scenery" || el.type === "wall") {
      hasScenery = true;
    }
  }

  const info: CompactTileInfo = {
    tile_x: tx,
    tile_y: ty,
    surface_z: surfaceZ,
    slope,
    water_height: waterHeight,
    owned,
    construction_rights: constructionRights,
    land_for_sale: landForSale,
    construction_rights_for_sale: rightsForSale,
    has_path: hasPath,
    has_queue: hasQueue,
    has_ride: hasRide,
    ride_ids: rideIds,
    has_scenery: hasScenery,
    has_entrance: hasEntrance,
  };
  if (elements) {
    info.elements = elements;
  }
  return info;
}

function tileAsciiChar(t: CompactTileInfo): string {
  if (t.has_entrance) return "E";
  if (t.has_ride) return "R";
  if (t.has_queue) return "Q";
  if (t.has_path) return "P";
  if (t.water_height > t.surface_z) return "~";
  if (!t.owned) {
    if (t.land_for_sale) return "$";
    if (t.construction_rights_for_sale) return "C";
    return "#";
  }
  if (t.has_scenery) return "T";
  if (t.slope !== 0) return "^";
  return ".";
}

function findAdjacentPurchasableRect(
  forSaleGrid: Uint8Array,
  ownedGrid: Uint8Array,
  sizeX: number,
  sizeY: number,
  pricePerTile: number
): { x1: number; y1: number; x2: number; y2: number; tiles: number; estimated_cost: number } | null {
  // Find a for-sale tile directly bordering owned land and expand into a clean up-to-6x6 rectangle
  let seedX = -1;
  let seedY = -1;
  for (let ty = 1; ty < sizeY - 1 && seedX === -1; ty++) {
    for (let tx = 1; tx < sizeX - 1; tx++) {
      const idx = ty * sizeX + tx;
      if (!forSaleGrid[idx]) continue;
      if (
        ownedGrid[idx - 1] ||
        ownedGrid[idx + 1] ||
        ownedGrid[idx - sizeX] ||
        ownedGrid[idx + sizeX]
      ) {
        seedX = tx;
        seedY = ty;
        break;
      }
    }
  }
  if (seedX === -1) return null;

  let x1 = seedX;
  let x2 = seedX;
  let y1 = seedY;
  let y2 = seedY;

  const rectAllForSale = (ax1: number, ay1: number, ax2: number, ay2: number): boolean => {
    if (ax1 < 1 || ay1 < 1 || ax2 >= sizeX - 1 || ay2 >= sizeY - 1) return false;
    for (let y = ay1; y <= ay2; y++) {
      for (let x = ax1; x <= ax2; x++) {
        if (!forSaleGrid[y * sizeX + x]) return false;
      }
    }
    return true;
  };

  for (let step = 0; step < 5; step++) {
    let grew = false;
    if (x2 - x1 + 1 < 6 && rectAllForSale(x1, y1, x2 + 1, y2)) {
      x2++;
      grew = true;
    } else if (x2 - x1 + 1 < 6 && rectAllForSale(x1 - 1, y1, x2, y2)) {
      x1--;
      grew = true;
    }
    if (y2 - y1 + 1 < 6 && rectAllForSale(x1, y1, x2, y2 + 1)) {
      y2++;
      grew = true;
    } else if (y2 - y1 + 1 < 6 && rectAllForSale(x1, y1 - 1, x2, y2)) {
      y1--;
      grew = true;
    }
    if (!grew) break;
  }

  const tiles = (x2 - x1 + 1) * (y2 - y1 + 1);
  return { x1, y1, x2, y2, tiles, estimated_cost: tiles * pricePerTile };
}

export function createMapHandlers(state: BridgeState) {
  return {
    get_map_overview(): MapOverviewResult {
      state.requireReadable();
      const sizeX = map.size.x;
      const sizeY = map.size.y;
      let minX = sizeX;
      let minY = sizeY;
      let maxX = -1;
      let maxY = -1;
      let ownedCount = 0;

      let lfsMinX = sizeX;
      let lfsMinY = sizeY;
      let lfsMaxX = -1;
      let lfsMaxY = -1;
      let lfsCount = 0;

      let crMinX = sizeX;
      let crMinY = sizeY;
      let crMaxX = -1;
      let crMaxY = -1;
      let crCount = 0;

      const ownedGrid = new Uint8Array(sizeX * sizeY);
      const lfsGrid = new Uint8Array(sizeX * sizeY);
      const crGrid = new Uint8Array(sizeX * sizeY);
      const parkEntrances: Array<{ tile_x: number; tile_y: number; z: number; direction: number }> = [];

      for (let ty = 0; ty < sizeY; ty++) {
        for (let tx = 0; tx < sizeX; tx++) {
          const tile = map.getTile(tx, ty);
          const idx = ty * sizeX + tx;
          for (let i = 0; i < tile.numElements; i++) {
            const el = tile.getElement(i);
            if (el.type === "surface") {
              if (el.hasOwnership) {
                ownedCount++;
                ownedGrid[idx] = 1;
                if (tx < minX) minX = tx;
                if (ty < minY) minY = ty;
                if (tx > maxX) maxX = tx;
                if (ty > maxY) maxY = ty;
              } else {
                if ((el.ownership & 8) !== 0) {
                  lfsCount++;
                  lfsGrid[idx] = 1;
                  if (tx < lfsMinX) lfsMinX = tx;
                  if (ty < lfsMinY) lfsMinY = ty;
                  if (tx > lfsMaxX) lfsMaxX = tx;
                  if (ty > lfsMaxY) lfsMaxY = ty;
                }
                if ((el.ownership & 4) !== 0) {
                  crCount++;
                  crGrid[idx] = 1;
                  if (tx < crMinX) crMinX = tx;
                  if (ty < crMinY) crMinY = ty;
                  if (tx > crMaxX) crMaxX = tx;
                  if (ty > crMaxY) crMaxY = ty;
                }
              }
            } else if (el.type === "entrance" && el.object === 2 && el.sequence === 0) {
              // object === 2 is park entrance in OpenRCT2
              parkEntrances.push({
                tile_x: tx,
                tile_y: ty,
                z: el.baseZ,
                direction: el.direction,
              });
            }
          }
        }
      }

      const landPrice = park.landPrice ?? 0;
      const rightsPrice = park.constructionRightsPrice ?? 0;

      return {
        width: sizeX,
        height: sizeY,
        park_entrances: parkEntrances,
        owned_bounds:
          ownedCount > 0
            ? {
                min_x: minX,
                min_y: minY,
                max_x: maxX,
                max_y: maxY,
                owned_tile_count: ownedCount,
              }
            : null,
        land_price: landPrice,
        construction_rights_price: rightsPrice,
        land_for_sale:
          lfsCount > 0
            ? {
                min_x: lfsMinX,
                min_y: lfsMinY,
                max_x: lfsMaxX,
                max_y: lfsMaxY,
                tile_count: lfsCount,
                adjacent_sample_rect: findAdjacentPurchasableRect(lfsGrid, ownedGrid, sizeX, sizeY, landPrice),
              }
            : null,
        construction_rights_for_sale:
          crCount > 0
            ? {
                min_x: crMinX,
                min_y: crMinY,
                max_x: crMaxX,
                max_y: crMaxY,
                tile_count: crCount,
                adjacent_sample_rect: findAdjacentPurchasableRect(crGrid, ownedGrid, sizeX, sizeY, rightsPrice),
              }
            : null,
        num_rides: map.numRides,
        num_guests: map.getAllEntities("guest").length,
        num_staff: map.getAllEntities("staff").length,
        num_litter: map.getAllEntities("litter").length,
      };
    },

    get_map_region(params: Record<string, unknown>): MapRegionResult {
      state.requireReadable();
      const x = clamp(Math.trunc(requireNumber(params, "x")), 0, Math.max(0, map.size.x - 1));
      const y = clamp(Math.trunc(requireNumber(params, "y")), 0, Math.max(0, map.size.y - 1));
      const width = clamp(Math.trunc(requireNumber(params, "width")), 1, Math.min(MAX_REGION_DIM, map.size.x - x));
      const height = clamp(Math.trunc(requireNumber(params, "height")), 1, Math.min(MAX_REGION_DIM, map.size.y - y));
      const full = params.detail === "full";

      const tiles: CompactTileInfo[] = [];
      const asciiMap: string[] = [];

      for (let dy = 0; dy < height; dy++) {
        let row = "";
        for (let dx = 0; dx < width; dx++) {
          const info = summarizeTile(x + dx, y + dy, full);
          tiles.push(info);
          row += tileAsciiChar(info);
        }
        asciiMap.push(row);
      }

      return {
        x,
        y,
        width,
        height,
        ascii_legend:
          ".=flat_owned ^=sloped_owned T=scenery P=path Q=queue R=ride E=entrance ~=water $=land_for_sale C=rights_for_sale #=unowned",
        ascii_map: asciiMap,
        tiles,
      };
    },

    find_buildable_area(params: Record<string, unknown>): FindBuildableAreaResult {
      state.requireReadable();
      const width = clamp(Math.trunc(requireNumber(params, "width")), 1, 20);
      const height = clamp(Math.trunc(requireNumber(params, "height")), 1, 20);
      const flatOnly = params.flat_only !== false;
      const nearPath = params.near_path !== false;
      const limit = clamp(typeof params.limit === "number" ? Math.trunc(params.limit) : 10, 1, 50);
      const nearX = typeof params.near_tile_x === "number" ? Math.trunc(params.near_tile_x) : null;
      const nearY = typeof params.near_tile_y === "number" ? Math.trunc(params.near_tile_y) : null;
      const defaultBuffer = width >= 2 && height >= 2 ? 1 : 0;
      const buffer = clamp(
        typeof params.buffer === "number" ? Math.trunc(params.buffer) : defaultBuffer,
        0,
        4
      );

      const sizeX = map.size.x;
      const sizeY = map.size.y;

      // Pre-scan paths and tile buildability
      const pathTiles: Array<{ tile_x: number; tile_y: number; z: number }> = [];
      const tileZ = new Int16Array(sizeX * sizeY);
      const tileOk = new Uint8Array(sizeX * sizeY);
      const tileHasRide = new Uint8Array(sizeX * sizeY);

      for (let ty = 1; ty < sizeY - 1; ty++) {
        for (let tx = 1; tx < sizeX - 1; tx++) {
          const idx = ty * sizeX + tx;
          const tile = map.getTile(tx, ty);
          let owned = false;
          let slope = 0;
          let surfaceZ = 0;
          let water = 0;
          let obstructed = false;
          let hasRide = false;

          for (let i = 0; i < tile.numElements; i++) {
            const el = tile.getElement(i);
            if (el.isGhost) continue;
            if (el.type === "surface") {
              owned = el.hasOwnership;
              slope = el.slope;
              surfaceZ = el.baseZ;
              water = el.waterHeight;
            } else if (el.type === "footpath") {
              obstructed = true;
              if (!el.isQueue) {
                pathTiles.push({ tile_x: tx, tile_y: ty, z: el.baseZ });
              }
            } else if (el.type === "track" || el.type === "entrance" || el.type === "large_scenery") {
              obstructed = true;
              hasRide = true;
            }
          }

          tileZ[idx] = surfaceZ;
          if (hasRide) tileHasRide[idx] = 1;
          if (owned && !obstructed && water <= surfaceZ && (!flatOnly || slope === 0)) {
            tileOk[idx] = 1;
          }
        }
      }

      const scored: Array<{ score: number; candidate: BuildableCandidate }> = [];

      for (let ty = 1; ty <= sizeY - 1 - height; ty++) {
        for (let tx = 1; tx <= sizeX - 1 - width; tx++) {
          const refZ = tileZ[ty * sizeX + tx];
          let allOk = true;
          let allSameZ = true;

          for (let dy = 0; dy < height && allOk; dy++) {
            for (let dx = 0; dx < width; dx++) {
              const idx = (ty + dy) * sizeX + (tx + dx);
              if (tileOk[idx] === 0) {
                allOk = false;
                break;
              }
              if (tileZ[idx] !== refZ) {
                allSameZ = false;
                if (flatOnly) {
                  allOk = false;
                  break;
                }
              }
            }
          }

          if (!allOk) continue;

          // Count neighboring ride/entrance tiles within `buffer` so spacious clear spots rank first
          let rideBufferHits = 0;
          if (buffer > 0) {
            const bx0 = Math.max(1, tx - buffer);
            const bx1 = Math.min(sizeX - 2, tx + width - 1 + buffer);
            const by0 = Math.max(1, ty - buffer);
            const by1 = Math.min(sizeY - 2, ty + height - 1 + buffer);
            for (let by = by0; by <= by1; by++) {
              for (let bx = bx0; bx <= bx1; bx++) {
                if (bx >= tx && bx < tx + width && by >= ty && by < ty + height) continue;
                if (tileHasRide[by * sizeX + bx]) rideBufferHits++;
              }
            }
          }

          const cx = tx + width / 2;
          const cy = ty + height / 2;

          let nearestPathDist: number | null = null;
          let nearestPath: { tile_x: number; tile_y: number; z: number } | null = null;
          if (pathTiles.length > 0) {
            let bestDist = Infinity;
            for (let i = 0; i < pathTiles.length; i++) {
              const p = pathTiles[i];
              // Manhattan distance from rectangle edge to path tile
              const dx = p.tile_x < tx ? tx - p.tile_x : p.tile_x >= tx + width ? p.tile_x - (tx + width - 1) : 0;
              const dy = p.tile_y < ty ? ty - p.tile_y : p.tile_y >= ty + height ? p.tile_y - (ty + height - 1) : 0;
              const dist = dx + dy;
              if (dist < bestDist) {
                bestDist = dist;
                nearestPath = p;
                if (bestDist === 1) break;
              }
            }
            nearestPathDist = Number.isFinite(bestDist) ? bestDist : null;
          }

          let score = rideBufferHits * 80;
          if (nearPath && nearestPathDist !== null) {
            score += nearestPathDist * 10;
          }
          if (nearX !== null && nearY !== null) {
            score += Math.abs(cx - nearX) + Math.abs(cy - nearY);
          }

          scored.push({
            score,
            candidate: {
              tile_x: tx,
              tile_y: ty,
              width,
              height,
              surface_z: refZ,
              flat: allSameZ,
              nearest_path_distance: nearestPathDist,
              nearest_path_tile: nearestPath,
            },
          });
        }
      }

      scored.sort((a, b) => a.score - b.score);

      // Deduplicate heavily overlapping rectangles so we return diverse options
      const picked: BuildableCandidate[] = [];
      for (const item of scored) {
        if (picked.length >= limit) break;
        const c = item.candidate;
        const overlapsExisting = picked.some(
          (p) =>
            Math.abs(p.tile_x - c.tile_x) < Math.max(1, width - 1) &&
            Math.abs(p.tile_y - c.tile_y) < Math.max(1, height - 1)
        );
        if (!overlapsExisting) {
          picked.push(c);
        }
      }

      return { width, height, candidates: picked };
    },

    get_path_connections(params: Record<string, unknown>): PathConnectionsResult {
      state.requireReadable();
      const tileX = Math.trunc(requireNumber(params, "tile_x"));
      const tileY = Math.trunc(requireNumber(params, "tile_y"));
      const z = resolveSurfaceZ(tileX, tileY, typeof params.z === "number" ? params.z : undefined);
      const world = tileToWorld(tileX, tileY);
      const nav = map.getPathNavigator({ x: world.x, y: world.y, z });
      if (!nav) {
        // Fallback: check if there's any footpath element on the tile at a different Z
        const surface = getSurfaceElement(tileX, tileY);
        const fallbackZ = surface ? surface.baseZ : z;
        return { tile_x: tileX, tile_y: tileY, z: fallbackZ, found: false, connected_neighbors: [] };
      }
      const connected = nav.getConnectedPaths().map((conn) => {
        const destTile = worldToTile(conn.position.x, conn.position.y);
        return {
          direction: conn.direction,
          tile_x: destTile.tile_x,
          tile_y: destTile.tile_y,
          z: conn.position.z,
          is_queue: conn.isQueue,
          ride_id: conn.ride,
        };
      });
      return {
        tile_x: tileX,
        tile_y: tileY,
        z: nav.current.position.z,
        found: true,
        connected_neighbors: connected,
      };
    },
  };
}
