import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  autoCloseTrackCircuit,
  buildPresetCoasterTokens,
  type CoasterPresetName,
  expandSymbolicPieces,
} from "../src/protocol/coasters.js";
import {
  DirectionDelta,
  heightToZ,
  rotateCoordsXY,
  TrackElemType,
  type TrackSegmentGeometry,
  tileToWorld,
  worldToTile,
} from "../src/protocol/constants.js";
import { computeValidBoothSlots, type PlacedTrackTile } from "../src/protocol/entrances.js";
import { NdjsonLineParser, serializeFrame } from "../src/protocol/jsonrpc.js";
import { decodeSawyerRleTrack, slugifyDesignName } from "../src/protocol/td6.js";

const MOCK_SEGMENTS: Record<number, TrackSegmentGeometry> = {
  [TrackElemType.Flat]: { endX: 0, endY: 0, beginZ: 0, endZ: 0, beginDirection: 0, endDirection: 0 },
  [TrackElemType.EndStation]: { endX: 0, endY: 0, beginZ: 0, endZ: 0, beginDirection: 0, endDirection: 0 },
  [TrackElemType.BeginStation]: { endX: 0, endY: 0, beginZ: 0, endZ: 0, beginDirection: 0, endDirection: 0 },
  [TrackElemType.MiddleStation]: { endX: 0, endY: 0, beginZ: 0, endZ: 0, beginDirection: 0, endDirection: 0 },
  [TrackElemType.FlatToUp25]: { endX: 0, endY: 0, beginZ: 0, endZ: 16, beginDirection: 0, endDirection: 0 },
  [TrackElemType.Up25]: { endX: 0, endY: 0, beginZ: 0, endZ: 16, beginDirection: 0, endDirection: 0 },
  [TrackElemType.Up25ToFlat]: { endX: 0, endY: 0, beginZ: 0, endZ: 16, beginDirection: 0, endDirection: 0 },
  [TrackElemType.FlatToDown25]: { endX: 0, endY: 0, beginZ: 0, endZ: -16, beginDirection: 0, endDirection: 0 },
  [TrackElemType.Down25]: { endX: 0, endY: 0, beginZ: 0, endZ: -16, beginDirection: 0, endDirection: 0 },
  [TrackElemType.Down25ToFlat]: { endX: 0, endY: 0, beginZ: 0, endZ: -16, beginDirection: 0, endDirection: 0 },
  [TrackElemType.LeftQuarterTurn1Tile]: { endX: 0, endY: 0, beginZ: 0, endZ: 0, beginDirection: 0, endDirection: 1 },
  [TrackElemType.RightQuarterTurn1Tile]: { endX: 0, endY: 0, beginZ: 0, endZ: 0, beginDirection: 0, endDirection: 3 },
  [TrackElemType.LeftQuarterTurn3Tiles]: {
    endX: -32,
    endY: 32,
    beginZ: 0,
    endZ: 0,
    beginDirection: 0,
    endDirection: 1,
  },
  [TrackElemType.RightQuarterTurn3Tiles]: {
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
  [TrackElemType.RightBankedQuarterTurn3Tiles]: {
    endX: -32,
    endY: -32,
    beginZ: 0,
    endZ: 0,
    beginDirection: 0,
    endDirection: 3,
  },
  [TrackElemType.LeftQuarterTurn5Tiles]: {
    endX: -64,
    endY: 64,
    beginZ: 0,
    endZ: 0,
    beginDirection: 0,
    endDirection: 1,
  },
  [TrackElemType.RightQuarterTurn5Tiles]: {
    endX: -64,
    endY: -64,
    beginZ: 0,
    endZ: 0,
    beginDirection: 0,
    endDirection: 3,
  },
  [TrackElemType.BankedLeftQuarterTurn5Tiles]: {
    endX: -64,
    endY: 64,
    beginZ: 0,
    endZ: 0,
    beginDirection: 0,
    endDirection: 1,
  },
  [TrackElemType.BankedRightQuarterTurn5Tiles]: {
    endX: -64,
    endY: -64,
    beginZ: 0,
    endZ: 0,
    beginDirection: 0,
    endDirection: 3,
  },
  [TrackElemType.FlatToLeftBank]: { endX: 0, endY: 0, beginZ: 0, endZ: 0, beginDirection: 0, endDirection: 0 },
  [TrackElemType.FlatToRightBank]: { endX: 0, endY: 0, beginZ: 0, endZ: 0, beginDirection: 0, endDirection: 0 },
  [TrackElemType.LeftBankToFlat]: { endX: 0, endY: 0, beginZ: 0, endZ: 0, beginDirection: 0, endDirection: 0 },
  [TrackElemType.RightBankToFlat]: { endX: 0, endY: 0, beginZ: 0, endZ: 0, beginDirection: 0, endDirection: 0 },
  [TrackElemType.Brakes]: { endX: 0, endY: 0, beginZ: 0, endZ: 0, beginDirection: 0, endDirection: 0 },
  [TrackElemType.BlockBrakes]: { endX: 0, endY: 0, beginZ: 0, endZ: 0, beginDirection: 0, endDirection: 0 },
  [TrackElemType.OnRidePhoto]: { endX: 0, endY: 0, beginZ: 0, endZ: 0, beginDirection: 0, endDirection: 0 },
};

function encodeSawyerRleLiteral(raw: Uint8Array): Uint8Array {
  const out: number[] = [];
  let i = 0;
  while (i < raw.length) {
    const chunkLen = Math.min(125, raw.length - i);
    out.push(chunkLen - 1);
    for (let j = 0; j < chunkLen; j++) {
      out.push(raw[i + j]);
    }
    i += chunkLen;
  }
  // Append dummy 4-byte checksum trailer as in .TD6 files
  out.push(0, 0, 0, 0);
  return Uint8Array.from(out);
}

describe("Property-based protocol invariants (fast-check)", () => {
  it("tileToWorld <-> worldToTile roundtrips across arbitrary coordinates and sub-tile offsets", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -500, max: 500 }),
        fc.integer({ min: -500, max: 500 }),
        fc.integer({ min: 0, max: 31 }),
        fc.integer({ min: 0, max: 31 }),
        (tx, ty, subX, subY) => {
          const w = tileToWorld(tx, ty);
          expect(worldToTile(w.x + subX, w.y + subY)).toEqual({ tile_x: tx, tile_y: ty });
        }
      )
    );
  });

  it("heightToZ is strictly monotonic and divisible by 8", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 200 }), fc.integer({ min: 1, max: 50 }), (h, delta) => {
        expect(heightToZ(h) % 8).toBe(0);
        expect(heightToZ(h + delta)).toBeGreaterThan(heightToZ(h));
      })
    );
  });

  it("rotateCoordsXY preserves Euclidean norm and forms a 4-cycle group", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -1000, max: 1000 }),
        fc.integer({ min: -1000, max: 1000 }),
        fc.integer({ min: 0, max: 15 }),
        (x, y, dir) => {
          const r = rotateCoordsXY(x, y, dir);
          expect(r.x * r.x + r.y * r.y).toBe(x * x + y * y);

          // Applying rotation by +1 four times returns to (x, y)
          let cur = { x, y };
          for (let i = 0; i < 4; i++) {
            cur = rotateCoordsXY(cur.x, cur.y, 1);
          }
          expect(cur).toEqual({ x, y });
        }
      )
    );
  });

  it("NdjsonLineParser reconstructs frames identically under arbitrary chunk splits", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            id: fc.integer({ min: 1, max: 10_000 }),
            method: fc.string({ minLength: 1, maxLength: 20 }),
            flag: fc.boolean(),
          }),
          { minLength: 1, maxLength: 12 }
        ),
        fc.array(fc.integer({ min: 1, max: 17 }), { minLength: 1, maxLength: 20 }),
        (payloads, chunkSizes) => {
          const wire = payloads.map((p) => serializeFrame(p)).join("");
          const parser = new NdjsonLineParser();
          const parsed: unknown[] = [];

          let offset = 0;
          let idx = 0;
          while (offset < wire.length) {
            const size = chunkSizes[idx % chunkSizes.length];
            idx++;
            const chunk = wire.slice(offset, offset + size);
            offset += size;
            for (const f of parser.push(chunk)) {
              expect(f.ok).toBe(true);
              if (f.ok) parsed.push(f.value);
            }
          }
          expect(parsed).toEqual(payloads);
        }
      )
    );
  });

  it("expandSymbolicPieces + buildPresetCoasterTokens expand cleanly across all presets", () => {
    const allPresets: CoasterPresetName[] = [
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
    ];
    fc.assert(
      fc.property(
        fc.constantFrom(...allPresets),
        fc.integer({ min: 2, max: 6 }),
        fc.integer({ min: 2, max: 8 }),
        fc.constantFrom("left" as const, "right" as const),
        fc.constantFrom(1 as const, 3 as const, 5 as const),
        (preset, stationLength, liftHeight, turnDirection, turnRadius) => {
          const tokens = buildPresetCoasterTokens({
            preset,
            ride_type: 52, // Wooden Roller Coaster
            station_length: stationLength,
            lift_height: liftHeight,
            turn_direction: turnDirection,
            turn_radius: turnRadius,
          });
          const expanded = expandSymbolicPieces(tokens);
          expect(expanded.length).toBeGreaterThanOrEqual(stationLength + 4);
          expect(expanded[0].track_type).toBe(TrackElemType.BeginStation);
        }
      ),
      { numRuns: 40 }
    );
  });

  it("autoCloseTrackCircuit closes randomized oval/hills coasters back to exact start cursor", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 2, max: 5 }),
        fc.integer({ min: 2, max: 5 }),
        fc.integer({ min: 0, max: 3 }),
        fc.constantFrom("left" as const, "right" as const),
        (stationLen, liftHeight, dir, turnDir) => {
          const turnTok = turnDir === "right" ? "right_turn_3" : "left_turn_3";
          const tokens = [
            `station:${stationLen}`,
            "flat:1",
            `lift:${liftHeight}`,
            "flat:1",
            turnTok,
            "flat:2",
            turnTok,
            `drop:${liftHeight}`,
          ];
          const steps = expandSymbolicPieces(tokens);
          const start = { x: 640, y: 640, z: 112, direction: dir };
          const closed = autoCloseTrackCircuit(start, steps, (t) => MOCK_SEGMENTS[t] ?? null);
          expect(closed.closed).toBe(true);
          expect(closed.sim.endCursor).toEqual(start);
        }
      ),
      { numRuns: 30 }
    );
  });

  it("computeValidBoothSlots never places a booth overlapping a station tile", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 5, max: 80 }),
        fc.integer({ min: 5, max: 80 }),
        fc.integer({ min: 2, max: 6 }),
        fc.integer({ min: 0, max: 3 }),
        (startX, startY, length, dir) => {
          const d = DirectionDelta[dir];
          const tiles: PlacedTrackTile[] = [];
          const occupied = new Set<string>();
          for (let i = 0; i < length; i++) {
            const tx = startX + d.dx * i;
            const ty = startY + d.dy * i;
            occupied.add(`${tx},${ty}`);
            const tt =
              i === 0
                ? TrackElemType.BeginStation
                : i === length - 1
                  ? TrackElemType.EndStation
                  : TrackElemType.MiddleStation;
            tiles.push({ tile_x: tx, tile_y: ty, z: 112, track_type: tt, sequence: 0, direction: dir });
          }
          const slots = computeValidBoothSlots(tiles);
          expect(slots).toHaveLength(length * 2);
          for (const slot of slots) {
            expect(occupied.has(`${slot.tile_x},${slot.tile_y}`)).toBe(false);
          }
        }
      )
    );
  });

  it("decodeSawyerRleTrack roundtrips arbitrary literal byte payloads", () => {
    fc.assert(
      fc.property(fc.uint8Array({ minLength: 1, maxLength: 260 }), (raw) => {
        const encoded = encodeSawyerRleLiteral(raw);
        const decoded = decodeSawyerRleTrack(encoded);
        expect(decoded).toEqual(raw);
      })
    );
  });

  it("slugifyDesignName is idempotent and emits only lowercase ASCII slug characters", () => {
    fc.assert(
      fc.property(fc.string({ minLength: 0, maxLength: 60 }), (name) => {
        const slug = slugifyDesignName(name);
        expect(slug).toMatch(/^[a-z0-9_]*$/);
        expect(slugifyDesignName(slug)).toBe(slug);
      })
    );
  });
});
