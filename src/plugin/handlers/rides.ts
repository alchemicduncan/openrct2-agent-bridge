import {
  DirectionDelta,
  FLAT_RIDE_SPECS,
  RIDE_MODE_NAME_BY_ID,
  RIDE_TYPE_CATALOG,
  RideSetSettingCode,
  RideStatusCode,
  TrackElemType,
  advanceTrackCursor,
  tileToWorld,
  worldToTile,
  type RideSetSettingName,
  type RideStatusName,
} from "../../protocol/constants.js";
import {
  computeValidBoothSlots,
  type PlacedTrackTile,
  type ValidBoothSlot,
} from "../../protocol/entrances.js";
import { JsonRpcErrorCode } from "../../protocol/jsonrpc.js";
import type { RideDetailsResult, RideStationInfo, RideSummary } from "../../protocol/methods.js";
import { BridgeRpcError, type BridgeState } from "../config.js";
import {
  clamp,
  executeActionAsync,
  queryActionAsync,
  requireBoolean,
  requireNumber,
  requireString,
  resolveSurfaceZ,
} from "../helpers.js";
import {
  applyRideAppearance,
  autoConnectBoothPath,
  computeRecommendedQueueLength,
  getDefaultEntranceStyle,
  isFlatOwnedClearForPath,
  pickDefaultPaletteForRide,
  tileHasFootpath,
} from "../path-connect.js";
import { checkRideReachability } from "../path-router.js";

function mapStation(st: RideStation, idx: number): RideStationInfo {
  const start = st.start
    ? { ...worldToTile(st.start.x, st.start.y), z: st.start.z }
    : null;
  const entrance = st.entrance
    ? {
        ...worldToTile(st.entrance.x, st.entrance.y),
        z: st.entrance.z,
        direction: st.entrance.direction,
      }
    : null;
  const exit = st.exit
    ? {
        ...worldToTile(st.exit.x, st.exit.y),
        z: st.exit.z,
        direction: st.exit.direction,
      }
    : null;
  return {
    station_index: idx,
    start,
    entrance,
    exit,
    length: st.length,
    queue_time: st.queueTime,
  };
}

function summarizeRide(r: Ride): RideSummary {
  return {
    id: r.id,
    name: r.name,
    type: r.type,
    category: RIDE_TYPE_CATALOG[r.type]?.category ?? r.classification,
    object_identifier: r.object?.identifier ?? "",
    object_name: r.object?.name ?? "",
    classification: r.classification,
    status: r.status,
    price: r.price.slice(),
    excitement: r.excitement,
    intensity: r.intensity,
    nausea: r.nausea,
    total_customers: r.totalCustomers,
    guest_count: r.guestCount,
    total_profit: r.totalProfit,
    income_per_hour: r.incomePerHour,
    profit: r.profit,
    running_cost: r.runningCost,
    value: r.value,
    age: r.age,
    downtime: r.downtime,
    reliability: r.reliability,
    inspection_interval: r.inspectionInterval,
    stations: r.stations
      .map((st, idx) => mapStation(st, idx))
      .filter((st) => st.start !== null || st.entrance !== null || st.exit !== null),
  };
}

function findAdjacentPathDirectionForStall(tileX: number, tileY: number, z: number): number | null {
  // Verified against TrackPlaceAction.cpp: FlatTrack1x1A has entranceConnectionNE (bit 0),
  // so a stall at direction `d` connects to the adjacent footpath at `tile + DirectionDelta[d]`.
  for (let d = 0; d < 4; d++) {
    const delta = DirectionDelta[d];
    const nx = tileX + delta.dx;
    const ny = tileY + delta.dy;
    if (nx < 0 || ny < 0 || nx >= map.size.x || ny >= map.size.y) continue;
    const tile = map.getTile(nx, ny);
    for (let i = 0; i < tile.numElements; i++) {
      const el = tile.getElement(i);
      if (el.type === "footpath" && !el.isGhost && !el.isQueue && Math.abs(el.baseZ - z) <= 16) {
        return d;
      }
    }
  }
  return null;
}

function isStationTrackType(trackType: number): boolean {
  return (
    trackType === TrackElemType.BeginStation ||
    trackType === TrackElemType.MiddleStation ||
    trackType === TrackElemType.EndStation
  );
}

function formatBoothSlot(s: ValidBoothSlot) {
  return {
    tile_x: s.tile_x,
    tile_y: s.tile_y,
    direction: s.direction,
    path_tile_x: s.path_tile_x,
    path_tile_y: s.path_tile_y,
  };
}

/**
 * Scan the map for all non-ghost track elements belonging to `rideId` around `station`
 * and return the exact OpenRCT2-valid entrance/exit booth slots (matching `Construction.cpp`).
 */
function getValidBoothSlotsForRide(rideId: number, station: number): ValidBoothSlot[] {
  const ride = map.getRide(rideId);
  if (!ride) {
    throw new BridgeRpcError(JsonRpcErrorCode.InvalidParams, `Ride ${rideId} not found.`);
  }

  const collectInBox = (minX: number, maxX: number, minY: number, maxY: number): PlacedTrackTile[] => {
    const tiles: PlacedTrackTile[] = [];
    for (let x = minX; x <= maxX; x++) {
      for (let y = minY; y <= maxY; y++) {
        const tile = map.getTile(x, y);
        for (let i = 0; i < tile.numElements; i++) {
          const el = tile.getElement(i);
          if (el.type !== "track" || el.isGhost || el.ride !== rideId) continue;

          // Only access `el.station` on actual coaster station pieces to avoid OpenRCT2 plugin log warnings.
          let effectiveTrackType = el.trackType;
          if (isStationTrackType(el.trackType)) {
            if (el.station !== station) {
              // Keep tile in occupied set so booths can't overlap another station, but emit no slots for `station`.
              effectiveTrackType = TrackElemType.Flat;
            }
          } else if (station !== 0) {
            // Flat rides and mazes only attach entrances to station 0.
            effectiveTrackType = TrackElemType.Flat;
          }

          tiles.push({
            tile_x: x,
            tile_y: y,
            z: el.baseZ,
            track_type: effectiveTrackType,
            sequence: el.sequence ?? 0,
            direction: el.direction,
          });
        }
      }
    }
    return tiles;
  };

  let trackTiles: PlacedTrackTile[] = [];
  const st = ride.stations[station];
  if (st?.start) {
    const center = worldToTile(st.start.x, st.start.y);
    const radius = 12;
    trackTiles = collectInBox(
      Math.max(0, center.tile_x - radius),
      Math.min(map.size.x - 1, center.tile_x + radius),
      Math.max(0, center.tile_y - radius),
      Math.min(map.size.y - 1, center.tile_y + radius)
    );
  }
  if (trackTiles.length === 0) {
    trackTiles = collectInBox(0, map.size.x - 1, 0, map.size.y - 1);
  }

  return computeValidBoothSlots(trackTiles).filter(
    (s) => s.tile_x >= 1 && s.tile_y >= 1 && s.tile_x < map.size.x - 1 && s.tile_y < map.size.y - 1
  );
}

