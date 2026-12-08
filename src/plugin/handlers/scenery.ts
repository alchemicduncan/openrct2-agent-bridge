import {
  DirectionDelta,
  FLAT_RIDE_SPECS,
  RideStatusCode,
  TrackElemType,
  tileToWorld,
  worldToTile,
} from "../../protocol/constants.js";
import { JsonRpcErrorCode } from "../../protocol/jsonrpc.js";
import { BridgeRpcError, type BridgeState } from "../config.js";
import {
  clamp,
  executeActionAsync,
  getSurfaceElement,
  queryActionAsync,
  requireNumber,
  resolveSurfaceZ,
} from "../helpers.js";
import { getDefaultEntranceStyle, resolvePathStyleAt } from "../path-connect.js";
import { executeHeightAwareFootpath } from "../path-router.js";
import { classifyAdditionKind, classifySceneryCategory } from "./catalog.js";

export function createSceneryHandlers(state: BridgeState) {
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

    async decorate_ride(params: Record<string, unknown>) {
      state.requireWritable();
      const style =
        params.style === "forest" || params.style === "plaza" || params.style === "themed" ? params.style : "garden";
      const sceneryGroupFilter =
        typeof params.scenery_group === "string" && params.scenery_group.trim().length > 0
          ? params.scenery_group.trim().toLowerCase()
          : null;
      const density = params.density === "light" || params.density === "lush" ? params.density : "medium";
      const addPathFurniture = params.add_path_furniture !== false;
      const noMoney = park.getFlag("noMoney");
      const rawRequestedBudget =
        typeof params.budget === "number"
          ? clamp(Math.trunc(params.budget), 500, 100_000)
          : noMoney
            ? 10_000
            : clamp(Math.floor(park.cash * 0.12), 500, 10_000);
      // Never drain park cash below a $300 (3000 tenths) operating reserve for wages & path hookups
      const budget = noMoney
        ? rawRequestedBudget
        : Math.max(0, Math.min(rawRequestedBudget, Math.max(0, park.cash - 3_000)));
      if (!noMoney && budget < 100) {
        return {
          ok: false,
          error_message: `Skipping decoration to protect cash reserve (current cash=${park.cash} tenths = $${(park.cash / 10).toFixed(2)}; reserve=$300.00). Earn revenue or take a loan first.`,
          total_placed: 0,
          total_cost: 0,
        };
      }

      // Compute bounding box either from ride_id or explicit rectangle
      let minX: number;
      let minY: number;
      let maxX: number;
      let maxY: number;
      let targetLabel = "area";

      if (typeof params.ride_id === "number") {
        const rideId = Math.trunc(params.ride_id);
        const ride = map.getRide(rideId);
        if (!ride) {
          throw new BridgeRpcError(JsonRpcErrorCode.InvalidParams, `Ride ${rideId} not found.`);
        }
        targetLabel = ride.name;
        let rx1 = map.size.x;
        let ry1 = map.size.y;
        let rx2 = 0;
        let ry2 = 0;
        let found = false;

        // Scan around stations first (fast), fallback to full map for large coasters
        for (let x = 1; x < map.size.x - 1; x++) {
          for (let y = 1; y < map.size.y - 1; y++) {
            const tile = map.getTile(x, y);
            for (let i = 0; i < tile.numElements; i++) {
              const el = tile.getElement(i);
              if (el.isGhost) continue;
              if ((el.type === "track" || el.type === "entrance") && el.ride === rideId) {
                if (x < rx1) rx1 = x;
                if (y < ry1) ry1 = y;
                if (x > rx2) rx2 = x;
                if (y > ry2) ry2 = y;
                found = true;
              }
            }
          }
        }
        if (!found) {
          const st = ride.stations[0]?.start;
          if (!st) {
            return { ok: false, error_message: `Could not locate tiles for ride #${rideId}.` };
          }
          const t = worldToTile(st.x, st.y);
          rx1 = t.tile_x - 2;
          ry1 = t.tile_y - 2;
          rx2 = t.tile_x + 2;
          ry2 = t.tile_y + 2;
        }
        minX = Math.max(1, rx1 - 2);
        minY = Math.max(1, ry1 - 2);
        maxX = Math.min(map.size.x - 2, rx2 + 2);
        maxY = Math.min(map.size.y - 2, ry2 + 2);
      } else {
        const x1 = Math.trunc(requireNumber(params, "x1"));
        const y1 = Math.trunc(requireNumber(params, "y1"));
        const x2 = Math.trunc(requireNumber(params, "x2"));
        const y2 = Math.trunc(requireNumber(params, "y2"));
        minX = clamp(Math.min(x1, x2), 1, map.size.x - 2);
        minY = clamp(Math.min(y1, y2), 1, map.size.y - 2);
        maxX = clamp(Math.max(x1, x2), 1, map.size.x - 2);
        maxY = clamp(Math.max(y1, y2), 1, map.size.y - 2);
        targetLabel = `(${minX},${minY})-(${maxX},${maxY})`;
      }

      // Cap box to 24x24 so one call stays fast and focused
      if (maxX - minX > 24) maxX = minX + 24;
      if (maxY - minY > 24) maxY = minY + 24;

      // Index scenery groups for theme matching
      const groupByItemId = new Map<string, string[]>();
      try {
        for (const grp of objectManager.getAllObjects("scenery_group")) {
          for (const id of grp.items) {
            const arr = groupByItemId.get(id);
            if (arr) arr.push(grp.name);
            else groupByItemId.set(id, [grp.name]);
          }
        }
      } catch {
        // ignore
      }

      // Auto-detect local terrain biome from owned tiles in the target box so desert/snow parks get authentic flora & rocks!
      let sandTiles = 0;
      let snowTiles = 0;
      let grassTiles = 0;
      for (let x = minX; x <= maxX; x += 2) {
        for (let y = minY; y <= maxY; y += 2) {
          const surf = getSurfaceElement(x, y);
          if (!surf || !surf.hasOwnership) continue;
          try {
            const sObj = objectManager.getObject("terrain_surface", surf.surfaceStyle);
            const sLabel = `${sObj?.name ?? ""} ${sObj?.identifier ?? ""}`.toLowerCase();
            if (sLabel.includes("sand")) sandTiles++;
            else if (sLabel.includes("ice") || sLabel.includes("snow")) snowTiles++;
            else grassTiles++;
          } catch {
            grassTiles++;
          }
        }
      }
      const detectedBiome: "desert" | "snow" | "temperate" =
        sandTiles > grassTiles && sandTiles >= snowTiles
          ? "desert"
          : snowTiles > grassTiles && snowTiles > sandTiles
            ? "snow"
            : "temperate";

      const trees: number[] = [];
      const desertTrees: number[] = [];
      const flowers: number[] = [];
      const shrubs: number[] = [];
      const rocks: number[] = [];
      const focal: number[] = [];
      const themedProps: number[] = [];

      const wantDesert =
        detectedBiome === "desert" ||
        (sceneryGroupFilter !== null &&
          (sceneryGroupFilter.includes("desert") ||
            sceneryGroupFilter.includes("west") ||
            sceneryGroupFilter.includes("egypt") ||
            sceneryGroupFilter.includes("mine") ||
            sceneryGroupFilter.includes("cactus")));
      const wantSnow =
        detectedBiome === "snow" ||
        (sceneryGroupFilter !== null &&
          (sceneryGroupFilter.includes("snow") ||
            sceneryGroupFilter.includes("ice") ||
            sceneryGroupFilter.includes("winter") ||
            sceneryGroupFilter.includes("arctic")));
      const wantTropical =
        detectedBiome === "desert" ||
        (sceneryGroupFilter !== null &&
          (sceneryGroupFilter.includes("jungle") ||
            sceneryGroupFilter.includes("pirate") ||
            sceneryGroupFilter.includes("tropic") ||
            sceneryGroupFilter.includes("safari")));
      const wantSpooky =
        sceneryGroupFilter !== null &&
        (sceneryGroupFilter.includes("spooky") ||
          sceneryGroupFilter.includes("horror") ||
          sceneryGroupFilter.includes("creepy"));

      for (const o of objectManager.getAllObjects("small_scenery")) {
        if (!park.research.isObjectResearched("small_scenery", o.index)) continue;
        const groups = groupByItemId.get(o.identifier) ?? [];
        const cat = classifySceneryCategory("small_scenery", o.name, o.identifier, groups);
        const matchesGroup =
          sceneryGroupFilter !== null && groups.some((g) => g.toLowerCase().includes(sceneryGroupFilter));
        const label = `${o.name} ${o.identifier}`.toLowerCase();

        // Guard against biome clashes (e.g. desert cacti or snow/dead trees mixed into temperate forest/garden,
        // or snowy/northern pine trees planted in a hot sand desert!)
        const isDesertFlora =
          label.includes("cactus") ||
          label.includes("agave") ||
          label.includes("yucca") ||
          label.includes("joshua") ||
          label.includes("aloe");
        const isSnowFlora = label.includes("snow") || label.includes("frost") || label.includes("ice");
        const isTropicalFlora = label.includes("palm") || label.includes("banana") || label.includes("bamboo");
        const isSpookyFlora =
          label.includes("dead") ||
          label.includes("skeleton") ||
          label.includes("skull") ||
          label.includes("gravestone");
        const isRock =
          label.includes("rock") ||
          label.includes("boulder") ||
          label.includes("canyon") ||
          label.includes("crag") ||
          label.includes("monolith");
        const isDesertThemeProp =
          label.includes("egypt") ||
          label.includes("pyramid") ||
          label.includes("sphinx") ||
          label.includes("obelisk") ||
          label.includes("pillar") ||
          label.includes("wagon") ||
          label.includes("barrel");

        if (matchesGroup && !(isDesertFlora && !wantDesert)) {
          themedProps.push(o.index);
        } else if (detectedBiome === "desert" && isDesertThemeProp) {
          themedProps.push(o.index);
        }
        if (isRock && !isSnowFlora) {
          rocks.push(o.index);
        }
        if (cat === "tree") {
          if (isDesertFlora && !wantDesert) continue;
          if (isSnowFlora && !wantSnow) continue;
          if (isTropicalFlora && !wantTropical) continue;
          if (isSpookyFlora && !wantSpooky) continue;
          if (isDesertFlora || isTropicalFlora) {
            desertTrees.push(o.index);
          }
          trees.push(o.index);
        } else if (cat === "flower") {
          flowers.push(o.index);
        } else if (cat === "shrub") {
          if (isDesertFlora && !wantDesert) continue;
          shrubs.push(o.index);
        } else if (cat === "fountain_statue") {
          focal.push(o.index);
        }
      }

      // Find footpath additions (benches, bins, lamps, queue TVs)
      let benchIdx: number | null = null;
      let binIdx: number | null = null;
      let lampIdx: number | null = null;
      let queueTvIdx: number | null = null;
      for (const a of objectManager.getAllObjects("footpath_addition")) {
        const kind = classifyAdditionKind(a.name, a.identifier);
        if (kind === "bench" && benchIdx === null) benchIdx = a.index;
        else if (kind === "bin" && binIdx === null) binIdx = a.index;
        else if (kind === "lamp" && lampIdx === null) lampIdx = a.index;
        else if (kind === "queue_tv" && queueTvIdx === null) queueTvIdx = a.index;
      }

      let totalCost = 0;
      let furniturePlaced = 0;
      let flowersShrubsPlaced = 0;
      let treesPlaced = 0;
      let propsPlaced = 0;

      // 1. Path furniture pass (clean alternating benches, litter bins, lamps on normal paths; TVs on queues)
      if (addPathFurniture) {
        for (let x = minX; x <= maxX && totalCost < budget; x++) {
          for (let y = minY; y <= maxY && totalCost < budget; y++) {
            const tile = map.getTile(x, y);
            for (let i = 0; i < tile.numElements; i++) {
              const el = tile.getElement(i);
              if (el.type !== "footpath" || el.isGhost || el.addition !== null) continue;
              if (el.isQueue) {
                if (queueTvIdx !== null && (x + y) % 3 === 0) {
                  const w = tileToWorld(x, y);
                  const res = await executeActionAsync("footpathadditionplace", {
                    x: w.x,
                    y: w.y,
                    z: el.baseZ,
                    object: queueTvIdx,
                  });
                  if (res.ok) {
                    furniturePlaced++;
                    totalCost += res.cost ?? 0;
                  }
                }
              } else {
                // Place furniture every 2 tiles in clean lamp / bin / bench rhythm
                if ((x + y) % 2 !== 0) continue;
                const slot = (((x * 3 + y) % 3) + 3) % 3;
                const addObj = slot === 0 ? lampIdx : slot === 1 ? binIdx : benchIdx;
                if (addObj !== null) {
                  const w = tileToWorld(x, y);
                  const res = await executeActionAsync("footpathadditionplace", {
                    x: w.x,
                    y: w.y,
                    z: el.baseZ,
                    object: addObj,
                  });
                  if (res.ok) {
                    furniturePlaced++;
                    totalCost += res.cost ?? 0;
                  }
                }
              }
            }
          }
        }
      }

      // Helper to classify each clear owned tile as foreground (next to path/entrance) vs background
      const foregroundTiles: Array<{ x: number; y: number; z: number }> = [];
      const backgroundTiles: Array<{ x: number; y: number; z: number }> = [];

      for (let x = minX; x <= maxX; x++) {
        for (let y = minY; y <= maxY; y++) {
          const surf = getSurfaceElement(x, y);
          if (!surf || !surf.hasOwnership || surf.waterHeight > surf.baseZ) continue;
          const tile = map.getTile(x, y);
          let hasObstacle = false;
          for (let i = 0; i < tile.numElements; i++) {
            const el = tile.getElement(i);
            if (el.type === "surface" || el.isGhost) continue;
            hasObstacle = true;
            break;
          }
          if (hasObstacle) continue;

          // Check whether adjacent to a path, queue, or ride entrance
          let nearPathOrEntrance = false;
          for (let d = 0; d < 4; d++) {
            const nx = x + DirectionDelta[d].dx;
            const ny = y + DirectionDelta[d].dy;
            if (nx < 0 || ny < 0 || nx >= map.size.x || ny >= map.size.y) continue;
            const nt = map.getTile(nx, ny);
            for (let i = 0; i < nt.numElements; i++) {
              const nel = nt.getElement(i);
              if (!nel.isGhost && (nel.type === "footpath" || nel.type === "entrance")) {
                nearPathOrEntrance = true;
                break;
              }
            }
            if (nearPathOrEntrance) break;
          }

          if (nearPathOrEntrance) foregroundTiles.push({ x, y, z: surf.baseZ });
          else backgroundTiles.push({ x, y, z: surf.baseZ });
        }
      }

      const maxFg = density === "light" ? 6 : density === "lush" ? 18 : 12;
      const maxBg = density === "light" ? 8 : density === "lush" ? 22 : 14;
      const biomeTrees = detectedBiome === "desert" && desertTrees.length > 0 ? desertTrees : trees;
      const fgPool =
        style === "themed" && themedProps.length > 0
          ? [...flowers, ...shrubs, ...themedProps]
          : detectedBiome === "desert" && (desertTrees.length > 0 || rocks.length > 0 || themedProps.length > 0)
            ? [...shrubs, ...rocks, ...themedProps, ...flowers]
            : style === "plaza"
              ? [...flowers, ...focal, ...shrubs]
              : [...flowers, ...shrubs];
      const bgPool =
        style === "themed" && themedProps.length > 0
          ? [...themedProps, ...biomeTrees, ...rocks]
          : detectedBiome === "desert" && (desertTrees.length > 0 || rocks.length > 0)
            ? [...desertTrees, ...rocks, ...themedProps, ...shrubs]
            : style === "forest"
              ? biomeTrees
              : [...biomeTrees, ...shrubs, ...rocks];

      // 2. Focal accent (place 1 fountain/statue near entrance/path if available)
      let focalPlaced = 0;
      const focalPool = style === "themed" && themedProps.length > 0 ? themedProps : focal;
      if (focalPool.length > 0 && foregroundTiles.length > 0 && totalCost < budget) {
        const pt = foregroundTiles[Math.floor(foregroundTiles.length / 2)];
        const w = tileToWorld(pt.x, pt.y);
        const obj = focalPool[0];
        const res = await executeActionAsync("smallsceneryplace", {
          x: w.x,
          y: w.y,
          z: pt.z,
          direction: 0,
          object: obj,
          quadrant: 0,
          primaryColour: 2,
          secondaryColour: 18,
          tertiaryColour: 0,
        });
        if (res.ok) {
          focalPlaced++;
          propsPlaced++;
          totalCost += res.cost ?? 0;
        }
      }

      // 3. Foreground framing (neat flowers & low shrubs along paths/queues)
      if (fgPool.length > 0) {
        const stride = Math.max(1, Math.floor(foregroundTiles.length / maxFg));
        let placed = 0;
        for (let i = 0; i < foregroundTiles.length && placed < maxFg && totalCost < budget; i += stride) {
          const pt = foregroundTiles[i];
          const obj = fgPool[(pt.x + pt.y + i) % fgPool.length];
          const w = tileToWorld(pt.x, pt.y);
          const res = await executeActionAsync("smallsceneryplace", {
            x: w.x,
            y: w.y,
            z: pt.z,
            direction: (pt.x + pt.y) & 3,
            object: obj,
            quadrant: (pt.x + pt.y) & 3,
            primaryColour: (pt.x + pt.y) % 28,
            secondaryColour: 18,
            tertiaryColour: 0,
          });
          if (res.ok) {
            placed++;
            flowersShrubsPlaced++;
            totalCost += res.cost ?? 0;
          }
        }
      }

      // 4. Background framing (varied trees & themed backdrop on outer tiles)
      if (bgPool.length > 0) {
        const stride = Math.max(1, Math.floor(backgroundTiles.length / maxBg));
        let placed = 0;
        for (let i = 0; i < backgroundTiles.length && placed < maxBg && totalCost < budget; i += stride) {
          const pt = backgroundTiles[i];
          // Slight natural checkerboard spacing so trees don't look like a solid wall
          if (density !== "lush" && (pt.x + pt.y) % 2 !== 0) continue;
          const obj = bgPool[(pt.x * 5 + pt.y * 3) % bgPool.length];
          const w = tileToWorld(pt.x, pt.y);
          const res = await executeActionAsync("smallsceneryplace", {
            x: w.x,
            y: w.y,
            z: pt.z,
            direction: (pt.x * 3 + pt.y) & 3,
            object: obj,
            quadrant: 0,
            primaryColour: 12,
            secondaryColour: 18,
            tertiaryColour: 0,
          });
          if (res.ok) {
            placed++;
            if (trees.includes(obj)) treesPlaced++;
            else propsPlaced++;
            totalCost += res.cost ?? 0;
          }
        }
      }

      const totalPlaced = furniturePlaced + flowersShrubsPlaced + treesPlaced + propsPlaced;
      state.recordActivity({
        method: "decorate_ride",
        summary: `Themed ${targetLabel} (${style}): ${totalPlaced} items (cost=${totalCost})`,
        ok: totalPlaced > 0,
        tile_x: Math.floor((minX + maxX) / 2),
        tile_y: Math.floor((minY + maxY) / 2),
      });

      return {
        ok: totalPlaced > 0,
        style,
        detected_biome: detectedBiome,
        scenery_group: sceneryGroupFilter,
        total_placed: totalPlaced,
        trees_placed: treesPlaced,
        flowers_shrubs_placed: flowersShrubsPlaced,
        props_placed: propsPlaced,
        focal_placed: focalPlaced,
        path_furniture_placed: furniturePlaced,
        total_cost: totalCost,
        bounds: { min_x: minX, min_y: minY, max_x: maxX, max_y: maxY },
      };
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

    /**
     * Build a complete enclosed architectural station depot around a roller coaster, water ride,
     * or transport ride station (multi-tier exterior walls + front/back track portal headers +
     * optional entrance/exit booth enclosure + flush roof canopy), automatically keeping track
     * entry/exit portals and guest doorways cleanly open (and installing animated doors on dark
     * rides when supported)! Houses ALL active stations if `station` is omitted.
     */
    async build_station_building(params: Record<string, unknown>) {
      state.requireWritable();
      const rideId = Math.trunc(requireNumber(params, "ride_id"));
      const explicitStation = typeof params.station === "number" ? clamp(Math.trunc(params.station), 0, 3) : null;
      const encloseBooths = params.enclose_booths !== false;
      const includePortalHeaders = params.portal_headers !== false;
      const useTrackDoors = params.use_track_doors !== false;
      const ride = map.getRide(rideId);
      if (!ride) {
        throw new BridgeRpcError(JsonRpcErrorCode.InvalidParams, `Ride ${rideId} not found.`);
      }

      const noMoney = park.getFlag("noMoney");
      const rawBudget =
        typeof params.budget === "number"
          ? clamp(Math.trunc(params.budget), 500, 100_000)
          : noMoney
            ? 25_000
            : clamp(Math.floor(park.cash * 0.15), 500, 15_000);
      const budget = noMoney ? rawBudget : Math.max(0, Math.min(rawBudget, Math.max(0, park.cash - 3_000)));
      if (!noMoney && budget < 200) {
        return {
          ok: false,
          error_message: `Skipping station building to protect $300 operating reserve (cash=$${(park.cash / 10).toFixed(2)}).`,
          walls_placed: 0,
          roofs_placed: 0,
        };
      }

      // Collect station track tiles grouped by station index (0..3) and ride entrance/exit booths
      interface StationTile {
        x: number;
        y: number;
        baseZ: number;
        clearanceZ: number;
        dir: number;
        station: number;
      }
      const stationGroups = new Map<number, StationTile[]>();
      const allBooths: Array<{ x: number; y: number; baseZ: number; station: number }> = [];
      for (let x = 1; x < map.size.x - 1; x++) {
        for (let y = 1; y < map.size.y - 1; y++) {
          const tile = map.getTile(x, y);
          for (let i = 0; i < tile.numElements; i++) {
            const el = tile.getElement(i);
            if (el.isGhost) continue;
            if (
              el.type === "track" &&
              el.ride === rideId &&
              (el.trackType === TrackElemType.BeginStation ||
                el.trackType === TrackElemType.MiddleStation ||
                el.trackType === TrackElemType.EndStation)
            ) {
              const stIdx = el.station ?? 0;
              if (explicitStation !== null && stIdx !== explicitStation) continue;
              const arr = stationGroups.get(stIdx) ?? [];
              arr.push({
                x,
                y,
                baseZ: el.baseZ,
                clearanceZ: el.clearanceZ,
                dir: el.direction & 3,
                station: stIdx,
              });
              stationGroups.set(stIdx, arr);
            } else if (el.type === "entrance" && el.ride === rideId) {
              allBooths.push({ x, y, baseZ: el.baseZ, station: el.station ?? 0 });
            }
          }
        }
      }

      if (stationGroups.size === 0) {
        return {
          ok: false,
          error_message: `No station track tiles found for ride '${ride.name}' (ride_id=${rideId}${explicitStation !== null ? `, station=${explicitStation}` : ""}). Use build_ride_building for flat rides or mid-course track buildings.`,
          walls_placed: 0,
          roofs_placed: 0,
        };
      }

      const allStationTiles = Array.from(stationGroups.values()).flat();
      const overallMinX = Math.min(...allStationTiles.map((t) => t.x));
      const overallMaxX = Math.max(...allStationTiles.map((t) => t.x));
      const overallMinY = Math.min(...allStationTiles.map((t) => t.y));
      const overallMaxY = Math.max(...allStationTiles.map((t) => t.y));

      const sceneryGroupFilter =
        typeof params.scenery_group === "string" && params.scenery_group.trim().length > 0
          ? params.scenery_group.trim().toLowerCase()
          : null;

      const palette = selectArchitecturePalette(
        overallMinX,
        overallMinY,
        overallMaxX,
        overallMaxY,
        sceneryGroupFilter,
        typeof params.wall_object === "number" ? Math.trunc(params.wall_object) : null,
        typeof params.roof_object === "number" ? Math.trunc(params.roof_object) : null,
        "building"
      );

      if (palette.wallIndex === null) {
        return {
          ok: false,
          error_message: "No researched wall scenery objects available in this scenario.",
          walls_placed: 0,
          roofs_placed: 0,
        };
      }

      const primaryColour =
        typeof params.primary_colour === "number" ? Math.trunc(params.primary_colour) : palette.primaryColour;
      const secondaryColour =
        typeof params.secondary_colour === "number" ? Math.trunc(params.secondary_colour) : palette.secondaryColour;
      const requestedTiers = typeof params.height_tiers === "number" ? clamp(Math.trunc(params.height_tiers), 1, 4) : 2;

      let totalCost = 0;
      let wallsPlaced = 0;
      let roofsPlaced = 0;
      let trackPortals = 0;
      let pathDoorways = 0;
      let trackDoorsPlaced = 0;
      let highestRoofZ = 0;
      let stationsHoused = 0;

      for (const [stIdx, tiles] of Array.from(stationGroups.entries()).sort((a, b) => a[0] - b[0])) {
        if (totalCost >= budget) break;
        const footprint = new Set<string>(tiles.map((t) => `${t.x},${t.y}`));
        const stBaseZ = Math.min(...tiles.map((t) => t.baseZ));

        // Expand footprint cleanly to enclose entrance/exit booths + rectangular depot lobby tiles
        if (encloseBooths) {
          const matchingBooths = allBooths.filter((b) => {
            if (b.station !== stIdx && stationGroups.size > 1) return false;
            if (Math.abs(b.baseZ - stBaseZ) > 16) return false;
            return tiles.some((st) => Math.abs(st.x - b.x) + Math.abs(st.y - b.y) === 1);
          });
          if (matchingBooths.length > 0) {
            for (const b of matchingBooths) {
              const bs = getSurfaceElement(b.x, b.y);
              if (bs && bs.hasOwnership) {
                footprint.add(`${b.x},${b.y}`);
              }
            }
            // Fill the rectangular depot lobby between the station and its booths if owned & clear of other rides
            let bMinX = Infinity;
            let bMaxX = -Infinity;
            let bMinY = Infinity;
            let bMaxY = -Infinity;
            for (const key of footprint) {
              const [fx, fy] = key.split(",").map(Number);
              if (fx < bMinX) bMinX = fx;
              if (fx > bMaxX) bMaxX = fx;
              if (fy < bMinY) bMinY = fy;
              if (fy > bMaxY) bMaxY = fy;
            }
            if (bMaxX - bMinX <= 7 && bMaxY - bMinY <= 7) {
              for (let x = bMinX; x <= bMaxX; x++) {
                for (let y = bMinY; y <= bMaxY; y++) {
                  const key = `${x},${y}`;
                  if (footprint.has(key)) continue;
                  const surf = getSurfaceElement(x, y);
                  if (!surf || !surf.hasOwnership || surf.waterHeight > surf.baseZ) continue;
                  if (tileHasOtherRide(x, y, rideId)) continue;
                  footprint.add(key);
                }
              }
            }
          }
        }

        const shell = await buildEnclosedShell({
          footprint,
          rideId,
          palette,
          primaryColour,
          secondaryColour,
          requestedTiers,
          budget: Math.max(0, budget - totalCost),
          includePortalHeaders,
          useTrackDoors,
          roofDir: tiles[0].dir,
          floorOverrideZ: stBaseZ,
        });
        wallsPlaced += shell.wallsPlaced;
        roofsPlaced += shell.roofsPlaced;
        trackPortals += shell.trackPortals;
        pathDoorways += shell.pathDoorways;
        trackDoorsPlaced += shell.trackDoorsPlaced;
        totalCost += shell.totalCost;
        if (shell.roofZ > highestRoofZ) highestRoofZ = shell.roofZ;
        if (shell.wallsPlaced > 0 || shell.roofsPlaced > 0) stationsHoused++;
      }

      const ok = wallsPlaced > 0 || roofsPlaced > 0;
      state.recordActivity({
        method: "build_station_building",
        summary: `Station depot on ${ride.name}: ${stationsHoused} station(s), ${wallsPlaced} walls, ${roofsPlaced} roofs, ${trackPortals} portals (${palette.detectedBiome}, cost=${totalCost})`,
        ok,
        tile_x: Math.floor((overallMinX + overallMaxX) / 2),
        tile_y: Math.floor((overallMinY + overallMaxY) / 2),
        z: allStationTiles[0].baseZ,
      });

      return {
        ok,
        ride_id: rideId,
        ride_name: ride.name,
        stations_housed: stationsHoused,
        booths_enclosed: encloseBooths,
        detected_biome: palette.detectedBiome,
        wall_object: palette.wallIndex,
        wall_name: palette.wallName,
        roof_object: palette.roofIndex,
        roof_name: palette.roofName,
        walls_placed: wallsPlaced,
        roofs_placed: roofsPlaced,
        track_portals_created: trackPortals,
        track_doors_placed: trackDoorsPlaced,
        path_doorways_created: pathDoorways,
        roof_z: highestRoofZ,
        total_cost: totalCost,
      };
    },

    /**
     * Build a complete enclosed themed building that a ride GOES THROUGH or OPERATES INSIDE:
     * - `mode="track_passthrough"` (default for tracked rides): wraps a contiguous track section
     *   in a multi-tier walled & roofed show building / barn / castle / temple / tunnel house,
     *   auto-detecting every track entry/exit portal (leaving open mouths + solid header walls
     *   above, foundation walls below elevated tracks, and animated doors on dark rides!).
     * - `mode="station_hall"`: builds a grand continuous hall enclosing the station, booths, AND
     *   the first 2–4 launch/departure track tiles so the ride starts inside and bursts out!
     * - `mode="flat_ride"` (default for flat rides): encloses an entire flat ride (Carousel,
     *   Twister, Dodgems, Haunted House, Motion Simulator, etc.) + booths inside an indoor hall!
     * Omit `x1,y1,x2,y2` to auto-select the best non-overlapping section of the ride.
     */
    async build_ride_building(params: Record<string, unknown>) {
      state.requireWritable();
      const rideId = Math.trunc(requireNumber(params, "ride_id"));
      const ride = map.getRide(rideId);
      if (!ride) {
        throw new BridgeRpcError(JsonRpcErrorCode.InvalidParams, `Ride ${rideId} not found.`);
      }

      const noMoney = park.getFlag("noMoney");
      const rawBudget =
        typeof params.budget === "number"
          ? clamp(Math.trunc(params.budget), 500, 120_000)
          : noMoney
            ? 35_000
            : clamp(Math.floor(park.cash * 0.18), 800, 20_000);
      const budget = noMoney ? rawBudget : Math.max(0, Math.min(rawBudget, Math.max(0, park.cash - 3_000)));
      if (!noMoney && budget < 300) {
        return {
          ok: false,
          error_message: `Skipping ride building to protect $300 operating reserve (cash=$${(park.cash / 10).toFixed(2)}).`,
          walls_placed: 0,
          roofs_placed: 0,
        };
      }

      // Scan all track tiles and entrance/exit booths belonging to this ride
      interface RideTrackTile {
        x: number;
        y: number;
        baseZ: number;
        clearanceZ: number;
        dir: number;
        isStation: boolean;
        station: number;
        trackType: number;
      }
      const trackTiles: RideTrackTile[] = [];
      const boothTiles: Array<{ x: number; y: number; baseZ: number; station: number }> = [];
      const trackTileMap = new Map<string, RideTrackTile[]>();

      for (let x = 1; x < map.size.x - 1; x++) {
        for (let y = 1; y < map.size.y - 1; y++) {
          const tile = map.getTile(x, y);
          for (let i = 0; i < tile.numElements; i++) {
            const el = tile.getElement(i);
            if (el.isGhost) continue;
            if (el.type === "track" && el.ride === rideId) {
              const isStation =
                el.trackType === TrackElemType.BeginStation ||
                el.trackType === TrackElemType.MiddleStation ||
                el.trackType === TrackElemType.EndStation;
              const rec: RideTrackTile = {
                x,
                y,
                baseZ: el.baseZ,
                clearanceZ: el.clearanceZ,
                dir: el.direction & 3,
                isStation,
                station: el.station ?? 0,
                trackType: el.trackType,
              };
              trackTiles.push(rec);
              const key = `${x},${y}`;
              const arr = trackTileMap.get(key) ?? [];
              arr.push(rec);
              trackTileMap.set(key, arr);
            } else if (el.type === "entrance" && el.ride === rideId) {
              boothTiles.push({ x, y, baseZ: el.baseZ, station: el.station ?? 0 });
            }
          }
        }
      }

      if (trackTiles.length === 0) {
        return {
          ok: false,
          error_message: `No track or ride tiles found for ride '${ride.name}' (ride_id=${rideId}).`,
          walls_placed: 0,
          roofs_placed: 0,
        };
      }

      const hasStations = trackTiles.some((t) => t.isStation);
      const nonStationTiles = trackTiles.filter((t) => !t.isStation);
      const rawMode = typeof params.mode === "string" ? params.mode.trim().toLowerCase() : "auto";
      const resolvedMode: "track_passthrough" | "station_hall" | "flat_ride" =
        rawMode === "flat_ride" || (!hasStations && rawMode === "auto")
          ? "flat_ride"
          : rawMode === "station_hall" || (rawMode === "auto" && nonStationTiles.length < 3)
            ? "station_hall"
            : "track_passthrough";

      const hasExplicitBox =
        typeof params.x1 === "number" &&
        typeof params.y1 === "number" &&
        typeof params.x2 === "number" &&
        typeof params.y2 === "number";

      const footprint = new Set<string>();
      let minX = 0;
      let minY = 0;
      let maxX = 0;
      let maxY = 0;
      let roofDir = trackTiles[0].dir;
      let floorOverrideZ: number | undefined;

      if (hasExplicitBox) {
        const x1 = Math.trunc(params.x1 as number);
        const y1 = Math.trunc(params.y1 as number);
        const x2 = Math.trunc(params.x2 as number);
        const y2 = Math.trunc(params.y2 as number);
        minX = clamp(Math.min(x1, x2), 1, map.size.x - 2);
        minY = clamp(Math.min(y1, y2), 1, map.size.y - 2);
        maxX = clamp(Math.min(Math.max(x1, x2), minX + 7), minX, map.size.x - 2);
        maxY = clamp(Math.min(Math.max(y1, y2), minY + 7), minY, map.size.y - 2);
        for (let x = minX; x <= maxX; x++) {
          for (let y = minY; y <= maxY; y++) {
            const s = getSurfaceElement(x, y);
            if (s && s.hasOwnership) footprint.add(`${x},${y}`);
          }
        }
      } else if (resolvedMode === "flat_ride") {
        // Enclose entire flat ride + its entrance/exit booths
        const allCoords = [...trackTiles, ...boothTiles];
        minX = clamp(Math.min(...allCoords.map((t) => t.x)), 1, map.size.x - 2);
        maxX = clamp(Math.max(...allCoords.map((t) => t.x)), 1, map.size.x - 2);
        minY = clamp(Math.min(...allCoords.map((t) => t.y)), 1, map.size.y - 2);
        maxY = clamp(Math.max(...allCoords.map((t) => t.y)), 1, map.size.y - 2);
        if (maxX - minX > 7) maxX = minX + 7;
        if (maxY - minY > 7) maxY = minY + 7;
        for (let x = minX; x <= maxX; x++) {
          for (let y = minY; y <= maxY; y++) {
            const s = getSurfaceElement(x, y);
            if (s && s.hasOwnership && !tileHasOtherRide(x, y, rideId)) {
              footprint.add(`${x},${y}`);
            }
          }
        }
        floorOverrideZ = Math.min(...trackTiles.map((t) => t.baseZ));
      } else if (resolvedMode === "station_hall") {
        // Enclose station 0 (or requested station) + booths + first 2-4 departure track tiles!
        const targetStation = typeof params.station === "number" ? clamp(Math.trunc(params.station), 0, 3) : 0;
        const stTiles = trackTiles.filter((t) => t.isStation && t.station === targetStation);
        const seedTiles = stTiles.length > 0 ? stTiles : trackTiles.filter((t) => t.isStation);
        const stBaseZ = Math.min(...seedTiles.map((t) => t.baseZ));
        roofDir = seedTiles[0]?.dir ?? 0;

        const included: Array<{ x: number; y: number }> = seedTiles.map((t) => ({ x: t.x, y: t.y }));
        // Include adjacent booths
        for (const b of boothTiles) {
          if (seedTiles.some((st) => Math.abs(st.x - b.x) + Math.abs(st.y - b.y) === 1)) {
            included.push({ x: b.x, y: b.y });
          }
        }
        // Walk forward up to 3 departure track tiles from EndStation (and 1 arrival tile behind BeginStation)
        const endTile =
          seedTiles.find((t) => t.trackType === TrackElemType.EndStation) ?? seedTiles[seedTiles.length - 1];
        if (endTile) {
          let cx = endTile.x;
          let cy = endTile.y;
          let curDir = endTile.dir;
          for (let step = 0; step < 3; step++) {
            const nx = cx + DirectionDelta[curDir].dx;
            const ny = cy + DirectionDelta[curDir].dy;
            const nextArr = trackTileMap.get(`${nx},${ny}`);
            const nextTrack = nextArr?.find((t) => !t.isStation && Math.abs(t.baseZ - stBaseZ) <= 32);
            if (!nextTrack) break;
            included.push({ x: nx, y: ny });
            cx = nx;
            cy = ny;
            curDir = nextTrack.dir;
          }
        }
        minX = clamp(Math.min(...included.map((t) => t.x)), 1, map.size.x - 2);
        maxX = clamp(Math.max(...included.map((t) => t.x)), 1, map.size.x - 2);
        minY = clamp(Math.min(...included.map((t) => t.y)), 1, map.size.y - 2);
        maxY = clamp(Math.max(...included.map((t) => t.y)), 1, map.size.y - 2);
        if (maxX - minX > 7) maxX = minX + 7;
        if (maxY - minY > 7) maxY = minY + 7;
        for (let x = minX; x <= maxX; x++) {
          for (let y = minY; y <= maxY; y++) {
            const s = getSurfaceElement(x, y);
            if (s && s.hasOwnership && !tileHasOtherRide(x, y, rideId)) {
              footprint.add(`${x},${y}`);
            }
          }
        }
        floorOverrideZ = stBaseZ;
      } else {
        // Auto-select the best non-overlapping mid-course track pass-through section!
        const boxW = typeof params.width === "number" ? clamp(Math.trunc(params.width), 2, 7) : 4;
        const boxH = typeof params.height === "number" ? clamp(Math.trunc(params.height), 2, 7) : 4;
        const bestBox = findBestTrackPassthroughBox(rideId, nonStationTiles, trackTileMap, boxW, boxH);
        if (!bestBox) {
          return {
            ok: false,
            error_message: `Could not find a suitable owned pass-through track section on '${ride.name}' (ride_id=${rideId}). Pass explicit x1,y1,x2,y2 or use mode="station_hall".`,
            walls_placed: 0,
            roofs_placed: 0,
          };
        }
        minX = bestBox.minX;
        minY = bestBox.minY;
        maxX = bestBox.maxX;
        maxY = bestBox.maxY;
        roofDir = bestBox.dir;
        for (let x = minX; x <= maxX; x++) {
          for (let y = minY; y <= maxY; y++) {
            const s = getSurfaceElement(x, y);
            if (s && s.hasOwnership) footprint.add(`${x},${y}`);
          }
        }
      }

      if (footprint.size === 0) {
        return {
          ok: false,
          error_message: `Selected building footprint (${minX},${minY})-(${maxX},${maxY}) has no owned tiles.`,
          walls_placed: 0,
          roofs_placed: 0,
        };
      }

      const sceneryGroupFilter =
        typeof params.scenery_group === "string" && params.scenery_group.trim().length > 0
          ? params.scenery_group.trim().toLowerCase()
          : null;
      const palette = selectArchitecturePalette(
        minX,
        minY,
        maxX,
        maxY,
        sceneryGroupFilter,
        typeof params.wall_object === "number" ? Math.trunc(params.wall_object) : null,
        typeof params.roof_object === "number" ? Math.trunc(params.roof_object) : null,
        "building"
      );

      if (palette.wallIndex === null) {
        return {
          ok: false,
          error_message: "No researched wall scenery objects available in this scenario.",
          walls_placed: 0,
          roofs_placed: 0,
        };
      }

      const primaryColour =
        typeof params.primary_colour === "number" ? Math.trunc(params.primary_colour) : palette.primaryColour;
      const secondaryColour =
        typeof params.secondary_colour === "number" ? Math.trunc(params.secondary_colour) : palette.secondaryColour;
      const requestedTiers = typeof params.height_tiers === "number" ? clamp(Math.trunc(params.height_tiers), 1, 5) : 2;
      const useTrackDoors = params.use_track_doors !== false;

      const shell = await buildEnclosedShell({
        footprint,
        rideId,
        palette,
        primaryColour,
        secondaryColour,
        requestedTiers,
        budget,
        includePortalHeaders: true,
        useTrackDoors,
        roofDir,
        floorOverrideZ,
      });

      const ok = shell.wallsPlaced > 0 || shell.roofsPlaced > 0;
      state.recordActivity({
        method: "build_ride_building",
        summary: `Ride building (${resolvedMode}) on ${ride.name} (${minX},${minY})-(${maxX},${maxY}): ${shell.wallsPlaced} walls, ${shell.roofsPlaced} roofs, ${shell.trackPortals} portals (${palette.detectedBiome}, cost=${shell.totalCost})`,
        ok,
        tile_x: Math.floor((minX + maxX) / 2),
        tile_y: Math.floor((minY + maxY) / 2),
        z: shell.roofZ,
      });

      return {
        ok,
        ride_id: rideId,
        ride_name: ride.name,
        building_mode: resolvedMode,
        bounds: { min_x: minX, min_y: minY, max_x: maxX, max_y: maxY },
        detected_biome: palette.detectedBiome,
        wall_object: palette.wallIndex,
        wall_name: palette.wallName,
        roof_object: palette.roofIndex,
        roof_name: palette.roofName,
        door_name: palette.doorName,
        walls_placed: shell.wallsPlaced,
        roofs_placed: shell.roofsPlaced,
        track_portals_created: shell.trackPortals,
        track_doors_placed: shell.trackDoorsPlaced,
        path_doorways_created: shell.pathDoorways,
        roof_z: shell.roofZ,
        total_cost: shell.totalCost,
      };
    },

    /**
     * Build a complete custom themed park structure in 1 call:
     * - `landmark_building`: standalone multi-tier themed building (temple, tower, lodge, keep) on clear tiles
     * - `pavilion`: walled + roofed food-court or stall pavilion (keeps footpath & stall sides open!)
     * - `gateway`: zone entrance archway with custom overhead banner + twin walled/roofed gatehouse pillars
     * - `courtyard_enclosure`: perimeter walls/fences/hedges framing a plaza, garden, or biome transition border
     */
    async build_themed_structure(params: Record<string, unknown>) {
      state.requireWritable();
      const rawKind = typeof params.kind === "string" ? params.kind.trim().toLowerCase() : "landmark_building";
      const kind =
        rawKind === "pavilion" || rawKind === "gateway" || rawKind === "courtyard_enclosure"
          ? rawKind
          : "landmark_building";

      const noMoney = park.getFlag("noMoney");
      const rawBudget =
        typeof params.budget === "number"
          ? clamp(Math.trunc(params.budget), 500, 100_000)
          : noMoney
            ? 25_000
            : clamp(Math.floor(park.cash * 0.15), 500, 15_000);
      const budget = noMoney ? rawBudget : Math.max(0, Math.min(rawBudget, Math.max(0, park.cash - 3_000)));
      if (!noMoney && budget < 200) {
        return {
          ok: false,
          error_message: `Skipping structure to protect $300 operating reserve (cash=$${(park.cash / 10).toFixed(2)}).`,
          walls_placed: 0,
          roofs_placed: 0,
        };
      }

      const sceneryGroupFilter =
        typeof params.scenery_group === "string" && params.scenery_group.trim().length > 0
          ? params.scenery_group.trim().toLowerCase()
          : null;
      const explicitWall = typeof params.wall_object === "number" ? Math.trunc(params.wall_object) : null;
      const explicitRoof = typeof params.roof_object === "number" ? Math.trunc(params.roof_object) : null;

      let totalCost = 0;
      let wallsPlaced = 0;
      let roofsPlaced = 0;
      let bannersPlaced = 0;
      let propsPlaced = 0;

      // --- GATEWAY: Overhead footpath banner + twin gatehouse pillars on both flanks ---
      if (kind === "gateway") {
        const tileX = Math.trunc(requireNumber(params, "tile_x"));
        const tileY = Math.trunc(requireNumber(params, "tile_y"));
        const tile = map.getTile(tileX, tileY);
        let fpEl: FootpathElement | null = null;
        for (let i = 0; i < tile.numElements; i++) {
          const el = tile.getElement(i);
          if (el.type === "footpath" && !el.isGhost && !el.isQueue) {
            fpEl = el;
            break;
          }
        }
        const baseZ = fpEl
          ? fpEl.baseZ
          : resolveSurfaceZ(tileX, tileY, typeof params.z === "number" ? params.z : undefined);
        // Pick banner direction along the footpath's axis if not specified
        let dir = typeof params.direction === "number" ? Math.trunc(params.direction) & 3 : 0;
        if (typeof params.direction !== "number" && fpEl) {
          if ((fpEl.edges & ((1 << 0) | (1 << 2))) !== 0) dir = 0;
          else if ((fpEl.edges & ((1 << 1) | (1 << 3))) !== 0) dir = 1;
        }

        const palette = selectArchitecturePalette(
          Math.max(1, tileX - 2),
          Math.max(1, tileY - 2),
          Math.min(map.size.x - 2, tileX + 2),
          Math.min(map.size.y - 2, tileY + 2),
          sceneryGroupFilter,
          explicitWall,
          explicitRoof,
          "building"
        );
        const primaryColour =
          typeof params.primary_colour === "number" ? Math.trunc(params.primary_colour) : palette.primaryColour;
        const secondaryColour =
          typeof params.secondary_colour === "number" ? Math.trunc(params.secondary_colour) : palette.secondaryColour;

        // Place overhead footpath banner if tile has a footpath
        if (fpEl) {
          const banners = objectManager.getAllObjects("banner");
          if (banners.length > 0) {
            const w = tileToWorld(tileX, tileY);
            const bRes = await executeActionAsync("bannerplace", {
              x: w.x,
              y: w.y,
              z: baseZ,
              direction: dir,
              object: banners[0].index,
              primaryColour,
            });
            if (bRes.ok) {
              bannersPlaced++;
              totalCost += bRes.cost ?? 0;
              const bannerId =
                typeof bRes.result?.bannerIndex === "number" ? (bRes.result.bannerIndex as number) : undefined;
              const text = typeof params.text === "string" ? params.text.trim() : "";
              if (bannerId !== undefined && text.length > 0) {
                await executeActionAsync("bannersetname", { id: bannerId, name: text });
              }
            }
          }
        }

        // Build twin 1x1 walled + roofed gatehouse towers on both sides perpendicular to path axis
        const flankDirs = [(dir + 1) & 3, (dir + 3) & 3];
        const tiers = typeof params.height_tiers === "number" ? clamp(Math.trunc(params.height_tiers), 1, 3) : 2;
        if (palette.wallIndex !== null) {
          for (const fd of flankDirs) {
            const fx = tileX + DirectionDelta[fd].dx;
            const fy = tileY + DirectionDelta[fd].dy;
            const fSurf = getSurfaceElement(fx, fy);
            if (!fSurf || !fSurf.hasOwnership || fSurf.waterHeight > fSurf.baseZ) continue;
            if (!isTileClearForBuilding(fx, fy)) continue;
            const fz = fSurf.baseZ;
            let topZ = fz;
            let towerWallsPlaced = 0;
            for (let edge = 0; edge < 4 && totalCost < budget; edge++) {
              let curZ = fz;
              let stepZ = 16;
              for (let t = 0; t < tiers && totalCost < budget; t++) {
                const w = tileToWorld(fx, fy);
                const wRes = await executeActionAsync("wallplace", {
                  x: w.x,
                  y: w.y,
                  z: curZ,
                  object: palette.wallIndex,
                  edge,
                  primaryColour,
                  secondaryColour,
                  tertiaryColour: 0,
                });
                if (wRes.ok) {
                  wallsPlaced++;
                  towerWallsPlaced++;
                  totalCost += wRes.cost ?? 0;
                  const cz = findPlacedWallClearanceZ(fx, fy, curZ, edge);
                  if (cz > curZ) {
                    stepZ = cz - curZ;
                    curZ = cz;
                  } else {
                    curZ += stepZ;
                  }
                  if (curZ > topZ) topZ = curZ;
                } else {
                  curZ += stepZ;
                }
              }
            }
            // Only cap tower with a roof if all 4 supporting walls actually built up to topZ (never float roofs!)
            if (palette.roofIndex !== null && towerWallsPlaced >= 4 && topZ > fz && totalCost < budget) {
              const w = tileToWorld(fx, fy);
              const rRes = await executeActionAsync("smallsceneryplace", {
                x: w.x,
                y: w.y,
                z: topZ,
                direction: dir,
                object: palette.roofIndex,
                quadrant: 0,
                primaryColour,
                secondaryColour,
                tertiaryColour: 0,
              });
              if (rRes.ok) {
                roofsPlaced++;
                totalCost += rRes.cost ?? 0;
              }
            }
          }
        }

        const ok = bannersPlaced > 0 || wallsPlaced > 0 || roofsPlaced > 0;
        state.recordActivity({
          method: "build_themed_structure",
          summary: `Gateway at (${tileX},${tileY}): ${bannersPlaced} banner, ${wallsPlaced} walls, ${roofsPlaced} roofs`,
          ok,
          tile_x: tileX,
          tile_y: tileY,
          z: baseZ,
        });
        return {
          ok,
          kind,
          detected_biome: palette.detectedBiome,
          wall_name: palette.wallName,
          roof_name: palette.roofName,
          banners_placed: bannersPlaced,
          walls_placed: wallsPlaced,
          roofs_placed: roofsPlaced,
          total_cost: totalCost,
        };
      }

      // --- RECTANGULAR STRUCTURES: landmark_building, pavilion, courtyard_enclosure ---
      const x1 = Math.trunc(requireNumber(params, "x1"));
      const y1 = Math.trunc(requireNumber(params, "y1"));
      const x2 = Math.trunc(requireNumber(params, "x2"));
      const y2 = Math.trunc(requireNumber(params, "y2"));
      const minX = clamp(Math.min(x1, x2), 1, map.size.x - 2);
      const minY = clamp(Math.min(y1, y2), 1, map.size.y - 2);
      const maxSpan = kind === "courtyard_enclosure" ? 16 : 6;
      const maxX = clamp(Math.min(Math.max(x1, x2), minX + maxSpan - 1), minX, map.size.x - 2);
      const maxY = clamp(Math.min(Math.max(y1, y2), minY + maxSpan - 1), minY, map.size.y - 2);

      const palette = selectArchitecturePalette(
        minX,
        minY,
        maxX,
        maxY,
        sceneryGroupFilter,
        explicitWall,
        explicitRoof,
        kind === "courtyard_enclosure" ? "enclosure" : "building"
      );
      if (palette.wallIndex === null) {
        return {
          ok: false,
          error_message: "No researched wall/fence scenery objects available in this scenario.",
          walls_placed: 0,
          roofs_placed: 0,
        };
      }

      const primaryColour =
        typeof params.primary_colour === "number" ? Math.trunc(params.primary_colour) : palette.primaryColour;
      const secondaryColour =
        typeof params.secondary_colour === "number" ? Math.trunc(params.secondary_colour) : palette.secondaryColour;
      const tiers =
        typeof params.height_tiers === "number"
          ? clamp(Math.trunc(params.height_tiers), 1, 4)
          : kind === "courtyard_enclosure"
            ? 1
            : 2;

      // Collect valid owned tiles inside rectangle and compute grounded roofline
      const rectTiles: Array<{ x: number; y: number; groundZ: number; outerEdges: number[] }> = [];
      let minGroundZ = Infinity;
      let maxObsClearZ = 0;

      // Choose a single front doorway tile on landmark_building facing nearest footpath
      let doorwayEdgeKey: string | null = null;
      if (kind === "landmark_building") {
        const midX = Math.floor((minX + maxX) / 2);
        const midY = Math.floor((minY + maxY) / 2);
        const candidateDoorways = [
          { x: midX, y: maxY, edge: 1 },
          { x: midX, y: minY, edge: 3 },
          { x: maxX, y: midY, edge: 2 },
          { x: minX, y: midY, edge: 0 },
        ];
        for (const cd of candidateDoorways) {
          const nx = cd.x + DirectionDelta[cd.edge].dx;
          const ny = cd.y + DirectionDelta[cd.edge].dy;
          if (tileHasAnyFootpath(nx, ny)) {
            doorwayEdgeKey = `${cd.x},${cd.y},${cd.edge}`;
            break;
          }
        }
      }

      const rectSet = new Set<string>();
      for (let x = minX; x <= maxX; x++) {
        for (let y = minY; y <= maxY; y++) {
          const surf = getSurfaceElement(x, y);
          if (!surf || !surf.hasOwnership || surf.waterHeight > surf.baseZ) continue;
          if (kind === "landmark_building" && !isTileClearForBuilding(x, y)) continue;
          rectSet.add(`${x},${y}`);
        }
      }
      for (const key of rectSet) {
        const [x, y] = key.split(",").map(Number);
        const surf = getSurfaceElement(x, y)!;
        const groundZ = surf.baseZ;
        if (groundZ < minGroundZ) minGroundZ = groundZ;
        const obsZ = getMaxElementClearanceZ(x, y, groundZ);
        if (obsZ > maxObsClearZ) maxObsClearZ = obsZ;

        // Compute outer edges from the actual included tile set so walls ALWAYS seal around every roofed tile!
        const outerEdges: number[] = [];
        for (let edge = 0; edge < 4; edge++) {
          const nx = x + DirectionDelta[edge].dx;
          const ny = y + DirectionDelta[edge].dy;
          if (!rectSet.has(`${nx},${ny}`)) {
            outerEdges.push(edge);
          }
        }
        rectTiles.push({ x, y, groundZ, outerEdges });
      }

      let wallStepZ = 16;
      const firstPlacedEdge = new Set<string>();
      const candidateEdges: Array<{ x: number; y: number; groundZ: number; edge: number; isDoorway: boolean }> = [];

      for (const rt of rectTiles) {
        for (const edge of rt.outerEdges) {
          const nx = rt.x + DirectionDelta[edge].dx;
          const ny = rt.y + DirectionDelta[edge].dy;
          const insidePath = tileHasAnyFootpath(rt.x, rt.y);
          const outsidePath = tileHasAnyFootpath(nx, ny);

          if (kind === "courtyard_enclosure" && insidePath && outsidePath) continue;
          if (kind === "pavilion" && (insidePath || outsidePath || tileHasStallFacingEdge(rt.x, rt.y, edge))) {
            continue;
          }
          const isDoorway = doorwayEdgeKey === `${rt.x},${rt.y},${edge}`;
          candidateEdges.push({ x: rt.x, y: rt.y, groundZ: rt.groundZ, edge, isDoorway });
        }
      }

      // Probe true wall height from the first solid ground-anchored edge so walls & roof align exact-flush!
      const orderedEdges = [
        ...candidateEdges.filter((e) => !e.isDoorway),
        ...candidateEdges.filter((e) => e.isDoorway),
      ];
      for (const ce of orderedEdges) {
        if (ce.isDoorway || totalCost >= budget) break;
        const w = tileToWorld(ce.x, ce.y);
        const pRes = await executeActionAsync("wallplace", {
          x: w.x,
          y: w.y,
          z: ce.groundZ,
          object: palette.wallIndex,
          edge: ce.edge,
          primaryColour,
          secondaryColour,
          tertiaryColour: 0,
        });
        if (pRes.ok) {
          wallsPlaced++;
          totalCost += pRes.cost ?? 0;
          const cz = findPlacedWallClearanceZ(ce.x, ce.y, ce.groundZ, ce.edge);
          if (cz > ce.groundZ) wallStepZ = cz - ce.groundZ;
          firstPlacedEdge.add(`${ce.x},${ce.y},${ce.edge}`);
          break;
        }
      }

      const uniformRoofZ = Number.isFinite(minGroundZ)
        ? minGroundZ +
          Math.max(1, Math.ceil((Math.max(maxObsClearZ, minGroundZ + tiers * wallStepZ) - minGroundZ) / wallStepZ)) *
            wallStepZ
        : 0;

      let topCourseWalls = 0;
      for (const ce of orderedEdges) {
        if (totalCost >= budget) break;
        const edgeKey = `${ce.x},${ce.y},${ce.edge}`;
        const targetTopZ = kind === "courtyard_enclosure" ? ce.groundZ + tiers * wallStepZ : uniformRoofZ;
        let curZ = firstPlacedEdge.has(edgeKey) ? ce.groundZ + wallStepZ : ce.groundZ;
        if (firstPlacedEdge.has(edgeKey) && ce.groundZ + wallStepZ >= targetTopZ) {
          topCourseWalls++;
        }
        let safety = 0;
        while (curZ < targetTopZ && totalCost < budget && safety < 10) {
          safety++;
          if (ce.isDoorway && curZ === ce.groundZ) {
            curZ += wallStepZ;
            continue;
          }
          const w = tileToWorld(ce.x, ce.y);
          const wRes = await executeActionAsync("wallplace", {
            x: w.x,
            y: w.y,
            z: curZ,
            object: palette.wallIndex,
            edge: ce.edge,
            primaryColour,
            secondaryColour,
            tertiaryColour: 0,
          });
          if (wRes.ok) {
            wallsPlaced++;
            totalCost += wRes.cost ?? 0;
            const cz = findPlacedWallClearanceZ(ce.x, ce.y, curZ, ce.edge);
            const nextZ = cz > curZ ? cz : curZ + wallStepZ;
            if (nextZ >= targetTopZ) topCourseWalls++;
            curZ = nextZ;
          } else {
            curZ += wallStepZ;
          }
        }
      }

      // Roof landmark buildings & pavilions ONLY when supporting walls actually reach uniformRoofZ (never float roofs!)
      const roofedTileKeys = new Set<string>();
      if (
        kind !== "courtyard_enclosure" &&
        palette.roofIndex !== null &&
        topCourseWalls >= 2 &&
        uniformRoofZ > minGroundZ
      ) {
        for (const rt of rectTiles) {
          if (totalCost >= budget) break;
          const w = tileToWorld(rt.x, rt.y);
          const rRes = await executeActionAsync("smallsceneryplace", {
            x: w.x,
            y: w.y,
            z: uniformRoofZ,
            direction: 0,
            object: palette.roofIndex,
            quadrant: 0,
            primaryColour,
            secondaryColour,
            tertiaryColour: 0,
          });
          if (rRes.ok) {
            roofsPlaced++;
            roofedTileKeys.add(`${rt.x},${rt.y}`);
            totalCost += rRes.cost ?? 0;
          }
        }
      }

      // Optional focal finial resting DIRECTLY on top of the actual placed center roof tile (zero midair gap!)
      if (
        kind === "landmark_building" &&
        palette.focalIndex !== null &&
        totalCost < budget &&
        maxX - minX >= 2 &&
        maxY - minY >= 2
      ) {
        const cx = Math.floor((minX + maxX) / 2);
        const cy = Math.floor((minY + maxY) / 2);
        if (roofedTileKeys.has(`${cx},${cy}`)) {
          const roofClearZ = findPlacedSmallSceneryClearanceZ(cx, cy, uniformRoofZ, palette.roofIndex!);
          if (roofClearZ !== null) {
            const w = tileToWorld(cx, cy);
            const fRes = await executeActionAsync("smallsceneryplace", {
              x: w.x,
              y: w.y,
              z: roofClearZ,
              direction: 0,
              object: palette.focalIndex,
              quadrant: 0,
              primaryColour,
              secondaryColour,
              tertiaryColour: 0,
            });
            if (fRes.ok) {
              propsPlaced++;
              totalCost += fRes.cost ?? 0;
            }
          }
        }
      }

      const ok = wallsPlaced > 0 || roofsPlaced > 0 || propsPlaced > 0;
      state.recordActivity({
        method: "build_themed_structure",
        summary: `${kind} (${minX},${minY})-(${maxX},${maxY}): ${wallsPlaced} walls, ${roofsPlaced} roofs (cost=${totalCost})`,
        ok,
        tile_x: Math.floor((minX + maxX) / 2),
        tile_y: Math.floor((minY + maxY) / 2),
      });

      return {
        ok,
        kind,
        detected_biome: palette.detectedBiome,
        wall_object: palette.wallIndex,
        wall_name: palette.wallName,
        roof_object: palette.roofIndex,
        roof_name: palette.roofName,
        walls_placed: wallsPlaced,
        roofs_placed: roofsPlaced,
        props_placed: propsPlaced,
        total_cost: totalCost,
        bounds: { min_x: minX, min_y: minY, max_x: maxX, max_y: maxY },
      };
    },

    /**
     * Build a complete themed 5x5 Food Court in ONE call:
     * - Hollow 3x3 single-tile walkway ring (never double-wide 2x2!) auto-connected to the main park network
     * - Centerpiece fountain/statue + flower island inside the ring
     * - Up to 4 complementary researched stalls (Food, Drink, Restroom, Shop/Dessert/Info) facing inward
     * - Alternating benches, litter bins, and lamps around the courtyard ring
     * - Themed pavilion walls + roof awnings behind stalls + corner flora & perimeter fencing
     */
    async build_food_court(params: Record<string, unknown>) {
      state.requireWritable();
      const noMoney = park.getFlag("noMoney");
      const rawBudget =
        typeof params.budget === "number"
          ? clamp(Math.trunc(params.budget), 1000, 100_000)
          : noMoney
            ? 30_000
            : clamp(Math.floor(park.cash * 0.25), 2_000, 25_000);
      const budget = noMoney ? rawBudget : Math.max(0, Math.min(rawBudget, Math.max(0, park.cash - 3_000)));
      if (!noMoney && budget < 1_500) {
        return {
          ok: false,
          error_message: `Need at least $150 above the $300 operating reserve to build a food court (cash=$${(park.cash / 10).toFixed(2)}).`,
        };
      }

      const spot =
        typeof params.tile_x === "number" && typeof params.tile_y === "number"
          ? {
              x: clamp(Math.trunc(params.tile_x), 1, map.size.x - 6),
              y: clamp(Math.trunc(params.tile_y), 1, map.size.y - 6),
              z: resolveSurfaceZ(Math.trunc(params.tile_x) + 2, Math.trunc(params.tile_y) + 2),
            }
          : findFlatClearPlazaSpot(5, 5);

      if (!spot) {
        return {
          ok: false,
          error_message:
            "Could not find a clear flat owned 5x5 area for a food court. Flatten a 5x5 pad or pass explicit tile_x/tile_y.",
        };
      }

      const x0 = spot.x;
      const y0 = spot.y;
      const baseZ = spot.z;
      const cx = x0 + 2;
      const cy = y0 + 2;
      const sceneryGroupFilter =
        typeof params.scenery_group === "string" && params.scenery_group.trim().length > 0
          ? params.scenery_group.trim().toLowerCase()
          : null;

      const palette = selectArchitecturePalette(x0, y0, x0 + 4, y0 + 4, sceneryGroupFilter, null, null, "building");
      const fencePalette = selectArchitecturePalette(
        x0,
        y0,
        x0 + 4,
        y0 + 4,
        sceneryGroupFilter,
        null,
        null,
        "enclosure"
      );
      const flora = collectBiomeFlora(palette.detectedBiome, sceneryGroupFilter);
      const primaryColour =
        typeof params.primary_colour === "number" ? Math.trunc(params.primary_colour) : palette.primaryColour;
      const secondaryColour =
        typeof params.secondary_colour === "number" ? Math.trunc(params.secondary_colour) : palette.secondaryColour;

      // Resolve park-consistent normal footpath style
      const pathStyle = resolvePathStyleAt(cx, cy, false);
      const ringTiles: Array<{ x: number; y: number }> = [
        { x: x0 + 1, y: y0 + 1 },
        { x: x0 + 2, y: y0 + 1 },
        { x: x0 + 3, y: y0 + 1 },
        { x: x0 + 3, y: y0 + 2 },
        { x: x0 + 3, y: y0 + 3 },
        { x: x0 + 2, y: y0 + 3 },
        { x: x0 + 1, y: y0 + 3 },
        { x: x0 + 1, y: y0 + 2 },
      ];

      let totalCost = 0;
      let pathsPlaced = 0;
      for (const rt of ringTiles) {
        const w = tileToWorld(rt.x, rt.y);
        const pRes = await executeActionAsync("footpathplace", {
          x: w.x,
          y: w.y,
          z: baseZ,
          direction: 0,
          object: pathStyle.surfaceObject,
          railingsObject: pathStyle.railingsObject,
          slopeType: 0,
          slopeDirection: 0,
          constructFlags: 0,
        });
        if (pRes.ok) {
          pathsPlaced++;
          totalCost += pRes.cost ?? 0;
        }
      }

      // Connect the food-court ring to the nearest existing park footpath!
      let connected = false;
      const connectorEntrySlots: Array<{ x: number; y: number; side: "N" | "E" | "S" | "W" }> = [
        { x: x0 + 2, y: y0, side: "N" },
        { x: x0 + 4, y: y0 + 2, side: "E" },
        { x: x0 + 2, y: y0 + 4, side: "S" },
        { x: x0, y: y0 + 2, side: "W" },
      ];
      let usedConnectorSide: "N" | "E" | "S" | "W" | null = null;
      for (const entry of connectorEntrySlots) {
        if (tileHasAnyFootpath(entry.x, entry.y)) {
          connected = true;
          usedConnectorSide = entry.side;
          break;
        }
      }
      if (!connected) {
        // Pick the cardinal side facing the nearest existing footpath outside the 5x5 box
        const rankedEntries = connectorEntrySlots
          .map((e) => ({ e, dist: nearestPathDistanceOutsideBox(e.x, e.y, x0, y0, x0 + 4, y0 + 4) }))
          .sort((a, b) => a.dist - b.dist);
        for (const item of rankedEntries) {
          const routed = await executeHeightAwareFootpath({
            start_x: item.e.x,
            start_y: item.e.y,
            start_z: baseZ,
            connect_to_nearest_path: true,
            is_queue: false,
            surface_object: pathStyle.surfaceObject,
            railings_object: pathStyle.railingsObject,
            max_tiles: 20,
            allow_bridges: true,
          });
          if (routed.ok && routed.placed_count > 0) {
            connected = true;
            usedConnectorSide = item.e.side;
            pathsPlaced += routed.placed_count;
            totalCost += routed.cost;
            break;
          }
        }
      }

      // Select up to 3 (or 4) complementary researched stalls (Food, Drink, Restroom, Info/Dessert/Souvenir)
      const stallPicks = pickComplementaryStalls();
      const allStallSlots: Array<{ x: number; y: number; dir: number; backEdge: number; side: "N" | "E" | "S" | "W" }> =
        [
          { x: x0 + 2, y: y0, dir: 1, backEdge: 3, side: "N" },
          { x: x0 + 4, y: y0 + 2, dir: 0, backEdge: 2, side: "E" },
          { x: x0 + 2, y: y0 + 4, dir: 3, backEdge: 1, side: "S" },
          { x: x0, y: y0 + 2, dir: 2, backEdge: 0, side: "W" },
        ];
      const stallSlots = allStallSlots.filter((s) => s.side !== usedConnectorSide);

      const stallsBuilt: Array<{ ride_id: number; name: string; tile_x: number; tile_y: number }> = [];
      const addRoofs = params.add_roofs !== false;
      let wallsPlaced = 0;
      let roofsPlaced = 0;
      let sceneryPlaced = 0;
      let furniturePlaced = 0;

      for (let i = 0; i < stallSlots.length && i < stallPicks.length && totalCost < budget; i++) {
        const sl = stallSlots[i];
        const pick = stallPicks[i];
        if (!isTileClearForBuilding(sl.x, sl.y)) continue;

        const createRes = await executeActionAsync("ridecreate", {
          rideType: pick.rideType,
          rideObject: pick.objectIndex,
          entranceObject: getDefaultEntranceStyle(),
          colour1: 0,
          colour2: 0,
          inspectionInterval: 2,
        });
        if (!createRes.ok || typeof createRes.result?.ride !== "number") continue;
        const rideId = createRes.result.ride as number;

        const trackType = FLAT_RIDE_SPECS[pick.rideType]?.track_type ?? TrackElemType.FlatTrack1x1A;
        const w = tileToWorld(sl.x, sl.y);
        const placeRes = await executeActionAsync("trackplace", {
          x: w.x,
          y: w.y,
          z: baseZ,
          direction: sl.dir,
          ride: rideId,
          trackType,
          rideType: pick.rideType,
          brakeSpeed: 0,
          colour: 0,
          seatRotation: 0,
          trackPlaceFlags: 0,
          isFromTrackDesign: false,
        });
        if (!placeRes.ok) {
          await executeActionAsync("ridedemolish", { ride: rideId, modifyType: 0 });
          continue;
        }
        await executeActionAsync("ridesetstatus", { ride: rideId, status: RideStatusCode.open });
        totalCost += placeRes.cost ?? 0;
        const rideObj = map.getRide(rideId);
        stallsBuilt.push({
          ride_id: rideId,
          name: rideObj?.name ?? pick.name,
          tile_x: sl.x,
          tile_y: sl.y,
        });

        // Frame stall back with continuous ground-to-roof wall stack so the roof awning rests FLUSH on top (never floating!)
        const stallClearZ = getMaxElementClearanceZ(sl.x, sl.y, baseZ);
        let stallWallTopZ = baseZ;
        let stallBackWalls = 0;
        if (palette.wallIndex !== null && totalCost < budget) {
          let curZ = baseZ;
          let stepZ = 16;
          for (let tier = 0; tier < 4 && curZ < stallClearZ && totalCost < budget; tier++) {
            const wRes = await placeWallWithFallback(
              sl.x,
              sl.y,
              curZ,
              sl.backEdge,
              palette.wallIndex,
              primaryColour,
              secondaryColour,
              true
            );
            if (!wRes.ok) break;
            wallsPlaced++;
            stallBackWalls++;
            totalCost += wRes.cost;
            if (wRes.clearanceZ > curZ) {
              stepZ = wRes.clearanceZ - curZ;
              curZ = wRes.clearanceZ;
            } else {
              curZ += stepZ;
            }
            stallWallTopZ = curZ;
          }
        }
        // Only place roof awning if the back wall actually reached stallClearZ so it attaches cleanly to the wall + stall!
        if (
          addRoofs &&
          palette.roofIndex !== null &&
          stallBackWalls > 0 &&
          stallWallTopZ >= stallClearZ &&
          totalCost < budget
        ) {
          const rRes = await executeActionAsync("smallsceneryplace", {
            x: w.x,
            y: w.y,
            z: stallWallTopZ,
            direction: sl.dir,
            object: palette.roofIndex,
            quadrant: 0,
            primaryColour,
            secondaryColour,
            tertiaryColour: 0,
          });
          if (rRes.ok) {
            roofsPlaced++;
            totalCost += rRes.cost ?? 0;
          }
        }
      }

      // Place alternating benches, litter bins, and lamps around the 8 ring walkway tiles
      const additions = findPathAdditions();
      for (let i = 0; i < ringTiles.length && totalCost < budget; i++) {
        const rt = ringTiles[i];
        const addObj = i % 3 === 0 ? additions.bench : i % 3 === 1 ? additions.bin : additions.lamp;
        if (addObj === null) continue;
        const w = tileToWorld(rt.x, rt.y);
        const aRes = await executeActionAsync("footpathadditionplace", {
          x: w.x,
          y: w.y,
          z: baseZ,
          object: addObj,
        });
        if (aRes.ok) {
          furniturePlaced++;
          totalCost += aRes.cost ?? 0;
        }
      }

      // Place centerpiece fountain/statue on (cx, cy) + biome-matched trees/flowers on the 4 outer corners
      const centerObj = flora.focal[0] ?? flora.flowers[0] ?? flora.shrubs[0] ?? null;
      if (centerObj !== null && isTileClearForBuilding(cx, cy)) {
        const cw = tileToWorld(cx, cy);
        const cRes = await executeActionAsync("smallsceneryplace", {
          x: cw.x,
          y: cw.y,
          z: baseZ,
          direction: 0,
          object: centerObj,
          quadrant: 0,
          primaryColour,
          secondaryColour,
          tertiaryColour: 0,
        });
        if (cRes.ok) {
          sceneryPlaced++;
          totalCost += cRes.cost ?? 0;
        }
      }

      const cornerCoords = [
        { x: x0, y: y0, edges: [0, 3] },
        { x: x0 + 4, y: y0, edges: [2, 3] },
        { x: x0, y: y0 + 4, edges: [0, 1] },
        { x: x0 + 4, y: y0 + 4, edges: [2, 1] },
      ];
      for (let i = 0; i < cornerCoords.length && totalCost < budget; i++) {
        const cc = cornerCoords[i];
        if (!isTileClearForBuilding(cc.x, cc.y)) continue;
        const w = tileToWorld(cc.x, cc.y);
        const treeOrFlower = flora.trees[i % Math.max(1, flora.trees.length)] ?? flora.flowers[0] ?? null;
        if (treeOrFlower !== null) {
          const sRes = await executeActionAsync("smallsceneryplace", {
            x: w.x,
            y: w.y,
            z: baseZ,
            direction: i & 3,
            object: treeOrFlower,
            quadrant: 0,
            primaryColour,
            secondaryColour,
            tertiaryColour: 0,
          });
          if (sRes.ok) {
            sceneryPlaced++;
            totalCost += sRes.cost ?? 0;
          }
        }
        if (fencePalette.wallIndex !== null) {
          for (const edge of cc.edges) {
            const fRes = await executeActionAsync("wallplace", {
              x: w.x,
              y: w.y,
              z: baseZ,
              object: fencePalette.wallIndex,
              edge,
              primaryColour,
              secondaryColour,
              tertiaryColour: 0,
            });
            if (fRes.ok) {
              wallsPlaced++;
              totalCost += fRes.cost ?? 0;
            }
          }
        }
      }

      const ok = stallsBuilt.length > 0 || pathsPlaced > 0;
      state.recordActivity({
        method: "build_food_court",
        summary: `Food court at (${x0},${y0}): ${stallsBuilt.length} stalls, ${pathsPlaced} paths, ${wallsPlaced} walls, ${roofsPlaced} roofs`,
        ok,
        tile_x: cx,
        tile_y: cy,
        z: baseZ,
      });

      return {
        ok,
        bounds: { min_x: x0, min_y: y0, max_x: x0 + 4, max_y: y0 + 4 },
        center: { tile_x: cx, tile_y: cy, z: baseZ },
        detected_biome: palette.detectedBiome,
        connected_to_network: connected,
        stalls_built: stallsBuilt,
        paths_placed: pathsPlaced,
        furniture_placed: furniturePlaced,
        walls_placed: wallsPlaced,
        roofs_placed: roofsPlaced,
        scenery_placed: sceneryPlaced,
        total_cost: totalCost,
      };
    },

    /**
     * Build a complete landscaped Formal Garden / Oasis Plaza in ONE call:
     * - Single-tile hollow loop walkway (5x5 or 7x7, never double-wide 2x2!) auto-connected to main park network
     * - Framed perimeter with hedges/fences/walls (leaving open path doorways — zero abrupt unframed ground patches!)
     * - Symmetrical centerpiece fountain/statue + flower beds + biome-matched corner trees
     * - Benches, litter bins, and lamps for tired guests and Most Beautiful Park awards
     */
    async build_garden_plaza(params: Record<string, unknown>) {
      state.requireWritable();
      const size = params.size === 7 ? 7 : 5;
      const noMoney = park.getFlag("noMoney");
      const rawBudget =
        typeof params.budget === "number"
          ? clamp(Math.trunc(params.budget), 500, 100_000)
          : noMoney
            ? 25_000
            : clamp(Math.floor(park.cash * 0.15), 1_000, 15_000);
      const budget = noMoney ? rawBudget : Math.max(0, Math.min(rawBudget, Math.max(0, park.cash - 3_000)));
      if (!noMoney && budget < 500) {
        return {
          ok: false,
          error_message: `Need at least $50 above the $300 operating reserve to build a garden plaza (cash=$${(park.cash / 10).toFixed(2)}).`,
        };
      }

      const spot =
        typeof params.tile_x === "number" && typeof params.tile_y === "number"
          ? {
              x: clamp(Math.trunc(params.tile_x), 1, map.size.x - size - 1),
              y: clamp(Math.trunc(params.tile_y), 1, map.size.y - size - 1),
              z: resolveSurfaceZ(
                Math.trunc(params.tile_x) + Math.floor(size / 2),
                Math.trunc(params.tile_y) + Math.floor(size / 2)
              ),
            }
          : findFlatClearPlazaSpot(size, size);

      if (!spot) {
        return {
          ok: false,
          error_message: `Could not find a clear flat owned ${size}x${size} area for a garden plaza.`,
        };
      }

      const x0 = spot.x;
      const y0 = spot.y;
      const x1 = x0 + size - 1;
      const y1 = y0 + size - 1;
      const cx = x0 + Math.floor(size / 2);
      const cy = y0 + Math.floor(size / 2);
      const baseZ = spot.z;

      const sceneryGroupFilter =
        typeof params.scenery_group === "string" && params.scenery_group.trim().length > 0
          ? params.scenery_group.trim().toLowerCase()
          : null;
      const fencePalette = selectArchitecturePalette(x0, y0, x1, y1, sceneryGroupFilter, null, null, "enclosure");
      const flora = collectBiomeFlora(fencePalette.detectedBiome, sceneryGroupFilter);
      const primaryColour =
        typeof params.primary_colour === "number" ? Math.trunc(params.primary_colour) : fencePalette.primaryColour;
      const secondaryColour =
        typeof params.secondary_colour === "number"
          ? Math.trunc(params.secondary_colour)
          : fencePalette.secondaryColour;

      // Build hollow single-tile walkway ring inset by 1 tile from outer garden border
      const pathStyle = resolvePathStyleAt(cx, cy, false);
      const ringTiles: Array<{ x: number; y: number }> = [];
      const rx0 = x0 + 1;
      const ry0 = y0 + 1;
      const rx1 = x1 - 1;
      const ry1 = y1 - 1;
      for (let x = rx0; x <= rx1; x++) {
        for (let y = ry0; y <= ry1; y++) {
          if (x === rx0 || x === rx1 || y === ry0 || y === ry1) {
            ringTiles.push({ x, y });
          }
        }
      }

      let totalCost = 0;
      let pathsPlaced = 0;
      let furniturePlaced = 0;
      let wallsPlaced = 0;
      let sceneryPlaced = 0;

      for (const rt of ringTiles) {
        const w = tileToWorld(rt.x, rt.y);
        const pRes = await executeActionAsync("footpathplace", {
          x: w.x,
          y: w.y,
          z: baseZ,
          direction: 0,
          object: pathStyle.surfaceObject,
          railingsObject: pathStyle.railingsObject,
          slopeType: 0,
          slopeDirection: 0,
          constructFlags: 0,
        });
        if (pRes.ok) {
          pathsPlaced++;
          totalCost += pRes.cost ?? 0;
        }
      }

      // Connect ring cleanly to nearest existing park footpath on the closest cardinal side
      let connected = false;
      const midEntries = [
        { x: cx, y: y0 },
        { x: x1, y: cy },
        { x: cx, y: y1 },
        { x: x0, y: cy },
      ];
      let connectorEntry: { x: number; y: number } | null = null;
      const rankedEntries = midEntries
        .map((e) => ({ e, dist: nearestPathDistanceOutsideBox(e.x, e.y, x0, y0, x1, y1) }))
        .sort((a, b) => a.dist - b.dist);
      for (const item of rankedEntries) {
        const routed = await executeHeightAwareFootpath({
          start_x: item.e.x,
          start_y: item.e.y,
          start_z: baseZ,
          connect_to_nearest_path: true,
          is_queue: false,
          surface_object: pathStyle.surfaceObject,
          railings_object: pathStyle.railingsObject,
          max_tiles: 20,
          allow_bridges: true,
        });
        if (routed.ok && routed.placed_count > 0) {
          connected = true;
          connectorEntry = item.e;
          pathsPlaced += routed.placed_count;
          totalCost += routed.cost;
          break;
        }
      }

      // Equip ring walkway with benches, litter bins, and lamps
      const additions = findPathAdditions();
      for (let i = 0; i < ringTiles.length && totalCost < budget; i++) {
        if (i % 2 !== 0) continue;
        const rt = ringTiles[i];
        const slot = Math.floor(i / 2) % 3;
        const addObj = slot === 0 ? additions.bench : slot === 1 ? additions.lamp : additions.bin;
        if (addObj === null) continue;
        const w = tileToWorld(rt.x, rt.y);
        const aRes = await executeActionAsync("footpathadditionplace", {
          x: w.x,
          y: w.y,
          z: baseZ,
          object: addObj,
        });
        if (aRes.ok) {
          furniturePlaced++;
          totalCost += aRes.cost ?? 0;
        }
      }

      // Frame the outer perimeter with hedges/fences/walls (skipping footpath doorway edges!)
      if (fencePalette.wallIndex !== null) {
        for (let x = x0; x <= x1 && totalCost < budget; x++) {
          for (let y = y0; y <= y1 && totalCost < budget; y++) {
            const outerEdges: number[] = [];
            if (x === x0) outerEdges.push(0);
            if (y === y1) outerEdges.push(1);
            if (x === x1) outerEdges.push(2);
            if (y === y0) outerEdges.push(3);
            if (outerEdges.length === 0) continue;
            if (connectorEntry && x === connectorEntry.x && y === connectorEntry.y) continue;
            if (tileHasAnyFootpath(x, y)) continue;
            const w = tileToWorld(x, y);
            for (const edge of outerEdges) {
              const fRes = await executeActionAsync("wallplace", {
                x: w.x,
                y: w.y,
                z: baseZ,
                object: fencePalette.wallIndex,
                edge,
                primaryColour,
                secondaryColour,
                tertiaryColour: 0,
              });
              if (fRes.ok) {
                wallsPlaced++;
                totalCost += fRes.cost ?? 0;
              }
            }
          }
        }
      }

      // Centerpiece fountain/statue + symmetrical interior flower beds + outer corner trees & flowers
      const placePiece = async (tx: number, ty: number, objIdx: number | null, dir = 0) => {
        if (objIdx === null || totalCost >= budget || !isTileClearForBuilding(tx, ty)) return;
        const w = tileToWorld(tx, ty);
        const r = await executeActionAsync("smallsceneryplace", {
          x: w.x,
          y: w.y,
          z: baseZ,
          direction: dir & 3,
          object: objIdx,
          quadrant: 0,
          primaryColour,
          secondaryColour,
          tertiaryColour: 0,
        });
        if (r.ok) {
          sceneryPlaced++;
          totalCost += r.cost ?? 0;
        }
      };

      // Center focal fountain/statue
      await placePiece(cx, cy, flora.focal[0] ?? flora.flowers[0] ?? flora.shrubs[0] ?? null, 0);

      // Interior ring beds (for 7x7, 8 tiles around center)
      for (let x = rx0 + 1; x <= rx1 - 1; x++) {
        for (let y = ry0 + 1; y <= ry1 - 1; y++) {
          if (x === cx && y === cy) continue;
          const pool = (x + y) % 2 === 0 ? flora.flowers : flora.shrubs;
          const obj = pool[(x + y) % Math.max(1, pool.length)] ?? flora.flowers[0] ?? flora.shrubs[0] ?? null;
          await placePiece(x, y, obj, x + y);
        }
      }

      // Outer border: biome-matched trees on corners, alternating flowers & shrubs along sides
      const corners = new Set([`${x0},${y0}`, `${x1},${y0}`, `${x0},${y1}`, `${x1},${y1}`]);
      for (let x = x0; x <= x1 && totalCost < budget; x++) {
        for (let y = y0; y <= y1 && totalCost < budget; y++) {
          if (x > x0 && x < x1 && y > y0 && y < y1) continue;
          if (connectorEntry && x === connectorEntry.x && y === connectorEntry.y) continue;
          if (corners.has(`${x},${y}`)) {
            const tObj = flora.trees[(x + y) % Math.max(1, flora.trees.length)] ?? flora.shrubs[0] ?? null;
            await placePiece(x, y, tObj, x + y);
          } else {
            const pool = (x + y) % 2 === 0 ? flora.flowers : flora.shrubs;
            const bObj = pool[(x + y) % Math.max(1, pool.length)] ?? flora.flowers[0] ?? flora.shrubs[0] ?? null;
            await placePiece(x, y, bObj, x + y);
          }
        }
      }

      const ok = pathsPlaced > 0 || sceneryPlaced > 0;
      state.recordActivity({
        method: "build_garden_plaza",
        summary: `Garden plaza (${size}x${size}) at (${x0},${y0}): ${sceneryPlaced} flora/focal, ${wallsPlaced} hedges/walls, ${furniturePlaced} furniture`,
        ok,
        tile_x: cx,
        tile_y: cy,
        z: baseZ,
      });

      return {
        ok,
        size,
        bounds: { min_x: x0, min_y: y0, max_x: x1, max_y: y1 },
        center: { tile_x: cx, tile_y: cy, z: baseZ },
        detected_biome: fencePalette.detectedBiome,
        connected_to_network: connected,
        paths_placed: pathsPlaced,
        furniture_placed: furniturePlaced,
        walls_placed: wallsPlaced,
        scenery_placed: sceneryPlaced,
        total_cost: totalCost,
      };
    },
  };
}

