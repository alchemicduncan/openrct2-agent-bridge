import {
  ALL_TRACK_ELEMS,
  RIDE_MODE_NAME_BY_ID,
  RIDE_MODES,
  RIDE_TYPE_CATALOG,
  type RideModeMeta,
  type RideTypeCatalogMeta,
  TRACK_ELEM_ID_BY_TOKEN,
  TRACK_ELEM_TOKEN_BY_ID,
  TRACK_GROUP_ID_BY_NAME,
  TRACK_GROUP_NAME_BY_ID,
  TRACK_GROUPS,
} from "./openrct2-catalog.generated.js";

export {
  ALL_TRACK_ELEMS,
  RIDE_MODE_NAME_BY_ID,
  RIDE_MODES,
  RIDE_TYPE_CATALOG,
  type RideModeMeta,
  type RideTypeCatalogMeta,
  TRACK_ELEM_ID_BY_TOKEN,
  TRACK_ELEM_TOKEN_BY_ID,
  TRACK_GROUP_ID_BY_NAME,
  TRACK_GROUP_NAME_BY_ID,
  TRACK_GROUPS,
};

/**
 * OpenRCT2 engine constants verified against OpenRCT2 v0.5.8 (Plugin API v127) C++ headers.
 */

export const DEFAULT_BRIDGE_HOST = "127.0.0.1";
export const DEFAULT_BRIDGE_PORT = 9876;

export const TILE_SIZE = 32;
export const HEIGHT_STEP_Z = 8; // 1 height unit = 8 world Z units; 1 land step = 2 height units = 16 world Z units

export function tileToWorld(tileX: number, tileY: number): { x: number; y: number } {
  return { x: Math.trunc(tileX) * TILE_SIZE, y: Math.trunc(tileY) * TILE_SIZE };
}

export function worldToTile(x: number, y: number): { tile_x: number; tile_y: number } {
  return { tile_x: Math.floor(x / TILE_SIZE), tile_y: Math.floor(y / TILE_SIZE) };
}

export function heightToZ(heightUnits: number): number {
  return Math.trunc(heightUnits) * HEIGHT_STEP_Z;
}

export const TrackElemType = {
  Flat: 0,
  EndStation: 1,
  BeginStation: 2,
  MiddleStation: 3,
  Up25: 4,
  Up60: 5,
  FlatToUp25: 6,
  Up25ToUp60: 7,
  Up60ToUp25: 8,
  Up25ToFlat: 9,
  Down25: 10,
  Down60: 11,
  FlatToDown25: 12,
  Down25ToDown60: 13,
  Down60ToDown25: 14,
  Down25ToFlat: 15,
  LeftQuarterTurn5Tiles: 16,
  RightQuarterTurn5Tiles: 17,
  FlatToLeftBank: 18,
  FlatToRightBank: 19,
  LeftBankToFlat: 20,
  RightBankToFlat: 21,
  BankedLeftQuarterTurn5Tiles: 22,
  BankedRightQuarterTurn5Tiles: 23,
  LeftBank: 32,
  RightBank: 33,
  SBendLeft: 38,
  SBendRight: 39,
  LeftVerticalLoop: 40,
  RightVerticalLoop: 41,
  LeftQuarterTurn3Tiles: 42,
  RightQuarterTurn3Tiles: 43,
  LeftBankedQuarterTurn3Tiles: 44,
  RightBankedQuarterTurn3Tiles: 45,
  LeftQuarterTurn1Tile: 50,
  RightQuarterTurn1Tile: 51,
  Brakes: 99,
  Booster: 100,
  Maze: 101,
  OnRidePhoto: 114,
  BlockBrakes: 216,
  FlatTrack1x4A: 257,
  FlatTrack2x2: 258,
  FlatTrack4x4: 259,
  FlatTrack2x4: 260,
  FlatTrack1x5: 261,
  FlatTrack1x1A: 262,
  FlatTrack1x4B: 263,
  FlatTrack1x1B: 264,
  FlatTrack1x4C: 265,
  FlatTrack3x3: 266,
} as const;