function collectNearbyNormalPaths(centerX: number, centerY: number, rideZ: number, radius: number): Array<{ x: number; y: number }> {
  const paths: Array<{ x: number; y: number }> = [];
  const minX = Math.max(1, centerX - radius);
  const maxX = Math.min(map.size.x - 2, centerX + radius);
  const minY = Math.max(1, centerY - radius);
  const maxY = Math.min(map.size.y - 2, centerY + radius);
  for (let x = minX; x <= maxX; x++) {
    for (let y = minY; y <= maxY; y++) {
      if (tileHasFootpath(x, y, rideZ, false)) {
        paths.push({ x, y });
      }
    }
  }
  return paths;
}

export function createRideHandlers(state: BridgeState) {
  return {
    list_rides(): { rides: RideSummary[] } {
      state.requireReadable();
      return {
        rides: map.rides.map((r) => summarizeRide(r)),
      };
    },

    get_ride_details(params: Record<string, unknown>): RideDetailsResult {
      state.requireReadable();
      const rideId = Math.trunc(requireNumber(params, "ride_id"));
      const ride = map.getRide(rideId);
      if (!ride) {
        throw new BridgeRpcError(JsonRpcErrorCode.InvalidParams, `Ride ${rideId} not found.`);
      }

      let trackPieceCount = 0;
      let hasOnRidePhoto = false;
      let hasBlockBrakes = false;
      const firstStation = ride.stations[0];
      if (firstStation?.start) {
        const startTile = worldToTile(firstStation.start.x, firstStation.start.y);
        const tile = map.getTile(startTile.tile_x, startTile.tile_y);
        for (let i = 0; i < tile.numElements; i++) {
          const el = tile.getElement(i);
          if (el.type === "track" && el.ride === ride.id) {
            const iter = map.getTrackIterator({ x: firstStation.start.x, y: firstStation.start.y }, i);
            if (iter) {
              const seen = new Set<string>();
              let safety = 0;
              while (safety++ < 2000) {
                const pos = iter.position;
                const key = `${pos.x},${pos.y},${pos.z},${pos.direction}`;
                if (seen.has(key)) break;
                seen.add(key);
                trackPieceCount++;
                const seg = iter.segment;
                if (seg) {
                  if (seg.type === TrackElemType.OnRidePhoto) hasOnRidePhoto = true;
                  if (seg.type === TrackElemType.BlockBrakes || seg.type === 338) hasBlockBrakes = true;
                }
                if (!iter.next()) break;
              }
            }
            break;
          }
        }
      }

      const meta = RIDE_TYPE_CATALOG[ride.type];
      let musicName: string | null = null;
      try {
        const musicObj = objectManager.getObject("music", ride.music);
        musicName = musicObj ? musicObj.name : null;
      } catch {
        musicName = null;
      }

      return {
        ...summarizeRide(ride),
        mode: ride.mode,
        mode_name: RIDE_MODE_NAME_BY_ID[ride.mode] ?? `mode_${ride.mode}`,
        supported_modes: meta
          ? meta.ride_modes.map((id) => ({ id, name: RIDE_MODE_NAME_BY_ID[id] ?? `mode_${id}` }))
          : [],
        operating_range:
          meta && meta.operating_max > 0 ? { min: meta.operating_min, max: meta.operating_max } : null,
        depart_flags: ride.departFlags,
        min_waiting_time: ride.minimumWaitingTime,
        max_waiting_time: ride.maximumWaitingTime,
        min_lift_hill_speed: ride.minLiftHillSpeed,
        lift_hill_speed: ride.liftHillSpeed,
        max_lift_hill_speed: ride.maxLiftHillSpeed,
        music: ride.music,
        music_name: musicName,
        allow_music: meta?.allow_music ?? false,
        station_style: ride.stationStyle,
        satisfaction: ride.satisfaction,
        popularity: ride.popularity,
        num_vehicles: ride.vehicles.length,
        min_cars_per_train: ride.object?.minCarsInTrain ?? null,
        max_cars_per_train: ride.object?.maxCarsInTrain ?? null,
        has_on_ride_photo: hasOnRidePhoto,
        has_block_brakes: hasBlockBrakes,
        photo_price: hasOnRidePhoto && ride.price.length > 1 ? ride.price[1] : null,
        recommended_queue_length: computeRecommendedQueueLength(ride),
        track_piece_count: trackPieceCount,
      };
    },

    async build_stall(params: Record<string, unknown>) {
      state.requireWritable();
      const rideType = Math.trunc(requireNumber(params, "ride_type"));
      const rideObject = Math.trunc(requireNumber(params, "ride_object"));
      const tileX = Math.trunc(requireNumber(params, "tile_x"));
      const tileY = Math.trunc(requireNumber(params, "tile_y"));
      const z = resolveSurfaceZ(tileX, tileY, typeof params.z === "number" ? params.z : undefined);
      let direction: number;
      if (typeof params.direction === "number" && params.auto_face_path !== true) {
        direction = Math.trunc(params.direction) & 3;
      } else {
        const autoDir = params.auto_face_path !== false ? findAdjacentPathDirectionForStall(tileX, tileY, z) : null;
        direction = autoDir !== null ? autoDir : (typeof params.direction === "number" ? Math.trunc(params.direction) & 3 : 0);
      }
      const spec = FLAT_RIDE_SPECS[rideType];
      const trackType = spec ? spec.track_type : TrackElemType.FlatTrack1x1A;

      const createRes = await executeActionAsync("ridecreate", {
        rideType,
        rideObject,
        entranceObject: getDefaultEntranceStyle(),
        colour1: 0,
        colour2: 0,
        inspectionInterval: 2,
      });

      if (!createRes.ok || typeof createRes.result?.ride !== "number") {
        state.recordActivity({
          method: "build_stall",
          summary: createRes.error_message ?? "ridecreate failed",
          ok: false,
          tile_x: tileX,
          tile_y: tileY,
          z,
        });
        return createRes;
      }

      const rideId = createRes.result.ride as number;
      const world = tileToWorld(tileX, tileY);
      const placeRes = await executeActionAsync("trackplace", {
        x: world.x,
        y: world.y,
        z,
        direction,
        ride: rideId,
        trackType,
        rideType,
        brakeSpeed: 0,
        colour: 0,
        seatRotation: 0,
        trackPlaceFlags: 0,
        isFromTrackDesign: false,
      });

      if (!placeRes.ok) {
        await executeActionAsync("ridedemolish", { ride: rideId, modifyType: 0 });
        state.recordActivity({
          method: "build_stall",
          summary: placeRes.error_message ?? "trackplace failed (rolled back)",
          ok: false,
          tile_x: tileX,
          tile_y: tileY,
          z,
        });
        return { ...placeRes, ride_id: rideId, rolled_back: true };
      }

      if (typeof params.name === "string" && params.name.length > 0) {
        await executeActionAsync("ridesetname", { ride: rideId, name: params.name });
      }
      if (typeof params.price === "number") {
        await executeActionAsync("ridesetprice", {
          ride: rideId,
          price: Math.trunc(params.price),
          isPrimaryPrice: true,
        });
      }
      if (params.open !== false) {
        await executeActionAsync("ridesetstatus", { ride: rideId, status: RideStatusCode.open });
      }

      const rideObj = map.getRide(rideId);
      state.recordActivity({
        method: "build_stall",
        summary: `${rideObj?.name ?? `Ride #${rideId}`} cost=${placeRes.cost ?? 0}`,
        ok: true,
        tile_x: tileX,
        tile_y: tileY,
        z,
      });

      return { ...placeRes, ride_id: rideId, direction };
    },

    async build_flat_ride(params: Record<string, unknown>) {
      state.requireWritable();
      const rideType = Math.trunc(requireNumber(params, "ride_type"));
      const rideObject = Math.trunc(requireNumber(params, "ride_object"));
      const tileX = Math.trunc(requireNumber(params, "tile_x"));
      const tileY = Math.trunc(requireNumber(params, "tile_y"));
      const z = resolveSurfaceZ(tileX, tileY, typeof params.z === "number" ? params.z : undefined);
      const direction = typeof params.direction === "number" ? Math.trunc(params.direction) & 3 : 0;
      const autoConnectPaths = params.auto_connect_paths !== false;

      const hasEntX = typeof params.entrance_tile_x === "number";
      const hasEntY = typeof params.entrance_tile_y === "number";
      const hasExitX = typeof params.exit_tile_x === "number";
      const hasExitY = typeof params.exit_tile_y === "number";
      if (hasEntX !== hasEntY) {
        throw new BridgeRpcError(
          JsonRpcErrorCode.InvalidParams,
          "Provide both 'entrance_tile_x' and 'entrance_tile_y', or omit both for automatic placement."
        );
      }
      if (hasExitX !== hasExitY) {
        throw new BridgeRpcError(
          JsonRpcErrorCode.InvalidParams,
          "Provide both 'exit_tile_x' and 'exit_tile_y', or omit both for automatic placement."
        );
      }

      const spec = FLAT_RIDE_SPECS[rideType];
      const trackType =
        typeof params.track_type === "number"
          ? Math.trunc(params.track_type)
          : spec
            ? spec.track_type
            : TrackElemType.FlatTrack3x3;

      const createRes = await executeActionAsync("ridecreate", {
        rideType,
        rideObject,
        entranceObject: getDefaultEntranceStyle(),
        colour1: 0,
        colour2: 0,
        inspectionInterval: 2,
      });
      if (!createRes.ok || typeof createRes.result?.ride !== "number") {
        state.recordActivity({
          method: "build_flat_ride",
          summary: createRes.error_message ?? "ridecreate failed",
          ok: false,
          tile_x: tileX,
          tile_y: tileY,
          z,
        });
        return createRes;
      }

      const rideId = createRes.result.ride as number;
      const rollback = async (
        failRes: object & {
          error_message?: string;
          valid_slots?: Array<ReturnType<typeof formatBoothSlot>>;
        },
        actX = tileX,
        actY = tileY
      ) => {
        await executeActionAsync("ridedemolish", { ride: rideId, modifyType: 0 });
        state.recordActivity({
          method: "build_flat_ride",
          summary: String(failRes.error_message ?? "flat ride build failed (rolled back)"),
          ok: false,
          tile_x: actX,
          tile_y: actY,
          z,
        });
        return { ...failRes, ok: false, ride_id: rideId, rolled_back: true };
      };

      const world = tileToWorld(tileX, tileY);
      const placeRes = await executeActionAsync("trackplace", {
        x: world.x,
        y: world.y,
        z,
        direction,
        ride: rideId,
        trackType,
        rideType,
        brakeSpeed: 0,
        colour: 0,
        seatRotation: 0,
        trackPlaceFlags: 0,
        isFromTrackDesign: false,
      });

      if (!placeRes.ok) {
        return rollback(placeRes);
      }

      // Enumerate exact OpenRCT2-valid perimeter booth slots for the placed ride
      const validSlots = getValidBoothSlotsForRide(rideId, 0);
      if (validSlots.length < 2) {
        return rollback({
          error_message: `Ride placed at (${tileX},${tileY}) has fewer than 2 valid perimeter entrance/exit slots.`,
          valid_slots: validSlots.map(formatBoothSlot),
        });
      }

      // Filter to slots that pass OpenRCT2's live clearance/ownership check
      const buildableSlots: ValidBoothSlot[] = [];
      for (const slot of validSlots) {
        const sw = tileToWorld(slot.tile_x, slot.tile_y);
        const q = await queryActionAsync("rideentranceexitplace", {
          x: sw.x,
          y: sw.y,
          direction: slot.direction,
          ride: rideId,
          station: 0,
          isExit: false,
        });
        if (q.ok) {
          buildableSlots.push(slot);
        }
      }

      let entranceSlot: ValidBoothSlot | undefined;
      let exitSlot: ValidBoothSlot | undefined;

      if (hasEntX) {
        const ex = Math.trunc(params.entrance_tile_x as number);
        const ey = Math.trunc(params.entrance_tile_y as number);
        entranceSlot = validSlots.find((s) => s.tile_x === ex && s.tile_y === ey);
        if (!entranceSlot) {
          return rollback(
            {
              error_message: `Entrance tile (${ex},${ey}) is not adjacent to a valid connection edge of this ride. Omit entrance/exit coordinates for automatic placement, or choose from valid_slots.`,
              valid_slots: buildableSlots.slice(0, 12).map(formatBoothSlot),
            },
            ex,
            ey
          );
        }
      }

      if (hasExitX) {
        const xx = Math.trunc(params.exit_tile_x as number);
        const xy = Math.trunc(params.exit_tile_y as number);
        exitSlot = validSlots.find((s) => s.tile_x === xx && s.tile_y === xy);
        if (!exitSlot) {
          return rollback(
            {
              error_message: `Exit tile (${xx},${xy}) is not adjacent to a valid connection edge of this ride. Omit entrance/exit coordinates for automatic placement, or choose from valid_slots.`,
              valid_slots: buildableSlots.slice(0, 12).map(formatBoothSlot),
            },
            xx,
            xy
          );
        }
      }

      // Auto-select any omitted booth slot(s), preferring slots facing nearby footpaths cleanly
      if (!entranceSlot || !exitSlot) {
        const nearbyPaths = collectNearbyNormalPaths(tileX, tileY, z, 12);
        const scoreSlot = (s: ValidBoothSlot): number => {
          const directPath = tileHasFootpath(s.path_tile_x, s.path_tile_y, z, false);
          if (directPath) return 0;
          const canPlaceDoor = isFlatOwnedClearForPath(s.path_tile_x, s.path_tile_y, z);
          let minDist = 99;
          for (const p of nearbyPaths) {
            const d = Math.abs(p.x - s.path_tile_x) + Math.abs(p.y - s.path_tile_y);
            if (d < minDist) minDist = d;
          }
          return (canPlaceDoor ? 10 : 1000) + minDist * 10;
        };

        const slotScores = new Map<ValidBoothSlot, number>();
        for (const s of buildableSlots) {
          slotScores.set(s, scoreSlot(s));
        }

        const pairPenalty = (a: ValidBoothSlot, b: ValidBoothSlot): number => {
          let pen = 0;
          if (
            (a.path_tile_x === b.tile_x && a.path_tile_y === b.tile_y) ||
            (b.path_tile_x === a.tile_x && b.path_tile_y === a.tile_y)
          ) {
            pen += 500;
          }
          if (a.out_direction === b.out_direction) pen -= 5;
          const dist = Math.abs(a.tile_x - b.tile_x) + Math.abs(a.tile_y - b.tile_y);
          if (dist <= 2) pen -= 3;
          return pen;
        };

        if (!entranceSlot && !exitSlot) {
          let bestScore = Infinity;
          for (let i = 0; i < buildableSlots.length; i++) {
            for (let j = 0; j < buildableSlots.length; j++) {
              if (i === j) continue;
              const a = buildableSlots[i];
              const b = buildableSlots[j];
              const sc = (slotScores.get(a) ?? 0) + (slotScores.get(b) ?? 0) + pairPenalty(a, b);
              if (sc < bestScore) {
                bestScore = sc;
                entranceSlot = a;
                exitSlot = b;
              }
            }
          }
        } else if (!entranceSlot && exitSlot) {
          const fixedExit = exitSlot;
          let bestScore = Infinity;
          for (const cand of buildableSlots) {
            if (cand.tile_x === fixedExit.tile_x && cand.tile_y === fixedExit.tile_y) continue;
            const sc = (slotScores.get(cand) ?? 0) + pairPenalty(cand, fixedExit);
            if (sc < bestScore) {
              bestScore = sc;
              entranceSlot = cand;
            }
          }
        } else if (entranceSlot && !exitSlot) {
          const fixedEnt = entranceSlot;
          let bestScore = Infinity;
          for (const cand of buildableSlots) {
            if (cand.tile_x === fixedEnt.tile_x && cand.tile_y === fixedEnt.tile_y) continue;
            const sc = (slotScores.get(cand) ?? 0) + pairPenalty(fixedEnt, cand);
            if (sc < bestScore) {
              bestScore = sc;
              exitSlot = cand;
            }
          }
        }
      }

      if (!entranceSlot || !exitSlot) {
        return rollback({
          error_message: `Could not find 2 clear adjacent buildable tiles for entrance and exit booths around (${tileX},${tileY}).`,
          valid_slots: buildableSlots.slice(0, 12).map(formatBoothSlot),
        });
      }

      if (entranceSlot.tile_x === exitSlot.tile_x && entranceSlot.tile_y === exitSlot.tile_y) {
        return rollback({
          error_message: `Entrance and exit cannot occupy the same tile (${entranceSlot.tile_x},${entranceSlot.tile_y}).`,
          valid_slots: buildableSlots.slice(0, 12).map(formatBoothSlot),
        });
      }

      // Place entrance & exit using the exact OpenRCT2 inward-facing directions
      const entWorld = tileToWorld(entranceSlot.tile_x, entranceSlot.tile_y);
      const entRes = await executeActionAsync("rideentranceexitplace", {
        x: entWorld.x,
        y: entWorld.y,
        direction: entranceSlot.direction,
        ride: rideId,
        station: 0,
        isExit: false,
      });
      if (!entRes.ok) {
        return rollback(entRes, entranceSlot.tile_x, entranceSlot.tile_y);
      }

      const exitWorld = tileToWorld(exitSlot.tile_x, exitSlot.tile_y);
      const exitRes = await executeActionAsync("rideentranceexitplace", {
        x: exitWorld.x,
        y: exitWorld.y,
        direction: exitSlot.direction,
        ride: rideId,
        station: 0,
        isExit: true,
      });
      if (!exitRes.ok) {
        return rollback(exitRes, exitSlot.tile_x, exitSlot.tile_y);
      }

      let pathCost = 0;
      let autoConnectedExit = false;
      let autoConnectedEntrance = false;
      let queueTilesPlaced = 0;
      const defaultFlatQueue = computeRecommendedQueueLength(map.getRide(rideId), { rideType });
      const queueLength = clamp(
        typeof params.queue_length === "number" ? Math.trunc(params.queue_length) : defaultFlatQueue,
        1,
        8
      );
      if (autoConnectPaths) {
        const exitSurface = typeof params.surface_object === "number" ? Math.trunc(params.surface_object) : undefined;
        const queueSurface =
          typeof params.queue_surface_object === "number" ? Math.trunc(params.queue_surface_object) : undefined;
        const railingsObj =
          typeof params.railings_object === "number" ? Math.trunc(params.railings_object) : undefined;
        // Connect exit first (regular footpath matching adjacent zone), then entrance (themed queue line)
        const exitConn = await autoConnectBoothPath(exitSlot, false, z, {
          maxDist: 6,
          surfaceObject: exitSurface,
          railingsObject: railingsObj,
          rideId,
        });
        autoConnectedExit = exitConn.connected;
        pathCost += exitConn.cost;

        const entConn = await autoConnectBoothPath(entranceSlot, true, z, {
          maxDist: 8,
          targetQueueLength: queueLength,
          placeQueueTvs: queueLength >= 4,
          surfaceObject: queueSurface,
          railingsObject: railingsObj,
          rideId,
        });
        autoConnectedEntrance = entConn.connected;
        queueTilesPlaced = entConn.tiles_placed;
        pathCost += entConn.cost;
      }

      // Apply vibrant coordinated colors if not overridden
      const pal = pickDefaultPaletteForRide(rideId, rideType);
      await applyRideAppearance(rideId, {
        track_main:
          typeof params.track_colour_main === "number"
            ? Math.trunc(params.track_colour_main)
            : pal.track_main,
        track_additional:
          typeof params.track_colour_additional === "number"
            ? Math.trunc(params.track_colour_additional)
            : pal.track_additional,
        track_supports:
          typeof params.track_colour_supports === "number"
            ? Math.trunc(params.track_colour_supports)
            : pal.track_supports,
        vehicle_body:
          typeof params.vehicle_colour_body === "number"
            ? Math.trunc(params.vehicle_colour_body)
            : pal.vehicle_body,
        vehicle_trim:
          typeof params.vehicle_colour_trim === "number"
            ? Math.trunc(params.vehicle_colour_trim)
            : pal.vehicle_trim,
        entrance_style:
          typeof params.entrance_style === "number"
            ? Math.trunc(params.entrance_style)
            : undefined,
      });

      if (typeof params.name === "string" && params.name.length > 0) {
        await executeActionAsync("ridesetname", { ride: rideId, name: params.name });
      }
      if (typeof params.price === "number") {
        await executeActionAsync("ridesetprice", {
          ride: rideId,
          price: Math.trunc(params.price),
          isPrimaryPrice: true,
        });
      }

      // Configure ride mode, operation cycles, departure rules, inspection interval & music WHILE CLOSED!
      const flatMeta = RIDE_TYPE_CATALOG[rideType];
      if (typeof params.mode === "number") {
        await executeActionAsync("ridesetsetting", {
          ride: rideId,
          setting: RideSetSettingCode.mode,
          value: Math.trunc(params.mode),
        });
      }
      if (typeof params.operation === "number") {
        const opVal =
          flatMeta && flatMeta.operating_max > 0
            ? clamp(Math.trunc(params.operation), flatMeta.operating_min, flatMeta.operating_max)
            : Math.trunc(params.operation);
        await executeActionAsync("ridesetsetting", {
          ride: rideId,
          setting: RideSetSettingCode.operation,
          value: opVal,
        });
      }
      await executeActionAsync("ridesetsetting", {
        ride: rideId,
        setting: RideSetSettingCode.departure,
        value: typeof params.departure === "number" ? Math.trunc(params.departure) : 137,
      });
      if (typeof params.min_waiting_time === "number") {
        await executeActionAsync("ridesetsetting", {
          ride: rideId,
          setting: RideSetSettingCode.minWaitingTime,
          value: clamp(Math.trunc(params.min_waiting_time), 0, 250),
        });
      }
      await executeActionAsync("ridesetsetting", {
        ride: rideId,
        setting: RideSetSettingCode.maxWaitingTime,
        value: typeof params.max_waiting_time === "number" ? clamp(Math.trunc(params.max_waiting_time), 0, 250) : 25,
      });
      await executeActionAsync("ridesetsetting", {
        ride: rideId,
        setting: RideSetSettingCode.inspectionInterval,
        value: typeof params.inspection_interval === "number" ? clamp(Math.trunc(params.inspection_interval), 0, 6) : 2,
      });
      if (typeof params.music_type === "number") {
        await executeActionAsync("ridesetsetting", {
          ride: rideId,
          setting: RideSetSettingCode.musicType,
          value: Math.trunc(params.music_type),
        });
        await executeActionAsync("ridesetsetting", {
          ride: rideId,
          setting: RideSetSettingCode.music,
          value: params.music_enabled === false ? 0 : 1,
        });
      } else if (typeof params.music_enabled === "boolean") {
        await executeActionAsync("ridesetsetting", {
          ride: rideId,
          setting: RideSetSettingCode.music,
          value: params.music_enabled ? 1 : 0,
        });
      }

      const reach = checkRideReachability(rideId);
      let opened = false;
      let reachWarning: string | undefined;
      if (params.open !== false) {
        if (reach.reachable || params.allow_unreachable === true) {
          await executeActionAsync("ridesetstatus", { ride: rideId, status: RideStatusCode.open });
          opened = true;
        } else {
          reachWarning = `Left closed because ${reach.reason}. Connect both entrance and exit to the main park walkway via connect_footpath, then call set_ride_status(ride_id=${rideId}, status='open').`;
        }
      }

      const totalCost = (placeRes.cost ?? 0) + (entRes.cost ?? 0) + (exitRes.cost ?? 0) + pathCost;
      const rideObj = map.getRide(rideId);
      state.recordActivity({
        method: "build_flat_ride",
        summary: `${rideObj?.name ?? `Ride #${rideId}`} cost=${totalCost}${reachWarning ? " (closed: unreachable)" : ""}`,
        ok: true,
        tile_x: tileX,
        tile_y: tileY,
        z,
      });

      return {
        ...placeRes,
        cost: totalCost,
        ride_id: rideId,
        opened,
        reachable_from_park_entrance: reach.reachable,
        warning: reachWarning,
        entrance: formatBoothSlot(entranceSlot),
        exit: formatBoothSlot(exitSlot),
        auto_connected_entrance: autoConnectedEntrance,
        auto_connected_exit: autoConnectedExit,
        queue_tiles_placed: queueTilesPlaced,
      };
    },

    async create_tracked_ride(params: Record<string, unknown>) {
      state.requireWritable();
      const rideType = Math.trunc(requireNumber(params, "ride_type"));
      const rideObject = Math.trunc(requireNumber(params, "ride_object"));
      const entranceObject =
        typeof params.entrance_object === "number"
          ? Math.trunc(params.entrance_object)
          : getDefaultEntranceStyle();
      const colour1 = typeof params.colour1 === "number" ? Math.trunc(params.colour1) : 0;
      const colour2 = typeof params.colour2 === "number" ? Math.trunc(params.colour2) : 0;
      const inspectionInterval =
        typeof params.inspection_interval === "number" ? Math.trunc(params.inspection_interval) : 2;

      const res = await executeActionAsync("ridecreate", {
        rideType,
        rideObject,
        entranceObject,
        colour1,
        colour2,
        inspectionInterval,
      });
      const rideId = typeof res.result?.ride === "number" ? (res.result.ride as number) : undefined;
      state.recordActivity({
        method: "create_tracked_ride",
        summary: rideId !== undefined ? `Created ride #${rideId}` : res.error_message ?? "failed",
        ok: res.ok,
      });
      return { ...res, ride_id: rideId };
    },

    async place_track_piece(params: Record<string, unknown>) {
      const queryOnly = params.query_only === true;
      if (queryOnly) {
        state.requireReadable();
      } else {
        state.requireWritable();
      }
      const rideId = Math.trunc(requireNumber(params, "ride_id"));
      const tileX = Math.trunc(requireNumber(params, "tile_x"));
      const tileY = Math.trunc(requireNumber(params, "tile_y"));
      const z = Math.trunc(requireNumber(params, "z"));
      const direction = Math.trunc(requireNumber(params, "direction")) & 3;
      const trackType = Math.trunc(requireNumber(params, "track_type"));
      const ride = map.getRide(rideId);
      const rideType =
        typeof params.ride_type === "number"
          ? Math.trunc(params.ride_type)
          : ride
            ? ride.type
            : 0;
      const brakeSpeed = typeof params.brake_speed === "number" ? Math.trunc(params.brake_speed) : 0;
      const chainLiftFlag = params.chain_lift === true ? 1 : 0;

      const world = tileToWorld(tileX, tileY);
      const actionArgs = {
        x: world.x,
        y: world.y,
        z,
        direction,
        ride: rideId,
        trackType,
        rideType,
        brakeSpeed,
        colour: 0,
        seatRotation: 0,
        trackPlaceFlags: chainLiftFlag,
        isFromTrackDesign: false,
      };

      const res = queryOnly
        ? await queryActionAsync("trackplace", actionArgs)
        : await executeActionAsync("trackplace", actionArgs);

      let nextCursor: { tile_x: number; tile_y: number; z: number; direction: number } | undefined;
      const seg = context.getTrackSegment(trackType);
      if (seg) {
        const nextWorld = advanceTrackCursor(
          { x: world.x, y: world.y, z, direction },
          seg
        );
        const nextTile = worldToTile(nextWorld.x, nextWorld.y);
        nextCursor = {
          tile_x: nextTile.tile_x,
          tile_y: nextTile.tile_y,
          z: nextWorld.z,
          direction: nextWorld.direction,
        };
      }

      if (!queryOnly) {
        state.recordActivity({
          method: "place_track_piece",
          summary: `Ride #${rideId} seg=${trackType}`,
          ok: res.ok,
          tile_x: tileX,
          tile_y: tileY,
          z,
        });
      }

      return { ...res, next_cursor: nextCursor };
    },

    async remove_track_piece(params: Record<string, unknown>) {
      state.requireWritable();
      const tileX = Math.trunc(requireNumber(params, "tile_x"));
      const tileY = Math.trunc(requireNumber(params, "tile_y"));
      const z = Math.trunc(requireNumber(params, "z"));
      const direction = Math.trunc(requireNumber(params, "direction")) & 3;
      const trackType = Math.trunc(requireNumber(params, "track_type"));
      const sequence = typeof params.sequence === "number" ? Math.trunc(params.sequence) : 0;
      const world = tileToWorld(tileX, tileY);

      const res = await executeActionAsync("trackremove", {
        x: world.x,
        y: world.y,
        z,
        direction,
        trackType,
        sequence,
      });
      state.recordActivity({
        method: "remove_track_piece",
        summary: `Remove seg=${trackType}`,
        ok: res.ok,
        tile_x: tileX,
        tile_y: tileY,
        z,
      });
      return res;
    },

    async place_ride_entrance_exit(params: Record<string, unknown>) {
      state.requireWritable();
      const rideId = Math.trunc(requireNumber(params, "ride_id"));
      const station = typeof params.station === "number" ? Math.trunc(params.station) : 0;
      const tileX = Math.trunc(requireNumber(params, "tile_x"));
      const tileY = Math.trunc(requireNumber(params, "tile_y"));
      const isExit = requireBoolean(params, "is_exit");

      const validSlots = getValidBoothSlotsForRide(rideId, station);
      const slot = validSlots.find((s) => s.tile_x === tileX && s.tile_y === tileY);
      if (!slot) {
        const msg = `Tile (${tileX},${tileY}) is not adjacent to a valid connection edge of ride #${rideId} station #${station}. Choose one of valid_slots.`;
        state.recordActivity({
          method: "place_ride_entrance_exit",
          summary: `Rejected detached ${isExit ? "exit" : "entrance"} for ride #${rideId}`,
          ok: false,
          tile_x: tileX,
          tile_y: tileY,
        });
        return {
          ok: false,
          error_message: msg,
          valid_slots: validSlots.slice(0, 12).map(formatBoothSlot),
        };
      }

      // Always enforce the exact OpenRCT2 inward-facing booth direction for this edge
      const resolvedDirection = slot.direction;
      const world = tileToWorld(tileX, tileY);
      const res = await executeActionAsync("rideentranceexitplace", {
        x: world.x,
        y: world.y,
        direction: resolvedDirection,
        ride: rideId,
        station,
        isExit,
      });
      state.recordActivity({
        method: "place_ride_entrance_exit",
        summary: `Ride #${rideId} ${isExit ? "exit" : "entrance"} dir=${resolvedDirection}`,
        ok: res.ok,
        tile_x: tileX,
        tile_y: tileY,
      });
      return {
        ...res,
        direction: resolvedDirection,
        path_tile_x: slot.path_tile_x,
        path_tile_y: slot.path_tile_y,
      };
    },

    async set_ride_status(params: Record<string, unknown>) {
      state.requireWritable();
      const rideId = Math.trunc(requireNumber(params, "ride_id"));
      const statusName = requireString(params, "status") as RideStatusName;
      const statusCode = RideStatusCode[statusName];
      if (statusCode === undefined) {
        throw new BridgeRpcError(JsonRpcErrorCode.InvalidParams, `Invalid ride status: '${statusName}'`);
      }
      if (statusName === "open" && params.allow_unreachable !== true) {
        const reach = checkRideReachability(rideId);
        if (!reach.reachable) {
          const ride = map.getRide(rideId);
          return {
            ok: false,
            error_title: "Ride Not Reachable From Park Entrance",
            error_message: `Refused to open '${ride?.name ?? `Ride #${rideId}`}' (ride_id=${rideId}): ${reach.reason}. Opening an unreachable ride causes guests to get lost and crashes Park Rating! Connect both entrance and exit to the main park walkway via connect_footpath first (you can set status='testing' while connecting).`,
          };
        }
      }
      const res = await executeActionAsync("ridesetstatus", { ride: rideId, status: statusCode });
      state.recordActivity({
        method: "set_ride_status",
        summary: `Ride #${rideId} -> ${statusName}`,
        ok: res.ok,
      });
      return res;
    },

    async set_ride_price(params: Record<string, unknown>) {
      state.requireWritable();
      const rideId = Math.trunc(requireNumber(params, "ride_id"));
      const price = Math.trunc(requireNumber(params, "price"));
      const isPrimaryPrice = params.is_primary_price !== false;
      const res = await executeActionAsync("ridesetprice", {
        ride: rideId,
        price,
        isPrimaryPrice,
      });
      state.recordActivity({
        method: "set_ride_price",
        summary: `Ride #${rideId} price=${price}`,
        ok: res.ok,
      });
      return res;
    },

    async set_ride_setting(params: Record<string, unknown>) {
      state.requireWritable();
      const rideId = Math.trunc(requireNumber(params, "ride_id"));
      const settingName = requireString(params, "setting") as RideSetSettingName;
      const settingCode = RideSetSettingCode[settingName];
      if (settingCode === undefined) {
        throw new BridgeRpcError(JsonRpcErrorCode.InvalidParams, `Unknown ride setting: '${settingName}'`);
      }
      let value = Math.trunc(requireNumber(params, "value"));
      if (settingName === "liftHillSpeed") {
        const ride = map.getRide(rideId);
        if (ride && ride.maxLiftHillSpeed > 0 && value > ride.maxLiftHillSpeed) {
          value = ride.maxLiftHillSpeed;
        }
      }
      const res = await executeActionAsync("ridesetsetting", {
        ride: rideId,
        setting: settingCode,
        value,
      });
      state.recordActivity({
        method: "set_ride_setting",
        summary: `Ride #${rideId} ${settingName}=${value}`,
        ok: res.ok,
      });
      return res;
    },

    async demolish_ride(params: Record<string, unknown>) {
      state.requireWritable();
      const rideId = Math.trunc(requireNumber(params, "ride_id"));
      const renew = params.renew === true;
      const res = await executeActionAsync("ridedemolish", {
        ride: rideId,
        modifyType: renew ? 1 : 0,
      });
      state.recordActivity({
        method: "demolish_ride",
        summary: `${renew ? "Renew" : "Demolish"} ride #${rideId}`,
        ok: res.ok,
      });
      return res;
    },

    async set_ride_appearance(params: Record<string, unknown>) {
      state.requireWritable();
      const rideId = Math.trunc(requireNumber(params, "ride_id"));
      const ride = map.getRide(rideId);
      if (!ride) {
        throw new BridgeRpcError(JsonRpcErrorCode.InvalidParams, `Ride ${rideId} not found.`);
      }

      await applyRideAppearance(rideId, {
        track_main: typeof params.track_colour_main === "number" ? Math.trunc(params.track_colour_main) : undefined,
        track_additional:
          typeof params.track_colour_additional === "number" ? Math.trunc(params.track_colour_additional) : undefined,
        track_supports:
          typeof params.track_colour_supports === "number" ? Math.trunc(params.track_colour_supports) : undefined,
        vehicle_body:
          typeof params.vehicle_colour_body === "number" ? Math.trunc(params.vehicle_colour_body) : undefined,
        vehicle_trim:
          typeof params.vehicle_colour_trim === "number" ? Math.trunc(params.vehicle_colour_trim) : undefined,
        vehicle_tertiary:
          typeof params.vehicle_colour_tertiary === "number" ? Math.trunc(params.vehicle_colour_tertiary) : undefined,
        vehicle_colour_scheme:
          typeof params.vehicle_colour_scheme === "number" ? Math.trunc(params.vehicle_colour_scheme) : undefined,
        entrance_style:
          typeof params.entrance_style === "number" ? Math.trunc(params.entrance_style) : undefined,
        colour_scheme_index:
          typeof params.colour_scheme_index === "number" ? Math.trunc(params.colour_scheme_index) : 0,
      });

      state.recordActivity({
        method: "set_ride_appearance",
        summary: `Styled ride #${rideId} (${ride.name})`,
        ok: true,
      });
      return { ok: true, ride_id: rideId };
    },

    async build_queue_line(params: Record<string, unknown>) {
      state.requireWritable();
      const rideId = Math.trunc(requireNumber(params, "ride_id"));
      const station = typeof params.station === "number" ? Math.trunc(params.station) : 0;
      const ride = map.getRide(rideId);
      if (!ride) {
        throw new BridgeRpcError(JsonRpcErrorCode.InvalidParams, `Ride ${rideId} not found.`);
      }
      const st = ride.stations[station];
      if (!st?.entrance) {
        return {
          ok: false,
          error_message: `Ride #${rideId} station #${station} has no entrance booth placed yet.`,
        };
      }

      const entTile = worldToTile(st.entrance.x, st.entrance.y);
      const outDir = (st.entrance.direction + 2) & 3;
      const delta = DirectionDelta[outDir];
      const doorway = {
        path_tile_x: entTile.tile_x + delta.dx,
        path_tile_y: entTile.tile_y + delta.dy,
      };
      const defaultLen = Math.max(1, computeRecommendedQueueLength(ride));
      const targetLen = clamp(
        typeof params.target_length === "number" ? Math.trunc(params.target_length) : defaultLen,
        1,
        12
      );
      const maxDist = clamp(
        typeof params.max_distance === "number" ? Math.trunc(params.max_distance) : Math.max(10, targetLen + 4),
        2,
        16
      );
      const placeTvs = params.place_queue_tvs !== false;

      const conn = await autoConnectBoothPath(doorway, true, st.entrance.z, {
        maxDist,
        targetQueueLength: targetLen,
        placeQueueTvs: placeTvs,
        surfaceObject:
          typeof params.queue_surface_object === "number"
            ? Math.trunc(params.queue_surface_object)
            : typeof params.surface_object === "number"
              ? Math.trunc(params.surface_object)
              : undefined,
        railingsObject:
          typeof params.railings_object === "number" ? Math.trunc(params.railings_object) : undefined,
        rideId,
      });

      state.recordActivity({
        method: "build_queue_line",
        summary: `Queue for ${ride.name}: ${conn.tiles_placed} tiles (${conn.connected ? "connected" : "stub"})`,
        ok: conn.connected || conn.tiles_placed > 0,
        tile_x: doorway.path_tile_x,
        tile_y: doorway.path_tile_y,
      });

      return {
        ok: conn.connected || conn.tiles_placed > 0,
        connected: conn.connected,
        tiles_placed: conn.tiles_placed,
        cost: conn.cost,
        doorway_tile_x: doorway.path_tile_x,
        doorway_tile_y: doorway.path_tile_y,
      };
    },

    get_valid_booth_slots(params: Record<string, unknown>) {
      state.requireReadable();
      const rideId = Math.trunc(requireNumber(params, "ride_id"));
      const station = typeof params.station === "number" ? Math.trunc(params.station) : 0;
      const slots = getValidBoothSlotsForRide(rideId, station);
      return {
        ride_id: rideId,
        station,
        slots: slots.map(formatBoothSlot),
      };
    },

    async set_ride_vehicles(params: Record<string, unknown>) {
      state.requireWritable();
      const rideId = Math.trunc(requireNumber(params, "ride_id"));
      const ride = map.getRide(rideId);
      if (!ride) {
        throw new BridgeRpcError(JsonRpcErrorCode.InvalidParams, `Ride ${rideId} not found.`);
      }
      let lastRes: { ok: boolean; error_message?: string } = { ok: true };
      if (typeof params.num_trains === "number") {
        lastRes = await executeActionAsync("ridesetvehicle", {
          ride: rideId,
          type: 0,
          value: Math.trunc(params.num_trains),
          colour: 0,
        });
        if (!lastRes.ok) return lastRes;
      }
      if (typeof params.cars_per_train === "number") {
        lastRes = await executeActionAsync("ridesetvehicle", {
          ride: rideId,
          type: 1,
          value: Math.trunc(params.cars_per_train),
          colour: 0,
        });
        if (!lastRes.ok) return lastRes;
      }
      if (typeof params.ride_object === "number") {
        lastRes = await executeActionAsync("ridesetvehicle", {
          ride: rideId,
          type: 2,
          value: Math.trunc(params.ride_object),
          colour: typeof params.colour === "number" ? Math.trunc(params.colour) : 0,
        });
        if (!lastRes.ok) return lastRes;
      }
      state.recordActivity({
        method: "set_ride_vehicles",
        summary: `Configured vehicles for ${ride.name}`,
        ok: lastRes.ok,
      });
      return { ...lastRes, ride_id: rideId };
    },

    async set_ride_name(params: Record<string, unknown>) {
      state.requireWritable();
      const rideId = Math.trunc(requireNumber(params, "ride_id"));
      const name = requireString(params, "name").trim();
      const res = await executeActionAsync("ridesetname", { ride: rideId, name });
      state.recordActivity({
        method: "set_ride_name",
        summary: `Ride #${rideId} -> '${name}'`,
        ok: res.ok,
      });
      return res;
    },

    async place_maze_tile(params: Record<string, unknown>) {
      state.requireWritable();
      const rideId = Math.trunc(requireNumber(params, "ride_id"));
      const tileX = Math.trunc(requireNumber(params, "tile_x"));
      const tileY = Math.trunc(requireNumber(params, "tile_y"));
      const z = resolveSurfaceZ(tileX, tileY, typeof params.z === "number" ? params.z : undefined);
      const mazeEntry =
        typeof params.maze_entry === "number" ? Math.trunc(params.maze_entry) & 0xffff : 0xffff;
      const world = tileToWorld(tileX, tileY);
      const res = await executeActionAsync("mazeplacetrack", {
        x: world.x,
        y: world.y,
        z,
        ride: rideId,
        mazeEntry,
      });
      state.recordActivity({
        method: "place_maze_tile",
        summary: `Maze #${rideId} tile (${tileX},${tileY})`,
        ok: res.ok,
        tile_x: tileX,
        tile_y: tileY,
        z,
      });
      return res;
    },

    async carve_maze_path(params: Record<string, unknown>) {
      state.requireWritable();
      const rideId = Math.trunc(requireNumber(params, "ride_id"));
      const tileX = Math.trunc(requireNumber(params, "tile_x"));
      const tileY = Math.trunc(requireNumber(params, "tile_y"));
      const z = resolveSurfaceZ(tileX, tileY, typeof params.z === "number" ? params.z : undefined);
      const direction = typeof params.direction === "number" ? Math.trunc(params.direction) & 3 : 0;
      const modeStr = typeof params.mode === "string" ? params.mode : "build";
      const mode = modeStr === "move" ? 1 : modeStr === "fill" ? 2 : 0;
      const isInitialPlacement = params.is_initial_placement === true;
      const world = tileToWorld(tileX, tileY);

      const res = await executeActionAsync("mazesettrack", {
        x: world.x,
        y: world.y,
        z,
        direction,
        ride: rideId,
        mode,
        isInitialPlacement,
      });
      state.recordActivity({
        method: "carve_maze_path",
        summary: `Maze #${rideId} ${modeStr} (${tileX},${tileY})`,
        ok: res.ok,
        tile_x: tileX,
        tile_y: tileY,
        z,
      });
      return res;
    },

    async remove_ride_entrance_exit(params: Record<string, unknown>) {
      state.requireWritable();
      const rideId = Math.trunc(requireNumber(params, "ride_id"));
      const station = typeof params.station === "number" ? Math.trunc(params.station) : 0;
      const isExit = requireBoolean(params, "is_exit");
      const ride = map.getRide(rideId);
      if (!ride) {
        throw new BridgeRpcError(JsonRpcErrorCode.InvalidParams, `Ride ${rideId} not found.`);
      }
      const st = ride.stations[station];
      const existing = isExit ? st?.exit : st?.entrance;
      const tileX =
        typeof params.tile_x === "number"
          ? Math.trunc(params.tile_x)
          : existing
            ? worldToTile(existing.x, existing.y).tile_x
            : -1;
      const tileY =
        typeof params.tile_y === "number"
          ? Math.trunc(params.tile_y)
          : existing
            ? worldToTile(existing.x, existing.y).tile_y
            : -1;
      if (tileX < 0 || tileY < 0) {
        return {
          ok: false,
          error_message: `No ${isExit ? "exit" : "entrance"} booth found on ride #${rideId} station #${station}.`,
        };
      }
      const world = tileToWorld(tileX, tileY);
      const res = await executeActionAsync("rideentranceexitremove", {
        x: world.x,
        y: world.y,
        ride: rideId,
        station,
        isExit,
      });
      state.recordActivity({
        method: "remove_ride_entrance_exit",
        summary: `Removed ${isExit ? "exit" : "entrance"} on ride #${rideId}`,
        ok: res.ok,
        tile_x: tileX,
        tile_y: tileY,
      });
      return res;
    },

    async set_track_brake_speed(params: Record<string, unknown>) {
      state.requireWritable();
      const tileX = Math.trunc(requireNumber(params, "tile_x"));
      const tileY = Math.trunc(requireNumber(params, "tile_y"));
      const z = resolveSurfaceZ(tileX, tileY, typeof params.z === "number" ? params.z : undefined);
      const trackType = Math.trunc(requireNumber(params, "track_type"));
      const brakeSpeed = Math.trunc(requireNumber(params, "brake_speed"));
      const world = tileToWorld(tileX, tileY);
      const res = await executeActionAsync("tracksetbrakespeed", {
        x: world.x,
        y: world.y,
        z,
        trackType,
        brakeSpeed,
      });
      state.recordActivity({
        method: "set_track_brake_speed",
        summary: `Brake/booster speed=${brakeSpeed} at (${tileX},${tileY})`,
        ok: res.ok,
        tile_x: tileX,
        tile_y: tileY,
        z,
      });
      return res;
    },

    async set_ride_colour_scheme(params: Record<string, unknown>) {
      state.requireWritable();
      const tileX = Math.trunc(requireNumber(params, "tile_x"));
      const tileY = Math.trunc(requireNumber(params, "tile_y"));
      const z = resolveSurfaceZ(tileX, tileY, typeof params.z === "number" ? params.z : undefined);
      const direction = Math.trunc(requireNumber(params, "direction")) & 3;
      const trackType = Math.trunc(requireNumber(params, "track_type"));
      const colourScheme = clamp(Math.trunc(requireNumber(params, "colour_scheme")), 0, 3);
      const world = tileToWorld(tileX, tileY);
      const res = await executeActionAsync("ridesetcolourscheme", {
        x: world.x,
        y: world.y,
        z,
        direction,
        trackType,
        colourScheme,
      });
      state.recordActivity({
        method: "set_ride_colour_scheme",
        summary: `Track colour scheme=${colourScheme} at (${tileX},${tileY})`,
        ok: res.ok,
        tile_x: tileX,
        tile_y: tileY,
        z,
      });
      return res;
    },
  };
}