function findFlatClearPlazaSpot(width: number, height: number): { x: number; y: number; z: number } | null {
  const pathTiles: Array<{ x: number; y: number }> = [];
  for (let y = 1; y < map.size.y - 1; y++) {
    for (let x = 1; x < map.size.x - 1; x++) {
      const tile = map.getTile(x, y);
      for (let i = 0; i < tile.numElements; i++) {
        const el = tile.getElement(i);
        if (el.type === "footpath" && !el.isGhost && !el.isQueue) {
          pathTiles.push({ x, y });
          break;
        }
      }
    }
  }

  let best: { x: number; y: number; z: number; score: number } | null = null;
  for (let y = 2; y < map.size.y - height - 2; y += 2) {
    for (let x = 2; x < map.size.x - width - 2; x += 2) {
      const firstSurf = getSurfaceElement(x, y);
      if (!firstSurf || !firstSurf.hasOwnership || firstSurf.slope !== 0 || firstSurf.waterHeight > firstSurf.baseZ) {
        continue;
      }
      const targetZ = firstSurf.baseZ;
      let valid = true;
      for (let dy = 0; dy < height && valid; dy++) {
        for (let dx = 0; dx < width && valid; dx++) {
          const s = getSurfaceElement(x + dx, y + dy);
          if (!s || !s.hasOwnership || s.slope !== 0 || s.baseZ !== targetZ || s.waterHeight > s.baseZ) {
            valid = false;
            break;
          }
          if (!isTileClearForBuilding(x + dx, y + dy)) {
            valid = false;
            break;
          }
        }
      }
      if (!valid) continue;

      let minDist = 999;
      const cx = x + Math.floor(width / 2);
      const cy = y + Math.floor(height / 2);
      for (let i = 0; i < pathTiles.length; i += 2) {
        const d = Math.abs(pathTiles[i].x - cx) + Math.abs(pathTiles[i].y - cy);
        if (d < minDist) minDist = d;
      }
      if (best === null || minDist < best.score) {
        best = { x, y, z: targetZ, score: minDist };
      }
    }
  }
  return best ? { x: best.x, y: best.y, z: best.z } : null;
}

