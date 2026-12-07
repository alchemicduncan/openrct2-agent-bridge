import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const bridgeRoot = path.resolve(__dirname, "..");
const repoRoot = path.resolve(bridgeRoot, "..");
const rideDir = path.join(repoRoot, "OpenRCT2/src/openrct2/ride");

function camelToSnake(name) {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
    .replace(/([0-9]+)([a-zA-Z])/g, (m, digits, ch) => {
      // Keep 25, 60, 90, 1x1A, 3x3, 4x4, 3D readable
      if (ch === "x" || ch === "X" || ch === "D" || ch === "d") return `${digits}${ch}`;
      return `${digits}_${ch}`;
    })
    .toLowerCase();
}

// 1. Parse TrackElemType.h
function parseTrackElemTypes() {
  const src = fs.readFileSync(path.join(rideDir, "ted/TrackElemType.h"), "utf8");
  const enumMatch = src.match(/enum class TrackElemType\s*:\s*uint16_t\s*\{([\s\S]*?)\};/);
  if (!enumMatch) throw new Error("Failed to parse TrackElemType enum");

  const byId = [];
  const byName = {};
  let nextVal = 0;

  for (const rawLine of enumMatch[1].split("\n")) {
    const line = rawLine.replace(/\/\/.*$/, "").trim();
    if (!line) continue;
    const m = line.match(/^([A-Za-z0-9_]+)(?:\s*=\s*(\d+))?,?$/);
    if (!m) continue;
    const cppName = m[1];
    if (cppName === "count" || cppName === "none" || cppName === "highestAlias") continue;
    const val = m[2] !== undefined ? Number.parseInt(m[2], 10) : nextVal;
    nextVal = val + 1;
    const snake = camelToSnake(cppName);
    byId[val] = { id: val, cpp_name: cppName, token: snake };
    byName[cppName] = val;
  }

  return { byId, byName };
}

// 2. Parse TrackGroup.h
function parseTrackGroups() {
  const src = fs.readFileSync(path.join(rideDir, "ted/TrackGroup.h"), "utf8");
  const enumMatch = src.match(/enum class TrackGroup\s*:\s*uint8_t\s*\{([\s\S]*?)\};/);
  if (!enumMatch) throw new Error("Failed to parse TrackGroup enum");

  const byId = [];
  const byName = {};
  let nextVal = 0;

  for (const rawLine of enumMatch[1].split("\n")) {
    const line = rawLine.replace(/\/\/.*$/, "").trim();
    if (!line) continue;
    const m = line.match(/^([A-Za-z0-9_]+)(?:\s*=\s*(\d+))?,?$/);
    if (!m) continue;
    const cppName = m[1];
    if (cppName === "count") continue;
    const val = m[2] !== undefined ? Number.parseInt(m[2], 10) : nextVal;
    nextVal = val + 1;
    const snake = camelToSnake(cppName);
    byId[val] = { id: val, cpp_name: cppName, name: snake };
    byName[cppName] = val;
  }

  return { byId, byName };
}

// 2b. Parse RideMode enum from Ride.h
function parseRideModes() {
  const src = fs.readFileSync(path.join(rideDir, "Ride.h"), "utf8");
  const enumMatch = src.match(/enum class RideMode\s*:\s*uint8_t\s*\{([\s\S]*?)\};/);
  if (!enumMatch) throw new Error("Failed to parse RideMode enum");

  const byId = [];
  const byName = {};
  let nextVal = 0;

  for (const rawLine of enumMatch[1].split("\n")) {
    const line = rawLine.replace(/\/\/.*$/, "").trim();
    if (!line) continue;
    const m = line.match(/^([A-Za-z0-9_]+)(?:\s*=\s*(\d+))?,?$/);
    if (!m) continue;
    const cppName = m[1];
    if (cppName === "count" || cppName === "nullMode") continue;
    const val = m[2] !== undefined ? Number.parseInt(m[2], 10) : nextVal;
    nextVal = val + 1;
    const snake = camelToSnake(cppName);
    byId[val] = { id: val, cpp_name: cppName, name: snake };
    byName[cppName] = val;
  }

  return { byId, byName };
}

// 3. Parse all RTD headers under ride/rtd/**
function walkFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full));
    } else if (entry.name.endsWith(".h")) {
      results.push(full);
    }
  }
  return results;
}

