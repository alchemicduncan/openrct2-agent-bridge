import {
  DirectionDelta,
  RIDE_TYPE_CATALOG,
  SYMBOLIC_TRACK_PIECES,
  TILE_SIZE,
  TRACK_ELEM_ID_BY_TOKEN,
  TRACK_GROUP_ID_BY_NAME,
  TrackElemType,
  advanceTrackCursor,
  worldToTile,
  type TrackCursorWorld,
  type TrackSegmentGeometry,
} from "./constants.js";

export interface ResolvedTrackStep {
  label: string;
  track_type: number;
  chain_lift: boolean;
  brake_speed: number;
}

export type CoasterPresetName =
  | "auto"
  | "twister"
  | "looper"
  | "corkscrew"
  | "hyper_hills"
  | "figure_eight"
  | "helix_drop"
  | "wild_mouse"
  | "hills"
  | "out_and_back"
  | "oval";

export interface CoasterPresetOptions {
  preset: CoasterPresetName;
  ride_type?: number;
  station_length: number;
  lift_height: number;
  turn_direction: "left" | "right";
  turn_radius?: 1 | 3 | 5;
  banked_turns?: boolean;
}

export interface RideTrackCaps {
  hasSteepUp: boolean;
  hasSteepDown: boolean;
  hasVertical: boolean;
  hasLoop: boolean;
  hasCorkscrew: boolean;
  hasLargeCorkscrew: boolean;
  hasHelixUp: boolean;
  hasHelixDown: boolean;
  hasBank: boolean;
  hasSBend: boolean;
  hasPhoto: boolean;
  hasBrakes: boolean;
  hasBlockBrakes: boolean;
  hasBooster: boolean;
  hasCurve1: boolean;
  hasCurve3: boolean;
  hasCurve5: boolean;
  defaultTurnRadius: 1 | 3 | 5;
}

export function getRideTrackCapabilities(rideType?: number): RideTrackCaps {
  const meta = rideType !== undefined ? RIDE_TYPE_CATALOG[rideType] : undefined;
  const groups = new Set(meta?.enabled_track_groups ?? []);
  const has = (name: string) => {
    const id = TRACK_GROUP_ID_BY_NAME[name];
    return id !== undefined && groups.has(id);
  };

  // If rideType wasn't specified (e.g., pure unit tests), assume classic coaster baseline
  const fallback = meta === undefined;
  const hasCurve3 = fallback ? true : has("curve_small");
  const hasCurve5 = fallback ? true : has("curve");
  const hasCurve1 = fallback ? true : has("curve_very_small");

  const defaultTurnRadius: 1 | 3 | 5 = hasCurve3 ? 3 : hasCurve5 ? 5 : 1;

  return {
    hasSteepUp: has("slope_steep_up"),
    hasSteepDown: has("slope_steep_down"),
    hasVertical: has("slope_vertical"),
    hasLoop: has("vertical_loop"),
    hasCorkscrew: has("corkscrew"),
    hasLargeCorkscrew: has("corkscrew_large"),
    hasHelixUp: has("helix_up_banked_half"),
    hasHelixDown: has("helix_down_banked_half"),
    hasBank: fallback ? true : has("flat_roll_banking"),
    hasSBend: fallback ? true : has("s_bend"),
    hasPhoto: has("onride_photo"),
    hasBrakes: fallback ? true : has("brakes"),
    hasBlockBrakes: has("block_brakes"),
    hasBooster: has("booster"),
    hasCurve1,
    hasCurve3,
    hasCurve5,
    defaultTurnRadius,
  };
}

/**
 * Expands human-readable track tokens (compound macros, short aliases, ALL 350 OpenRCT2
 * `TrackElemType` snake_case names, or raw numeric IDs, with optional `:count` repeats)
 * into concrete OpenRCT2 TrackElemType steps.
 */