function nearestPathDistanceOutsideBox(
  sx: number,
  sy: number,
  bx0: number,
  by0: number,
  bx1: number,
  by1: number
): number {
  let best = 999;
  for (let y = Math.max(1, sy - 20); y <= Math.min(map.size.y - 2, sy + 20); y++) {
    for (let x = Math.max(1, sx - 20); x <= Math.min(map.size.x - 2, sx + 20); x++) {
      if (x >= bx0 && x <= bx1 && y >= by0 && y <= by1) continue;
      if (!tileHasAnyFootpath(x, y)) continue;
      const d = Math.abs(x - sx) + Math.abs(y - sy);
      if (d < best) best = d;
    }
  }
  return best;
}

function findPathAdditions(): { bench: number | null; bin: number | null; lamp: number | null } {
  let bench: number | null = null;
  let bin: number | null = null;
  let lamp: number | null = null;
  for (const a of objectManager.getAllObjects("footpath_addition")) {
    const kind = classifyAdditionKind(a.name, a.identifier);
    if (kind === "bench" && bench === null) bench = a.index;
    else if (kind === "bin" && bin === null) bin = a.index;
    else if (kind === "lamp" && lamp === null) lamp = a.index;
  }
  return { bench, bin, lamp };
}

function pickComplementaryStalls(): Array<{ rideType: number; objectIndex: number; name: string }> {
  // RideType buckets: Food (28), Drink (30), Toilets (36), Info Kiosk (35), Souvenir/Shop (32), First Aid (48)
  const buckets: Array<number[]> = [[28], [30], [36], [35, 32, 48]];
  const picks: Array<{ rideType: number; objectIndex: number; name: string }> = [];
  const usedObj = new Set<number>();

  for (const wantTypes of buckets) {
    for (const obj of objectManager.getAllObjects("ride")) {
      if (usedObj.has(obj.index)) continue;
      if (!park.research.isObjectResearched("ride", obj.index)) continue;
      const validTypes = obj.rideType.filter((t) => t !== 255 && t >= 0);
      const rt = validTypes.length > 0 ? validTypes[0] : -1;
      if (!wantTypes.includes(rt)) continue;
      picks.push({ rideType: rt, objectIndex: obj.index, name: obj.name });
      usedObj.add(obj.index);
      break;
    }
  }
  return picks;
}

