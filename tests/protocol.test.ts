import { describe, expect, it } from "vitest";
import {
  autoCloseTrackCircuit,
  buildPresetCoasterTokens,
  expandSymbolicPieces,
  simulateTrackSequence,
} from "../src/protocol/coasters.js";
import {
  ALL_TRACK_ELEMS,
  advanceTrackCursor,
  FLAT_RIDE_SPECS,
  getRideSpecialElements,
  heightToZ,
  RIDE_MODE_NAME_BY_ID,
  RIDE_MODES,
  RIDE_TYPE_CATALOG,
  RideType,
  rotateCoordsXY,
  TRACK_GROUPS,
  TrackElemType,
  type TrackSegmentGeometry,
  tileToWorld,
  worldToTile,
} from "../src/protocol/constants.js";
import { computeValidBoothSlots, type PlacedTrackTile } from "../src/protocol/entrances.js";
import {
  JsonRpcErrorCode,
  makeErrorResponse,
  makeSuccessResponse,
  NdjsonLineParser,
  serializeFrame,
} from "../src/protocol/jsonrpc.js";
import { decodeSawyerRleTrack, getCompatibleRideTypesForTd6, parseTd6 } from "../src/protocol/td6.js";

describe("NdjsonLineParser", () => {
  it("handles split chunks across arbitrary boundaries", () => {
    const parser = new NdjsonLineParser();
    const frame = serializeFrame({ jsonrpc: "2.0", id: 1, method: "ping", params: {} });

    const part1 = parser.push(frame.slice(0, 12));
    expect(part1).toHaveLength(0);

    const part2 = parser.push(frame.slice(12, 25));
    expect(part2).toHaveLength(0);

    const part3 = parser.push(frame.slice(25));
    expect(part3).toHaveLength(1);
    expect(part3[0]).toEqual({
      ok: true,
      value: { jsonrpc: "2.0", id: 1, method: "ping", params: {} },
    });
  });

  it("handles coalesced frames and CRLF line endings", () => {
    const parser = new NdjsonLineParser();
    const combined = '{"a":1}\r\n\n{"b":"héllo"}\n{"c":3}\r\n';
    const frames = parser.push(combined);
    expect(frames).toEqual([
      { ok: true, value: { a: 1 } },
      { ok: true, value: { b: "héllo" } },
      { ok: true, value: { c: 3 } },
    ]);
  });

  it("reports parse errors without breaking subsequent frames", () => {
    const parser = new NdjsonLineParser();
    const frames = parser.push('{not valid json\n{"ok":true}\n');
    expect(frames).toHaveLength(2);
    expect(frames[0].ok).toBe(false);
    expect(frames[1]).toEqual({ ok: true, value: { ok: true } });
  });

  it("guards against unbounded line buffers", () => {
    const parser = new NdjsonLineParser(32);
    const frames = parser.push("x".repeat(64));
    expect(frames).toHaveLength(1);
    expect(frames[0].ok).toBe(false);
  });
});

describe("Protocol helpers and constants", () => {
  it("converts tile and world coordinates consistently", () => {
    expect(tileToWorld(10, 20)).toEqual({ x: 320, y: 640 });
    expect(worldToTile(320, 640)).toEqual({ tile_x: 10, tile_y: 20 });
    expect(worldToTile(335, 655)).toEqual({ tile_x: 10, tile_y: 20 });
    expect(heightToZ(14)).toBe(112);
  });

  it("maps InformationKiosk to FlatTrack1x1B and FoodStall to FlatTrack1x1A", () => {
    expect(FLAT_RIDE_SPECS[RideType.InformationKiosk].track_type).toBe(TrackElemType.FlatTrack1x1B);
    expect(FLAT_RIDE_SPECS[RideType.FoodStall].track_type).toBe(TrackElemType.FlatTrack1x1A);
    expect(FLAT_RIDE_SPECS[RideType.MerryGoRound]).toEqual({
      track_type: TrackElemType.FlatTrack3x3,
      width: 3,
      height: 3,
      is_stall: false,
    });
  });

  it("builds valid JSON-RPC 2.0 responses", () => {
    expect(makeSuccessResponse(7, { pong: true })).toEqual({
      jsonrpc: "2.0",
      id: 7,
      result: { pong: true },
    });
    expect(makeErrorResponse(7, JsonRpcErrorCode.AgentReadOnly, "Read-only")).toEqual({
      jsonrpc: "2.0",
      id: 7,
      error: { code: -32002, message: "Read-only" },
    });
  });
});