export function expandSymbolicPieces(tokens: string[]): ResolvedTrackStep[] {
  const out: ResolvedTrackStep[] = [];
  const pushPiece = (label: string, trackType: number, chainLift = false, brakeSpeed = 0) => {
    out.push({ label, track_type: trackType, chain_lift: chainLift, brake_speed: brakeSpeed });
  };

  for (const raw of tokens) {
    const trimmed = raw.trim().toLowerCase();
    if (!trimmed) continue;

    // Optional `lift_` prefix on any raw/symbolic piece sets chain_lift=true
    let explicitLift = false;
    let body = trimmed;
    if (body.startsWith("chain_")) {
      explicitLift = true;
      body = body.slice("chain_".length);
    }

    const colonIdx = body.indexOf(":");
    const name = colonIdx >= 0 ? body.slice(0, colonIdx) : body;
    const countRaw = colonIdx >= 0 ? Number.parseInt(body.slice(colonIdx + 1), 10) : undefined;
    const hasCount = countRaw !== undefined && Number.isFinite(countRaw) && countRaw >= 0;
    const count = hasCount ? countRaw : 1;

    // --- High-level compound macros ---
    if (name === "station") {
      const len = Math.max(1, hasCount ? count : 4);
      if (len === 1) {
        pushPiece("station_end", TrackElemType.EndStation);
      } else {
        pushPiece("station_begin", TrackElemType.BeginStation);
        for (let i = 0; i < len - 2; i++) {
          pushPiece("station_mid", TrackElemType.MiddleStation);
        }
        pushPiece("station_end", TrackElemType.EndStation);
      }
      continue;
    }

    if (name === "lift") {
      // Total Z = (count + 1) * 16; takes count + 2 tiles
      const mid = hasCount ? count : 4;
      pushPiece("lift_flat_to_up25", TrackElemType.FlatToUp25, true);
      for (let i = 0; i < mid; i++) pushPiece("lift_up25", TrackElemType.Up25, true);
      pushPiece("lift_up25_to_flat", TrackElemType.Up25ToFlat, true);
      continue;
    }

    if (name === "steep_lift") {
      const mid = hasCount ? count : 1;
      pushPiece("lift_flat_to_up25", TrackElemType.FlatToUp25, true);
      pushPiece("lift_up25_to_up60", TrackElemType.Up25ToUp60, true);
      for (let i = 0; i < mid; i++) pushPiece("lift_up60", TrackElemType.Up60, true);
      pushPiece("lift_up60_to_up25", TrackElemType.Up60ToUp25, true);
      pushPiece("lift_up25_to_flat", TrackElemType.Up25ToFlat, true);
      continue;
    }

    if (name === "climb") {
      // Total Z = (count + 1) * 16; takes count + 2 tiles
      const mid = hasCount ? count : 1;
      pushPiece("flat_to_up25", TrackElemType.FlatToUp25, explicitLift);
      for (let i = 0; i < mid; i++) pushPiece("up25", TrackElemType.Up25, explicitLift);
      pushPiece("up25_to_flat", TrackElemType.Up25ToFlat, explicitLift);
      continue;
    }

    if (name === "drop") {
      // Total Z = -(count + 1) * 16; takes count + 2 tiles
      const mid = hasCount ? count : 1;
      pushPiece("flat_to_down25", TrackElemType.FlatToDown25);
      for (let i = 0; i < mid; i++) pushPiece("down25", TrackElemType.Down25);
      pushPiece("down25_to_flat", TrackElemType.Down25ToFlat);
      continue;
    }

    if (name === "steep_climb") {
      // Total Z = (5 + 4*count) * 16; takes count + 4 tiles
      const mid = hasCount ? count : 0;
      pushPiece("flat_to_up25", TrackElemType.FlatToUp25, explicitLift);
      pushPiece("up25_to_up60", TrackElemType.Up25ToUp60, explicitLift);
      for (let i = 0; i < mid; i++) pushPiece("up60", TrackElemType.Up60, explicitLift);
      pushPiece("up60_to_up25", TrackElemType.Up60ToUp25, explicitLift);
      pushPiece("up25_to_flat", TrackElemType.Up25ToFlat, explicitLift);
      continue;
    }

    if (name === "steep_drop") {
      // Total Z = -(5 + 4*count) * 16; takes count + 4 tiles
      const mid = hasCount ? count : 0;
      pushPiece("flat_to_down25", TrackElemType.FlatToDown25);
      pushPiece("down25_to_down60", TrackElemType.Down25ToDown60);
      for (let i = 0; i < mid; i++) pushPiece("down60", TrackElemType.Down60);
      pushPiece("down60_to_down25", TrackElemType.Down60ToDown25);
      pushPiece("down25_to_flat", TrackElemType.Down25ToFlat);
      continue;
    }

    if (name === "vertical_drop") {
      const mid = hasCount ? count : 1;
      pushPiece("flat_to_down25", TrackElemType.FlatToDown25);
      pushPiece("down25_to_down60", TrackElemType.Down25ToDown60);
      pushPiece("down60_to_down90", TRACK_ELEM_ID_BY_TOKEN["down60_to_down90"]);
      for (let i = 0; i < mid; i++) pushPiece("down90", TRACK_ELEM_ID_BY_TOKEN["down90"]);
      pushPiece("down90_to_down60", TRACK_ELEM_ID_BY_TOKEN["down90_to_down60"]);
      pushPiece("down60_to_down25", TrackElemType.Down60ToDown25);
      pushPiece("down25_to_flat", TrackElemType.Down25ToFlat);
      continue;
    }

    // Complete flat-to-flat vertical loops (TED.Loop.h: starts up25, ends down25, net dZ = 0)
    if (name === "loop_left" || name === "loop_right") {
      const repeats = Math.max(1, count);
      const loopId = name === "loop_left" ? TrackElemType.LeftVerticalLoop : TrackElemType.RightVerticalLoop;
      for (let i = 0; i < repeats; i++) {
        pushPiece("flat_to_up25", TrackElemType.FlatToUp25);
        pushPiece(name, loopId);
        pushPiece("down25_to_flat", TrackElemType.Down25ToFlat);
      }
      continue;
    }

    // Complete flat-to-flat straight corkscrews (TED.Corkscrew.h: leftUp + rightDown = straight, net dZ = 0)
    if (name === "corkscrew_left" || name === "corkscrew_right") {
      const repeats = Math.max(1, count);
      const upId =
        name === "corkscrew_left"
          ? TRACK_ELEM_ID_BY_TOKEN["left_corkscrew_up"]
          : TRACK_ELEM_ID_BY_TOKEN["right_corkscrew_up"];
      const downId =
        name === "corkscrew_left"
          ? TRACK_ELEM_ID_BY_TOKEN["right_corkscrew_down"]
          : TRACK_ELEM_ID_BY_TOKEN["left_corkscrew_down"];
      for (let i = 0; i < repeats; i++) {
        pushPiece(`${name}_up`, upId);
        pushPiece(`${name}_down`, downId);
      }
      continue;
    }

    // 180-degree turnaround corkscrews (leftUp + leftDown = 180 deg left, net dZ = 0)
    if (name === "corkscrew_turn_left" || name === "corkscrew_turn_right") {
      const repeats = Math.max(1, count);
      const isLeft = name === "corkscrew_turn_left";
      const upId = TRACK_ELEM_ID_BY_TOKEN[isLeft ? "left_corkscrew_up" : "right_corkscrew_up"];
      const downId = TRACK_ELEM_ID_BY_TOKEN[isLeft ? "left_corkscrew_down" : "right_corkscrew_down"];
      for (let i = 0; i < repeats; i++) {
        pushPiece(`${name}_up`, upId);
        pushPiece(`${name}_down`, downId);
      }
      continue;
    }

    // Large corkscrews (OpenRCT2 native)
    if (name === "large_corkscrew_left" || name === "large_corkscrew_right") {
      const repeats = Math.max(1, count);
      const isLeft = name === "large_corkscrew_left";
      const upId = TRACK_ELEM_ID_BY_TOKEN[isLeft ? "left_large_corkscrew_up" : "right_large_corkscrew_up"];
      const downId = TRACK_ELEM_ID_BY_TOKEN[isLeft ? "right_large_corkscrew_down" : "left_large_corkscrew_down"];
      for (let i = 0; i < repeats; i++) {
        pushPiece(`${name}_up`, upId);
        pushPiece(`${name}_down`, downId);
      }
      continue;
    }

    // Zero-G Rolls & Barrel Rolls (flat -> inverted -> flat)
    if (name === "zero_g_roll_left" || name === "zero_g_roll_right") {
      const isLeft = name === "zero_g_roll_left";
      pushPiece(`${name}_up`, TRACK_ELEM_ID_BY_TOKEN[isLeft ? "left_zero_g_roll_up" : "right_zero_g_roll_up"]);
      pushPiece(`${name}_down`, TRACK_ELEM_ID_BY_TOKEN[isLeft ? "left_zero_g_roll_down" : "right_zero_g_roll_down"]);
      continue;
    }

    if (name === "barrel_roll_left" || name === "barrel_roll_right") {
      const isLeft = name === "barrel_roll_left";
      pushPiece(
        `${name}_up`,
        TRACK_ELEM_ID_BY_TOKEN[isLeft ? "left_barrel_roll_up_to_down" : "right_barrel_roll_up_to_down"]
      );
      pushPiece(
        `${name}_down`,
        TRACK_ELEM_ID_BY_TOKEN[isLeft ? "left_barrel_roll_down_to_up" : "right_barrel_roll_down_to_up"]
      );
      continue;
    }

    // Complete flat-to-flat banked half-helices (N half-turns = N * 180 deg, +/- 16*N Z)
    const helixMatch = name.match(/^helix_(left|right)_(up|down)(?:_(small|large))?$/);
    if (helixMatch) {
      const side = helixMatch[1] as "left" | "right";
      const dir = helixMatch[2] as "up" | "down";
      const size = (helixMatch[3] as "small" | "large" | undefined) ?? "small";
      const halfTurns = Math.max(1, count);
      const enterId = side === "left" ? TrackElemType.FlatToLeftBank : TrackElemType.FlatToRightBank;
      const exitId = side === "left" ? TrackElemType.LeftBankToFlat : TrackElemType.RightBankToFlat;
      const helixToken = `${side}_half_banked_helix_${dir}_${size}`;
      const helixId = TRACK_ELEM_ID_BY_TOKEN[helixToken];
      pushPiece(side === "left" ? "flat_to_left_bank" : "flat_to_right_bank", enterId);
      for (let i = 0; i < halfTurns; i++) {
        pushPiece(helixToken, helixId);
      }
      pushPiece(side === "left" ? "left_bank_to_flat" : "right_bank_to_flat", exitId);
      continue;
    }

    // Complete flat-to-flat banked quarter turns (auto-wraps bank-in & bank-out!)
    const bankedTurnMatch = name.match(/^banked_turn_(left|right)_(3|5)$/);
    if (bankedTurnMatch) {
      const side = bankedTurnMatch[1] as "left" | "right";
      const rad = bankedTurnMatch[2] as "3" | "5";
      const repeats = Math.max(1, count);
      const enterId = side === "left" ? TrackElemType.FlatToLeftBank : TrackElemType.FlatToRightBank;
      const exitId = side === "left" ? TrackElemType.LeftBankToFlat : TrackElemType.RightBankToFlat;
      const turnId =
        side === "left"
          ? rad === "5"
            ? TrackElemType.BankedLeftQuarterTurn5Tiles
            : TrackElemType.LeftBankedQuarterTurn3Tiles
          : rad === "5"
            ? TrackElemType.BankedRightQuarterTurn5Tiles
            : TrackElemType.RightBankedQuarterTurn3Tiles;
      pushPiece(side === "left" ? "flat_to_left_bank" : "flat_to_right_bank", enterId);
      for (let i = 0; i < repeats; i++) {
        pushPiece(`banked_${side}_turn_${rad}`, turnId);
      }
      pushPiece(side === "left" ? "left_bank_to_flat" : "right_bank_to_flat", exitId);
      continue;
    }

    // Short symbolic aliases in constants.ts
    const spec = SYMBOLIC_TRACK_PIECES[name];
    if (spec) {
      const repeats = Math.max(1, count);
      for (let i = 0; i < repeats; i++) {
        pushPiece(name, spec.track_type, explicitLift || Boolean(spec.chain_lift), spec.brake_speed ?? 0);
      }
      continue;
    }

    // ALL 350 exact OpenRCT2 TrackElemType snake_case names!
    const exactId = TRACK_ELEM_ID_BY_TOKEN[name];
    if (exactId !== undefined) {
      const repeats = Math.max(1, count);
      const defaultBrake =
        exactId === TrackElemType.Brakes
          ? 4
          : exactId === TrackElemType.Booster
            ? 10
            : 0;
      for (let i = 0; i < repeats; i++) {
        pushPiece(name, exactId, explicitLift, defaultBrake);
      }
      continue;
    }

    // Fallback: raw numeric trackType ID
    const numericId = Number.parseInt(name, 10);
    if (Number.isFinite(numericId) && String(numericId) === name && numericId >= 0 && numericId < 350) {
      const repeats = Math.max(1, count);
      for (let i = 0; i < repeats; i++) {
        pushPiece(`raw_${numericId}`, numericId, explicitLift, 0);
      }
      continue;
    }

    throw new Error(
      `Unknown symbolic track piece '${raw}'. Use macros (station:5, lift:6, steep_drop:1, loop_left, corkscrew_left, helix_right_down:1, banked_turn_right_3, climb:2, drop:2, flat:2, s_bend_left, photo, brakes, booster) or any of the 350 OpenRCT2 TrackElemType names from get_ride_track_parts.`
    );
  }

  return out;
}