function collectBiomeFlora(
  biome: "desert" | "snow" | "temperate",
  sceneryGroupFilter: string | null
): { trees: number[]; flowers: number[]; shrubs: number[]; focal: number[] } {
  const groupByItemId = new Map<string, string[]>();
  try {
    for (const grp of objectManager.getAllObjects("scenery_group")) {
      for (const id of grp.items) {
        const arr = groupByItemId.get(id);
        if (arr) arr.push(grp.name);
        else groupByItemId.set(id, [grp.name]);
      }
    }
  } catch {
    // ignore
  }

  const trees: number[] = [];
  const desertTrees: number[] = [];
  const flowers: number[] = [];
  const shrubs: number[] = [];
  const focal: number[] = [];

  for (const o of objectManager.getAllObjects("small_scenery")) {
    if (!park.research.isObjectResearched("small_scenery", o.index)) continue;
    const groups = groupByItemId.get(o.identifier) ?? [];
    const cat = classifySceneryCategory("small_scenery", o.name, o.identifier, groups);
    const label = `${o.name} ${o.identifier}`.toLowerCase();
    const isDesert =
      label.includes("cactus") || label.includes("agave") || label.includes("yucca") || label.includes("joshua");
    const isPalm = label.includes("palm") || label.includes("banana");
    const isSnow = label.includes("snow") || label.includes("frost") || label.includes("ice");
    const isSpooky =
      label.includes("dead") || label.includes("skeleton") || label.includes("skull") || label.includes("gravestone");

    if (cat === "tree") {
      if (biome === "desert") {
        if (isSnow || isSpooky) continue;
        if (isDesert || isPalm) desertTrees.push(o.index);
        trees.push(o.index);
      } else if (biome === "snow") {
        if (isDesert || isPalm || isSpooky) continue;
        trees.push(o.index);
      } else {
        if (isDesert || isPalm || isSnow || isSpooky) continue;
        trees.push(o.index);
      }
    } else if (cat === "flower") {
      if (!isSpooky) flowers.push(o.index);
    } else if (cat === "shrub") {
      if (isDesert && biome !== "desert") continue;
      if (!isSpooky) shrubs.push(o.index);
    } else if (cat === "fountain_statue") {
      if (!sceneryGroupFilter || groups.some((g) => g.toLowerCase().includes(sceneryGroupFilter))) {
        focal.push(o.index);
      }
    }
  }

  return {
    trees: biome === "desert" && desertTrees.length > 0 ? desertTrees : trees,
    flowers,
    shrubs,
    focal,
  };
}