export const SYMBOLIC_TRACK_PIECES: Record<string, { track_type: number; chain_lift?: boolean; brake_speed?: number }> =
  {
    flat: { track_type: TrackElemType.Flat },
    station_begin: { track_type: TrackElemType.BeginStation },
    station_mid: { track_type: TrackElemType.MiddleStation },
    station_end: { track_type: TrackElemType.EndStation },
    flat_to_up25: { track_type: TrackElemType.FlatToUp25 },
    up25: { track_type: TrackElemType.Up25 },
    up25_to_flat: { track_type: TrackElemType.Up25ToFlat },
    lift_flat_to_up25: { track_type: TrackElemType.FlatToUp25, chain_lift: true },
    lift_up25: { track_type: TrackElemType.Up25, chain_lift: true },
    lift_up25_to_flat: { track_type: TrackElemType.Up25ToFlat, chain_lift: true },
    up25_to_up60: { track_type: TrackElemType.Up25ToUp60 },
    up60: { track_type: TrackElemType.Up60 },
    up60_to_up25: { track_type: TrackElemType.Up60ToUp25 },
    flat_to_down25: { track_type: TrackElemType.FlatToDown25 },
    down25: { track_type: TrackElemType.Down25 },
    down25_to_flat: { track_type: TrackElemType.Down25ToFlat },
    down25_to_down60: { track_type: TrackElemType.Down25ToDown60 },
    down60: { track_type: TrackElemType.Down60 },
    down60_to_down25: { track_type: TrackElemType.Down60ToDown25 },
    left_turn_1: { track_type: TrackElemType.LeftQuarterTurn1Tile },
    right_turn_1: { track_type: TrackElemType.RightQuarterTurn1Tile },
    left_turn_3: { track_type: TrackElemType.LeftQuarterTurn3Tiles },
    right_turn_3: { track_type: TrackElemType.RightQuarterTurn3Tiles },
    left_turn_5: { track_type: TrackElemType.LeftQuarterTurn5Tiles },
    right_turn_5: { track_type: TrackElemType.RightQuarterTurn5Tiles },
    flat_to_left_bank: { track_type: TrackElemType.FlatToLeftBank },
    flat_to_right_bank: { track_type: TrackElemType.FlatToRightBank },
    left_bank_to_flat: { track_type: TrackElemType.LeftBankToFlat },
    right_bank_to_flat: { track_type: TrackElemType.RightBankToFlat },
    banked_left_turn_3: { track_type: TrackElemType.LeftBankedQuarterTurn3Tiles },
    banked_right_turn_3: { track_type: TrackElemType.RightBankedQuarterTurn3Tiles },
    banked_left_turn_5: { track_type: TrackElemType.BankedLeftQuarterTurn5Tiles },
    banked_right_turn_5: { track_type: TrackElemType.BankedRightQuarterTurn5Tiles },
    s_bend_left: { track_type: TrackElemType.SBendLeft },
    s_bend_right: { track_type: TrackElemType.SBendRight },
    left_loop: { track_type: TrackElemType.LeftVerticalLoop },
    right_loop: { track_type: TrackElemType.RightVerticalLoop },
    brakes: { track_type: TrackElemType.Brakes, brake_speed: 4 },
    block_brakes: { track_type: TrackElemType.BlockBrakes },
    booster: { track_type: TrackElemType.Booster, brake_speed: 10 },
    photo: { track_type: TrackElemType.OnRidePhoto },
  };

export const RideType = {
  SpiralSlide: 21,
  Dodgems: 25,
  SwingingShip: 26,
  SwingingInverterShip: 27,
  FoodStall: 28,
  DrinkStall: 30,
  Shop: 32,
  MerryGoRound: 33,
  InformationKiosk: 35,
  Toilets: 36,
  FerrisWheel: 37,
  MotionSimulator: 38,
  Cinema3D: 39,
  TopSpin: 40,
  SpaceRings: 41,
  CashMachine: 45,
  Twist: 46,
  HauntedHouse: 47,
  FirstAid: 48,
  Circus: 49,
  FlyingSaucers: 70,
  CrookedHouse: 71,
  MagicCarpet: 77,
  Enterprise: 81,
} as const;

export interface FlatRideSpec {
  track_type: number;
  width: number;
  height: number;
  is_stall: boolean;
}

/**
 * Exact `.StartTrackPiece` mapping from OpenRCT2/src/openrct2/ride/rtd/{shops,gentle,thrill}/.
 */
