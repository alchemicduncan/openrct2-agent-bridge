import {
  autoCloseTrackCircuit,
  buildPresetCoasterTokens,
  expandSymbolicPieces,
  resolveAutoCoasterPreset,
  simulateTrackSequence,
  type CoasterPresetName,
} from "../../protocol/coasters.js";
import {
  DirectionDelta,
  HEIGHT_STEP_Z,
  RideSetSettingCode,
  RideStatusCode,
  TILE_SIZE,
  TrackElemType,
  advanceTrackCursor,
  rotateCoordsXY,
  tileToWorld,
  worldToTile,
} from "../../protocol/constants.js";
import { computeValidBoothSlots, type PlacedTrackTile } from "../../protocol/entrances.js";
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
import {
  applyRideAppearance,
  autoConnectBoothPath,
  computeRecommendedQueueLength,
  getDefaultEntranceStyle,
  pickDefaultPaletteForRide,
} from "../path-connect.js";
import { checkRideReachability } from "../path-router.js";
import {
  evaluateTrackPlacement,
  findTrackPlacementCandidates,
  type PlaceableEntrance,
  type PlaceableTrackPiece,
} from "../track-placement.js";

const VALID_PRESETS = new Set<string>([
  "auto",
  "twister",
  "looper",
  "corkscrew",
  "hyper_hills",
  "figure_eight",
  "helix_drop",
  "wild_mouse",
  "hills",
  "out_and_back",
  "oval",
]);

