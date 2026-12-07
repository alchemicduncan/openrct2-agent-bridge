import { DirectionDelta, TrackElemType } from "./constants.js";

// Matches OpenRCT2 `SequenceFlag::entranceConnection*` bits (0..3) in TrackElementDescriptor.h
const NE = 1 << 0; // dir 0 (-X)
const SE = 1 << 1; // dir 1 (+Y)
const SW = 1 << 2; // dir 2 (+X)
const NW = 1 << 3; // dir 3 (-Y)
const ALL = NE | SE | SW | NW;

/**
 * Exact per-sequence `getEntranceConnectionSides()` bitmasks transcribed directly from
 * `OpenRCT2/src/openrct2/ride/ted/TED.FlatRide.h` and `TED.Station.h`.
 */
export const TRACK_SEQUENCE_ENTRANCE_SIDES: Record<number, Record<number, number>> = {
  // Station pieces (Begin/Middle/End): SE and NW sides
  [TrackElemType.BeginStation]: { 0: SE | NW },
  [TrackElemType.MiddleStation]: { 0: SE | NW },
  [TrackElemType.EndStation]: { 0: SE | NW },
  [TrackElemType.Maze]: { 0: ALL },
  // TowerBase (Observation Tower, Launched Freefall, Roto-Drop): 3x3 base (matches TrackData.cpp kTowerBaseSeq0..8)
  66: {
    0: 0, // center tower shaft tile
    1: NE | NW,
    2: NE,
    3: NE | SE,
    4: NW,
    5: SE,
    6: SW | NW,
    7: SE | SW,
    8: SW,
  },

  // FlatTrack1x4A (Magic Carpet)
  [TrackElemType.FlatTrack1x4A]: {
    0: SE | NW,
    1: 0,
    2: SE | NW,
    3: 0,
  },
  // FlatTrack1x4B (Swinging Inverter Ship)
  [TrackElemType.FlatTrack1x4B]: {
    0: SE,
    1: 0,
    2: SE,
    3: 0,
  },
  // FlatTrack1x4C (Ferris Wheel)
  [TrackElemType.FlatTrack1x4C]: {
    0: SE | NW,
    1: NE | SE | NW,
    2: SE | NW,
    3: SE | SW | NW,
  },
  // FlatTrack1x5 (Swinging Ship)
  [TrackElemType.FlatTrack1x5]: {
    0: SE | NW,
    1: 0,
    2: SE | NW,
    3: SE | NW,
    4: 0,
  },
  // FlatTrack2x2 (Spiral Slide, Motion Simulator)
  [TrackElemType.FlatTrack2x2]: {
    0: NE | NW,
    1: NE | SE,
    2: SW | NW,
    3: SE | SW,
  },
  // FlatTrack2x4
  [TrackElemType.FlatTrack2x4]: {
    0: NE | NW,
    1: NE,
    2: NE,
    3: NE | SE,
    4: SW | NW,
    5: SW,
    6: SW,
    7: SE | SW,
  },
  // FlatTrack3x3 (Merry-Go-Round, Twist, Haunted House, Circus, Top Spin, 3D Cinema, Space Rings, Crooked House)
  [TrackElemType.FlatTrack3x3]: {
    0: 0, // center tile
    1: NE | NW,
    2: NE,
    3: NE | SE,
    4: NW,
    5: SE,
    6: SW | NW,
    7: SE | SW,
    8: SW,
  },
  // FlatTrack4x4 (Dodgems, Enterprise, Flying Saucers)
  [TrackElemType.FlatTrack4x4]: {
    0: NE | NW,
    1: NE,
    2: NE,
    3: NE | SE,
    4: NW,
    5: 0,
    6: 0,
    7: SE,
    8: NW,
    9: 0,
    10: 0,
    11: SE,
    12: SW | NW,
    13: SW,
    14: SW,
    15: SE | SW,
  },
};

export function getEntranceConnectionSides(trackType: number, sequence: number): number {
  const bySeq = TRACK_SEQUENCE_ENTRANCE_SIDES[trackType];
  if (!bySeq) return 0;
  return bySeq[sequence] ?? 0;
}

export interface ValidBoothSlot {
  tile_x: number;
  tile_y: number;
  z: number;
  /** Exact direction required by RideEntranceExitPlaceAction (points FROM booth INTO ride tile). */
  direction: number;
  /** Outward direction FROM ride/booth toward the connecting footpath. */
  out_direction: number;
  /** Adjacent footpath/queue tile directly in front of the booth's doorway. */
  path_tile_x: number;
  path_tile_y: number;
}

export interface PlacedTrackTile {
  tile_x: number;
  tile_y: number;
  z: number;
  track_type: number;
  sequence: number;
  direction: number;
}

/**
 * Pure validator/enumerator matching `OpenRCT2/src/openrct2-ui/ride/Construction.cpp` lines 473-484
 * and `RideConstruction.cpp` line 2627.
 */
export function computeValidBoothSlots(trackTiles: PlacedTrackTile[]): ValidBoothSlot[] {
  const occupied = new Set<string>();
  for (const t of trackTiles) {
    occupied.add(`${t.tile_x},${t.tile_y}`);
  }

  const seen = new Map<string, ValidBoothSlot>();
  for (const t of trackTiles) {
    const baseSides = getEntranceConnectionSides(t.track_type, t.sequence);
    if (baseSides === 0) continue;

    for (let relSide = 0; relSide < 4; relSide++) {
      if ((baseSides & (1 << relSide)) === 0) continue;
      const outDir = (t.direction + relSide) & 3;
      const delta = DirectionDelta[outDir];
      const bx = t.tile_x + delta.dx;
      const by = t.tile_y + delta.dy;
      const key = `${bx},${by}`;
      if (occupied.has(key) || seen.has(key)) continue;

      seen.set(key, {
        tile_x: bx,
        tile_y: by,
        z: t.z,
        direction: (outDir + 2) & 3, // DirectionReverse(outDir): points into ride
        out_direction: outDir,
        path_tile_x: bx + delta.dx,
        path_tile_y: by + delta.dy,
      });
    }
  }

  return Array.from(seen.values());
}