export const FLAT_RIDE_SPECS: Record<number, FlatRideSpec> = {
  // Shops & Facilities (1x1, no entrance/exit booths)
  [RideType.FoodStall]: { track_type: TrackElemType.FlatTrack1x1A, width: 1, height: 1, is_stall: true },
  [RideType.DrinkStall]: { track_type: TrackElemType.FlatTrack1x1A, width: 1, height: 1, is_stall: true },
  [RideType.Shop]: { track_type: TrackElemType.FlatTrack1x1A, width: 1, height: 1, is_stall: true },
  [RideType.Toilets]: { track_type: TrackElemType.FlatTrack1x1A, width: 1, height: 1, is_stall: true },
  [RideType.CashMachine]: { track_type: TrackElemType.FlatTrack1x1A, width: 1, height: 1, is_stall: true },
  [RideType.FirstAid]: { track_type: TrackElemType.FlatTrack1x1A, width: 1, height: 1, is_stall: true },
  [RideType.InformationKiosk]: { track_type: TrackElemType.FlatTrack1x1B, width: 1, height: 1, is_stall: true },

  // Gentle Flat Rides
  [RideType.SpiralSlide]: { track_type: TrackElemType.FlatTrack2x2, width: 2, height: 2, is_stall: false },
  [RideType.MerryGoRound]: { track_type: TrackElemType.FlatTrack3x3, width: 3, height: 3, is_stall: false },
  [RideType.HauntedHouse]: { track_type: TrackElemType.FlatTrack3x3, width: 3, height: 3, is_stall: false },
  [RideType.Circus]: { track_type: TrackElemType.FlatTrack3x3, width: 3, height: 3, is_stall: false },
  [RideType.SpaceRings]: { track_type: TrackElemType.FlatTrack3x3, width: 3, height: 3, is_stall: false },
  [RideType.CrookedHouse]: { track_type: TrackElemType.FlatTrack3x3, width: 3, height: 3, is_stall: false },
  [RideType.FerrisWheel]: { track_type: TrackElemType.FlatTrack1x4C, width: 1, height: 4, is_stall: false },
  [RideType.Dodgems]: { track_type: TrackElemType.FlatTrack4x4, width: 4, height: 4, is_stall: false },
  [RideType.FlyingSaucers]: { track_type: TrackElemType.FlatTrack4x4, width: 4, height: 4, is_stall: false },

  // Thrill Flat Rides
  [RideType.MotionSimulator]: { track_type: TrackElemType.FlatTrack2x2, width: 2, height: 2, is_stall: false },
  [RideType.Twist]: { track_type: TrackElemType.FlatTrack3x3, width: 3, height: 3, is_stall: false },
  [RideType.TopSpin]: { track_type: TrackElemType.FlatTrack3x3, width: 3, height: 3, is_stall: false },
  [RideType.Cinema3D]: { track_type: TrackElemType.FlatTrack3x3, width: 3, height: 3, is_stall: false },
  [RideType.MagicCarpet]: { track_type: TrackElemType.FlatTrack1x4A, width: 1, height: 4, is_stall: false },
  [RideType.SwingingInverterShip]: { track_type: TrackElemType.FlatTrack1x4B, width: 1, height: 4, is_stall: false },
  [RideType.SwingingShip]: { track_type: TrackElemType.FlatTrack1x5, width: 1, height: 5, is_stall: false },
  [RideType.Enterprise]: { track_type: TrackElemType.FlatTrack4x4, width: 4, height: 4, is_stall: false },
};

export const RideStatusCode = {
  closed: 0,
  open: 1,
  testing: 2,
  simulating: 3,
} as const;

export type RideStatusName = keyof typeof RideStatusCode;

export const StaffTypeCode = {
  handyman: 0,
  mechanic: 1,
  security: 2,
  entertainer: 3,
} as const;

export type StaffTypeName = keyof typeof StaffTypeCode;

export const ParkParameterCode = {
  close: 0,
  open: 1,
  samePriceInPark: 2,
} as const;

export const PathConstructFlag = {
  IsQueue: 1 << 0,
  IsLegacyPathObject: 1 << 1,
} as const;

/**
 * Exact `FootpathSurfaceObject.flags` bitmask from OpenRCT2 `src/openrct2/object/FootpathEntry.h`.
 */