function turnTokens(dir: "left" | "right", radius: 1 | 3 | 5, banked: boolean): string[] {
  if (banked && radius !== 1) {
    return [`banked_turn_${dir}_${radius}`];
  }
  const turn =
    dir === "left"
      ? radius === 1
        ? "left_turn_1"
        : radius === 5
          ? "left_turn_5"
          : "left_turn_3"
      : radius === 1
        ? "right_turn_1"
        : radius === 5
          ? "right_turn_5"
          : "right_turn_3";
  return [turn];
}

export function simulateTrackSequence(
  start: TrackCursorWorld,
  steps: ResolvedTrackStep[],
  getSegment: (trackType: number) => TrackSegmentGeometry | null
): { endCursor: TrackCursorWorld; closed: boolean; positions: TrackCursorWorld[] } {
  let cursor: TrackCursorWorld = { ...start };
  const positions: TrackCursorWorld[] = [];

  for (const step of steps) {
    positions.push({ ...cursor });
    const seg = getSegment(step.track_type);
    if (!seg) {
      throw new Error(`TrackSegment metadata unavailable for track_type=${step.track_type} (${step.label})`);
    }
    cursor = advanceTrackCursor(cursor, seg);
  }

  const closed =
    cursor.x === start.x &&
    cursor.y === start.y &&
    cursor.z === start.z &&
    cursor.direction === start.direction;

  return { endCursor: cursor, closed, positions };
}

