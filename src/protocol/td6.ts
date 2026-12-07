/**
 * Pure TypeScript parser for RCT2 / OpenRCT2 pre-built track designs (.TD6 / .TD7).
 * Binary layout & RLE decoding verified against OpenRCT2 v0.5.8:
 *   - src/openrct2/sawyer_coding/SawyerChunkReader.cpp (ReadChunkTrack / DecodeChunkRLE)
 *   - src/openrct2/rct2/RCT2.h (TD6Track, TD6EntranceElement)
 *   - src/openrct2/rct2/T6Importer.cpp (TD6Importer::Import)
 *   - src/openrct2/rct12/TD46.cpp (convertFromTD46Flags)
 */

import { TrackElemType } from "./constants.js";

const TD6_HEADER_SIZE = 0xa3;
const MAX_DECODED_BYTES = 2 * 1024 * 1024;
const DEFAULT_BLOCK_BRAKE_SPEED = 4;

export interface Td6TrackPiece {
  track_type: number;
  chain_lift: boolean;
  inverted: boolean;
  colour_scheme: number;
  station_index: number;
  brake_speed: number;
  seat_rotation: number;
}

export interface Td6Entrance {
  tile_x: number;
  tile_y: number;
  z_steps: number; // in 8-unit OpenRCT2 height steps relative to origin Z
  direction: number; // 0..3 relative to track design placement direction
  is_exit: boolean;
}

export interface Td6TrackColourScheme {
  main: number;
  additional: number;
  supports: number;
}

export interface Td6VehicleColour {
  body: number;
  trim: number;
  tertiary: number;
}

export interface ParsedTrackDesign {
  design_id: string;
  name: string;
  file_path?: string;
  version: "td6" | "td7";
  ride_type: number;
  compatible_ride_types: number[];
  is_maze: boolean;
  vehicle_dat_name: string;
  ride_mode: number;
  vehicle_colour_scheme: number;
  entrance_style: number;
  depart_flags: number;
  num_trains: number;
  cars_per_train: number;
  min_waiting_time: number;
  max_waiting_time: number;
  operation_setting: number;
  lift_hill_speed: number;
  num_circuits: number;
  ride_length: number;
  inversions: number;
  drops: number;
  highest_drop_height: number;
  excitement: number; // fixed 2dp (e.g. 650 = 6.50)
  intensity: number;
  nausea: number;
  upkeep_cost: number;
  space_x: number;
  space_y: number;
  has_on_ride_photo: boolean;
  has_block_brakes: boolean;
  track_colours: Td6TrackColourScheme[];
  vehicle_colours: Td6VehicleColour[];
  track_elements: Td6TrackPiece[];
  entrances: Td6Entrance[];
}

export function slugifyDesignName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

/**
 * Decode a Sawyer RLE-compressed .TD6/.TD7 track file (strips trailing 4-byte checksum).
 */
export function decodeSawyerRleTrack(raw: Uint8Array): Uint8Array {
  if (raw.length <= 4) {
    throw new Error("Track design file is too short to contain RLE payload + checksum");
  }
  const srcLen = raw.length - 4;
  const out: number[] = [];

  for (let i = 0; i < srcLen; i++) {
    const code = raw[i];
    if ((code & 0x80) !== 0) {
      i++;
      if (i >= srcLen) {
        throw new Error("Corrupt Sawyer RLE data: truncated repeat run");
      }
      const count = 257 - code;
      if (out.length + count > MAX_DECODED_BYTES) {
        throw new Error("Corrupt Sawyer RLE data: output exceeds limit");
      }
      const val = raw[i];
      for (let n = 0; n < count; n++) {
        out.push(val);
      }
    } else {
      const len = code + 1;
      if (i + 1 + len > srcLen) {
        throw new Error("Corrupt Sawyer RLE data: truncated literal run");
      }
      if (out.length + len > MAX_DECODED_BYTES) {
        throw new Error("Corrupt Sawyer RLE data: output exceeds limit");
      }
      for (let n = 0; n < len; n++) {
        out.push(raw[i + 1 + n]);
      }
      i += len;
    }
  }

  return Uint8Array.from(out);
}

/**
 * RCT2 ride types that map to multiple OpenRCT2 ride types depending on vehicle object.
 * Matches RCT2RideTypeToOpenRCT2RideType in OpenRCT2/src/openrct2/rct2/RCT2.cpp.
 */
