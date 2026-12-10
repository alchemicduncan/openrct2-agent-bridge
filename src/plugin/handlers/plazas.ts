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
import { clamp, executeActionAsync, getSurfaceElement, requireNumber, resolveSurfaceZ } from "../helpers.js";
import { getDefaultEntranceStyle, resolvePathStyleAt } from "../path-connect.js";
import { executeHeightAwareFootpath } from "../path-router.js";
import {
  getMaxElementClearanceZ,
  isTileClearForBuilding,
  placeWallWithFallback,
  selectArchitecturePalette,
  tileHasAnyFootpath,
} from "./architecture.js";
import { classifyAdditionKind, classifySceneryCategory } from "./catalog.js";

export function createPlazaHandlers(state: BridgeState) {
  return {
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