function findPlacedWallClearanceZ(tx: number, ty: number, baseZ: number, edge: number): number {
  const tile = map.getTile(tx, ty);
  for (let i = 0; i < tile.numElements; i++) {
    const el = tile.getElement(i);
    if (el.type === "wall" && !el.isGhost && el.baseZ === baseZ && el.direction === edge) {
      return el.clearanceZ;
    }
  }
  return baseZ + 16;
}

function findPlacedSmallSceneryClearanceZ(tx: number, ty: number, baseZ: number, objectIndex: number): number | null {
  const tile = map.getTile(tx, ty);
  for (let i = 0; i < tile.numElements; i++) {
    const el = tile.getElement(i);
    if (el.type === "small_scenery" && !el.isGhost && el.baseZ === baseZ && el.object === objectIndex) {
      return el.clearanceZ;
    }
  }
  return null;
}

function tileHasAnyFootpath(tx: number, ty: number): boolean {
  if (tx < 0 || ty < 0 || tx >= map.size.x || ty >= map.size.y) return false;
  const tile = map.getTile(tx, ty);
  for (let i = 0; i < tile.numElements; i++) {
    const el = tile.getElement(i);
    if (!el.isGhost && (el.type === "footpath" || el.type === "entrance")) return true;
  }
  return false;
}