export function createCoasterHandlers(state: BridgeState) {
  return {
    async place_track_sequence(params: Record<string, unknown>) {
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
      const rawPieces = params.pieces;
      if (!Array.isArray(rawPieces) || rawPieces.length === 0) {
        throw new BridgeRpcError(
          JsonRpcErrorCode.InvalidParams,
          "'pieces' must be a non-empty array of track tokens"
        );
      }

      const ride = map.getRide(rideId);
      const rideType =
        typeof params.ride_type === "number"
          ? Math.trunc(params.ride_type)
          : ride
            ? ride.type
            : 0;

      let steps;
      try {
        steps = expandSymbolicPieces(rawPieces.map(String));
      } catch (err) {
        throw new BridgeRpcError(
          JsonRpcErrorCode.InvalidParams,
          err instanceof Error ? err.message : String(err)
        );
      }

      const startWorld = tileToWorld(tileX, tileY);
      let cursor = { x: startWorld.x, y: startWorld.y, z, direction };
      let totalCost = 0;
      let placedCount = 0;

      for (let i = 0; i < steps.length; i++) {
        const step = steps[i];
        const seg = context.getTrackSegment(step.track_type);
        if (!seg) {
          return {
            ok: false,
            error_message: `Unknown track segment ${step.track_type} (${step.label})`,
            placed_count: placedCount,
            failed_index: i,
            failed_piece: step.label,
          };
        }

        const placeZ = cursor.z - seg.beginZ;
        const actionArgs = {
          x: cursor.x,
          y: cursor.y,
          z: placeZ,
          direction: cursor.direction,
          ride: rideId,
          trackType: step.track_type,
          rideType,
          brakeSpeed: step.brake_speed,
          colour: 0,
          seatRotation: 0,
          trackPlaceFlags: step.chain_lift ? 1 : 0,
          isFromTrackDesign: false,
        };

        const res = queryOnly
          ? await queryActionAsync("trackplace", actionArgs)
          : await executeActionAsync("trackplace", actionArgs);

        if (!res.ok) {
          const curTile = worldToTile(cursor.x, cursor.y);
          return {
            ...res,
            placed_count: placedCount,
            failed_index: i,
            failed_piece: step.label,
            end_cursor: {
              tile_x: curTile.tile_x,
              tile_y: curTile.tile_y,
              z: cursor.z,
              direction: cursor.direction,
            },
          };
        }

        placedCount++;
        totalCost += res.cost ?? 0;
        cursor = advanceTrackCursor(cursor, seg);
      }

      const endTile = worldToTile(cursor.x, cursor.y);
      if (!queryOnly) {
        state.recordActivity({
          method: "place_track_sequence",
          summary: `Ride #${rideId}: ${placedCount} pcs (cost=${totalCost})`,
          ok: true,
          tile_x: tileX,
          tile_y: tileY,
          z,
        });
      }

      return {
        ok: true,
        cost: totalCost,
        placed_count: placedCount,
        end_cursor: {
          tile_x: endTile.tile_x,
          tile_y: endTile.tile_y,
          z: cursor.z,
          direction: cursor.direction,
        },
      };
    },

    async build_coaster(params: Record<string, unknown>) {
      const queryOnly = params.query_only === true;
      if (queryOnly) {
        state.requireReadable();
      } else {
        state.requireWritable();
      }

      const rideType = Math.trunc(requireNumber(params, "ride_type"));
      const rideObject = Math.trunc(requireNumber(params, "ride_object"));
      const requestedTileX = Math.trunc(requireNumber(params, "tile_x"));
      const requestedTileY = Math.trunc(requireNumber(params, "tile_y"));
      const explicitZ = typeof params.z === "number" ? Math.trunc(params.z) : undefined;
      const requestedZ = resolveSurfaceZ(requestedTileX, requestedTileY, explicitZ);
      const requestedDirection = typeof params.direction === "number" ? Math.trunc(params.direction) & 3 : 0;
      const autoRelocate = params.auto_relocate !== false;
      const buffer = clamp(typeof params.buffer === "number" ? Math.trunc(params.buffer) : 1, 0, 4);

      const turnDirection: "left" | "right" = params.turn_direction === "left" ? "left" : "right";
      const turnRadius: 1 | 3 | 5 | undefined =
        params.turn_radius === 1 || params.turn_radius === 3 || params.turn_radius === 5
          ? params.turn_radius
          : undefined;
      const bankedTurns = typeof params.banked_turns === "boolean" ? params.banked_turns : undefined;
      const stationLength = clamp(
        typeof params.station_length === "number" ? Math.trunc(params.station_length) : 5,
        1,
        8
      );
      const liftHeight = clamp(
        typeof params.lift_height === "number" ? Math.trunc(params.lift_height) : 7,
        1,
        12
      );
      const allowOpenCircuit = params.allow_open_circuit === true;
      const autoClose = allowOpenCircuit ? false : params.auto_close !== false;
      const autoConnectPaths = params.auto_connect_paths !== false;
      const explicitQueueLength =
        typeof params.queue_length === "number" ? clamp(Math.trunc(params.queue_length), 1, 12) : null;

      let tokens: string[];
      let presetUsed: string = "custom";
      if (Array.isArray(params.pieces) && params.pieces.length > 0) {
        tokens = params.pieces.map(String);
      } else {
        const rawPreset = typeof params.preset === "string" ? params.preset : "auto";
        const presetName: CoasterPresetName = VALID_PRESETS.has(rawPreset)
          ? (rawPreset as CoasterPresetName)
          : "auto";
        presetUsed = presetName === "auto" ? resolveAutoCoasterPreset(rideType) : presetName;
        tokens = buildPresetCoasterTokens({
          preset: presetName,
          ride_type: rideType,
          station_length: stationLength,
          lift_height: liftHeight,
          turn_direction: turnDirection,
          turn_radius: turnRadius,
          banked_turns: bankedTurns,
        });
      }

      let initialSteps;
      try {
        initialSteps = expandSymbolicPieces(tokens);
      } catch (err) {
        throw new BridgeRpcError(
          JsonRpcErrorCode.InvalidParams,
          err instanceof Error ? err.message : String(err)
        );
      }

      const startWorld = tileToWorld(requestedTileX, requestedTileY);
      const startCursor = { x: startWorld.x, y: startWorld.y, z: requestedZ, direction: requestedDirection };

      let steps = initialSteps;
      let closingTokens: string[] = [];
      let sim;

      if (autoClose) {
        const closedRes = autoCloseTrackCircuit(
          startCursor,
          initialSteps,
          (t) => context.getTrackSegment(t),
          rideType
        );
        if (!closedRes.closed) {
          const endTile = worldToTile(closedRes.sim.endCursor.x, closedRes.sim.endCursor.y);
          return {
            ok: false,
            closed_circuit: false,
            piece_count: initialSteps.length,
            preset_used: presetUsed,
            error_message:
              closedRes.error_message ??
              `Coaster sequence could not auto-close from (${endTile.tile_x},${endTile.tile_y},z=${closedRes.sim.endCursor.z},dir=${closedRes.sim.endCursor.direction}).`,
            end_cursor: {
              tile_x: endTile.tile_x,
              tile_y: endTile.tile_y,
              z: closedRes.sim.endCursor.z,
              direction: closedRes.sim.endCursor.direction,
            },
          };
        }
        steps = closedRes.all_steps;
        closingTokens = closedRes.closing_tokens;
        sim = closedRes.sim;
      } else {
        sim = simulateTrackSequence(startCursor, initialSteps, (t) => context.getTrackSegment(t));
        if (!sim.closed && !allowOpenCircuit) {
          const endTile = worldToTile(sim.endCursor.x, sim.endCursor.y);
          return {
            ok: false,
            closed_circuit: false,
            piece_count: steps.length,
            preset_used: presetUsed,
            error_message: `Coaster sequence did not close: started at (${requestedTileX},${requestedTileY},z=${requestedZ},dir=${requestedDirection}) and ended at (${endTile.tile_x},${endTile.tile_y},z=${sim.endCursor.z},dir=${sim.endCursor.direction}). Pass auto_close=true to close automatically, or allow_open_circuit=true for tower/shuttle/dock rides.`,
            end_cursor: {
              tile_x: endTile.tile_x,
              tile_y: endTile.tile_y,
              z: sim.endCursor.z,
              direction: sim.endCursor.direction,
            },
          };
        }
      }

      // Compute relative booth offsets (at dir=0) so zero-collision placement search checks booths too
      const defaultSide: "left" | "right" = turnDirection === "right" ? "left" : "right";
      const entranceSide: "left" | "right" =
        params.entrance_side === "left" || params.entrance_side === "right"
          ? params.entrance_side
          : defaultSide;

      const rightTurnSeg = context.getTrackSegment(TrackElemType.RightQuarterTurn3Tiles);
      const rightDeltaDir = rightTurnSeg
        ? (rightTurnSeg.endDirection - rightTurnSeg.beginDirection + 4) & 3
        : 3;

      const explicitEntranceSide =
        params.entrance_side === "right" ? "right" : params.entrance_side === "left" ? "left" : null;
      const buildBoothsForSim = (
        baseX: number,
        baseY: number,
        baseDir: number,
        simPositions: Array<{ x: number; y: number; z: number; direction: number }>
      ) => {
        // Collect ONLY Station 0's contiguous station tiles (stop once track leaves Station 0 so
        // multi-station rides never place Station 0's exit onto Station 1!)
        const stationTiles: Array<{ tile_x: number; tile_y: number }> = [];
        for (let i = 0; i < steps.length; i++) {
          const tt = steps[i].track_type;
          const isSt =
            tt === TrackElemType.BeginStation ||
            tt === TrackElemType.MiddleStation ||
            tt === TrackElemType.EndStation;
          if (isSt) {
            stationTiles.push(worldToTile(simPositions[i].x, simPositions[i].y));
          } else if (stationTiles.length > 0) {
            break;
          }
        }

        // Choose side: for Boat Hire (rideType === 8) with no explicit side, auto-pick the DRY SHORELINE side
        // so both booths sit on land instead of damming the open lake!
        const leftSideDir = (baseDir + ((4 - rightDeltaDir) & 3)) & 3;
        const rightSideDir = (baseDir + rightDeltaDir) & 3;
        let sideDir = explicitEntranceSide === "right" ? rightSideDir : leftSideDir;
        if (rideType === 8 && explicitEntranceSide === null && stationTiles.length > 0) {
          const scoreDryness = (dirCand: number): number => {
            const d = DirectionDelta[dirCand];
            let waterCount = 0;
            let unownedCount = 0;
            for (const st of stationTiles) {
              const bx = st.tile_x + d.dx;
              const by = st.tile_y + d.dy;
              const s = getSurfaceElement(bx, by);
              if (!s || !s.hasOwnership) unownedCount++;
              else if (s.waterHeight > s.baseZ) waterCount++;
            }
            return unownedCount * 100 + waterCount * 10;
          };
          sideDir = scoreDryness(rightSideDir) < scoreDryness(leftSideDir) ? rightSideDir : leftSideDir;
        }
        const boothFacingIntoStation = (sideDir + 2) & 3;
        const sideDelta = DirectionDelta[sideDir];

        // Pick distinct station tiles on the SAME side whenever station length >= 2 (fixes 2-tile Boat Hire & Mini Golf docks!)
        let entStationTile = stationTiles[0] ?? { tile_x: baseX, tile_y: baseY };
        let exitStationTile = stationTiles[stationTiles.length - 1] ?? entStationTile;
        if (stationTiles.length >= 4) {
          entStationTile = stationTiles[1];
          exitStationTile = stationTiles[stationTiles.length - 2];
        } else if (stationTiles.length === 3) {
          entStationTile = stationTiles[0];
          exitStationTile = stationTiles[2];
        } else if (stationTiles.length === 2) {
          entStationTile = stationTiles[0];
          exitStationTile = stationTiles[1];
        }

        const entBooth = {
          tile_x: entStationTile.tile_x + sideDelta.dx,
          tile_y: entStationTile.tile_y + sideDelta.dy,
          direction: boothFacingIntoStation,
          path_tile_x: entStationTile.tile_x + sideDelta.dx * 2,
          path_tile_y: entStationTile.tile_y + sideDelta.dy * 2,
        };
        let exBooth = {
          tile_x: exitStationTile.tile_x + sideDelta.dx,
          tile_y: exitStationTile.tile_y + sideDelta.dy,
          direction: boothFacingIntoStation,
          path_tile_x: exitStationTile.tile_x + sideDelta.dx * 2,
          path_tile_y: exitStationTile.tile_y + sideDelta.dy * 2,
        };

        if (entBooth.tile_x === exBooth.tile_x && entBooth.tile_y === exBooth.tile_y) {
          const oppSideDir = (sideDir + 2) & 3;
          const oppDelta = DirectionDelta[oppSideDir];
          exBooth = {
            tile_x: entStationTile.tile_x + oppDelta.dx,
            tile_y: entStationTile.tile_y + oppDelta.dy,
            direction: (oppSideDir + 2) & 3,
            path_tile_x: entStationTile.tile_x + oppDelta.dx * 2,
            path_tile_y: entStationTile.tile_y + oppDelta.dy * 2,
          };
        }
        return { entranceBooth: entBooth, exitBooth: exBooth };
      };

      // Build dir=0 relative booth descriptors for fast collision evaluator
      const simZero = simulateTrackSequence(
        { x: 0, y: 0, z: 0, direction: 0 },
        steps,
        (t) => context.getTrackSegment(t)
      );
      const zeroBooths = buildBoothsForSim(0, 0, 0, simZero.positions);
      const relEntrances: PlaceableEntrance[] = [
        {
          tile_x: zeroBooths.entranceBooth.tile_x,
          tile_y: zeroBooths.entranceBooth.tile_y,
          z_steps: 0,
          direction: zeroBooths.entranceBooth.direction,
          is_exit: false,
        },
        {
          tile_x: zeroBooths.exitBooth.tile_x,
          tile_y: zeroBooths.exitBooth.tile_y,
          z_steps: 0,
          direction: zeroBooths.exitBooth.direction,
          is_exit: true,
        },
      ];

      // Zero-collision candidate selection: try requested spot first; if obstructed & auto_relocate, search nearby!
      const candidateSpots: Array<{ tile_x: number; tile_y: number; z: number; direction: number }> = [];
      const reqEval = evaluateTrackPlacement(
        requestedTileX,
        requestedTileY,
        requestedDirection,
        steps,
        relEntrances,
        { fixedZ: explicitZ, buffer }
      );
      if (reqEval.ok) {
        candidateSpots.push({
          tile_x: reqEval.tile_x,
          tile_y: reqEval.tile_y,
          z: explicitZ ?? reqEval.z,
          direction: reqEval.direction,
        });
      } else if (!autoRelocate) {
        candidateSpots.push({
          tile_x: requestedTileX,
          tile_y: requestedTileY,
          z: requestedZ,
          direction: requestedDirection,
        });
      }

      if (autoRelocate && !queryOnly) {
        const extra = findTrackPlacementCandidates(steps, relEntrances, {
          preferredX: requestedTileX,
          preferredY: requestedTileY,
          preferredDir: requestedDirection,
          buffer,
          maxCandidates: 6,
        });
        for (const c of extra) {
          if (
            !candidateSpots.some(
              (s) => s.tile_x === c.tile_x && s.tile_y === c.tile_y && s.direction === c.direction && s.z === c.z
            )
          ) {
            candidateSpots.push({ tile_x: c.tile_x, tile_y: c.tile_y, z: c.z, direction: c.direction });
          }
        }
      }
      if (candidateSpots.length === 0) {
        candidateSpots.push({
          tile_x: requestedTileX,
          tile_y: requestedTileY,
          z: requestedZ,
          direction: requestedDirection,
        });
      }

      const entranceStyle =
        typeof params.entrance_style === "number"
          ? Math.trunc(params.entrance_style)
          : getDefaultEntranceStyle();

      let lastFailure: Record<string, unknown> | null = null;
      let tileX = requestedTileX;
      let tileY = requestedTileY;
      let z = requestedZ;
      let direction = requestedDirection;
      let rideId = -1;
      let totalCost = 0;
      let entranceBooth = buildBoothsForSim(tileX, tileY, direction, sim.positions).entranceBooth;
      let exitBooth = buildBoothsForSim(tileX, tileY, direction, sim.positions).exitBooth;
      let endTile = worldToTile(sim.endCursor.x, sim.endCursor.y);
      let placedOk = false;
      let extraStationBooths: Array<{
        station: number;
        z: number;
        entrance: { tile_x: number; tile_y: number; direction: number; path_tile_x: number; path_tile_y: number };
        exit: { tile_x: number; tile_y: number; direction: number; path_tile_x: number; path_tile_y: number };
      }> = [];

      for (let candIdx = 0; candIdx < candidateSpots.length; candIdx++) {
        const cand = candidateSpots[candIdx];
        tileX = cand.tile_x;
        tileY = cand.tile_y;
        z = cand.z;
        direction = cand.direction;

        const candWorld = tileToWorld(tileX, tileY);
        sim = simulateTrackSequence(
          { x: candWorld.x, y: candWorld.y, z, direction },
          steps,
          (t) => context.getTrackSegment(t)
        );
        endTile = worldToTile(sim.endCursor.x, sim.endCursor.y);
        const booths = buildBoothsForSim(tileX, tileY, direction, sim.positions);
        entranceBooth = booths.entranceBooth;
        exitBooth = booths.exitBooth;

        const createRes = await executeActionAsync("ridecreate", {
          rideType,
          rideObject,
          entranceObject: entranceStyle,
          colour1: typeof params.colour1 === "number" ? Math.trunc(params.colour1) : 0,
          colour2: typeof params.colour2 === "number" ? Math.trunc(params.colour2) : 0,
          inspectionInterval: 2,
        });

        if (!createRes.ok || typeof createRes.result?.ride !== "number") {
          return createRes;
        }

        rideId = createRes.result.ride as number;
        totalCost = createRes.cost ?? 0;

        // Zero-loss upfront budget check (when money is enabled): query exact total track cost BEFORE spending!
        if (!queryOnly && !park.getFlag("noMoney")) {
          let queriedCost = 0;
          let budgetShortfall = false;
          for (let i = 0; i < steps.length; i++) {
            const step = steps[i];
            const pos = sim.positions[i];
            const seg = context.getTrackSegment(step.track_type);
            const placeZ = pos.z - (seg ? seg.beginZ : 0);
            const qRes = await queryActionAsync("trackplace", {
              x: pos.x,
              y: pos.y,
              z: placeZ,
              direction: pos.direction & 3,
              ride: rideId,
              trackType: step.track_type,
              rideType,
              brakeSpeed: step.brake_speed,
              colour: 0,
              seatRotation: 0,
              trackPlaceFlags: step.chain_lift ? 1 : 0,
              isFromTrackDesign: false,
            });
            if (qRes.ok) {
              queriedCost += qRes.cost ?? 0;
            } else if ((qRes.error_message ?? "").toLowerCase().includes("not enough cash")) {
              budgetShortfall = true;
              queriedCost += qRes.cost ?? 0;
            }
          }
          const requiredWithBuffer = queriedCost + 600;
          if (budgetShortfall || park.cash < requiredWithBuffer) {
            await executeActionAsync("ridedemolish", { ride: rideId, modifyType: 0 });
            const loanHeadroom = Math.max(0, park.maxBankLoan - park.bankLoan);
            const msg = `Insufficient cash for coaster: estimated $${(requiredWithBuffer / 10).toFixed(2)} (incl. booths/paths) exceeds current cash $${(park.cash / 10).toFixed(2)} (loan headroom: $${(loanHeadroom / 10).toFixed(2)}). Increase loan via set_loan, choose a smaller/cheaper coaster, or wait for revenue.`;
            state.recordActivity({
              method: "build_coaster",
              summary: msg,
              ok: false,
              tile_x: tileX,
              tile_y: tileY,
              z,
            });
            return {
              ok: false,
              error_message: msg,
              estimated_cost: requiredWithBuffer,
              current_cash: park.cash,
              bank_loan: park.bankLoan,
              max_bank_loan: park.maxBankLoan,
              loan_headroom: loanHeadroom,
              piece_count: steps.length,
              preset_used: presetUsed,
              rolled_back: true,
            };
          }
        }

        let trackFailed: Record<string, unknown> | null = null;
        for (let i = 0; i < steps.length; i++) {
          const step = steps[i];
          const pos = sim.positions[i];
          const seg = context.getTrackSegment(step.track_type);
          const placeZ = pos.z - (seg ? seg.beginZ : 0);
          const actionArgs = {
            x: pos.x,
            y: pos.y,
            z: placeZ,
            direction: pos.direction & 3,
            ride: rideId,
            trackType: step.track_type,
            rideType,
            brakeSpeed: step.brake_speed,
            colour: 0,
            seatRotation: 0,
            trackPlaceFlags: step.chain_lift ? 1 : 0,
            isFromTrackDesign: false,
          };

          const res = queryOnly
            ? await queryActionAsync("trackplace", actionArgs)
            : await executeActionAsync("trackplace", actionArgs);

          if (!res.ok) {
            const failTile = worldToTile(pos.x, pos.y);
            trackFailed = {
              ...res,
              error_message: `Piece #${i} (${step.label}) at (${failTile.tile_x},${failTile.tile_y},z=${pos.z}): ${res.error_message ?? "placement failed"}`,
            };
            break;
          }
          totalCost += res.cost ?? 0;
        }

        if (trackFailed) {
          await executeActionAsync("ridedemolish", { ride: rideId, modifyType: 0 });
          lastFailure = trackFailed;
          continue;
        }

        if (queryOnly) {
          await executeActionAsync("ridedemolish", { ride: rideId, modifyType: 0 });
          return {
            ok: true,
            cost: totalCost,
            tile_x: tileX,
            tile_y: tileY,
            z,
            direction,
            relocated:
              tileX !== requestedTileX || tileY !== requestedTileY || direction !== requestedDirection,
            piece_count: steps.length,
            preset_used: presetUsed,
            closing_tokens: closingTokens,
            closed_circuit: sim.closed,
            entrance: entranceBooth,
            exit: exitBooth,
            end_cursor: {
              tile_x: endTile.tile_x,
              tile_y: endTile.tile_y,
              z: sim.endCursor.z,
              direction: sim.endCursor.direction,
            },
          };
        }

        // Place entrance and exit booths (roll back & try next candidate if blocked!)
        const entWorld = tileToWorld(entranceBooth.tile_x, entranceBooth.tile_y);
        const entRes = await executeActionAsync("rideentranceexitplace", {
          x: entWorld.x,
          y: entWorld.y,
          direction: entranceBooth.direction,
          ride: rideId,
          station: 0,
          isExit: false,
        });
        if (!entRes.ok) {
          await executeActionAsync("ridedemolish", { ride: rideId, modifyType: 0 });
          lastFailure = {
            ...entRes,
            error_message: `Entrance booth at (${entranceBooth.tile_x},${entranceBooth.tile_y}): ${entRes.error_message ?? "failed"}`,
          };
          continue;
        }
        totalCost += entRes.cost ?? 0;

        const exitWorld = tileToWorld(exitBooth.tile_x, exitBooth.tile_y);
        const exitRes = await executeActionAsync("rideentranceexitplace", {
          x: exitWorld.x,
          y: exitWorld.y,
          direction: exitBooth.direction,
          ride: rideId,
          station: 0,
          isExit: true,
        });
        if (!exitRes.ok) {
          await executeActionAsync("ridedemolish", { ride: rideId, modifyType: 0 });
          lastFailure = {
            ...exitRes,
            error_message: `Exit booth at (${exitBooth.tile_x},${exitBooth.tile_y}): ${exitRes.error_message ?? "failed"}`,
          };
          continue;
        }
        totalCost += exitRes.cost ?? 0;

        // Automatically detect & place entrance + exit booths on ALL secondary stations (station 1..3)
        // for multi-station transport rides (Miniature Railway, Monorail, Chairlift) or dual-station coasters!
        extraStationBooths = [];
        const builtRide = map.getRide(rideId);
        let extraStationFailed: Record<string, unknown> | null = null;
        if (builtRide) {
          for (let stIdx = 1; stIdx < builtRide.stations.length; stIdx++) {
            const stInfo = builtRide.stations[stIdx];
            if (!stInfo || !stInfo.start) continue;

            // Collect track tiles belonging to this secondary station
            const stCenter = worldToTile(stInfo.start.x, stInfo.start.y);
            const stTrackTiles: PlacedTrackTile[] = [];
            let stZ = stInfo.start.z;
            const scanR = Math.max(8, stInfo.length + 3);
            for (
              let sx = Math.max(1, stCenter.tile_x - scanR);
              sx <= Math.min(map.size.x - 2, stCenter.tile_x + scanR);
              sx++
            ) {
              for (
                let sy = Math.max(1, stCenter.tile_y - scanR);
                sy <= Math.min(map.size.y - 2, stCenter.tile_y + scanR);
                sy++
              ) {
                const t = map.getTile(sx, sy);
                for (let ei = 0; ei < t.numElements; ei++) {
                  const el = t.getElement(ei);
                  if (el.type !== "track" || el.isGhost || el.ride !== rideId) continue;
                  const isStPiece =
                    el.trackType === TrackElemType.BeginStation ||
                    el.trackType === TrackElemType.MiddleStation ||
                    el.trackType === TrackElemType.EndStation;
                  if (isStPiece && el.station === stIdx) {
                    stZ = el.baseZ;
                    stTrackTiles.push({
                      tile_x: sx,
                      tile_y: sy,
                      z: el.baseZ,
                      track_type: el.trackType,
                      sequence: el.sequence ?? 0,
                      direction: el.direction & 3,
                    });
                  } else {
                    stTrackTiles.push({
                      tile_x: sx,
                      tile_y: sy,
                      z: el.baseZ,
                      track_type: TrackElemType.Flat,
                      sequence: el.sequence ?? 0,
                      direction: el.direction & 3,
                    });
                  }
                }
              }
            }

            const stSlots = computeValidBoothSlots(stTrackTiles);
            let placedPair: {
              entrance: { tile_x: number; tile_y: number; direction: number; path_tile_x: number; path_tile_y: number };
              exit: { tile_x: number; tile_y: number; direction: number; path_tile_x: number; path_tile_y: number };
            } | null = null;

            for (let a = 0; a < stSlots.length && !placedPair; a++) {
              const sEnt = stSlots[a];
              const r1 = await executeActionAsync("rideentranceexitplace", {
                x: sEnt.tile_x * TILE_SIZE,
                y: sEnt.tile_y * TILE_SIZE,
                direction: sEnt.direction,
                ride: rideId,
                station: stIdx,
                isExit: false,
              });
              if (!r1.ok) continue;
              let exitOk = false;
              for (let b = stSlots.length - 1; b >= 0; b--) {
                if (b === a) continue;
                const sEx = stSlots[b];
                if (sEx.tile_x === sEnt.tile_x && sEx.tile_y === sEnt.tile_y) continue;
                const r2 = await executeActionAsync("rideentranceexitplace", {
                  x: sEx.tile_x * TILE_SIZE,
                  y: sEx.tile_y * TILE_SIZE,
                  direction: sEx.direction,
                  ride: rideId,
                  station: stIdx,
                  isExit: true,
                });
                if (r2.ok) {
                  totalCost += (r1.cost ?? 0) + (r2.cost ?? 0);
                  placedPair = {
                    entrance: {
                      tile_x: sEnt.tile_x,
                      tile_y: sEnt.tile_y,
                      direction: sEnt.direction,
                      path_tile_x: sEnt.path_tile_x,
                      path_tile_y: sEnt.path_tile_y,
                    },
                    exit: {
                      tile_x: sEx.tile_x,
                      tile_y: sEx.tile_y,
                      direction: sEx.direction,
                      path_tile_x: sEx.path_tile_x,
                      path_tile_y: sEx.path_tile_y,
                    },
                  };
                  exitOk = true;
                  break;
                }
              }
              if (!exitOk) {
                await executeActionAsync("rideentranceexitremove", {
                  x: sEnt.tile_x * TILE_SIZE,
                  y: sEnt.tile_y * TILE_SIZE,
                  ride: rideId,
                  station: stIdx,
                  isExit: false,
                });
              }
            }

            if (!placedPair) {
              extraStationFailed = {
                ok: false,
                error_message: `Could not place entrance/exit booths on Station ${stIdx} (near ${stCenter.tile_x},${stCenter.tile_y}).`,
              };
              break;
            }
            extraStationBooths.push({
              station: stIdx,
              z: stZ,
              entrance: placedPair.entrance,
              exit: placedPair.exit,
            });
          }
        }

        if (extraStationFailed) {
          await executeActionAsync("ridedemolish", { ride: rideId, modifyType: 0 });
          lastFailure = extraStationFailed;
          continue;
        }

        placedOk = true;
        break;
      }

      if (!placedOk) {
        const failRes = lastFailure ?? { ok: false, error_message: "No collision-free spot found for coaster." };
        if (!queryOnly) {
          state.recordActivity({
            method: "build_coaster",
            summary: String(failRes.error_message ?? "coaster placement failed (rolled back)"),
            ok: false,
            tile_x: requestedTileX,
            tile_y: requestedTileY,
            z: requestedZ,
          });
        }
        return {
          ...failRes,
          closed_circuit: sim.closed,
          piece_count: steps.length,
          preset_used: presetUsed,
          candidates_tried: candidateSpots.length,
          rolled_back: true,
        };
      }

      // Apply vibrant coordinated coaster colors (explicit overrides or curated default palette)
      const defaultPal = pickDefaultPaletteForRide(rideId, rideType);
      await applyRideAppearance(rideId, {
        track_main:
          typeof params.track_colour_main === "number"
            ? Math.trunc(params.track_colour_main)
            : defaultPal.track_main,
        track_additional:
          typeof params.track_colour_additional === "number"
            ? Math.trunc(params.track_colour_additional)
            : defaultPal.track_additional,
        track_supports:
          typeof params.track_colour_supports === "number"
            ? Math.trunc(params.track_colour_supports)
            : defaultPal.track_supports,
        vehicle_body:
          typeof params.vehicle_colour_body === "number"
            ? Math.trunc(params.vehicle_colour_body)
            : defaultPal.vehicle_body,
        vehicle_trim:
          typeof params.vehicle_colour_trim === "number"
            ? Math.trunc(params.vehicle_colour_trim)
            : defaultPal.vehicle_trim,
      });

      // Auto-connect exit footpath and appropriately sized coaster/transport queues for ALL stations!
      let autoConnectedExit = false;
      let autoConnectedEntrance = false;
      let queueTilesPlaced = 0;
      const stationReports: Array<{
        station: number;
        entrance: typeof entranceBooth;
        exit: typeof exitBooth;
        auto_connected_entrance: boolean;
        auto_connected_exit: boolean;
        queue_tiles_placed: number;
      }> = [];
      if (autoConnectPaths) {
        const exitSurface = typeof params.surface_object === "number" ? Math.trunc(params.surface_object) : undefined;
        const queueSurface =
          typeof params.queue_surface_object === "number" ? Math.trunc(params.queue_surface_object) : undefined;
        const railingsObj =
          typeof params.railings_object === "number" ? Math.trunc(params.railings_object) : undefined;
        const targetQueueLen =
          explicitQueueLength ??
          computeRecommendedQueueLength(map.getRide(rideId), {
            rideType,
            numTrains:
              typeof params.num_trains === "number"
                ? Math.trunc(params.num_trains)
                : Math.max(2, 1 + extraStationBooths.length),
            carsPerTrain: typeof params.cars_per_train === "number" ? Math.trunc(params.cars_per_train) : undefined,
          });

        const allStationsToConnect = [
          { station: 0, z, entrance: entranceBooth, exit: exitBooth },
          ...extraStationBooths,
        ];
        for (const stEntry of allStationsToConnect) {
          const exitConn = await autoConnectBoothPath(stEntry.exit, false, stEntry.z, {
            maxDist: 12,
            surfaceObject: exitSurface,
            railingsObject: railingsObj,
            rideId,
          });
          totalCost += exitConn.cost;

          const entConn = await autoConnectBoothPath(stEntry.entrance, true, stEntry.z, {
            maxDist: 12,
            targetQueueLength: targetQueueLen,
            placeQueueTvs: targetQueueLen >= 4,
            surfaceObject: queueSurface,
            railingsObject: railingsObj,
            rideId,
          });
          totalCost += entConn.cost;
          queueTilesPlaced += entConn.tiles_placed;
          if (stEntry.station === 0) {
            autoConnectedExit = exitConn.connected;
            autoConnectedEntrance = entConn.connected;
          }
          stationReports.push({
            station: stEntry.station,
            entrance: stEntry.entrance,
            exit: stEntry.exit,
            auto_connected_entrance: entConn.connected,
            auto_connected_exit: exitConn.connected,
            queue_tiles_placed: entConn.tiles_placed,
          });
        }
      } else {
        stationReports.push({
          station: 0,
          entrance: entranceBooth,
          exit: exitBooth,
          auto_connected_entrance: false,
          auto_connected_exit: false,
          queue_tiles_placed: 0,
        });
        for (const stEntry of extraStationBooths) {
          stationReports.push({
            station: stEntry.station,
            entrance: stEntry.entrance,
            exit: stEntry.exit,
            auto_connected_entrance: false,
            auto_connected_exit: false,
            queue_tiles_placed: 0,
          });
        }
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

      // Configure block-sectioned multi-train operation, lift speed, dispatch, and on-ride photo price WHILE CLOSED!
      const hasBlockBrakes = steps.some(
        (s) => s.track_type === TrackElemType.BlockBrakes || s.track_type === 338
      );
      const hasLift = steps.some((s) => s.chain_lift);
      const hasOnRidePhoto = steps.some((s) => s.track_type === TrackElemType.OnRidePhoto);

      if (hasOnRidePhoto) {
        const photoPrice =
          typeof params.photo_price === "number" ? Math.trunc(params.photo_price) : 25;
        await executeActionAsync("ridesetprice", {
          ride: rideId,
          price: photoPrice,
          isPrimaryPrice: false,
        });
      }

      // Set cars_per_train FIRST so station length permits multi-train dispatch!
      if (typeof params.cars_per_train === "number") {
        await executeActionAsync("ridesetvehicle", {
          ride: rideId,
          type: 1,
          value: clamp(Math.trunc(params.cars_per_train), 1, 12),
          colour: 0,
        });
      }

      // Smart multi-train / multi-vehicle configuration for coasters AND non-coaster tracked rides!
      const MULTI_VEHICLE_DEFAULTS: Record<number, number> = {
        22: 12, // Go-Karts
        23: 8,  // Log Flume
        24: 8,  // River Rapids
        34: 6,  // Splash Boats
        11: 8,  // Car Ride
        93: 8,  // Monster Trucks
        12: 8,  // Mini Helicopters
        61: 8,  // Ghost Train
        8: 8,   // Boat Hire
        67: 6,  // Mini Golf
      };

      const ensureMultiTrains = async (desired: number) => {
        const tryRes = await executeActionAsync("ridesetvehicle", {
          ride: rideId,
          type: 0,
          value: desired,
          colour: 0,
        });
        if (tryRes.ok) return;
        // If station is slightly too short for `desired` full-length trains, trim cars_per_train down cleanly and retry!
        const r = map.getRide(rideId);
        const minCars = r?.object?.minCarsInTrain ?? 1;
        const maxCars = r?.object?.maxCarsInTrain ?? 6;
        for (let cars = Math.min(maxCars - 1, 5); cars >= minCars; cars--) {
          await executeActionAsync("ridesetvehicle", {
            ride: rideId,
            type: 1,
            value: cars,
            colour: 0,
          });
          const retry = await executeActionAsync("ridesetvehicle", {
            ride: rideId,
            type: 0,
            value: desired,
            colour: 0,
          });
          if (retry.ok) return;
        }
      };

      const totalStations = 1 + extraStationBooths.length;
      const isShuttleTransport =
        !sim.closed && totalStations >= 2 && (rideType === 5 || rideType === 6 || rideType === 63);

      const wantBlockSectioned =
        params.block_sectioned === true ||
        (params.block_sectioned !== false && hasBlockBrakes && hasLift && sim.closed);
      if (typeof params.mode === "number") {
        await executeActionAsync("ridesetsetting", {
          ride: rideId,
          setting: RideSetSettingCode.mode,
          value: Math.trunc(params.mode),
        });
      } else if (rideType === 8 && !sim.closed) {
        await executeActionAsync("ridesetsetting", {
          ride: rideId,
          setting: RideSetSettingCode.mode,
          value: 5, // RideMode::boatHire (open-lake rowing/pedalo/swan boats)
        });
      } else if (isShuttleTransport) {
        await executeActionAsync("ridesetsetting", {
          ride: rideId,
          setting: RideSetSettingCode.mode,
          value: 4, // RideMode::shuttle (point-to-point 2-station Miniature Railway / Monorail!)
        });
      } else if (wantBlockSectioned && hasBlockBrakes && hasLift) {
        await executeActionAsync("ridesetsetting", {
          ride: rideId,
          setting: RideSetSettingCode.mode,
          value: 34, // RideMode::continuousCircuitBlockSectioned
        });
      }

      if (typeof params.num_trains === "number") {
        await ensureMultiTrains(clamp(Math.trunc(params.num_trains), 1, 32));
      } else if (wantBlockSectioned && hasBlockBrakes && hasLift) {
        await ensureMultiTrains(Math.max(2, totalStations));
      } else if (totalStations >= 2 && sim.closed) {
        // Multi-station transport loop: run at least 1 train per station!
        await ensureMultiTrains(totalStations);
      } else if (MULTI_VEHICLE_DEFAULTS[rideType] !== undefined) {
        await ensureMultiTrains(MULTI_VEHICLE_DEFAULTS[rideType]);
      } else if (sim.closed && stationLength >= 4) {
        // Even coasters without block brakes should try 2 trains if the station fits!
        await ensureMultiTrains(2);
      }

      // Tune inspection interval (10 min), dispatch flags, music, operation, circuits, and safe lift hill speed
      await executeActionAsync("ridesetsetting", {
        ride: rideId,
        setting: RideSetSettingCode.inspectionInterval,
        value: typeof params.inspection_interval === "number" ? clamp(Math.trunc(params.inspection_interval), 0, 6) : 1,
      });
      await executeActionAsync("ridesetsetting", {
        ride: rideId,
        setting: RideSetSettingCode.departure,
        value: typeof params.departure === "number" ? Math.trunc(params.departure) : 153,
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
        value: typeof params.max_waiting_time === "number" ? clamp(Math.trunc(params.max_waiting_time), 0, 250) : 30,
      });
      if (typeof params.operation === "number") {
        await executeActionAsync("ridesetsetting", {
          ride: rideId,
          setting: RideSetSettingCode.operation,
          value: Math.trunc(params.operation),
        });
      }
      if (typeof params.num_circuits === "number") {
        await executeActionAsync("ridesetsetting", {
          ride: rideId,
          setting: RideSetSettingCode.numCircuits,
          value: clamp(Math.trunc(params.num_circuits), 1, 20),
        });
      }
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

      const preOpenRide = map.getRide(rideId);
      if (preOpenRide && hasLift && preOpenRide.maxLiftHillSpeed > 0) {
        const desiredLift =
          typeof params.lift_hill_speed === "number" ? Math.trunc(params.lift_hill_speed) : 6;
        const safeLiftSpeed = clamp(
          desiredLift,
          preOpenRide.minLiftHillSpeed,
          preOpenRide.maxLiftHillSpeed
        );
        await executeActionAsync("ridesetsetting", {
          ride: rideId,
          setting: RideSetSettingCode.liftHillSpeed,
          value: safeLiftSpeed,
        });
      }

      const desiredStatus =
        params.status === "closed" || params.status === "testing" ? params.status : "open";
      const reach = checkRideReachability(rideId);
      let appliedStatus: "closed" | "testing" | "open" = desiredStatus;
      let reachWarning: string | undefined;
      if (desiredStatus === "open" && !reach.reachable && params.allow_unreachable !== true) {
        appliedStatus = "testing";
        reachWarning = `Left in 'testing' mode (not 'open') because ${reach.reason}. Connect both entrance and exit to the main park walkway via connect_footpath, then call set_ride_status(ride_id=${rideId}, status='open').`;
      }
      await executeActionAsync("ridesetstatus", {
        ride: rideId,
        status: RideStatusCode[appliedStatus],
      });

      const rideObj = map.getRide(rideId);
      const actualTrains = rideObj ? rideObj.vehicles.length : 1;
      const relocated =
        tileX !== requestedTileX || tileY !== requestedTileY || direction !== requestedDirection;
      state.recordActivity({
        method: "build_coaster",
        summary: `${rideObj?.name ?? `Coaster #${rideId}`} [${presetUsed}] (${steps.length} pcs, ${actualTrains} trains, cost=${totalCost}${relocated ? ", auto-relocated" : ""}${reachWarning ? ", testing: unreachable" : ""})`,
        ok: true,
        tile_x: tileX,
        tile_y: tileY,
        z,
      });

      return {
        ok: true,
        ride_id: rideId,
        status: appliedStatus,
        reachable_from_park_entrance: reach.reachable,
        warning: reachWarning,
        cost: totalCost,
        tile_x: tileX,
        tile_y: tileY,
        z,
        direction,
        relocated,
        piece_count: steps.length,
        preset_used: presetUsed,
        closing_tokens: closingTokens,
        closed_circuit: sim.closed,
        num_trains: actualTrains,
        mode: rideObj?.mode,
        has_on_ride_photo: hasOnRidePhoto,
        has_block_brakes: hasBlockBrakes,
        entrance: entranceBooth,
        exit: exitBooth,
        station_count: stationReports.length,
        stations: stationReports,
        auto_connected_entrance: autoConnectedEntrance,
        auto_connected_exit: autoConnectedExit,
        queue_tiles_placed: queueTilesPlaced,
        end_cursor: {
          tile_x: endTile.tile_x,
          tile_y: endTile.tile_y,
          z: sim.endCursor.z,
          direction: sim.endCursor.direction,
        },
      };
    },

    async place_prebuilt_track(params: Record<string, unknown>) {
      const queryOnly = params.query_only === true;
      if (queryOnly) {
        state.requireReadable();
      } else {
        state.requireWritable();
      }

      const rideType = Math.trunc(requireNumber(params, "ride_type"));
      const rideObject = Math.trunc(requireNumber(params, "ride_object"));
      const rawPieces = params.track_elements;
      if (!Array.isArray(rawPieces) || rawPieces.length === 0) {
        throw new BridgeRpcError(
          JsonRpcErrorCode.InvalidParams,
          "'track_elements' must be a non-empty array of track pieces"
        );
      }
      const pieces: PlaceableTrackPiece[] = rawPieces.map((p: Record<string, unknown>) => ({
        track_type: Math.trunc(Number(p.track_type ?? 0)),
        chain_lift: p.chain_lift === true,
        inverted: p.inverted === true,
        colour_scheme: typeof p.colour_scheme === "number" ? Math.trunc(p.colour_scheme) & 3 : 0,
        brake_speed: typeof p.brake_speed === "number" ? Math.trunc(p.brake_speed) : 0,
        seat_rotation: typeof p.seat_rotation === "number" ? Math.trunc(p.seat_rotation) : 4,
      }));
      const rawEntrances = Array.isArray(params.entrances) ? params.entrances : [];
      const entrances: PlaceableEntrance[] = rawEntrances.map((e: Record<string, unknown>) => ({
        tile_x: Math.trunc(Number(e.tile_x ?? 0)),
        tile_y: Math.trunc(Number(e.tile_y ?? 0)),
        z_steps: Math.trunc(Number(e.z_steps ?? 0)),
        direction: Math.trunc(Number(e.direction ?? 0)) & 3,
        is_exit: e.is_exit === true,
      }));

      const hasCoords = typeof params.tile_x === "number" && typeof params.tile_y === "number";
      const prefX = hasCoords ? Math.trunc(params.tile_x as number) : undefined;
      const prefY = hasCoords ? Math.trunc(params.tile_y as number) : undefined;
      const explicitZ = typeof params.z === "number" ? Math.trunc(params.z) : undefined;
      const prefDir = typeof params.direction === "number" ? Math.trunc(params.direction) & 3 : undefined;
      const nearX = typeof params.near_tile_x === "number" ? Math.trunc(params.near_tile_x) : prefX;
      const nearY = typeof params.near_tile_y === "number" ? Math.trunc(params.near_tile_y) : prefY;
      const autoFindSpot = params.auto_find_spot !== false || !hasCoords;
      const buffer = clamp(typeof params.buffer === "number" ? Math.trunc(params.buffer) : 1, 0, 4);
      const autoConnectPaths = params.auto_connect_paths !== false;
      const explicitQueueLength =
        typeof params.queue_length === "number" ? clamp(Math.trunc(params.queue_length), 1, 12) : null;

      const candidateSpots: Array<{ tile_x: number; tile_y: number; z: number; direction: number }> = [];

      if (hasCoords && prefX !== undefined && prefY !== undefined) {
        const reqDir = prefDir ?? 0;
        const reqEval = evaluateTrackPlacement(prefX, prefY, reqDir, pieces, entrances, {
          fixedZ: explicitZ,
          buffer,
        });
        if (reqEval.ok) {
          candidateSpots.push({
            tile_x: reqEval.tile_x,
            tile_y: reqEval.tile_y,
            z: explicitZ ?? reqEval.z,
            direction: reqEval.direction,
          });
        } else if (!autoFindSpot) {
          candidateSpots.push({
            tile_x: prefX,
            tile_y: prefY,
            z: resolveSurfaceZ(prefX, prefY, explicitZ),
            direction: reqDir,
          });
        }
      }

      if (autoFindSpot) {
        const found = findTrackPlacementCandidates(pieces, entrances, {
          preferredX: prefX,
          preferredY: prefY,
          preferredDir: prefDir,
          nearX,
          nearY,
          buffer,
          maxCandidates: 8,
        });
        for (const c of found) {
          if (
            !candidateSpots.some(
              (s) => s.tile_x === c.tile_x && s.tile_y === c.tile_y && s.direction === c.direction && s.z === c.z
            )
          ) {
            candidateSpots.push({ tile_x: c.tile_x, tile_y: c.tile_y, z: c.z, direction: c.direction });
          }
        }
      }

      if (candidateSpots.length === 0) {
        return {
          ok: false,
          error_message:
            "No collision-free owned location found in the park for this pre-built track design. Try a smaller design, flatten/buy land, or pass buffer=0.",
        };
      }

      const entranceStyle =
        typeof params.entrance_style === "number"
          ? Math.trunc(params.entrance_style)
          : getDefaultEntranceStyle();

      let lastFailure: Record<string, unknown> | null = null;
      let chosenSpot = candidateSpots[0];
      let rideId = -1;
      let totalCost = 0;
      let placedEntrances: Array<{
        tile_x: number;
        tile_y: number;
        z: number;
        direction: number;
        station: number;
        is_exit: boolean;
        path_tile_x: number;
        path_tile_y: number;
      }> = [];
      let placedOk = false;

      for (let candIdx = 0; candIdx < candidateSpots.length; candIdx++) {
        const spot = candidateSpots[candIdx];
        chosenSpot = spot;

        const createRes = await executeActionAsync("ridecreate", {
          rideType,
          rideObject,
          entranceObject: entranceStyle,
          colour1: 0,
          colour2: 0,
          inspectionInterval: 1,
        });
        if (!createRes.ok || typeof createRes.result?.ride !== "number") {
          return createRes;
        }
        rideId = createRes.result.ride as number;
        totalCost = createRes.cost ?? 0;

        // Zero-loss upfront budget check (when money is enabled): query exact total TD6 track cost BEFORE spending!
        if (!queryOnly && !park.getFlag("noMoney")) {
          const originW = tileToWorld(spot.tile_x, spot.tile_y);
          let qCursor = { x: originW.x, y: originW.y, z: spot.z, direction: spot.direction };
          let queriedCost = 0;
          let budgetShortfall = false;
          for (let i = 0; i < pieces.length; i++) {
            const piece = pieces[i];
            const seg = context.getTrackSegment(piece.track_type);
            if (!seg) break;
            const placeZ = qCursor.z - seg.beginZ;
            const trackPlaceFlags = (piece.chain_lift ? 1 : 0) | (piece.inverted ? 2 : 0);
            const qRes = await queryActionAsync("trackplace", {
              x: qCursor.x,
              y: qCursor.y,
              z: placeZ,
              direction: qCursor.direction & 3,
              ride: rideId,
              trackType: piece.track_type,
              rideType,
              brakeSpeed: piece.brake_speed ?? 0,
              colour: piece.colour_scheme ?? 0,
              seatRotation: piece.seat_rotation ?? 4,
              trackPlaceFlags,
              isFromTrackDesign: true,
            });
            if (qRes.ok) {
              queriedCost += qRes.cost ?? 0;
            } else if ((qRes.error_message ?? "").toLowerCase().includes("not enough cash")) {
              budgetShortfall = true;
              queriedCost += qRes.cost ?? 0;
            }
            qCursor = advanceTrackCursor(qCursor, seg);
          }
          const requiredWithBuffer = queriedCost + 600;
          if (budgetShortfall || park.cash < requiredWithBuffer) {
            await executeActionAsync("ridedemolish", { ride: rideId, modifyType: 0 });
            const loanHeadroom = Math.max(0, park.maxBankLoan - park.bankLoan);
            const msg = `Insufficient cash for pre-built design '${params.name ?? "track"}': estimated $${(requiredWithBuffer / 10).toFixed(2)} (incl. booths/paths) exceeds current cash $${(park.cash / 10).toFixed(2)} (loan headroom: $${(loanHeadroom / 10).toFixed(2)}). Increase loan via set_loan, pick a cheaper design with list_prebuilt_track_designs(affordable_only=true), or wait for revenue.`;
            state.recordActivity({
              method: "place_prebuilt_track",
              summary: msg,
              ok: false,
              tile_x: spot.tile_x,
              tile_y: spot.tile_y,
              z: spot.z,
            });
            return {
              ok: false,
              error_message: msg,
              estimated_cost: requiredWithBuffer,
              current_cash: park.cash,
              bank_loan: park.bankLoan,
              max_bank_loan: park.maxBankLoan,
              loan_headroom: loanHeadroom,
              piece_count: pieces.length,
              rolled_back: true,
            };
          }
        }

        const originWorld = tileToWorld(spot.tile_x, spot.tile_y);
        let cursor = { x: originWorld.x, y: originWorld.y, z: spot.z, direction: spot.direction };
        let trackFail: Record<string, unknown> | null = null;

        for (let i = 0; i < pieces.length; i++) {
          const piece = pieces[i];
          const seg = context.getTrackSegment(piece.track_type);
          if (!seg) {
            trackFail = { ok: false, error_message: `Unknown track segment ${piece.track_type} at #${i}` };
            break;
          }
          const placeZ = cursor.z - seg.beginZ;
          const trackPlaceFlags = (piece.chain_lift ? 1 : 0) | (piece.inverted ? 2 : 0);
          const actionArgs = {
            x: cursor.x,
            y: cursor.y,
            z: placeZ,
            direction: cursor.direction & 3,
            ride: rideId,
            trackType: piece.track_type,
            rideType,
            brakeSpeed: piece.brake_speed ?? 0,
            colour: piece.colour_scheme ?? 0,
            seatRotation: piece.seat_rotation ?? 4,
            trackPlaceFlags,
            isFromTrackDesign: true,
          };
          const res = queryOnly
            ? await queryActionAsync("trackplace", actionArgs)
            : await executeActionAsync("trackplace", actionArgs);
          if (!res.ok) {
            const ft = worldToTile(cursor.x, cursor.y);
            trackFail = {
              ...res,
              error_message: `TD6 piece #${i} (type=${piece.track_type}) at (${ft.tile_x},${ft.tile_y},z=${placeZ}): ${res.error_message ?? "failed"}`,
            };
            break;
          }
          totalCost += res.cost ?? 0;
          cursor = advanceTrackCursor(cursor, seg);
        }

        if (trackFail) {
          await executeActionAsync("ridedemolish", { ride: rideId, modifyType: 0 });
          lastFailure = trackFail;
          continue;
        }

        if (queryOnly) {
          await executeActionAsync("ridedemolish", { ride: rideId, modifyType: 0 });
          return {
            ok: true,
            cost: totalCost,
            tile_x: spot.tile_x,
            tile_y: spot.tile_y,
            z: spot.z,
            direction: spot.direction,
            piece_count: pieces.length,
          };
        }

        // Place entrances & exits at exact rotated TD6 offsets (matching TrackDesign.cpp lines 1341-1422)
        placedEntrances = [];
        let boothFailed: Record<string, unknown> | null = null;
        for (const ent of entrances) {
          const rotPos = rotateCoordsXY(ent.tile_x * TILE_SIZE, ent.tile_y * TILE_SIZE, spot.direction);
          const wx = originWorld.x + rotPos.x;
          const wy = originWorld.y + rotPos.y;
          const boothTile = worldToTile(wx, wy);
          const boothDir = (spot.direction + ent.direction) & 3;
          const boothZ = spot.z + ent.z_steps * HEIGHT_STEP_Z;

          // Resolve exact station index from adjacent station track piece
          const adjDelta = DirectionDelta[boothDir];
          const adjTileX = boothTile.tile_x + adjDelta.dx;
          const adjTileY = boothTile.tile_y + adjDelta.dy;
          let stationIndex = 0;
          if (adjTileX >= 0 && adjTileY >= 0 && adjTileX < map.size.x && adjTileY < map.size.y) {
            const adjTile = map.getTile(adjTileX, adjTileY);
            for (let k = 0; k < adjTile.numElements; k++) {
              const el = adjTile.getElement(k);
              if (el.type === "track" && !el.isGhost && el.ride === rideId && el.baseZ === boothZ) {
                if (
                  el.trackType === TrackElemType.BeginStation ||
                  el.trackType === TrackElemType.MiddleStation ||
                  el.trackType === TrackElemType.EndStation
                ) {
                  stationIndex = el.station ?? 0;
                }
                break;
              }
            }
          }

          const bRes = await executeActionAsync("rideentranceexitplace", {
            x: wx,
            y: wy,
            direction: boothDir,
            ride: rideId,
            station: stationIndex,
            isExit: ent.is_exit,
          });
          if (!bRes.ok) {
            boothFailed = {
              ...bRes,
              error_message: `${ent.is_exit ? "Exit" : "Entrance"} booth at (${boothTile.tile_x},${boothTile.tile_y}): ${bRes.error_message ?? "failed"}`,
            };
            break;
          }
          totalCost += bRes.cost ?? 0;
          const outDelta = DirectionDelta[(boothDir + 2) & 3];
          placedEntrances.push({
            tile_x: boothTile.tile_x,
            tile_y: boothTile.tile_y,
            z: boothZ,
            direction: boothDir,
            station: stationIndex,
            is_exit: ent.is_exit,
            path_tile_x: boothTile.tile_x + outDelta.dx,
            path_tile_y: boothTile.tile_y + outDelta.dy,
          });
        }

        // Fallback if TD6 had no entrance entries: pick valid slots along station 0
        if (!boothFailed && placedEntrances.length === 0) {
          const rideNow = map.getRide(rideId);
          const stStart = rideNow?.stations[0]?.start;
          if (stStart) {
            const sc = worldToTile(stStart.x, stStart.y);
            const trackTiles: PlacedTrackTile[] = [];
            for (let x = Math.max(1, sc.tile_x - 10); x <= Math.min(map.size.x - 2, sc.tile_x + 10); x++) {
              for (let y = Math.max(1, sc.tile_y - 10); y <= Math.min(map.size.y - 2, sc.tile_y + 10); y++) {
                const t = map.getTile(x, y);
                for (let k = 0; k < t.numElements; k++) {
                  const el = t.getElement(k);
                  if (el.type === "track" && !el.isGhost && el.ride === rideId) {
                    trackTiles.push({
                      tile_x: x,
                      tile_y: y,
                      z: el.baseZ,
                      track_type: el.trackType,
                      sequence: el.sequence ?? 0,
                      direction: el.direction,
                    });
                  }
                }
              }
            }
            const slots = computeValidBoothSlots(trackTiles);
            if (slots.length >= 2) {
              const sEnt = slots[0];
              const sEx = slots[slots.length - 1];
              const r1 = await executeActionAsync("rideentranceexitplace", {
                x: sEnt.tile_x * TILE_SIZE,
                y: sEnt.tile_y * TILE_SIZE,
                direction: sEnt.direction,
                ride: rideId,
                station: 0,
                isExit: false,
              });
              const r2 = r1.ok
                ? await executeActionAsync("rideentranceexitplace", {
                    x: sEx.tile_x * TILE_SIZE,
                    y: sEx.tile_y * TILE_SIZE,
                    direction: sEx.direction,
                    ride: rideId,
                    station: 0,
                    isExit: true,
                  })
                : r1;
              if (r1.ok && r2.ok) {
                placedEntrances.push(
                  { ...sEnt, z: spot.z, station: 0, is_exit: false },
                  { ...sEx, z: spot.z, station: 0, is_exit: true }
                );
              } else {
                boothFailed = { ok: false, error_message: r2.error_message ?? "Fallback booth placement failed" };
              }
            }
          }
        }

        if (boothFailed) {
          await executeActionAsync("ridedemolish", { ride: rideId, modifyType: 0 });
          lastFailure = boothFailed;
          continue;
        }

        placedOk = true;
        break;
      }

      if (!placedOk) {
        const failRes = lastFailure ?? { ok: false, error_message: "Failed to place pre-built track design." };
        state.recordActivity({
          method: "place_prebuilt_track",
          summary: String(failRes.error_message ?? "prebuilt placement failed"),
          ok: false,
          tile_x: chosenSpot.tile_x,
          tile_y: chosenSpot.tile_y,
          z: chosenSpot.z,
        });
        return {
          ...failRes,
          candidates_tried: candidateSpots.length,
          rolled_back: true,
        };
      }

      // Apply authentic TD6 track & vehicle color schemes (or overrides)
      const trackColours = Array.isArray(params.track_colours)
        ? (params.track_colours as Array<{ main?: number; additional?: number; supports?: number }>)
        : [];
      for (let scheme = 0; scheme < Math.min(4, trackColours.length); scheme++) {
        const tc = trackColours[scheme];
        if (typeof tc?.main === "number") {
          await executeActionAsync("ridesetappearance", {
            ride: rideId,
            type: 0,
            value: Math.trunc(tc.main),
            index: scheme,
          });
        }
        if (typeof tc?.additional === "number") {
          await executeActionAsync("ridesetappearance", {
            ride: rideId,
            type: 1,
            value: Math.trunc(tc.additional),
            index: scheme,
          });
        }
        if (typeof tc?.supports === "number") {
          await executeActionAsync("ridesetappearance", {
            ride: rideId,
            type: 2,
            value: Math.trunc(tc.supports),
            index: scheme,
          });
        }
      }
      if (typeof params.vehicle_colour_scheme === "number") {
        await executeActionAsync("ridesetappearance", {
          ride: rideId,
          type: 6, // vehicleColourSettings
          value: clamp(Math.trunc(params.vehicle_colour_scheme), 0, 2),
          index: 0,
        });
      }
      const vehColours = Array.isArray(params.vehicle_colours)
        ? (params.vehicle_colours as Array<{ body?: number; trim?: number; tertiary?: number }>)
        : [];
      for (let idx = 0; idx < Math.min(4, vehColours.length); idx++) {
        const vc = vehColours[idx];
        if (typeof vc?.body === "number") {
          await executeActionAsync("ridesetappearance", {
            ride: rideId,
            type: 3,
            value: Math.trunc(vc.body),
            index: idx,
          });
        }
        if (typeof vc?.trim === "number") {
          await executeActionAsync("ridesetappearance", {
            ride: rideId,
            type: 4,
            value: Math.trunc(vc.trim),
            index: idx,
          });
        }
        if (typeof vc?.tertiary === "number") {
          await executeActionAsync("ridesetappearance", {
            ride: rideId,
            type: 5,
            value: Math.trunc(vc.tertiary),
            index: idx,
          });
        }
      }

      // Configure authentic TD6 operating mode, trains, cars, lift speed, departure, circuits, music & pricing WHILE CLOSED
      if (typeof params.ride_mode === "number") {
        await executeActionAsync("ridesetsetting", {
          ride: rideId,
          setting: RideSetSettingCode.mode,
          value: Math.trunc(params.ride_mode),
        });
      }
      if (typeof params.cars_per_train === "number" && params.cars_per_train > 0) {
        await executeActionAsync("ridesetvehicle", {
          ride: rideId,
          type: 1,
          value: clamp(Math.trunc(params.cars_per_train), 1, 32),
          colour: 0,
        });
      }
      if (typeof params.num_trains === "number" && params.num_trains > 0) {
        await executeActionAsync("ridesetvehicle", {
          ride: rideId,
          type: 0,
          value: clamp(Math.trunc(params.num_trains), 1, 32),
          colour: 0,
        });
      }
      if (typeof params.depart_flags === "number") {
        await executeActionAsync("ridesetsetting", {
          ride: rideId,
          setting: RideSetSettingCode.departure,
          value: Math.trunc(params.depart_flags),
        });
      }
      if (typeof params.min_waiting_time === "number") {
        await executeActionAsync("ridesetsetting", {
          ride: rideId,
          setting: RideSetSettingCode.minWaitingTime,
          value: clamp(Math.trunc(params.min_waiting_time), 0, 250),
        });
      }
      if (typeof params.max_waiting_time === "number") {
        await executeActionAsync("ridesetsetting", {
          ride: rideId,
          setting: RideSetSettingCode.maxWaitingTime,
          value: clamp(Math.trunc(params.max_waiting_time), 0, 250),
        });
      }
      if (typeof params.operation_setting === "number") {
        await executeActionAsync("ridesetsetting", {
          ride: rideId,
          setting: RideSetSettingCode.operation,
          value: Math.trunc(params.operation_setting),
        });
      }
      if (typeof params.num_circuits === "number" && params.num_circuits > 0) {
        await executeActionAsync("ridesetsetting", {
          ride: rideId,
          setting: RideSetSettingCode.numCircuits,
          value: clamp(Math.trunc(params.num_circuits), 1, 20),
        });
      }
      await executeActionAsync("ridesetsetting", {
        ride: rideId,
        setting: RideSetSettingCode.inspectionInterval,
        value: typeof params.inspection_interval === "number" ? clamp(Math.trunc(params.inspection_interval), 0, 6) : 1,
      });

      const preOpenRide = map.getRide(rideId);
      if (preOpenRide && typeof params.lift_hill_speed === "number" && preOpenRide.maxLiftHillSpeed > 0) {
        const clampedLift = clamp(
          Math.trunc(params.lift_hill_speed),
          preOpenRide.minLiftHillSpeed,
          preOpenRide.maxLiftHillSpeed
        );
        await executeActionAsync("ridesetsetting", {
          ride: rideId,
          setting: RideSetSettingCode.liftHillSpeed,
          value: clampedLift,
        });
      }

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
      const hasOnRidePhoto = pieces.some((p) => p.track_type === TrackElemType.OnRidePhoto);
      if (hasOnRidePhoto) {
        await executeActionAsync("ridesetprice", {
          ride: rideId,
          price: typeof params.photo_price === "number" ? Math.trunc(params.photo_price) : 25,
          isPrimaryPrice: false,
        });
      }

      // Auto-connect exit footpath and sized entrance queue for primary booths
      let autoConnectedExit = false;
      let autoConnectedEntrance = false;
      let queueTilesPlaced = 0;
      if (autoConnectPaths) {
        const exitSurface = typeof params.surface_object === "number" ? Math.trunc(params.surface_object) : undefined;
        const queueSurface =
          typeof params.queue_surface_object === "number" ? Math.trunc(params.queue_surface_object) : undefined;
        const railingsObj =
          typeof params.railings_object === "number" ? Math.trunc(params.railings_object) : undefined;
        for (const b of placedEntrances.filter((x) => x.is_exit)) {
          const exConn = await autoConnectBoothPath(b, false, b.z, {
            maxDist: 10,
            surfaceObject: exitSurface,
            railingsObject: railingsObj,
            rideId,
          });
          if (exConn.connected) autoConnectedExit = true;
          totalCost += exConn.cost;
        }
        const prebuiltQueueLen =
          typeof params.queue_length === "number"
            ? clamp(Math.trunc(params.queue_length), 1, 12)
            : computeRecommendedQueueLength(map.getRide(rideId), {
                rideType,
                numTrains: typeof params.num_trains === "number" ? Math.trunc(params.num_trains) : undefined,
                carsPerTrain: typeof params.cars_per_train === "number" ? Math.trunc(params.cars_per_train) : undefined,
              });
        for (const b of placedEntrances.filter((x) => !x.is_exit)) {
          const enConn = await autoConnectBoothPath(b, true, b.z, {
            maxDist: 12,
            targetQueueLength: prebuiltQueueLen,
            placeQueueTvs: prebuiltQueueLen >= 4,
            surfaceObject: queueSurface,
            railingsObject: railingsObj,
            rideId,
          });
          if (enConn.connected) autoConnectedEntrance = true;
          queueTilesPlaced += enConn.tiles_placed;
          totalCost += enConn.cost;
        }
      }

      const desiredStatus =
        params.status === "closed" || params.status === "testing" ? params.status : "open";
      const reach = checkRideReachability(rideId);
      let appliedStatus: "closed" | "testing" | "open" = desiredStatus;
      let reachWarning: string | undefined;
      if (desiredStatus === "open" && !reach.reachable && params.allow_unreachable !== true) {
        appliedStatus = "testing";
        reachWarning = `Left in 'testing' mode (not 'open') because ${reach.reason}. Connect both entrance and exit to the main park walkway via connect_footpath, then call set_ride_status(ride_id=${rideId}, status='open').`;
      }
      await executeActionAsync("ridesetstatus", {
        ride: rideId,
        status: RideStatusCode[appliedStatus],
      });

      const rideObj = map.getRide(rideId);
      const actualTrains = rideObj ? rideObj.vehicles.length : 1;
      state.recordActivity({
        method: "place_prebuilt_track",
        summary: `${rideObj?.name ?? `Ride #${rideId}`} (${pieces.length} pcs, ${actualTrains} trains, cost=${totalCost}${reachWarning ? ", testing: unreachable" : ""})`,
        ok: true,
        tile_x: chosenSpot.tile_x,
        tile_y: chosenSpot.tile_y,
        z: chosenSpot.z,
      });

      return {
        ok: true,
        ride_id: rideId,
        name: rideObj?.name ?? params.name ?? `Ride #${rideId}`,
        status: appliedStatus,
        reachable_from_park_entrance: reach.reachable,
        warning: reachWarning,
        cost: totalCost,
        tile_x: chosenSpot.tile_x,
        tile_y: chosenSpot.tile_y,
        z: chosenSpot.z,
        direction: chosenSpot.direction,
        piece_count: pieces.length,
        num_trains: actualTrains,
        mode: rideObj?.mode,
        has_on_ride_photo: hasOnRidePhoto,
        entrances: placedEntrances,
        auto_connected_entrance: autoConnectedEntrance,
        auto_connected_exit: autoConnectedExit,
        queue_tiles_placed: queueTilesPlaced,
      };
    },
  };
}
