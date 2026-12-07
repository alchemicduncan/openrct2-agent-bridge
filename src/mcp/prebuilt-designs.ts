/**
 * Host-side repository of local RCT2 / OpenRCT2 pre-built track designs (.TD6 / .TD7).
 * Auto-discovers Tracks directories from OpenRCT2's config.ini (game_path, rct1_path)
 * and the user's OpenRCT2/track directory without modifying OpenRCT2 C++ code.
 */

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { RideCatalogEntry } from "../protocol/methods.js";
import { parseTd6, slugifyDesignName, type ParsedTrackDesign } from "../protocol/td6.js";

function defaultOpenRct2UserDataDir(): string {
  if (process.env.OPENRCT2_USER_DATA_PATH) {
    return process.env.OPENRCT2_USER_DATA_PATH;
  }
  const home = os.homedir();
  if (process.platform === "darwin") {
    return path.join(home, "Library", "Application Support", "OpenRCT2");
  }
  if (process.platform === "win32") {
    return path.join(home, "Documents", "OpenRCT2");
  }
  return path.join(home, ".config", "OpenRCT2");
}

function readConfigIniPaths(configPath: string): string[] {
  const dirs: string[] = [];
  if (!fs.existsSync(configPath)) return dirs;
  try {
    const content = fs.readFileSync(configPath, "utf8");
    for (const line of content.split(/\r?\n/)) {
      const m = line.match(/^\s*(game_path|rct1_path)\s*=\s*"?([^"]+)"?\s*$/);
      if (m && m[2]) {
        const base = m[2].trim();
        for (const sub of ["Tracks", "tracks"]) {
          const candidate = path.join(base, sub);
          if (fs.existsSync(candidate)) {
            dirs.push(candidate);
            break;
          }
        }
      }
    }
  } catch {
    // Ignore unreadable config.ini (e.g. restricted sandbox)
  }
  return dirs;
}

export function discoverTrackDesignDirectories(): string[] {
  const dirs: string[] = [];
  const seen = new Set<string>();
  const add = (dir: string) => {
    const resolved = path.resolve(dir);
    if (!seen.has(resolved) && fs.existsSync(resolved)) {
      seen.add(resolved);
      dirs.push(resolved);
    }
  };

  if (process.env.OPENRCT2_TRACKS_DIR) {
    for (const part of process.env.OPENRCT2_TRACKS_DIR.split(path.delimiter)) {
      if (part.trim()) add(part.trim());
    }
  }

  const userData = defaultOpenRct2UserDataDir();
  add(path.join(userData, "track"));
  for (const cfgDir of readConfigIniPaths(path.join(userData, "config.ini"))) {
    add(cfgDir);
  }

  return dirs;
}

function walkTrackFiles(dir: string, out: string[]): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkTrackFiles(full, out);
    } else if (/\.td[67]$/i.test(entry.name)) {
      out.push(full);
    }
  }
}

export interface MatchedPrebuiltDesign {
  design: ParsedTrackDesign;
  matched_ride: RideCatalogEntry | null;
}

export class PrebuiltTrackRepository {
  private designsById = new Map<string, ParsedTrackDesign>();
  private orderedDesigns: ParsedTrackDesign[] = [];
  private loaded = false;

  constructor(private readonly explicitDirs?: string[]) {}