export function getCompatibleRideTypesForTd6(rct2RideType: number): number[] {
  switch (rct2RideType) {
    case 4: // Junior RC -> Junior RC (4) or Classic Mini RC (95)
      return [4, 95];
    case 11: // Car Ride -> Car Ride (11) or Monster Trucks (93)
      return [11, 93];
    case 19: // Corkscrew RC -> Corkscrew RC (19) or Hypercoaster (91)
      return [19, 91];
    case 51: // Twister RC -> Twister RC (51) or Hyper-Twister (92)
      return [51, 92];
    case 54: // Steel Wild Mouse -> Steel Wild Mouse (54) or Spinning Wild Mouse (94)
      return [54, 94];
    default:
      return [rct2RideType];
  }
}

function isStationTrackType(trackType: number): boolean {
  return (
    trackType === TrackElemType.BeginStation ||
    trackType === TrackElemType.MiddleStation ||
    trackType === TrackElemType.EndStation
  );
}

function trackTypeHasSpeedSetting(trackType: number): boolean {
  // Brakes (99), Booster (100), BlockBrakes (216), DiagBrakes (337), DiagBlockBrakes (338)
  return (
    trackType === TrackElemType.Brakes ||
    trackType === TrackElemType.Booster ||
    trackType === TrackElemType.BlockBrakes ||
    trackType === 337 ||
    trackType === 338
  );
}

function mapTd6TrackType(rawType: number, rideType: number): number {
  if (rawType === 101) {
    // RCT12::TrackElemType::invertedUp90ToFlatQuarterLoopAlias -> multiDimInvertedUp90ToFlatQuarterLoop
    return 255;
  }
  if ((rideType === 54 || rideType === 94) && rawType === 100) {
    // Wild Mouse rotationControlToggleAlias -> rotationControlToggle
    return 256;
  }
  return rawType;
}

function decodeTrackFlags(
  trackType: number,
  flags: number,
  version: "td6" | "td7"
): Td6TrackPiece {
  const colourScheme = (flags >> 4) & 0x03;
  const inverted = (flags & 0x40) !== 0;
  const chainLift = (flags & 0x80) !== 0;

  let stationIndex = 0;
  let brakeSpeed = 0;
  let seatRotation = 4;

  if (isStationTrackType(trackType)) {
    stationIndex = flags & 0x03;
  } else {
    const low = flags & 0x0f;
    if (
      trackTypeHasSpeedSetting(trackType) &&
      (trackType !== TrackElemType.BlockBrakes || version === "td7")
    ) {
      brakeSpeed = low << 1;
    } else if (trackType === TrackElemType.BlockBrakes) {
      brakeSpeed = DEFAULT_BLOCK_BRAKE_SPEED;
      seatRotation = low;
    } else {
      seatRotation = low;
    }
  }

  return {
    track_type: trackType,
    chain_lift: chainLift,
    inverted,
    colour_scheme: colourScheme,
    station_index: stationIndex,
    brake_speed: brakeSpeed,
    seat_rotation: seatRotation,
  };
}

function readAsciiTrimmed(data: Uint8Array, offset: number, length: number): string {
  let s = "";
  for (let i = 0; i < length && offset + i < data.length; i++) {
    const ch = data[offset + i];
    if (ch === 0) break;
    if (ch >= 32 && ch <= 126) {
      s += String.fromCharCode(ch);
    }
  }
  return s.trim();
}