export interface AutoCloseResult {
  closed: boolean;
  closing_tokens: string[];
  all_steps: ResolvedTrackStep[];
  sim: { endCursor: TrackCursorWorld; closed: boolean; positions: TrackCursorWorld[] };
  error_message?: string;
}

/**
 * Deterministic 3D circuit auto-closer: given any partial flat-ending track sequence,
 * computes a collision-free closing return path (using only track pieces supported by `rideType`,
 * adjusting height via `drop` or chained `lift`, adding `brakes` before the station) that lands
 * back on the exact starting `(x, y, z, direction)`.
 */
export function autoCloseTrackCircuit(
  start: TrackCursorWorld,
  initialSteps: ResolvedTrackStep[],
  getSegment: (trackType: number) => TrackSegmentGeometry | null,
  rideType?: number
): AutoCloseResult {
  const initialSim = simulateTrackSequence(start, initialSteps, getSegment);
  if (initialSim.closed) {
    return {
      closed: true,
      closing_tokens: [],
      all_steps: initialSteps,
      sim: initialSim,
    };
  }

  const cur = initialSim.endCursor;
  const dz = start.z - cur.z;
  if (dz % 16 !== 0) {
    return {
      closed: false,
      closing_tokens: [],
      all_steps: initialSteps,
      sim: initialSim,
      error_message: `Cannot auto-close: ending Z (${cur.z}) differs from station Z (${start.z}) by ${dz}, which is not a multiple of 16 (end your custom track on a flat level piece).`,
    };
  }

  const caps = getRideTrackCapabilities(rideType);
  const turnRadius: 1 | 3 | 5 = caps.hasCurve3 ? 3 : caps.hasCurve5 ? 5 : 1;
  const leftTurnToken = turnRadius === 1 ? "left_turn_1" : turnRadius === 5 ? "left_turn_5" : "left_turn_3";
  const rightTurnToken = turnRadius === 1 ? "right_turn_1" : turnRadius === 5 ? "right_turn_5" : "right_turn_3";
  const rightTurnSeg = getSegment(
    turnRadius === 1
      ? TrackElemType.RightQuarterTurn1Tile
      : turnRadius === 5
        ? TrackElemType.RightQuarterTurn5Tiles
        : TrackElemType.RightQuarterTurn3Tiles
  );
  if (!rightTurnSeg) {
    return {
      closed: false,
      closing_tokens: [],
      all_steps: initialSteps,
      sim: initialSim,
      error_message: "Unable to resolve turn segment geometry for auto-closing.",
    };
  }

  const rightDeltaDir = (rightTurnSeg.endDirection - rightTurnSeg.beginDirection + 4) & 3;
  const leftDeltaDir = (4 - rightDeltaDir) & 3;

  // Build local (u = forward along start.direction, v = right of start.direction) basis
  const uVec = DirectionDelta[start.direction];
  const vVec = DirectionDelta[(start.direction + rightDeltaDir) & 3];

  const worldDeltaToUV = (dxWorld: number, dyWorld: number): { u: number; v: number } => {
    const dx = dxWorld / TILE_SIZE;
    const dy = dyWorld / TILE_SIZE;
    return {
      u: Math.round(dx * uVec.dx + dy * uVec.dy),
      v: Math.round(dx * vVec.dx + dy * vVec.dy),
    };
  };

  // Map cur.direction to local heading h in {0:+u, 1:+v, 2:-u, 3:-v}
  const headingForWorldDir = (d: number): number => {
    for (let h = 0; h < 4; h++) {
      if (((start.direction + h * rightDeltaDir) & 3) === (d & 3)) return h;
    }
    return 0;
  };

  const startH = headingForWorldDir(cur.direction);
  const targetUV = worldDeltaToUV(start.x - cur.x, start.y - cur.y);

  // Height adjustment macro to place on one of the closing straight legs
  const zSteps = dz / 16;
  const zTokens: string[] =
    zSteps > 0 ? [`lift:${zSteps - 1}`] : zSteps < 0 ? [`drop:${-zSteps - 1}`] : [];
  const zTileLen = zSteps === 0 ? 0 : Math.abs(zSteps) + 1;

  // Pre-build occupied 3D grid cells of the existing track (excluding start tile so final piece can enter it)
  const occupied = new Set<string>();
  for (let i = 0; i < initialSim.positions.length; i++) {
    const p = initialSim.positions[i];
    const t = worldToTile(p.x, p.y);
    const zLvl = Math.round(p.z / 16);
    // Reserve +/-1 vertical unit around each track tile to prevent clipping into same-level track
    for (let dzl = -1; dzl <= 1; dzl++) {
      occupied.add(`${t.tile_x},${t.tile_y},${zLvl + dzl}`);
    }
  }

  // Enumerate canonical turn sequences of length 0..5
  const candidatePatterns: Array<Array<"L" | "R">> = [
    [],
    ["L"],
    ["R"],
    ["L", "L"],
    ["R", "R"],
    ["L", "R"],
    ["R", "L"],
    ["L", "L", "L"],
    ["R", "R", "R"],
    ["L", "R", "L"],
    ["R", "L", "R"],
    ["L", "L", "R"],
    ["R", "R", "L"],
    ["R", "L", "L"],
    ["L", "R", "R"],
    ["L", "L", "L", "L"],
    ["R", "R", "R", "R"],
    ["L", "L", "R", "R"],
    ["R", "R", "L", "L"],
    ["L", "R", "R", "L"],
    ["R", "L", "L", "R"],
    ["R", "L", "L", "L"],
    ["L", "R", "R", "R"],
    ["L", "L", "L", "R", "L"],
    ["R", "R", "R", "L", "R"],
  ];

  let bestCandidate: {
    score: number;
    tokens: string[];
    steps: ResolvedTrackStep[];
    sim: { endCursor: TrackCursorWorld; closed: boolean; positions: TrackCursorWorld[] };
  } | null = null;

  for (const pattern of candidatePatterns) {
    // Check net heading change matches target h=0
    let h = startH;
    const legHeadings: number[] = [h];
    for (const t of pattern) {
      h = (h + (t === "R" ? 1 : 3)) & 3;
      legHeadings.push(h);
    }
    if (h !== 0) continue;

    // Measure exact displacement of the turns alone in (u, v)
    let turnCursor: TrackCursorWorld = { x: 0, y: 0, z: 0, direction: cur.direction };
    for (const t of pattern) {
      const tSteps = expandSymbolicPieces([t === "L" ? leftTurnToken : rightTurnToken]);
      for (const st of tSteps) {
        const seg = getSegment(st.track_type);
        if (!seg) break;
        turnCursor = advanceTrackCursor(turnCursor, seg);
      }
    }
    const turnUV = worldDeltaToUV(turnCursor.x, turnCursor.y);
    const remU = targetUV.u - turnUV.u;
    const remV = targetUV.v - turnUV.v;

    const numLegs = legHeadings.length;
    const posU: number[] = [];
    const negU: number[] = [];
    const posV: number[] = [];
    const negV: number[] = [];
    for (let i = 0; i < numLegs; i++) {
      if (legHeadings[i] === 0) posU.push(i);
      else if (legHeadings[i] === 1) posV.push(i);
      else if (legHeadings[i] === 2) negU.push(i);
      else negV.push(i);
    }

    // Try placing zTokens on the first straight leg (or final leg) and optional loop-expansion offsets
    const zLegChoices = zTileLen > 0 ? Array.from({ length: numLegs }, (_, idx) => idx) : [0];
    const expansionChoices = [
      { padU: 0, padV: 0 },
      { padU: 3, padV: 0 },
      { padU: 0, padV: 3 },
      { padU: 6, padV: 0 },
      { padU: 0, padV: 6 },
      { padU: 3, padV: 3 },
    ];

    for (const zLegIdx of zLegChoices) {
      for (const exp of expansionChoices) {
        if (exp.padU > 0 && (posU.length === 0 || negU.length === 0)) continue;
        if (exp.padV > 0 && (posV.length === 0 || negV.length === 0)) continue;

        const legs = new Array<number>(numLegs).fill(0);
        // Reserve room for brakes (+ block_brakes when supported for multi-train operation!) on the final approach leg
        const useBlockBrake = caps.hasBlockBrakes;
        const useRegularBrake = caps.hasBrakes;
        const brakeReserve = (useRegularBrake ? 1 : 0) + (useBlockBrake ? 1 : 0);
        legs[numLegs - 1] += brakeReserve;
        if (zTileLen > 0) {
          legs[zLegIdx] += zTileLen;
        }
        if (exp.padU > 0) {
          legs[posU[0]] += exp.padU;
          legs[negU[0]] += exp.padU;
        }
        if (exp.padV > 0) {
          legs[posV[0]] += exp.padV;
          legs[negV[0]] += exp.padV;
        }

        const sumIndices = (idxs: number[]) => idxs.reduce((acc, idx) => acc + legs[idx], 0);
        const du = remU - (sumIndices(posU) - sumIndices(negU));
        const dv = remV - (sumIndices(posV) - sumIndices(negV));

        if (du > 0) {
          if (posU.length === 0) continue;
          legs[posU[posU.length - 1]] += du;
        } else if (du < 0) {
          if (negU.length === 0) continue;
          legs[negU[0]] += -du;
        }

        if (dv > 0) {
          if (posV.length === 0) continue;
          legs[posV[0]] += dv;
        } else if (dv < 0) {
          if (negV.length === 0) continue;
          legs[negV[0]] += -dv;
        }

        // Reject overly sprawling return loops
        const totalStraight = legs.reduce((a, b) => a + b, 0);
        if (totalStraight > 48) continue;

        // Build concrete closing tokens
        const closingTokens: string[] = [];
        for (let i = 0; i < numLegs; i++) {
          let rem = legs[i];
          const isFinal = i === numLegs - 1;
          const placeRegBrakeHere = isFinal && useRegularBrake && rem >= (useBlockBrake ? 2 : 1);
          const placeBlockBrakeHere = isFinal && useBlockBrake && rem >= 1;
          if (placeRegBrakeHere) rem -= 1;
          if (placeBlockBrakeHere) rem -= 1;

          if (zTileLen > 0 && i === zLegIdx) {
            rem -= zTileLen;
            if (rem > 0) {
              const before = Math.floor(rem / 2);
              const after = rem - before;
              if (before > 0) closingTokens.push(`flat:${before}`);
              closingTokens.push(...zTokens);
              if (after > 0) closingTokens.push(`flat:${after}`);
            } else {
              closingTokens.push(...zTokens);
            }
          } else if (rem > 0) {
            closingTokens.push(`flat:${rem}`);
          }

          if (placeRegBrakeHere) {
            closingTokens.push("brakes");
          }
          if (placeBlockBrakeHere) {
            closingTokens.push("block_brakes");
          }

          if (i < pattern.length) {
            closingTokens.push(pattern[i] === "L" ? leftTurnToken : rightTurnToken);
          }
        }

        const closeSteps = expandSymbolicPieces(closingTokens);
        const allSteps = [...initialSteps, ...closeSteps];
        const sim = simulateTrackSequence(start, allSteps, getSegment);
        if (!sim.closed) continue;

        // Count any 3D collisions between the newly added closing pieces and existing track
        let collisions = 0;
        const closeSeen = new Set<string>();
        for (let idx = initialSteps.length; idx < sim.positions.length; idx++) {
          const p = sim.positions[idx];
          const t = worldToTile(p.x, p.y);
          const zLvl = Math.round(p.z / 16);
          const key = `${t.tile_x},${t.tile_y},${zLvl}`;
          if (occupied.has(key) || closeSeen.has(key)) {
            collisions++;
          }
          closeSeen.add(key);
        }

        const score = collisions * 1000 + closeSteps.length * 2 + pattern.length * 3;
        if (!bestCandidate || score < bestCandidate.score) {
          bestCandidate = { score, tokens: closingTokens, steps: allSteps, sim };
          if (collisions === 0 && exp.padU === 0 && exp.padV === 0) {
            // Optimal collision-free match for this pattern
            break;
          }
        }
      }
    }
  }

  if (!bestCandidate) {
    return {
      closed: false,
      closing_tokens: [],
      all_steps: initialSteps,
      sim: initialSim,
      error_message: `Could not auto-close track from (${cur.x / TILE_SIZE},${cur.y / TILE_SIZE},z=${cur.z},dir=${cur.direction}) back to (${start.x / TILE_SIZE},${start.y / TILE_SIZE},z=${start.z},dir=${start.direction}).`,
    };
  }

  return {
    closed: true,
    closing_tokens: bestCandidate.tokens,
    all_steps: bestCandidate.steps,
    sim: bestCandidate.sim,
  };
}