describe("Symbolic coaster expansion and 3D loop closure", () => {
  // Minimal mock TrackSegment geometry matching OpenRCT2 TED conventions
  const MOCK_SEGMENTS: Record<number, TrackSegmentGeometry> = {
    [TrackElemType.Flat]: { endX: 0, endY: 0, beginZ: 0, endZ: 0, beginDirection: 0, endDirection: 0 },
    [TrackElemType.BeginStation]: { endX: 0, endY: 0, beginZ: 0, endZ: 0, beginDirection: 0, endDirection: 0 },
    [TrackElemType.MiddleStation]: { endX: 0, endY: 0, beginZ: 0, endZ: 0, beginDirection: 0, endDirection: 0 },
    [TrackElemType.EndStation]: { endX: 0, endY: 0, beginZ: 0, endZ: 0, beginDirection: 0, endDirection: 0 },
    [TrackElemType.Brakes]: { endX: 0, endY: 0, beginZ: 0, endZ: 0, beginDirection: 0, endDirection: 0 },
    [TrackElemType.FlatToUp25]: { endX: 0, endY: 0, beginZ: 0, endZ: 16, beginDirection: 0, endDirection: 0 },
    [TrackElemType.Up25]: { endX: 0, endY: 0, beginZ: 0, endZ: 16, beginDirection: 0, endDirection: 0 },
    [TrackElemType.Up25ToFlat]: { endX: 0, endY: 0, beginZ: 0, endZ: 16, beginDirection: 0, endDirection: 0 },
    [TrackElemType.FlatToDown25]: { endX: 0, endY: 0, beginZ: 16, endZ: 0, beginDirection: 0, endDirection: 0 },
    [TrackElemType.Down25]: { endX: 0, endY: 0, beginZ: 16, endZ: 0, beginDirection: 0, endDirection: 0 },
    [TrackElemType.Down25ToFlat]: { endX: 0, endY: 0, beginZ: 16, endZ: 0, beginDirection: 0, endDirection: 0 },
    [TrackElemType.FlatToLeftBank]: { endX: 0, endY: 0, beginZ: 0, endZ: 0, beginDirection: 0, endDirection: 0 },
    [TrackElemType.FlatToRightBank]: { endX: 0, endY: 0, beginZ: 0, endZ: 0, beginDirection: 0, endDirection: 0 },
    [TrackElemType.LeftBankToFlat]: { endX: 0, endY: 0, beginZ: 0, endZ: 0, beginDirection: 0, endDirection: 0 },
    [TrackElemType.RightBankToFlat]: { endX: 0, endY: 0, beginZ: 0, endZ: 0, beginDirection: 0, endDirection: 0 },
    // 3-tile quarter turns (radius 2 tiles in each axis)
    [TrackElemType.RightQuarterTurn3Tiles]: {
      endX: -32,
      endY: -32,
      beginZ: 0,
      endZ: 0,
      beginDirection: 0,
      endDirection: 3,
    },
    [TrackElemType.LeftQuarterTurn3Tiles]: {
      endX: -32,
      endY: 32,
      beginZ: 0,
      endZ: 0,
      beginDirection: 0,
      endDirection: 1,
    },
    [TrackElemType.RightBankedQuarterTurn3Tiles]: {
      endX: -32,
      endY: -32,
      beginZ: 0,
      endZ: 0,
      beginDirection: 0,
      endDirection: 3,
    },
    [TrackElemType.LeftBankedQuarterTurn3Tiles]: {
      endX: -32,
      endY: 32,
      beginZ: 0,
      endZ: 0,
      beginDirection: 0,
      endDirection: 1,
    },
  };

  it("rotates offsets identically to OpenRCT2 CoordsXY::rotate", () => {
    expect(rotateCoordsXY(32, 64, 0)).toEqual({ x: 32, y: 64 });
    expect(rotateCoordsXY(32, 64, 1)).toEqual({ x: 64, y: -32 });
    expect(rotateCoordsXY(32, 64, 2)).toEqual({ x: -32, y: -64 });
    expect(rotateCoordsXY(32, 64, 3)).toEqual({ x: -64, y: 32 });

    const next = advanceTrackCursor({ x: 320, y: 320, z: 112, direction: 0 }, MOCK_SEGMENTS[TrackElemType.Flat]);
    expect(next).toEqual({ x: 288, y: 320, z: 112, direction: 0 });
  });

  it("expands station, lift, drop, climb, and repeat macros", () => {
    const steps = expandSymbolicPieces(["station:4", "lift:2", "flat:2", "drop:2", "brakes"]);
    expect(steps.map((s) => s.label)).toEqual([
      "station_begin",
      "station_mid",
      "station_mid",
      "station_end",
      "lift_flat_to_up25",
      "lift_up25",
      "lift_up25",
      "lift_up25_to_flat",
      "flat",
      "flat",
      "flat_to_down25",
      "down25",
      "down25",
      "down25_to_flat",
      "brakes",
    ]);
    expect(steps[4].chain_lift).toBe(true);
    expect(steps[14].brake_speed).toBeGreaterThan(0);
    expect(() => expandSymbolicPieces(["not_a_piece"])).toThrow(/Unknown symbolic track piece/);
  });

  it("generates closed 3D loops for oval, hills, and out_and_back presets in all orientations", () => {
    const presets = ["oval", "hills", "out_and_back"] as const;
    const dirs = ["left", "right"] as const;
    for (const preset of presets) {
      for (const turn_direction of dirs) {
        for (const banked_turns of [false, true]) {
          for (let startDir = 0; startDir < 4; startDir++) {
            const tokens = buildPresetCoasterTokens({
              preset,
              station_length: 4,
              lift_height: 4,
              turn_direction,
              turn_radius: 3,
              banked_turns,
            });
            const steps = expandSymbolicPieces(tokens);
            const sim = simulateTrackSequence(
              { x: 640, y: 640, z: 112, direction: startDir },
              steps,
              (t) => MOCK_SEGMENTS[t] ?? null
            );
            expect(
              sim.closed,
              `Expected closed loop for ${preset} turn=${turn_direction} banked=${banked_turns} dir=${startDir}`
            ).toBe(true);
          }
        }
      }
    }
  });
});