function tileHasStallFacingEdge(tx: number, ty: number, edge: number): boolean {
  const tile = map.getTile(tx, ty);
  for (let i = 0; i < tile.numElements; i++) {
    const el = tile.getElement(i);
    if (el.type === "track" && !el.isGhost) {
      const ride = map.getRide(el.ride);
      if (ride && (ride.classification === "stall" || ride.classification === "facility")) {
        if ((el.direction & 3) === edge) return true;
      }
    }
  }
  return false;
}

function isTileClearForBuilding(tx: number, ty: number): boolean {
  if (tx < 1 || ty < 1 || tx >= map.size.x - 1 || ty >= map.size.y - 1) return false;
  const tile = map.getTile(tx, ty);
  for (let i = 0; i < tile.numElements; i++) {
    const el = tile.getElement(i);
    if (el.isGhost || el.type === "surface" || el.type === "wall") continue;
    return false;
  }
  return true;
}

function getMaxElementClearanceZ(tx: number, ty: number, fallbackZ: number): number {
  const tile = map.getTile(tx, ty);
  let maxZ = fallbackZ;
  for (let i = 0; i < tile.numElements; i++) {
    const el = tile.getElement(i);
    if (el.isGhost || el.type === "surface" || el.type === "wall") continue;
    if (el.clearanceZ > maxZ) maxZ = el.clearanceZ;
  }
  return maxZ;
}