export function parseTd6(
  rawCompressed: Uint8Array,
  name: string,
  filePath?: string
): ParsedTrackDesign {
  const data = decodeSawyerRleTrack(rawCompressed);
  if (data.length < TD6_HEADER_SIZE + 1) {
    throw new Error(`Decoded TD6 payload too small (${data.length} bytes)`);
  }

  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);

  const rideType = data[0x00];
  const rideMode = data[0x06];
  const versionAndColour = data[0x07];
  const versionCode = versionAndColour >> 2;
  if (versionCode !== 2 && versionCode !== 3) {
    throw new Error(`Unsupported track design version code ${versionCode} (expected TD6=2 or TD7=3)`);
  }
  const version: "td6" | "td7" = versionCode === 3 ? "td7" : "td6";
  const vehicleColourScheme = versionAndColour & 0x03;

  const entranceStyle = data[0x49];
  const departFlags = data[0x4b];
  const numTrains = data[0x4c];
  const carsPerTrain = data[0x4d];
  const minWaitingTime = data[0x4e];
  const maxWaitingTime = data[0x4f];
  const operationSetting = data[0x50];
  const rideLength = view.getUint16(0x53, true);
  const inversions = data[0x58] & 0x1f;
  const drops = data[0x59] & 0x3f;
  const highestDropHeight = data[0x5a];
  const excitement = data[0x5b] * 10;
  const intensity = data[0x5c] * 10;
  const nausea = data[0x5d] * 10;
  const upkeepCost = view.getInt16(0x5e, true);

  const trackColours: Td6TrackColourScheme[] = [];
  for (let i = 0; i < 4; i++) {
    trackColours.push({
      main: data[0x60 + i],
      additional: data[0x64 + i],
      supports: data[0x68 + i],
    });
  }

  const vehicleColours: Td6VehicleColour[] = [];
  for (let i = 0; i < 8; i++) {
    vehicleColours.push({
      body: data[0x08 + i * 2],
      trim: data[0x08 + i * 2 + 1],
      tertiary: data[0x82 + i],
    });
  }

  // RCTObjectEntry at 0x70: 4-byte flags, 8-byte ASCII DAT identifier, 4-byte checksum
  const vehicleDatName = readAsciiTrimmed(data, 0x74, 8);
  const spaceX = data[0x80];
  const spaceY = data[0x81];
  const liftHillSpeed = data[0xa2] & 0x1f;
  const numCircuits = data[0xa2] >> 5;

  const isMaze = rideType === 20;
  const trackElements: Td6TrackPiece[] = [];
  const entrances: Td6Entrance[] = [];
  let hasOnRidePhoto = false;
  let hasBlockBrakes = false;

  let pos = TD6_HEADER_SIZE;

  if (!isMaze) {
    if (version === "td7") {
      while (pos + 2 <= data.length) {
        const rawType = view.getUint16(pos, true);
        if (rawType === 0xffff) {
          pos += 2;
          break;
        }
        if (pos + 3 > data.length) break;
        const flags = data[pos + 2];
        pos += 3;
        const piece = decodeTrackFlags(rawType, flags, version);
        if (piece.track_type === TrackElemType.OnRidePhoto) hasOnRidePhoto = true;
        if (piece.track_type === TrackElemType.BlockBrakes || piece.track_type === 338) {
          hasBlockBrakes = true;
        }
        trackElements.push(piece);
      }
    } else {
      while (pos < data.length) {
        const rawType = data[pos];
        if (rawType === 0xff) {
          pos += 1;
          break;
        }
        if (pos + 2 > data.length) break;
        const flags = data[pos + 1];
        pos += 2;
        const mappedType = mapTd6TrackType(rawType, rideType);
        const piece = decodeTrackFlags(mappedType, flags, version);
        if (piece.track_type === TrackElemType.OnRidePhoto) hasOnRidePhoto = true;
        if (piece.track_type === TrackElemType.BlockBrakes || piece.track_type === 338) {
          hasBlockBrakes = true;
        }
        trackElements.push(piece);
      }
    }

    // Parse TD6EntranceElement entries (6 bytes each, terminated by 0xFF)
    while (pos < data.length) {
      if (data[pos] === 0xff) {
        pos += 1;
        break;
      }
      if (pos + 6 > data.length) break;
      const zRaw = view.getInt8(pos);
      const dirByte = data[pos + 1];
      const xWorld = view.getInt16(pos + 2, true);
      const yWorld = view.getInt16(pos + 4, true);
      pos += 6;

      entrances.push({
        tile_x: Math.trunc(xWorld / 32),
        tile_y: Math.trunc(yWorld / 32),
        z_steps: zRaw === -128 ? -1 : zRaw,
        direction: dirByte & 0x03,
        is_exit: (dirByte & 0x80) !== 0,
      });
    }
  }

  return {
    design_id: slugifyDesignName(name),
    name,
    file_path: filePath,
    version,
    ride_type: rideType,
    compatible_ride_types: getCompatibleRideTypesForTd6(rideType),
    is_maze: isMaze,
    vehicle_dat_name: vehicleDatName,
    ride_mode: rideMode,
    vehicle_colour_scheme: vehicleColourScheme,
    entrance_style: entranceStyle,
    depart_flags: departFlags,
    num_trains: numTrains,
    cars_per_train: carsPerTrain,
    min_waiting_time: minWaitingTime,
    max_waiting_time: maxWaitingTime,
    operation_setting: operationSetting,
    lift_hill_speed: liftHillSpeed,
    num_circuits: numCircuits,
    ride_length: rideLength,
    inversions,
    drops,
    highest_drop_height: highestDropHeight,
    excitement,
    intensity,
    nausea,
    upkeep_cost: upkeepCost,
    space_x: spaceX,
    space_y: spaceY,
    has_on_ride_photo: hasOnRidePhoto,
    has_block_brakes: hasBlockBrakes,
    track_colours: trackColours,
    vehicle_colours: vehicleColours,
    track_elements: trackElements,
    entrances,
  };
}