describe("Entrance/exit perimeter adjacency validator (computeValidBoothSlots)", () => {
  it("computes the exact 12 perimeter slots with inward-facing directions for FlatTrack3x3 (Merry-Go-Round)", () => {
    const cx = 20;
    const cy = 20;
    const offsets: Array<[number, number, number]> = [
      [0, 0, 0],
      [1, -1, -1],
      [2, -1, 0],
      [3, -1, 1],
      [4, 0, -1],
      [5, 0, 1],
      [6, 1, -1],
      [7, 1, 1],
      [8, 1, 0],
    ];
    for (let rot = 0; rot < 4; rot++) {
      const tiles: PlacedTrackTile[] = offsets.map(([seq, dx, dy]) => {
        const r = rotateCoordsXY(dx, dy, rot);
        return {
          tile_x: cx + r.x,
          tile_y: cy + r.y,
          z: 112,
          track_type: TrackElemType.FlatTrack3x3,
          sequence: seq,
          direction: rot,
        };
      });
      const slots = computeValidBoothSlots(tiles);
      expect(slots).toHaveLength(12);
      // Every slot must sit at Chebyshev distance 2 from center (perimeter ring) with exact inward direction
      for (const s of slots) {
        const adx = Math.abs(s.tile_x - cx);
        const ady = Math.abs(s.tile_y - cy);
        expect(Math.max(adx, ady)).toBe(2);
        expect(Math.min(adx, ady)).toBeLessThanOrEqual(1);
        // Verify booth direction points INTO the 3x3 footprint and path_tile points OUTWARD
        if (s.tile_x === cx - 2) {
          expect(s.direction).toBe(2); // +X into ride
          expect(s.path_tile_x).toBe(cx - 3);
        } else if (s.tile_x === cx + 2) {
          expect(s.direction).toBe(0); // -X into ride
          expect(s.path_tile_x).toBe(cx + 3);
        } else if (s.tile_y === cy + 2) {
          expect(s.direction).toBe(3); // -Y into ride
          expect(s.path_tile_y).toBe(cy + 3);
        } else if (s.tile_y === cy - 2) {
          expect(s.direction).toBe(1); // +Y into ride
          expect(s.path_tile_y).toBe(cy - 3);
        }
      }
    }
  });

  it("restricts FlatTrack1x4B (Swinging Inverter Ship) to its 2 exact SE connection slots", () => {
    const tiles: PlacedTrackTile[] = [
      { tile_x: 10, tile_y: 10, z: 112, track_type: TrackElemType.FlatTrack1x4B, sequence: 0, direction: 0 },
      { tile_x: 11, tile_y: 10, z: 112, track_type: TrackElemType.FlatTrack1x4B, sequence: 1, direction: 0 },
      { tile_x: 12, tile_y: 10, z: 112, track_type: TrackElemType.FlatTrack1x4B, sequence: 2, direction: 0 },
      { tile_x: 13, tile_y: 10, z: 112, track_type: TrackElemType.FlatTrack1x4B, sequence: 3, direction: 0 },
    ];
    const slots = computeValidBoothSlots(tiles);
    expect(slots).toHaveLength(2);
    expect(slots.map((s) => [s.tile_x, s.tile_y, s.direction])).toEqual([
      [10, 11, 3],
      [12, 11, 3],
    ]);
  });

  it("computes rotated SE/NW slots for a coaster BeginStation", () => {
    const tiles: PlacedTrackTile[] = [
      { tile_x: 15, tile_y: 15, z: 112, track_type: TrackElemType.BeginStation, sequence: 0, direction: 1 },
    ];
    // At direction 1: SE=(1+1)&3=2 (+X -> tile 16,15, dir 0), NW=(1+3)&3=0 (-X -> tile 14,15, dir 2)
    const slots = computeValidBoothSlots(tiles);
    expect(slots).toHaveLength(2);
    expect(slots.map((s) => [s.tile_x, s.tile_y, s.direction])).toEqual([
      [16, 15, 0],
      [14, 15, 2],
    ]);
  });
});