interface ArchitecturePalette {
  detectedBiome: "desert" | "snow" | "temperate";
  wallIndex: number | null;
  wallName: string | null;
  doorIndex: number | null;
  doorName: string | null;
  roofIndex: number | null;
  roofName: string | null;
  focalIndex: number | null;
  primaryColour: number;
  secondaryColour: number;
}

interface PortalBand {
  lowZ: number;
  highZ: number;
  kind: "track" | "path" | "booth";
  trackZ?: number;
}

function tileHasOtherRide(tx: number, ty: number, ownRideId: number): boolean {
  if (tx < 1 || ty < 1 || tx >= map.size.x - 1 || ty >= map.size.y - 1) return true;
  const tile = map.getTile(tx, ty);
  for (let i = 0; i < tile.numElements; i++) {
    const el = tile.getElement(i);
    if (el.isGhost) continue;
    if ((el.type === "track" || el.type === "entrance") && el.ride !== ownRideId) {
      return true;
    }
  }
  return false;
}

function tileHasAnyWall(tx: number, ty: number): boolean {
  if (tx < 1 || ty < 1 || tx >= map.size.x - 1 || ty >= map.size.y - 1) return false;
  const tile = map.getTile(tx, ty);
  for (let i = 0; i < tile.numElements; i++) {
    const el = tile.getElement(i);
    if (!el.isGhost && el.type === "wall") return true;
  }
  return false;
}

function detectBoundaryPortals(
  tx: number,
  ty: number,
  edge: number,
  nx: number,
  ny: number,
  targetRideId: number
): PortalBand[] {
  const bands: PortalBand[] = [];
  const tile = map.getTile(tx, ty);
  const neighborInBounds = nx >= 0 && ny >= 0 && nx < map.size.x && ny < map.size.y;
  const nTile = neighborInBounds ? map.getTile(nx, ny) : null;

  const innerTracks: TrackElement[] = [];
  const innerPaths: FootpathElement[] = [];
  const innerEntrances: EntranceElement[] = [];
  for (let i = 0; i < tile.numElements; i++) {
    const el = tile.getElement(i);
    if (el.isGhost) continue;
    if (el.type === "track") innerTracks.push(el);
    else if (el.type === "footpath") innerPaths.push(el);
    else if (el.type === "entrance") innerEntrances.push(el);
  }

  const outerTracks: TrackElement[] = [];
  const outerPaths: FootpathElement[] = [];
  const outerEntrances: EntranceElement[] = [];
  if (nTile) {
    for (let i = 0; i < nTile.numElements; i++) {
      const el = nTile.getElement(i);
      if (el.isGhost) continue;
      if (el.type === "track") outerTracks.push(el);
      else if (el.type === "footpath") outerPaths.push(el);
      else if (el.type === "entrance") outerEntrances.push(el);
    }
  }

  // 1. Track portals: track continues across boundary edge (same ride within slope tolerance) or station ends
  for (const tA of innerTracks) {
    let matchedOuter = false;
    for (const tB of outerTracks) {
      if (tA.ride === tB.ride && Math.abs(tA.baseZ - tB.baseZ) <= 32) {
        bands.push({
          lowZ: Math.min(tA.baseZ, tB.baseZ),
          highZ: Math.max(tA.clearanceZ, tB.clearanceZ),
          kind: "track",
          trackZ: tA.baseZ,
        });
        matchedOuter = true;
      }
    }
    if (!matchedOuter && tA.ride === targetRideId) {
      const isBeginBack = tA.trackType === TrackElemType.BeginStation && ((tA.direction + 2) & 3) === edge;
      const isEndFront = tA.trackType === TrackElemType.EndStation && (tA.direction & 3) === edge;
      if (isBeginBack || isEndFront) {
        bands.push({
          lowZ: tA.baseZ,
          highZ: tA.clearanceZ,
          kind: "track",
          trackZ: tA.baseZ,
        });
      }
    }
  }

  // 2. Booth doorways: entrance/exit booth opening onto exterior path (or exterior booth opening into station)
  for (const ent of innerEntrances) {
    const doorwayEdge = (ent.direction + 2) & 3;
    const neighborHasPath = outerPaths.some((p) => Math.abs(p.baseZ - ent.baseZ) <= 16);
    if (doorwayEdge === edge || neighborHasPath) {
      bands.push({
        lowZ: ent.baseZ,
        highZ: Math.max(ent.clearanceZ, ent.baseZ + 32),
        kind: "booth",
      });
    }
  }
  for (const oEnt of outerEntrances) {
    if (oEnt.ride === targetRideId && (oEnt.direction & 3) === edge) {
      bands.push({
        lowZ: oEnt.baseZ,
        highZ: Math.max(oEnt.clearanceZ, oEnt.baseZ + 32),
        kind: "booth",
      });
    }
  }

  // 3. Footpath crossings: path continues across perimeter edge
  for (const pA of innerPaths) {
    const crossesToPath = outerPaths.some((pB) => Math.abs(pA.baseZ - pB.baseZ) <= 16);
    const crossesToBooth = outerEntrances.some((eB) => Math.abs(pA.baseZ - eB.baseZ) <= 16);
    if (crossesToPath || crossesToBooth || (pA.edges & (1 << edge)) !== 0) {
      bands.push({
        lowZ: pA.baseZ,
        highZ: Math.max(pA.clearanceZ, pA.baseZ + 32),
        kind: "path",
      });
    }
  }

  return bands;
}

async function placeWallWithFallback(
  tx: number,
  ty: number,
  z: number,
  edge: number,
  wallObject: number,
  primaryColour: number,
  secondaryColour: number,
  allowNeighborFallback: boolean
): Promise<{ ok: boolean; cost: number; clearanceZ: number }> {
  const w = tileToWorld(tx, ty);
  const res = await executeActionAsync("wallplace", {
    x: w.x,
    y: w.y,
    z,
    object: wallObject,
    edge,
    primaryColour,
    secondaryColour,
    tertiaryColour: 0,
  });
  if (res.ok) {
    const cz = findPlacedWallClearanceZ(tx, ty, z, edge);
    return { ok: true, cost: res.cost ?? 0, clearanceZ: cz };
  }

  if (allowNeighborFallback) {
    const nx = tx + DirectionDelta[edge].dx;
    const ny = ty + DirectionDelta[edge].dy;
    const nSurf = getSurfaceElement(nx, ny);
    const blocksBoatWater = nSurf && nSurf.waterHeight > nSurf.baseZ && z < nSurf.waterHeight + 16;
    if (
      nSurf &&
      nSurf.hasOwnership &&
      !blocksBoatWater &&
      nx >= 1 &&
      ny >= 1 &&
      nx < map.size.x - 1 &&
      ny < map.size.y - 1
    ) {
      const nw = tileToWorld(nx, ny);
      const oppEdge = (edge + 2) & 3;
      const altRes = await executeActionAsync("wallplace", {
        x: nw.x,
        y: nw.y,
        z,
        object: wallObject,
        edge: oppEdge,
        primaryColour,
        secondaryColour,
        tertiaryColour: 0,
      });
      if (altRes.ok) {
        const cz = findPlacedWallClearanceZ(nx, ny, z, oppEdge);
        return { ok: true, cost: altRes.cost ?? 0, clearanceZ: cz };
      }
    }
  }

  return { ok: false, cost: 0, clearanceZ: z + 16 };
}

async function buildEnclosedShell(opts: {
  footprint: Set<string>;
  rideId: number;
  palette: ArchitecturePalette;
  primaryColour: number;
  secondaryColour: number;
  requestedTiers: number;
  budget: number;
  includePortalHeaders: boolean;
  useTrackDoors: boolean;
  roofDir: number;
  floorOverrideZ?: number;
}): Promise<{
  wallsPlaced: number;
  roofsPlaced: number;
  trackPortals: number;
  trackDoorsPlaced: number;
  pathDoorways: number;
  roofZ: number;
  totalCost: number;
}> {
  const {
    footprint,
    rideId,
    palette,
    primaryColour,
    secondaryColour,
    requestedTiers,
    budget,
    includePortalHeaders,
    useTrackDoors,
    roofDir,
    floorOverrideZ,
  } = opts;

  if (palette.wallIndex === null || footprint.size === 0 || budget <= 0) {
    return {
      wallsPlaced: 0,
      roofsPlaced: 0,
      trackPortals: 0,
      trackDoorsPlaced: 0,
      pathDoorways: 0,
      roofZ: 0,
      totalCost: 0,
    };
  }

  interface PerimeterEdgeInfo {
    x: number;
    y: number;
    edge: number;
    nx: number;
    ny: number;
    groundZ: number;
    portals: PortalBand[];
  }

  const coords: Array<{ x: number; y: number; floorZ: number }> = [];
  const perimeterEdges: PerimeterEdgeInfo[] = [];
  let minFloorZ = Infinity;
  let maxElementClearZ = 0;
  let maxPortalHighZ = 0;
  let trackPortals = 0;
  let pathDoorways = 0;

  for (const key of footprint) {
    const [x, y] = key.split(",").map(Number);
    const surf = getSurfaceElement(x, y);
    if (!surf || !surf.hasOwnership) continue;
    // Always ground perimeter walls down to terrain/water level so elevated stations & tracks sit on real
    // foundation walls rather than floating in midair!
    const rawGround = Math.max(surf.baseZ, surf.waterHeight);
    coords.push({ x, y, floorZ: rawGround });
    if (rawGround < minFloorZ) minFloorZ = rawGround;

    const obsClear = getMaxElementClearanceZ(x, y, rawGround);
    if (obsClear > maxElementClearZ) maxElementClearZ = obsClear;

    for (let edge = 0; edge < 4; edge++) {
      const nx = x + DirectionDelta[edge].dx;
      const ny = y + DirectionDelta[edge].dy;
      if (footprint.has(`${nx},${ny}`)) continue;
      const portals = detectBoundaryPortals(x, y, edge, nx, ny, rideId);
      for (const p of portals) {
        if (p.highZ > maxPortalHighZ) maxPortalHighZ = p.highZ;
        if (p.kind === "track") trackPortals++;
        else pathDoorways++;
      }
      perimeterEdges.push({ x, y, edge, nx, ny, groundZ: rawGround, portals });
    }
  }

  if (coords.length === 0 || !Number.isFinite(minFloorZ)) {
    return {
      wallsPlaced: 0,
      roofsPlaced: 0,
      trackPortals: 0,
      trackDoorsPlaced: 0,
      pathDoorways: 0,
      roofZ: 0,
      totalCost: 0,
    };
  }

  let totalCost = 0;
  let wallsPlaced = 0;
  let roofsPlaced = 0;
  let trackDoorsPlaced = 0;
  let wallStepZ = 16;

  // Probe true wall height by placing the very first solid ground-anchored perimeter wall
  const sortedEdges = [
    ...perimeterEdges.filter((e) => e.portals.length === 0),
    ...perimeterEdges.filter((e) => e.portals.length > 0),
  ];
  const alreadyPlacedFirst = new Set<string>();
  let solidEdgesGrounded = 0;
  for (const pe of sortedEdges) {
    if (pe.portals.length > 0 || totalCost >= budget) break;
    const probe = await placeWallWithFallback(
      pe.x,
      pe.y,
      pe.groundZ,
      pe.edge,
      palette.wallIndex,
      primaryColour,
      secondaryColour,
      true
    );
    if (probe.ok) {
      wallsPlaced++;
      solidEdgesGrounded++;
      totalCost += probe.cost;
      if (probe.clearanceZ > pe.groundZ) {
        wallStepZ = probe.clearanceZ - pe.groundZ;
      }
      alreadyPlacedFirst.add(`${pe.x},${pe.y},${pe.edge}`);
      break;
    }
  }

  // Compute uniform building roofline flush with wall tiers, clearing all tracks/booths AND fitting header courses above portals!
  const refFloorZ = floorOverrideZ !== undefined ? Math.max(minFloorZ, floorOverrideZ) : minFloorZ;
  const headerAllowance = includePortalHeaders && maxPortalHighZ > 0 ? maxPortalHighZ + wallStepZ : 0;
  const rawTargetRoofZ = Math.max(maxElementClearZ, refFloorZ + requestedTiers * wallStepZ, headerAllowance);
  const roofSteps = Math.max(1, Math.ceil((rawTargetRoofZ - minFloorZ) / wallStepZ));
  const roofZ = minFloorZ + roofSteps * wallStepZ;

  // Build every perimeter wall column cleanly from groundZ up to roofZ, skipping portal openings!
  let topCourseWalls = 0;
  for (const pe of sortedEdges) {
    if (totalCost >= budget) break;
    const edgeKey = `${pe.x},${pe.y},${pe.edge}`;

    // Never place floating header walls above a portal if no solid vertical walls exist to support the facade!
    if (pe.portals.length > 0 && solidEdgesGrounded === 0) continue;

    // Optional animated swinging track door on dark rides / car rides when supported by OpenRCT2!
    if (useTrackDoors && palette.doorIndex !== null && pe.portals.length > 0 && totalCost < budget) {
      for (const p of pe.portals) {
        if (p.kind !== "track" || p.trackZ === undefined) continue;
        const w = tileToWorld(pe.x, pe.y);
        const dRes = await executeActionAsync("wallplace", {
          x: w.x,
          y: w.y,
          z: p.trackZ,
          object: palette.doorIndex,
          edge: pe.edge,
          primaryColour,
          secondaryColour,
          tertiaryColour: 0,
        });
        if (dRes.ok) {
          trackDoorsPlaced++;
          wallsPlaced++;
          totalCost += dRes.cost ?? 0;
        }
      }
    }

    const startZ = alreadyPlacedFirst.has(edgeKey) ? pe.groundZ + wallStepZ : pe.groundZ;
    if (alreadyPlacedFirst.has(edgeKey) && pe.groundZ + wallStepZ >= roofZ) {
      topCourseWalls++;
    }
    // Stack wall courses from ground up to roofZ
    let curZ = startZ;
    let edgePlacedGround = alreadyPlacedFirst.has(edgeKey);
    let safety = 0;
    while (curZ < roofZ && totalCost < budget && safety < 16) {
      safety++;
      const topZ = curZ + wallStepZ;
      // Check whether [curZ, topZ) intersects any portal/doorway opening band
      const blockingPortal = pe.portals.find((p) => curZ < p.highZ && topZ > p.lowZ);
      if (blockingPortal) {
        if (curZ < blockingPortal.highZ) {
          curZ = blockingPortal.highZ;
          continue;
        }
        curZ += wallStepZ;
        continue;
      }

      // Align final course flush beneath roofZ if it doesn't dip into any portal!
      let placeZ = curZ;
      if (placeZ + wallStepZ > roofZ) {
        const flushZ = roofZ - wallStepZ;
        const flushBlocked = pe.portals.some((p) => flushZ < p.highZ && roofZ > p.lowZ);
        if (flushZ >= pe.groundZ && !flushBlocked) {
          placeZ = flushZ;
        } else {
          break;
        }
      }

      const allowNeighbor = pe.portals.every((p) => placeZ >= p.highZ || placeZ + wallStepZ <= p.lowZ);
      const res = await placeWallWithFallback(
        pe.x,
        pe.y,
        placeZ,
        pe.edge,
        palette.wallIndex,
        primaryColour,
        secondaryColour,
        allowNeighbor
      );
      if (res.ok) {
        wallsPlaced++;
        totalCost += res.cost;
        if (placeZ === pe.groundZ && pe.portals.length === 0 && !edgePlacedGround) {
          edgePlacedGround = true;
          solidEdgesGrounded++;
        }
        const nextZ = Math.max(placeZ + wallStepZ, res.clearanceZ);
        if (nextZ >= roofZ) topCourseWalls++;
        curZ = nextZ;
      } else {
        curZ = placeZ + wallStepZ;
      }
    }
  }

  // Cap the building footprint ONLY if real supporting walls actually reached roofZ (zero floating roofs!),
  // and place every roof strictly flush at roofZ (never elevating isolated tiles above the wall line)!
  if (palette.roofIndex !== null && topCourseWalls >= 2) {
    for (const c of coords) {
      if (totalCost >= budget) break;
      const w = tileToWorld(c.x, c.y);
      const rRes = await executeActionAsync("smallsceneryplace", {
        x: w.x,
        y: w.y,
        z: roofZ,
        direction: roofDir & 3,
        object: palette.roofIndex,
        quadrant: 0,
        primaryColour,
        secondaryColour,
        tertiaryColour: 0,
      });
      if (rRes.ok) {
        roofsPlaced++;
        totalCost += rRes.cost ?? 0;
      }
    }
  }

  return { wallsPlaced, roofsPlaced, trackPortals, trackDoorsPlaced, pathDoorways, roofZ, totalCost };
}