  reload(): void {
    this.designsById.clear();
    this.orderedDesigns = [];
    const dirs = this.explicitDirs ?? discoverTrackDesignDirectories();
    const files: string[] = [];
    for (const d of dirs) {
      walkTrackFiles(d, files);
    }
    files.sort((a, b) => a.localeCompare(b));

    for (const filePath of files) {
      try {
        const raw = fs.readFileSync(filePath);
        const baseName = path.basename(filePath).replace(/\.td[67]$/i, "");
        const parsed = parseTd6(new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength), baseName, filePath);
        if (parsed.is_maze || parsed.track_elements.length === 0) continue;

        let id = slugifyDesignName(baseName) || "track";
        if (this.designsById.has(id)) {
          let suffix = 2;
          while (this.designsById.has(`${id}_${suffix}`)) suffix++;
          id = `${id}_${suffix}`;
        }
        parsed.design_id = id;
        this.designsById.set(id, parsed);
        this.orderedDesigns.push(parsed);
      } catch {
        // Skip corrupt or non-TD6 track files
      }
    }
    this.loaded = true;
  }

  ensureLoaded(): void {
    if (!this.loaded) this.reload();
  }

  getAll(): ParsedTrackDesign[] {
    this.ensureLoaded();
    return this.orderedDesigns;
  }

  getById(designId: string): ParsedTrackDesign | undefined {
    this.ensureLoaded();
    const direct = this.designsById.get(designId);
    if (direct) return direct;
    const slug = slugifyDesignName(designId);
    const bySlug = this.designsById.get(slug);
    if (bySlug) return bySlug;
    // Case-insensitive exact name fallback
    const lower = designId.toLowerCase();
    return this.orderedDesigns.find((d) => d.name.toLowerCase() === lower);
  }

  matchRideCatalogEntry(
    design: ParsedTrackDesign,
    availableRides: RideCatalogEntry[]
  ): RideCatalogEntry | null {
    const compat = new Set(design.compatible_ride_types);
    const candidates = availableRides.filter(
      (r) => compat.has(r.primary_ride_type) || r.ride_types.some((rt) => compat.has(rt))
    );
    if (candidates.length === 0) return null;

    // Prefer exact legacy DAT vehicle identifier match (e.g. "WCARS", "BMSD")
    const wantDat = design.vehicle_dat_name.toUpperCase();
    if (wantDat.length > 0) {
      const exactDat = candidates.find(
        (r) => (r.legacy_identifier ?? "").trim().toUpperCase() === wantDat
      );
      if (exactDat) return exactDat;
    }

    // Prefer exact primary_ride_type match over converted fallback
    const exactType = candidates.find((r) => r.primary_ride_type === design.ride_type);
    return exactType ?? candidates[0];
  }

  listForPark(
    availableRides: RideCatalogEntry[],
    filters: {
      ride_type?: number;
      category?: string;
      max_width?: number;
      max_height?: number;
      min_excitement?: number;
      max_intensity?: number;
      search?: string;
      all_designs?: boolean;
      limit?: number;
    }
  ): MatchedPrebuiltDesign[] {
    this.ensureLoaded();
    const limit = Math.max(1, Math.min(100, filters.limit ?? 25));
    const search = filters.search?.toLowerCase().trim() ?? "";
    const cat = filters.category?.toLowerCase().trim() ?? "";

    const matched: MatchedPrebuiltDesign[] = [];
    for (const design of this.orderedDesigns) {
      const ride = this.matchRideCatalogEntry(design, availableRides);
      if (!filters.all_designs && !ride) continue;

      const effectiveRideType = ride ? ride.primary_ride_type : design.ride_type;
      if (
        filters.ride_type !== undefined &&
        effectiveRideType !== filters.ride_type &&
        design.ride_type !== filters.ride_type &&
        !(ride?.ride_types.includes(filters.ride_type))
      ) {
        continue;
      }
      if (cat && ride && ride.category.toLowerCase() !== cat) continue;
      if (filters.max_width !== undefined && design.space_x > filters.max_width) continue;
      if (filters.max_height !== undefined && design.space_y > filters.max_height) continue;
      if (filters.min_excitement !== undefined && design.excitement < filters.min_excitement) continue;
      if (filters.max_intensity !== undefined && design.intensity > filters.max_intensity) continue;
      if (
        search &&
        !design.name.toLowerCase().includes(search) &&
        !design.design_id.includes(search) &&
        !(ride?.name.toLowerCase().includes(search))
      ) {
        continue;
      }

      matched.push({ design, matched_ride: ride });
    }

    // Sort by excitement descending, then compact footprint ascending
    matched.sort((a, b) => {
      if (b.design.excitement !== a.design.excitement) {
        return b.design.excitement - a.design.excitement;
      }
      return a.design.space_x * a.design.space_y - b.design.space_x * b.design.space_y;
    });

    return matched.slice(0, limit);
  }
}