export const FootpathSurfaceFlag = {
  ShowOnlyInScenarioEditor: 1 << 2, // 4
  IsQueue: 1 << 3, // 8
  NoSlopeRailings: 1 << 4, // 16
} as const;

export const RideAppearanceTypeCode = {
  track_main: 0,
  track_additional: 1,
  track_supports: 2,
  vehicle_body: 3,
  vehicle_trim: 4,
  vehicle_tertiary: 5,
  vehicle_colour_scheme: 6,
  entrance_style: 7,
  selling_item_colour_random: 8,
} as const;

export type RideAppearanceTypeName = keyof typeof RideAppearanceTypeCode;

/**
 * Curated vibrant OpenRCT2 color palettes [trackMain, trackAdditional, trackSupports, vehicleBody, vehicleTrim].
 */
export const RIDE_COLOUR_PALETTES: ReadonlyArray<{
  name: string;
  track_main: number;
  track_additional: number;
  track_supports: number;
  vehicle_body: number;
  vehicle_trim: number;
}> = [
  { name: "crimson_gold", track_main: 26, track_additional: 19, track_supports: 2, vehicle_body: 26, vehicle_trim: 18 },
  { name: "cobalt_sunburst", track_main: 7, track_additional: 2, track_supports: 2, vehicle_body: 19, vehicle_trim: 7 },
  { name: "emerald_lime", track_main: 12, track_additional: 14, track_supports: 0, vehicle_body: 18, vehicle_trim: 12 },
  { name: "violet_magenta", track_main: 4, track_additional: 29, track_supports: 2, vehicle_body: 2, vehicle_trim: 29 },
  {
    name: "tangerine_obsidian",
    track_main: 21,
    track_additional: 18,
    track_supports: 0,
    vehicle_body: 21,
    vehicle_trim: 2,
  },
  { name: "teal_coral", track_main: 9, track_additional: 2, track_supports: 1, vehicle_body: 27, vehicle_trim: 2 },
  { name: "classic_wood", track_main: 23, track_additional: 2, track_supports: 24, vehicle_body: 26, vehicle_trim: 18 },
  {
    name: "royal_blue_silver",
    track_main: 6,
    track_additional: 8,
    track_supports: 1,
    vehicle_body: 2,
    vehicle_trim: 6,
  },
];

export function rideSupportsTrackGroup(rideType: number, groupName: string): boolean {
  const meta = RIDE_TYPE_CATALOG[rideType];
  if (!meta) return false;
  const gid = TRACK_GROUP_ID_BY_NAME[groupName];
  if (gid === undefined) return false;
  return meta.enabled_track_groups.includes(gid);
}

export function getRideSpecialElements(rideType: number): string[] {
  const meta = RIDE_TYPE_CATALOG[rideType];
  if (!meta) return [];
  const groups = new Set(meta.enabled_track_groups);
  const has = (name: string) => {
    const id = TRACK_GROUP_ID_BY_NAME[name];
    return id !== undefined && groups.has(id);
  };
  const features: string[] = [];
  if (has("slope_steep_down")) features.push("steep_drop_60");
  if (has("slope_steep_up")) features.push("steep_climb_60");
  if (has("slope_vertical")) features.push("vertical_drop_90");
  if (has("vertical_loop")) features.push("vertical_loop");
  if (has("corkscrew")) features.push("corkscrew");
  if (has("corkscrew_large")) features.push("large_corkscrew");
  if (has("half_loop") || has("half_loop_large") || has("half_loop_medium")) features.push("half_loop");
  if (has("barrel_roll")) features.push("barrel_roll");
  if (has("zero_g_roll") || has("zero_g_roll_large")) features.push("zero_g_roll");
  if (has("dive_loop")) features.push("dive_loop");
  if (has("twist") || has("inline_twist_uninverted") || has("inline_twist_inverted")) features.push("inline_twist");
  if (has("heartline_roll")) features.push("heartline_roll");
  if (has("helix_up_banked_half") || has("helix_down_banked_half") || has("helix_up_banked_quarter"))
    features.push("banked_helix");
  if (has("flat_roll_banking")) features.push("banked_turns");
  if (has("slope_curve") || has("slope_curve_banked")) features.push("sloped_turns");
  if (has("s_bend")) features.push("s_bend");
  if (has("onride_photo")) features.push("on_ride_photo");
  if (has("booster")) features.push("booster");
  if (has("brakes")) features.push("brakes");
  if (has("block_brakes")) features.push("block_brakes");
  if (has("lift_hill_curved")) features.push("curved_lift_hill");
  if (has("lift_hill_cable")) features.push("cable_lift_hill");
  if (has("water_splash")) features.push("water_splash");
  if (has("rapids")) features.push("rapids");
  if (has("waterfall")) features.push("waterfall");
  if (has("whirlpool")) features.push("whirlpool");
  if (has("spinning_tunnel")) features.push("spinning_tunnel");
  if (has("curve_very_small")) features.push("tight_turns_1");
  if (has("curve_small")) features.push("turns_3");
  if (has("curve")) features.push("wide_turns_5");
  return features;
}