function findBestTrackPassthroughBox(
  rideId: number,
  nonStationTiles: Array<{ x: number; y: number; baseZ: number; clearanceZ: number; dir: number }>,
  trackTileMap: Map<string, Array<{ x: number; y: number; baseZ: number; clearanceZ: number; isStation: boolean }>>,
  boxW: number,
  boxH: number
): { minX: number; minY: number; maxX: number; maxY: number; dir: number } | null {
  if (nonStationTiles.length < 2) return null;

  let best: { minX: number; minY: number; maxX: number; maxY: number; dir: number; score: number } | null = null;
  const seenBoxes = new Set<string>();

  for (const anchor of nonStationTiles) {
    const minX = clamp(anchor.x - Math.floor(boxW / 2), 1, map.size.x - boxW - 1);
    const minY = clamp(anchor.y - Math.floor(boxH / 2), 1, map.size.y - boxH - 1);
    const maxX = minX + boxW - 1;
    const maxY = minY + boxH - 1;
    const boxKey = `${minX},${minY},${maxX},${maxY}`;
    if (seenBoxes.has(boxKey)) continue;
    seenBoxes.add(boxKey);

    let ownedCount = 0;
    let totalTiles = 0;
    let rideTrackCount = 0;
    let hasStation = false;
    let hasOtherRide = false;
    let existingWalls = 0;
    let pathTiles = 0;
    let minTrackZ = Infinity;
    let maxTrackClearZ = 0;
    let minSurfZ = Infinity;
    let trackPortals = 0;

    for (let x = minX; x <= maxX; x++) {
      for (let y = minY; y <= maxY; y++) {
        totalTiles++;
        const surf = getSurfaceElement(x, y);
        if (!surf || !surf.hasOwnership) continue;
        ownedCount++;
        const gz = Math.max(surf.baseZ, surf.waterHeight);
        if (gz < minSurfZ) minSurfZ = gz;
        if (tileHasOtherRide(x, y, rideId)) hasOtherRide = true;
        if (tileHasAnyWall(x, y)) existingWalls++;
        if (tileHasAnyFootpath(x, y)) pathTiles++;

        const arr = trackTileMap.get(`${x},${y}`);
        if (arr) {
          for (const t of arr) {
            if (t.isStation) hasStation = true;
            else rideTrackCount++;
            if (t.baseZ < minTrackZ) minTrackZ = t.baseZ;
            if (t.clearanceZ > maxTrackClearZ) maxTrackClearZ = t.clearanceZ;
          }
          // Count boundary crossings where this ride's track enters/exits the box
          for (let edge = 0; edge < 4; edge++) {
            const nx = x + DirectionDelta[edge].dx;
            const ny = y + DirectionDelta[edge].dy;
            if (nx >= minX && nx <= maxX && ny >= minY && ny <= maxY) continue;
            const nArr = trackTileMap.get(`${nx},${ny}`);
            if (nArr && nArr.some((nt) => arr.some((it) => Math.abs(it.baseZ - nt.baseZ) <= 32))) {
              trackPortals++;
            }
          }
        }
      }
    }

    if (ownedCount < Math.ceil(totalTiles * 0.75) || rideTrackCount < 2 || hasStation || hasOtherRide) {
      continue;
    }
    const verticalSpread = maxTrackClearZ - minTrackZ;
    const heightAboveGround = minTrackZ - minSurfZ;
    if (verticalSpread > 96 || heightAboveGround > 96) continue;

    let score = 0;
    if (trackPortals >= 2) score += 80;
    else if (trackPortals === 1) score += 20;
    score += Math.min(rideTrackCount, 8) * 12;
    score += ownedCount === totalTiles ? 25 : 0;
    score -= existingWalls * 35; // strongly prefer fresh undecorated track sections!
    score -= pathTiles * 10;
    score -= Math.max(0, heightAboveGround - 16) * 0.8;
    score -= Math.max(0, verticalSpread - 32) * 0.6;

    if (best === null || score > best.score) {
      best = { minX, minY, maxX, maxY, dir: anchor.dir, score };
    }
  }

  return best ? { minX: best.minX, minY: best.minY, maxX: best.maxX, maxY: best.maxY, dir: best.dir } : null;
}

function selectArchitecturePalette(
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
  sceneryGroupFilter: string | null,
  explicitWall: number | null,
  explicitRoof: number | null,
  purpose: "building" | "enclosure"
): ArchitecturePalette {
  let sandTiles = 0;
  let snowTiles = 0;
  let grassTiles = 0;
  for (let x = minX; x <= maxX; x++) {
    for (let y = minY; y <= maxY; y++) {
      const surf = getSurfaceElement(x, y);
      if (!surf || !surf.hasOwnership) continue;
      try {
        const sObj = objectManager.getObject("terrain_surface", surf.surfaceStyle);
        const sLabel = `${sObj?.name ?? ""} ${sObj?.identifier ?? ""}`.toLowerCase();
        if (sLabel.includes("sand")) sandTiles++;
        else if (sLabel.includes("ice") || sLabel.includes("snow")) snowTiles++;
        else grassTiles++;
      } catch {
        grassTiles++;
      }
    }
  }
  const detectedBiome: "desert" | "snow" | "temperate" =
    sandTiles > grassTiles && sandTiles >= snowTiles
      ? "desert"
      : snowTiles > grassTiles && snowTiles > sandTiles
        ? "snow"
        : "temperate";

  const groupByItemId = new Map<string, string[]>();
  try {
    for (const grp of objectManager.getAllObjects("scenery_group")) {
      for (const id of grp.items) {
        const arr = groupByItemId.get(id);
        if (arr) arr.push(grp.name);
        else groupByItemId.set(id, [grp.name]);
      }
    }
  } catch {
    // ignore
  }

  let wallIndex: number | null = explicitWall;
  let wallName: string | null = null;
  let doorIndex: number | null = null;
  let doorName: string | null = null;
  let bestDoorScore = -1e9;
  for (const w of objectManager.getAllObjects("wall")) {
    if (!park.research.isObjectResearched("wall", w.index)) continue;
    const groups = groupByItemId.get(w.identifier) ?? [];
    const label = `${w.name} ${w.identifier} ${groups.join(" ")}`.toLowerCase();
    if (
      (label.includes("door") || label.includes("portcullis") || label.includes("gate")) &&
      !label.includes("fence") &&
      !label.includes("sign")
    ) {
      let dScore = 20;
      if (sceneryGroupFilter && groups.some((g) => g.toLowerCase().includes(sceneryGroupFilter))) {
        dScore += 100;
      }
      if (label.includes("door")) dScore += 15;
      if (detectedBiome === "desert" && (label.includes("egypt") || label.includes("wood") || label.includes("mine"))) {
        dScore += 15;
      } else if (
        detectedBiome === "temperate" &&
        (label.includes("wood") || label.includes("castle") || label.includes("stone"))
      ) {
        dScore += 15;
      }
      if (dScore > bestDoorScore) {
        bestDoorScore = dScore;
        doorIndex = w.index;
        doorName = w.name;
      }
    }
  }

  if (wallIndex !== null) {
    try {
      wallName = objectManager.getObject("wall", wallIndex)?.name ?? null;
    } catch {
      wallName = null;
    }
  } else {
    let bestScore = -1e9;
    for (const w of objectManager.getAllObjects("wall")) {
      if (!park.research.isObjectResearched("wall", w.index)) continue;
      const groups = groupByItemId.get(w.identifier) ?? [];
      const label = `${w.name} ${w.identifier} ${groups.join(" ")}`.toLowerCase();
      let score = 0;
      if (sceneryGroupFilter && groups.some((g) => g.toLowerCase().includes(sceneryGroupFilter))) {
        score += 100;
      }
      const isFenceOrHedge =
        label.includes("fence") ||
        label.includes("hedge") ||
        label.includes("railing") ||
        label.includes("barbed") ||
        label.includes("chain") ||
        label.includes("post") ||
        label.includes("rope");
      const isDoorOrGate = label.includes("door") || label.includes("gate") || label.includes("sign");
      const isSolidWall =
        label.includes("wall") ||
        label.includes("brick") ||
        label.includes("stone") ||
        label.includes("castle") ||
        label.includes("timber") ||
        label.includes("mud") ||
        label.includes("adobe") ||
        label.includes("sandstone") ||
        label.includes("roman") ||
        label.includes("egypt") ||
        label.includes("glass") ||
        label.includes("corrugated") ||
        label.includes("log");

      if (purpose === "building") {
        if (isSolidWall) score += 40;
        if (isFenceOrHedge) score -= 25;
        if (isDoorOrGate) score -= 40;
      } else {
        if (isFenceOrHedge) score += 35;
        if (isSolidWall) score += 15;
        if (isDoorOrGate) score -= 40;
      }

      if (detectedBiome === "desert") {
        if (
          label.includes("egypt") ||
          label.includes("sand") ||
          label.includes("mud") ||
          label.includes("adobe") ||
          label.includes("brick") ||
          label.includes("stone") ||
          label.includes("roman") ||
          label.includes("mine") ||
          label.includes("wood")
        ) {
          score += 20;
        }
        if (label.includes("ice") || label.includes("snow")) score -= 50;
      } else if (detectedBiome === "snow") {
        if (label.includes("snow") || label.includes("ice") || label.includes("log") || label.includes("stone")) {
          score += 20;
        }
      } else {
        if (label.includes("wood") || label.includes("brick") || label.includes("stone") || label.includes("castle")) {
          score += 15;
        }
        if (label.includes("ice") || label.includes("snow")) score -= 30;
      }

      if (score > bestScore) {
        bestScore = score;
        wallIndex = w.index;
        wallName = w.name;
      }
    }
  }

  let roofIndex: number | null = explicitRoof;
  let roofName: string | null = null;
  let focalIndex: number | null = null;
  if (roofIndex !== null) {
    try {
      roofName = objectManager.getObject("small_scenery", roofIndex)?.name ?? null;
    } catch {
      roofName = null;
    }
  }

  let bestRoofScore = -1e9;
  for (const s of objectManager.getAllObjects("small_scenery")) {
    if (!park.research.isObjectResearched("small_scenery", s.index)) continue;
    const groups = groupByItemId.get(s.identifier) ?? [];
    const label = `${s.name} ${s.identifier} ${groups.join(" ")}`.toLowerCase();
    if (
      focalIndex === null &&
      !label.includes("fountain") &&
      (label.includes("statue") ||
        label.includes("obelisk") ||
        label.includes("spire") ||
        label.includes("tower") ||
        label.includes("lamp") ||
        label.includes("lantern") ||
        label.includes("torch"))
    ) {
      focalIndex = s.index;
    }
    if (roofIndex !== null) continue;
    const isRoof =
      label.includes("roof") ||
      label.includes("canopy") ||
      label.includes("awning") ||
      label.includes("thatch") ||
      label.includes("dome") ||
      label.includes("battlement") ||
      label.includes("crenellation") ||
      label.includes("pagoda");
    if (!isRoof) continue;

    let score = 20;
    if (sceneryGroupFilter && groups.some((g) => g.toLowerCase().includes(sceneryGroupFilter))) {
      score += 100;
    }
    // Prefer flat/full roofs over half/corner pieces for clean uniform coverage
    if (label.includes("corner") || label.includes("slope") || label.includes("half")) score -= 10;
    if (label.includes("flat") || label.includes("tile") || label.includes("wood") || label.includes("corrugated")) {
      score += 12;
    }
    if (
      detectedBiome === "desert" &&
      (label.includes("egypt") || label.includes("sand") || label.includes("roman") || label.includes("tile"))
    ) {
      score += 15;
    }
    if (score > bestRoofScore) {
      bestRoofScore = score;
      roofIndex = s.index;
      roofName = s.name;
    }
  }

  // Biome-harmonious building colors
  const primaryColour = detectedBiome === "desert" ? 20 : detectedBiome === "snow" ? 2 : 14;
  const secondaryColour = detectedBiome === "desert" ? 22 : detectedBiome === "snow" ? 1 : 2;

  return {
    detectedBiome,
    wallIndex,
    wallName,
    doorIndex,
    doorName,
    roofIndex,
    roofName,
    focalIndex,
    primaryColour,
    secondaryColour,
  };
}
