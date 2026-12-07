import { DirectionDelta, tileToWorld, worldToTile } from "../../protocol/constants.js";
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
        params.style === "forest" || params.style === "plaza" || params.style === "themed"
          ? params.style
          : "garden";
      const sceneryGroupFilter =
        typeof params.scenery_group === "string" && params.scenery_group.trim().length > 0
          ? params.scenery_group.trim().toLowerCase()
          : null;
      const density =
        params.density === "light" || params.density === "lush" ? params.density : "medium";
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
                const slot = ((x * 3 + y) % 3 + 3) % 3;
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
      const biomeTrees =
        detectedBiome === "desert" && desertTrees.length > 0 ? desertTrees : trees;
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
  };
}