describe("Full OpenRCT2 catalog, special coaster elements, and 3D auto-closer", () => {
  it("contains all 350 TrackElemTypes, 90 TrackGroups, and 94 RideTypes with accurate capabilities", () => {
    expect(ALL_TRACK_ELEMS.length).toBe(350);
    expect(TRACK_GROUPS.length).toBe(90);
    expect(Object.keys(RIDE_TYPE_CATALOG).length).toBeGreaterThanOrEqual(90);

    const loopingFeatures = getRideSpecialElements(15); // Looping Roller Coaster
    expect(loopingFeatures).toContain("vertical_loop");
    expect(loopingFeatures).toContain("steep_drop_60");
    expect(loopingFeatures).toContain("banked_helix");

    const corkFeatures = getRideSpecialElements(19); // Corkscrew Roller Coaster
    expect(corkFeatures).toContain("corkscrew");
    expect(corkFeatures).toContain("vertical_loop");
    expect(corkFeatures).toContain("on_ride_photo");
  });

  it("expands loops, corkscrews, steep drops, helices, banked turns, and all raw TrackElemType tokens", () => {
    const steps = expandSymbolicPieces([
      "station:5",
      "lift:6",
      "steep_drop:1",
      "loop_left",
      "corkscrew_left",
      "helix_right_down:1",
      "banked_turn_right_3",
      "water_splash",
      "left_curved_lift_hill",
    ]);
    expect(steps.some((s) => s.track_type === TrackElemType.LeftVerticalLoop)).toBe(true);
    expect(steps.some((s) => s.track_type === TrackElemType.Down60)).toBe(true);
    expect(steps.some((s) => s.label === "corkscrew_left_up")).toBe(true);
    expect(steps.some((s) => s.label === "corkscrew_left_down")).toBe(true);
    expect(steps.some((s) => s.label === "right_half_banked_helix_down_small")).toBe(true);
    expect(steps.some((s) => s.label === "water_splash")).toBe(true);
    expect(steps.some((s) => s.label === "left_curved_lift_hill")).toBe(true);
  });

  it("auto-closes custom asymmetrical coaster layouts cleanly in 3D", () => {
    const segs: Record<number, TrackSegmentGeometry> = {
      [TrackElemType.Flat]: { endX: 0, endY: 0, beginZ: 0, endZ: 0, beginDirection: 0, endDirection: 0 },
      [TrackElemType.BeginStation]: { endX: 0, endY: 0, beginZ: 0, endZ: 0, beginDirection: 0, endDirection: 0 },
      [TrackElemType.MiddleStation]: { endX: 0, endY: 0, beginZ: 0, endZ: 0, beginDirection: 0, endDirection: 0 },
      [TrackElemType.EndStation]: { endX: 0, endY: 0, beginZ: 0, endZ: 0, beginDirection: 0, endDirection: 0 },
      [TrackElemType.Brakes]: { endX: 0, endY: 0, beginZ: 0, endZ: 0, beginDirection: 0, endDirection: 0 },
      [TrackElemType.BlockBrakes]: { endX: 0, endY: 0, beginZ: 0, endZ: 0, beginDirection: 0, endDirection: 0 },
      [TrackElemType.FlatToUp25]: { endX: 0, endY: 0, beginZ: 0, endZ: 8, beginDirection: 0, endDirection: 0 },
      [TrackElemType.Up25]: { endX: 0, endY: 0, beginZ: 0, endZ: 16, beginDirection: 0, endDirection: 0 },
      [TrackElemType.Up25ToFlat]: { endX: 0, endY: 0, beginZ: 0, endZ: 8, beginDirection: 0, endDirection: 0 },
      [TrackElemType.FlatToDown25]: { endX: 0, endY: 0, beginZ: 8, endZ: 0, beginDirection: 0, endDirection: 0 },
      [TrackElemType.Down25]: { endX: 0, endY: 0, beginZ: 16, endZ: 0, beginDirection: 0, endDirection: 0 },
      [TrackElemType.Down25ToFlat]: { endX: 0, endY: 0, beginZ: 8, endZ: 0, beginDirection: 0, endDirection: 0 },
      [TrackElemType.RightQuarterTurn3Tiles]: {
        endX: -32,
        endY: -32,
        beginZ: 0,
        endZ: 0,
        beginDirection: 0,
        endDirection: 3,
      },
      [TrackElemType.LeftQuarterTurn3Tiles]: {
        endX: -32,
        endY: 32,
        beginZ: 0,
        endZ: 0,
        beginDirection: 0,
        endDirection: 1,
      },
      [TrackElemType.SBendRight]: { endX: -64, endY: 32, beginZ: 0, endZ: 0, beginDirection: 0, endDirection: 0 },
    };
    const partial = expandSymbolicPieces([
      "station:4",
      "flat:1",
      "lift:5",
      "right_turn_3",
      "flat:2",
      "drop:2",
      "s_bend_right",
      "right_turn_3",
      "flat:3",
    ]);
    for (let dir = 0; dir < 4; dir++) {
      const closed = autoCloseTrackCircuit(
        { x: 640, y: 640, z: 112, direction: dir },
        partial,
        (t) => segs[t] ?? null,
        15
      );
      expect(closed.closed, `Auto-close failed for startDir=${dir}: ${closed.error_message}`).toBe(true);
      expect(closed.sim.closed).toBe(true);
    }
  });
});