function parseAllRtdStructs(trackElemByName, trackGroupByName, rideModeByName) {
  const rtdFiles = [
    ...walkFiles(path.join(rideDir, "rtd")),
    path.join(rideDir, "RideData.cpp"),
  ];
  const rtds = {};

  for (const file of rtdFiles) {
    const src = fs.readFileSync(file, "utf8");
    const structRe = /constexpr\s+RideTypeDescriptor\s+(k[A-Za-z0-9_]+RTD)\s*=\s*\{([\s\S]*?)\n\};/g;
    let m;
    while ((m = structRe.exec(src)) !== null) {
      const sym = m[1];
      const body = m[2];

      const catMatch = body.match(/\.Category\s*=\s*RideCategory::([A-Za-z0-9_]+)/);
      const startMatch = body.match(/\.StartTrackPiece\s*=\s*TrackElemType::([A-Za-z0-9_]+)/);
      const nameMatch = body.match(/\.Name\s*=\s*"([^"]+)"/);
      const heightsMatch = body.match(/\.Heights\s*=\s*\{\s*(\d+)/);
      const reqDropMatch = body.match(/RatingsModifierType::requirementDropHeight\s*,\s*(\d+)/);
      const reqNumDropsMatch = body.match(/RatingsModifierType::requirementNumDrops\s*,\s*(\d+)/);
      const defaultModeMatch = body.match(/\.DefaultMode\s*=\s*RideMode::([A-Za-z0-9_]+)/);
      const opMatch = body.match(/\.OperatingSettings\s*=\s*\{\s*(\d+)\s*,\s*(\d+)/);
      const liftMatch = body.match(/\.LiftData\s*=\s*\{[^,]+,\s*(\d+)\s*,\s*(\d+)/);
      const allowMusic = /RtdFlag::allowMusic/.test(body);

      const rideModes = [];
      const rmBlock = body.match(/\.rideModes\s*=\s*\{([\s\S]*?)\}/);
      if (rmBlock) {
        const rmRe = /RideMode::([A-Za-z0-9_]+)/g;
        let rm;
        while ((rm = rmRe.exec(rmBlock[1])) !== null) {
          const mid = rideModeByName[rm[1]];
          if (mid !== undefined && !rideModes.includes(mid)) rideModes.push(mid);
        }
      }

      const extractGroups = (field) => {
        const re = new RegExp(`\\.${field}\\s*=\\s*\\{([\\s\\S]*?)\\}`, "g");
        const set = new Set();
        let gm;
        while ((gm = re.exec(body)) !== null) {
          const itemRe = /TrackGroup::([A-Za-z0-9_]+)/g;
          let im;
          while ((im = itemRe.exec(gm[1])) !== null) {
            const gid = trackGroupByName[im[1]];
            if (gid !== undefined) set.add(gid);
          }
        }
        return Array.from(set).sort((a, b) => a - b);
      };

      const categoryMap = {
        transport: "transport",
        gentle: "gentle",
        rollerCoaster: "rollercoaster",
        thrill: "thrill",
        water: "water",
        shop: "shop",
      };

      rtds[sym] = {
        symbol: sym,
        name: nameMatch ? nameMatch[1] : camelToSnake(sym.replace(/^k/, "").replace(/RTD$/, "")),
        category: catMatch ? (categoryMap[catMatch[1]] ?? catMatch[1]) : "other",
        start_track_piece: startMatch && trackElemByName[startMatch[1]] !== undefined
          ? trackElemByName[startMatch[1]]
          : 0,
        enabled_track_groups: extractGroups("enabledTrackGroups"),
        extra_track_groups: extractGroups("extraTrackGroups"),
        max_height: heightsMatch ? Number.parseInt(heightsMatch[1], 10) : 20,
        min_drop_height: reqDropMatch ? Number.parseInt(reqDropMatch[1], 10) : null,
        min_num_drops: reqNumDropsMatch ? Number.parseInt(reqNumDropsMatch[1], 10) : null,
        ride_modes: rideModes,
        default_mode: defaultModeMatch && rideModeByName[defaultModeMatch[1]] !== undefined
          ? rideModeByName[defaultModeMatch[1]]
          : 0,
        operating_min: opMatch ? Number.parseInt(opMatch[1], 10) : 0,
        operating_max: opMatch ? Number.parseInt(opMatch[2], 10) : 0,
        min_lift_speed: liftMatch ? Number.parseInt(liftMatch[1], 10) : 0,
        max_lift_speed: liftMatch ? Number.parseInt(liftMatch[2], 10) : 0,
        allow_music: allowMusic,
      };
    }
  }

  return rtds;
}

// 4. Parse RideData.cpp kRideTypeDescriptors table
function parseRideTypeTable(rtds) {
  const src = fs.readFileSync(path.join(rideDir, "RideData.cpp"), "utf8");
  const tableMatch = src.match(/kRideTypeDescriptors\[RIDE_TYPE_COUNT\]\s*=\s*\{([\s\S]*?)\};/);
  if (!tableMatch) throw new Error("Failed to parse kRideTypeDescriptors");

  const entries = {};
  let idx = 0;
  for (const rawLine of tableMatch[1].split("\n")) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    const symMatch = trimmed.match(/\b(k[A-Za-z0-9_]+RTD)\b/);
    if (!symMatch) continue;
    const sym = symMatch[1];
    const commentMatch = trimmed.match(/RIDE_TYPE_([A-Z0-9_]+)/);
    const enumName = commentMatch ? commentMatch[1].toLowerCase() : `ride_type_${idx}`;
    const rtd = rtds[sym];
    if (rtd && sym !== "kDummyRTD") {
      entries[idx] = {
        id: idx,
        enum_name: enumName,
        rtd_name: rtd.name,
        category: rtd.category,
        start_track_piece: rtd.start_track_piece,
        enabled_track_groups: rtd.enabled_track_groups,
        extra_track_groups: rtd.extra_track_groups,
        max_height: rtd.max_height,
        min_drop_height: rtd.min_drop_height,
        min_num_drops: rtd.min_num_drops,
        ride_modes: rtd.ride_modes,
        default_mode: rtd.default_mode,
        operating_min: rtd.operating_min,
        operating_max: rtd.operating_max,
        min_lift_speed: rtd.min_lift_speed,
        max_lift_speed: rtd.max_lift_speed,
        allow_music: rtd.allow_music,
      };
    }
    idx++;
  }
  return entries;
}

const trackElems = parseTrackElemTypes();
const trackGroups = parseTrackGroups();
const rideModes = parseRideModes();
const rtds = parseAllRtdStructs(trackElems.byName, trackGroups.byName, rideModes.byName);
const rideTypes = parseRideTypeTable(rtds);

const outPath = path.join(bridgeRoot, "src/protocol/openrct2-catalog.generated.ts");

const output = `// AUTO-GENERATED by scripts/generate-openrct2-catalog.mjs from OpenRCT2 C++ headers.
// Do not edit manually; re-run \`node rct-agent-bridge/scripts/generate-openrct2-catalog.mjs\` to regenerate.

export interface TrackGroupMeta {
  id: number;
  cpp_name: string;
  name: string;
}

export interface TrackElemMeta {
  id: number;
  cpp_name: string;
  token: string;
}

export interface RideModeMeta {
  id: number;
  cpp_name: string;
  name: string;
}

export interface RideTypeCatalogMeta {
  id: number;
  enum_name: string;
  rtd_name: string;
  category: string;
  start_track_piece: number;
  enabled_track_groups: number[];
  extra_track_groups: number[];
  max_height: number;
  min_drop_height: number | null;
  min_num_drops: number | null;
  ride_modes: number[];
  default_mode: number;
  operating_min: number;
  operating_max: number;
  min_lift_speed: number;
  max_lift_speed: number;
  allow_music: boolean;
}

export const RIDE_MODES: readonly RideModeMeta[] = ${JSON.stringify(rideModes.byId.filter(Boolean), null, 2)};

export const RIDE_MODE_NAME_BY_ID: Readonly<Record<number, string>> = {
${rideModes.byId.filter(Boolean).map((rm) => `  ${rm.id}: ${JSON.stringify(rm.name)},`).join("\n")}
};

export const TRACK_GROUPS: readonly TrackGroupMeta[] = ${JSON.stringify(trackGroups.byId.filter(Boolean), null, 2)};

export const TRACK_GROUP_ID_BY_NAME: Readonly<Record<string, number>> = {
${trackGroups.byId.filter(Boolean).map((g) => `  ${JSON.stringify(g.name)}: ${g.id},`).join("\n")}
};

export const TRACK_GROUP_NAME_BY_ID: Readonly<Record<number, string>> = {
${trackGroups.byId.filter(Boolean).map((g) => `  ${g.id}: ${JSON.stringify(g.name)},`).join("\n")}
};

export const ALL_TRACK_ELEMS: readonly TrackElemMeta[] = ${JSON.stringify(trackElems.byId.filter(Boolean), null, 2)};

export const TRACK_ELEM_ID_BY_TOKEN: Readonly<Record<string, number>> = {
${trackElems.byId.filter(Boolean).map((e) => `  ${JSON.stringify(e.token)}: ${e.id},`).join("\n")}
};

export const TRACK_ELEM_TOKEN_BY_ID: Readonly<Record<number, string>> = {
${trackElems.byId.filter(Boolean).map((e) => `  ${e.id}: ${JSON.stringify(e.token)},`).join("\n")}
};

export const RIDE_TYPE_CATALOG: Readonly<Record<number, RideTypeCatalogMeta>> = ${JSON.stringify(rideTypes, null, 2)};
`;

fs.writeFileSync(outPath, output, "utf8");
console.log(
  `Generated ${outPath}: ${trackElems.byId.filter(Boolean).length} TrackElemTypes, ` +
    `${trackGroups.byId.filter(Boolean).length} TrackGroups, ` +
    `${Object.keys(rideTypes).length} RideTypes.`
);