export const RideSetSettingCode = {
  mode: 0,
  departure: 1,
  minWaitingTime: 2,
  maxWaitingTime: 3,
  operation: 4,
  inspectionInterval: 5,
  music: 6,
  musicType: 7,
  liftHillSpeed: 8,
  numCircuits: 9,
  rideType: 10,
} as const;

export type RideSetSettingName = keyof typeof RideSetSettingCode;

export const ExpenditureTypes = [
  "ride_construction",
  "ride_runningcosts",
  "land_purchase",
  "landscaping",
  "park_entrance_tickets",
  "park_ride_tickets",
  "shop_sales",
  "shop_stock",
  "food_drink_sales",
  "food_drink_stock",
  "wages",
  "marketing",
  "research",
  "interest",
] as const;

export const ResearchCategoryBit = {
  transport: 1 << 0,
  gentle: 1 << 1,
  rollercoaster: 1 << 2,
  thrill: 1 << 3,
  water: 1 << 4,
  shop: 1 << 5,
  scenery: 1 << 6,
} as const;

export type ResearchCategoryName = keyof typeof ResearchCategoryBit;

export const MarketingCampaignCode = {
  free_park_entry: 0,
  free_ride: 1,
  half_price_park_entry: 2,
  free_food_or_drink: 3,
  park_advert: 4,
  ride_advert: 5,
} as const;

export type MarketingCampaignName = keyof typeof MarketingCampaignCode;

export const DirectionDelta: Record<number, { dx: number; dy: number }> = {
  0: { dx: -1, dy: 0 }, // West (-X)
  1: { dx: 0, dy: 1 }, // South (+Y)
  2: { dx: 1, dy: 0 }, // East (+X)
  3: { dx: 0, dy: -1 }, // North (-Y)
};

/**
 * Matches OpenRCT2 `CoordsXY::rotate(direction)` in `src/openrct2/world/Location.hpp`.
 */
export function rotateCoordsXY(x: number, y: number, direction: number): { x: number; y: number } {
  switch (direction & 3) {
    case 0:
      return { x, y };
    case 1:
      return { x: y, y: -x };
    case 2:
      return { x: -x, y: -y };
    default:
      return { x: -y, y: x };
  }
}

export interface TrackCursorWorld {
  x: number;
  y: number;
  z: number;
  direction: number;
}

export interface TrackSegmentGeometry {
  endX: number;
  endY: number;
  beginZ: number;
  endZ: number;
  beginDirection: number;
  endDirection: number;
}

/**
 * Exact next-track-piece cursor calculation matching `TrackDesign.cpp` lines 1720-1733
 * (including diagonal track segments where `endDirection & 4` is set).
 */
export function advanceTrackCursor(cursor: TrackCursorWorld, seg: TrackSegmentGeometry): TrackCursorWorld {
  const rot = rotateCoordsXY(seg.endX, seg.endY, cursor.direction & 3);
  let nextDir = (cursor.direction + seg.endDirection - seg.beginDirection) & 3;
  let nextX = cursor.x + rot.x;
  let nextY = cursor.y + rot.y;
  if ((seg.endDirection & 4) !== 0) {
    nextDir |= 4;
  } else {
    const delta = DirectionDelta[nextDir];
    nextX += delta.dx * TILE_SIZE;
    nextY += delta.dy * TILE_SIZE;
  }
  return {
    x: nextX,
    y: nextY,
    z: cursor.z - seg.beginZ + seg.endZ,
    direction: nextDir,
  };
}