describe("TD6 pre-built track design parser and RideMode catalog", () => {
  it("parses Sawyer RLE encoded TD6 headers, track pieces, and entrance booths accurately", () => {
    // Build a synthetic uncompressed TD6 buffer: 0xA3 header + 2 track pieces + 0xFF + 1 entrance + 0xFF + 0xFF scenery
    const raw = new Uint8Array(0xa3 + 2 * 2 + 1 + 6 + 1 + 1);
    const dv = new DataView(raw.buffer);
    raw[0x00] = 52; // Wooden Roller Coaster
    raw[0x06] = 34; // continuousCircuitBlockSectioned
    raw[0x07] = (2 << 2) | 1; // version=td6 (2), vehicleColourScheme=1 (per train)
    raw[0x08] = 26; // vehicle 0 body
    raw[0x09] = 18; // vehicle 0 trim
    raw[0x4b] = 153; // depart flags
    raw[0x4c] = 2; // 2 trains
    raw[0x4d] = 5; // 5 cars per train
    raw[0x4e] = 5; // min wait
    raw[0x4f] = 30; // max wait
    raw[0x50] = 10; // operation setting
    dv.setUint16(0x53, 840, true); // ride length
    raw[0x58] = 2; // inversions
    raw[0x59] = 5; // drops
    raw[0x5a] = 18; // highest drop
    raw[0x5b] = 72; // excitement 7.20 -> 720
    raw[0x5c] = 64; // intensity 6.40 -> 640
    raw[0x5d] = 38; // nausea 3.80 -> 380
    raw[0x60] = 11; // track main colour
    raw[0x64] = 2; // track additional
    raw[0x68] = 14; // track supports
    // VehicleObject 8-byte DAT name at 0x74..0x7B: "WCARS   "
    for (let i = 0; i < 8; i++) {
      raw[0x74 + i] = "WCARS   ".charCodeAt(i);
    }
    raw[0x80] = 14; // space_x
    raw[0x81] = 10; // space_y
    raw[0x82] = 7; // vehicle 0 tertiary
    raw[0xa2] = (1 << 5) | 5; // numCircuits=1, liftHillSpeed=5

    let pos = 0xa3;
    // Piece 0: BeginStation (2), station 0, colourScheme 1
    raw[pos++] = TrackElemType.BeginStation;
    raw[pos++] = 1 << 4;
    // Piece 1: Up25 (4), chainLift (0x80)
    raw[pos++] = TrackElemType.Up25;
    raw[pos++] = 0x80;
    raw[pos++] = 0xff; // end track

    // Entrance 0: z=0, dir=1, isExit=false, x=32 (tile 1), y=-32 (tile -1)
    dv.setInt8(pos++, 0);
    raw[pos++] = 1;
    dv.setInt16(pos, 32, true);
    pos += 2;
    dv.setInt16(pos, -32, true);
    pos += 2;
    raw[pos++] = 0xff; // end entrances
    raw[pos++] = 0xff; // end scenery

    // Compress using valid Sawyer RLE literal chunks + 4-byte dummy checksum
    const encoded: number[] = [];
    for (let i = 0; i < raw.length; i += 120) {
      const slice = raw.subarray(i, Math.min(raw.length, i + 120));
      encoded.push(slice.length - 1);
      for (const b of slice) encoded.push(b);
    }
    encoded.push(0, 0, 0, 0); // 4-byte checksum

    const decoded = decodeSawyerRleTrack(Uint8Array.from(encoded));
    expect(decoded.length).toBe(raw.length);

    const parsed = parseTd6(Uint8Array.from(encoded), "Thunder Bolt");
    expect(parsed.design_id).toBe("thunder_bolt");
    expect(parsed.version).toBe("td6");
    expect(parsed.ride_type).toBe(52);
    expect(parsed.ride_mode).toBe(34);
    expect(parsed.vehicle_dat_name).toBe("WCARS");
    expect(parsed.excitement).toBe(720);
    expect(parsed.intensity).toBe(640);
    expect(parsed.nausea).toBe(380);
    expect(parsed.num_trains).toBe(2);
    expect(parsed.cars_per_train).toBe(5);
    expect(parsed.lift_hill_speed).toBe(5);
    expect(parsed.num_circuits).toBe(1);
    expect(parsed.space_x).toBe(14);
    expect(parsed.space_y).toBe(10);
    expect(parsed.track_elements).toHaveLength(2);
    expect(parsed.track_elements[0].colour_scheme).toBe(1);
    expect(parsed.track_elements[1].chain_lift).toBe(true);
    expect(parsed.entrances).toEqual([{ tile_x: 1, tile_y: -1, z_steps: 0, direction: 1, is_exit: false }]);
    expect(getCompatibleRideTypesForTd6(19)).toEqual([19, 91]);
  });

  it("includes ride_modes, operating ranges, and allow_music metadata for all RideTypes", () => {
    expect(RIDE_MODES.length).toBeGreaterThanOrEqual(35);
    expect(RIDE_MODE_NAME_BY_ID[34]).toBe("continuous_circuit_block_sectioned");
    const carousel = RIDE_TYPE_CATALOG[33];
    expect(carousel.allow_music).toBe(true);
    expect(carousel.operating_min).toBe(4);
    expect(carousel.operating_max).toBe(25);
    expect(carousel.ride_modes).toContain(16);
    const wood = RIDE_TYPE_CATALOG[52];
    expect(wood.ride_modes).toContain(34);
  });

  it("preserves diagonal bit in advanceTrackCursor without adding orthogonal tile step", () => {
    const diagSeg: TrackSegmentGeometry = {
      endX: -32,
      endY: 32,
      beginZ: 0,
      endZ: 0,
      beginDirection: 0,
      endDirection: 4, // diagonal!
    };
    const next = advanceTrackCursor({ x: 320, y: 320, z: 112, direction: 0 }, diagSeg);
    expect(next.x).toBe(288);
    expect(next.y).toBe(352);
    expect(next.direction).toBe(4);
  });
});