/**
 * Resolves `"auto"` into an exciting coaster archetype matched to the ride type's real capabilities.
 */
export function resolveAutoCoasterPreset(rideType?: number): Exclude<CoasterPresetName, "auto"> {
  const caps = getRideTrackCapabilities(rideType);
  if (caps.hasCorkscrew && caps.hasLoop) return "corkscrew";
  if (caps.hasLoop) return "looper";
  if (caps.hasSteepDown && caps.hasHelixDown) return "twister";
  if (caps.hasSteepDown) return "hyper_hills";
  if (!caps.hasCurve3 && !caps.hasCurve5 && caps.hasCurve1) return "wild_mouse";
  return "figure_eight";
}

/**
 * Generates an exciting, capability-aware coaster layout token sequence.
 * Classic symmetrical presets (`oval`, `hills`, `out_and_back`) close directly;
 * advanced asymmetrical presets (`looper`, `corkscrew`, `twister`, `hyper_hills`,
 * `figure_eight`, `helix_drop`, `wild_mouse`) are designed to close cleanly via
 * `autoCloseTrackCircuit` (or direct simulation in `build_coaster`).
 */
export function buildPresetCoasterTokens(opts: CoasterPresetOptions): string[] {
  const caps = getRideTrackCapabilities(opts.ride_type);
  const preset = opts.preset === "auto" ? resolveAutoCoasterPreset(opts.ride_type) : opts.preset;
  const stationLen = Math.max(3, Math.min(8, Math.trunc(opts.station_length)));
  const turnDir = opts.turn_direction;
  const oppDir: "left" | "right" = turnDir === "left" ? "right" : "left";
  const turnRadius: 1 | 3 | 5 =
    opts.turn_radius ?? (preset === "wild_mouse" && caps.hasCurve1 ? 1 : caps.defaultTurnRadius);
  const useBank = (opts.banked_turns ?? caps.hasBank) && caps.hasBank && turnRadius !== 1;
  const sBendA = turnDir === "right" ? "s_bend_right" : "s_bend_left";
  const sBendB = turnDir === "right" ? "s_bend_left" : "s_bend_right";
  const loopTok = turnDir === "right" ? "loop_right" : "loop_left";
  const corkTok = turnDir === "right" ? "corkscrew_right" : "corkscrew_left";
  const helixDownTok = turnDir === "right" ? "helix_right_down:1" : "helix_left_down:1";
  const helixDownDouble = turnDir === "right" ? "helix_right_down:2" : "helix_left_down:2";

  // --- Advanced thrilling presets (auto-closed in 3D!) ---
  if (preset === "looper") {
    const liftH = Math.max(6, Math.min(10, Math.trunc(opts.lift_height || 7)));
    const t: string[] = [
      `station:${stationLen}`,
      "flat:1",
      `lift:${liftH}`,
      "flat:1",
      ...turnTokens(turnDir, turnRadius, false),
      "flat:2",
      ...turnTokens(turnDir, turnRadius, false),
      "flat:1",
    ];
    // Big steep drop when supported, else deep 25-deg drop
    if (caps.hasSteepDown && liftH >= 6) {
      t.push("steep_drop:0", `drop:${liftH - 5}`);
    } else {
      t.push(`drop:${liftH}`);
    }
    t.push("flat:1");
    if (caps.hasLoop) t.push(loopTok, "flat:1");
    if (caps.hasPhoto) t.push("photo");
    t.push(
      ...turnTokens(turnDir, turnRadius, useBank),
      "flat:1",
      ...turnTokens(turnDir, turnRadius, useBank),
      "flat:1",
      "climb:2",
      "drop:2"
    );
    if (caps.hasSBend) t.push(sBendA);
    return t;
  }

  if (preset === "corkscrew") {
    const liftH = Math.max(7, Math.min(10, Math.trunc(opts.lift_height || 8)));
    const t: string[] = [
      `station:${stationLen}`,
      "flat:1",
      `lift:${liftH}`,
      "flat:1",
      ...turnTokens(turnDir, turnRadius, false),
      "flat:2",
      ...turnTokens(turnDir, turnRadius, false),
      "flat:1",
    ];
    if (caps.hasSteepDown && liftH >= 8) {
      t.push("steep_drop:1");
      if (liftH > 8) t.push(`drop:${liftH - 9}`);
    } else if (caps.hasSteepDown && liftH >= 6) {
      t.push("steep_drop:0", `drop:${liftH - 5}`);
    } else {
      t.push(`drop:${liftH}`);
    }
    t.push("flat:1");
    if (caps.hasLoop) t.push(loopTok, "flat:1");
    if (caps.hasPhoto) t.push("photo");
    if (caps.hasCorkscrew) t.push(corkTok, "flat:1");
    t.push(
      ...turnTokens(turnDir, turnRadius, useBank),
      "flat:1",
      ...turnTokens(turnDir, turnRadius, useBank),
      "flat:1",
      "climb:2",
      "drop:2"
    );
    return t;
  }

  if (preset === "twister") {
    const liftH = Math.max(6, Math.min(10, Math.trunc(opts.lift_height || 7)));
    const t: string[] = [
      `station:${stationLen}`,
      "flat:1",
      `lift:${liftH}`,
      "flat:1",
      ...turnTokens(turnDir, turnRadius, false),
      "flat:1",
    ];
    if (caps.hasSteepDown && liftH >= 6) {
      t.push("steep_drop:0");
      const rem = liftH - 4;
      if (rem >= 2) t.push(`drop:${rem - 2}`);
    } else {
      t.push(`drop:${Math.max(2, liftH - 2)}`);
    }
    t.push("flat:1");
    if (caps.hasPhoto) t.push("photo");
    if (caps.hasSBend) t.push(sBendA);
    t.push("climb:2", "drop:2", "flat:1");
    if (caps.hasHelixDown) {
      t.push(helixDownTok, "flat:1");
    } else {
      t.push(...turnTokens(turnDir, turnRadius, useBank), "flat:2", ...turnTokens(turnDir, turnRadius, useBank));
    }
    if (caps.hasSBend) t.push(sBendB);
    t.push("climb:1", "drop:1");
    return t;
  }

  if (preset === "hyper_hills") {
    const liftH = Math.max(7, Math.min(10, Math.trunc(opts.lift_height || 8)));
    const wideRad: 1 | 3 | 5 = caps.hasCurve5 ? 5 : turnRadius;
    const t: string[] = [
      `station:${stationLen}`,
      "flat:1",
      `lift:${liftH}`,
      "flat:1",
      ...turnTokens(turnDir, turnRadius, false),
      "flat:2",
      ...turnTokens(turnDir, turnRadius, false),
      "flat:1",
    ];
    if (caps.hasSteepDown && liftH >= 8) {
      t.push("steep_drop:1");
    } else if (caps.hasSteepDown && liftH >= 6) {
      t.push("steep_drop:0", `drop:${liftH - 5}`);
    } else {
      t.push(`drop:${liftH}`);
    }
    t.push("flat:1");
    if (caps.hasPhoto) t.push("photo");
    // Triple airtime camelback hills!
    t.push(
      "climb:3",
      "drop:3",
      "flat:1",
      ...turnTokens(turnDir, wideRad, useBank),
      "flat:1",
      ...turnTokens(turnDir, wideRad, useBank),
      "flat:1",
      "climb:2",
      "drop:2",
      "flat:1",
      "climb:1",
      "drop:1"
    );
    return t;
  }

  if (preset === "figure_eight") {
    const liftH = Math.max(5, Math.min(9, Math.trunc(opts.lift_height || 6)));
    const t: string[] = [
      `station:${stationLen}`,
      "flat:1",
      `lift:${liftH}`,
      "flat:1",
      // Upper loop bends right/left, drops steeply, then weaves under/across into opposite lobe!
      ...turnTokens(turnDir, turnRadius, false),
      "flat:1",
      ...turnTokens(turnDir, turnRadius, false),
      "flat:1",
      caps.hasSteepDown && liftH >= 5 ? "steep_drop:0" : `drop:${liftH - 1}`,
      "flat:2",
      ...(caps.hasPhoto ? ["photo"] : []),
      ...turnTokens(oppDir, turnRadius, useBank),
      "flat:2",
      ...turnTokens(oppDir, turnRadius, useBank),
      "flat:1",
      "climb:2",
      "drop:2",
      "flat:1",
      ...turnTokens(turnDir, turnRadius, useBank),
      "flat:2",
      ...turnTokens(turnDir, turnRadius, useBank),
      "flat:1",
      "climb:1",
      "drop:1",
    ];
    return t;
  }

  if (preset === "helix_drop") {
    const liftH = Math.max(6, Math.min(10, Math.trunc(opts.lift_height || 7)));
    const t: string[] = [
      `station:${stationLen}`,
      "flat:1",
      `lift:${liftH}`,
      "flat:1",
      ...turnTokens(turnDir, turnRadius, false),
      "flat:1",
      caps.hasSteepDown && liftH >= 6 ? "steep_drop:0" : `drop:${Math.max(2, liftH - 3)}`,
      "flat:1",
    ];
    if (caps.hasHelixDown) {
      t.push(helixDownDouble, "flat:1");
    } else {
      t.push(...turnTokens(turnDir, turnRadius, useBank), "flat:2", ...turnTokens(turnDir, turnRadius, useBank));
    }
    if (caps.hasPhoto) t.push("photo");
    if (caps.hasSBend) t.push(sBendA);
    t.push("climb:1", "drop:1");
    return t;
  }

  if (preset === "wild_mouse") {
    const r: 1 | 3 | 5 = caps.hasCurve1 ? 1 : turnRadius;
    const liftH = Math.max(4, Math.min(7, Math.trunc(opts.lift_height || 5)));
    return [
      `station:${stationLen}`,
      "flat:1",
      `lift:${liftH}`,
      "flat:1",
      ...turnTokens(turnDir, r, false),
      "flat:1",
      ...turnTokens(turnDir, r, false),
      "flat:3",
      ...turnTokens(oppDir, r, false),
      "flat:1",
      ...turnTokens(oppDir, r, false),
      "flat:2",
      ...turnTokens(turnDir, r, false),
      "flat:1",
      `drop:${Math.max(1, Math.floor(liftH / 2))}`,
      "flat:1",
      ...turnTokens(turnDir, r, false),
      "flat:1",
      "climb:0",
      "drop:0",
      "flat:1",
    ];
  }

  // --- Classic symmetrical presets (`oval`, `hills`, `out_and_back`) ---
  const liftH = Math.max(1, Math.min(10, Math.trunc(opts.lift_height)));
  const crossLen = preset === "out_and_back" ? 3 : 2;
  const highTurn1 = turnTokens(turnDir, turnRadius, false);
  const highTurn2 = turnTokens(turnDir, turnRadius, false);
  const lowTurn1 = turnTokens(turnDir, turnRadius, useBank);
  const lowTurn2 = turnTokens(turnDir, turnRadius, false);
  const lowBankExtraIn = useBank ? 1 : 0;

  const outwardBaseLen = stationLen + 1 + (liftH + 2) + 1;
  let returnMidTokens: string[];
  let returnMidLen: number;

  if (preset === "oval") {
    returnMidTokens = [`drop:${liftH}`, ...(caps.hasBrakes ? ["brakes"] : ["flat:1"]), "flat:1"];
    returnMidLen = liftH + 2 + 2;
  } else if (preset === "hills") {
    const hillH = Math.max(0, Math.floor(liftH / 2) - 1);
    returnMidTokens = [
      `drop:${liftH}`,
      "flat:1",
      `climb:${hillH}`,
      `drop:${hillH}`,
      ...(caps.hasBrakes ? ["brakes"] : ["flat:1"]),
      "flat:1",
    ];
    returnMidLen = liftH + 2 + 1 + (hillH + 2) + (hillH + 2) + 2;
  } else {
    const hill1 = Math.max(1, Math.floor(liftH / 2));
    const hill2 = Math.max(0, Math.floor(hill1 / 2) - 1);
    returnMidTokens = [
      `drop:${liftH}`,
      "flat:1",
      `climb:${hill1}`,
      `drop:${hill1}`,
      "flat:1",
      `climb:${hill2}`,
      `drop:${hill2}`,
      ...(caps.hasBrakes ? ["brakes"] : ["flat:1"]),
      "flat:1",
    ];
    returnMidLen = liftH + 2 + 1 + (hill1 + 2) + (hill1 + 2) + 1 + (hill2 + 2) + (hill2 + 2) + 2;
  }

  const returnTotalBase = returnMidLen + lowBankExtraIn;
  const maxLegLen = Math.max(outwardBaseLen, returnTotalBase);
  const outwardPad = maxLegLen - outwardBaseLen;
  const returnPad = maxLegLen - returnTotalBase;

  const outwardTokens: string[] = [
    `station:${stationLen}`,
    "flat:1",
    `lift:${liftH}`,
    `flat:${1 + outwardPad}`,
  ];
  const returnTokens: string[] =
    returnPad > 0
      ? [...returnMidTokens.slice(0, -2), `flat:${returnPad}`, ...returnMidTokens.slice(-2)]
      : returnMidTokens;

  return [
    ...outwardTokens,
    ...highTurn1,
    `flat:${crossLen + lowBankExtraIn}`,
    ...highTurn2,
    ...returnTokens,
    ...lowTurn1,
    `flat:${crossLen}`,
    ...lowTurn2,
  ];
}
