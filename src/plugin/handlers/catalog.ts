import { getRideTrackCapabilities } from "../../protocol/coasters.js";
import {
  FLAT_RIDE_SPECS,
  FootpathSurfaceFlag,
  getRideSpecialElements,
  RIDE_MODE_NAME_BY_ID,
  RIDE_TYPE_CATALOG,
  TRACK_ELEM_TOKEN_BY_ID,
  TRACK_GROUP_NAME_BY_ID,
} from "../../protocol/constants.js";
import { JsonRpcErrorCode } from "../../protocol/jsonrpc.js";
import type {
  MusicCatalogEntry,
  PathCatalogResult,
  RideCatalogEntry,
  RideTrackPartsResult,
  SceneryCatalogEntry,
  SceneryGroupSummary,
  TrackSegmentInfo,
} from "../../protocol/methods.js";
import { BridgeRpcError, type BridgeState } from "../config.js";
import { clamp, requireNumber } from "../helpers.js";
import { findDominantParkPathStyle, isEditorOnlySurfaceObject, isQueueSurfaceObject } from "../path-connect.js";

export function classifyAdditionKind(
  name: string,
  identifier: string
): "bench" | "bin" | "lamp" | "queue_tv" | "other" {
  const s = `${name} ${identifier}`.toLowerCase();
  if (s.includes("tv") || s.includes("queue") || s.includes("qtv")) return "queue_tv";
  if (s.includes("bench") || s.includes("seat")) return "bench";
  if (s.includes("bin") || s.includes("litter") || s.includes("trash")) return "bin";
  if (s.includes("lamp") || s.includes("light") || s.includes("lantern")) return "lamp";
  return "other";
}

export function classifySceneryCategory(
  objectType: "small_scenery" | "large_scenery" | "wall" | "banner",
  name: string,
  identifier: string,
  groups: string[]
): SceneryCatalogEntry["category"] {
  if (objectType === "wall") return "wall_fence";
  if (objectType === "banner") return "sign_banner";
  const s = `${name} ${identifier}`.toLowerCase();
  const g = groups.join(" ").toLowerCase();
  if (
    s.includes("flower") ||
    s.includes("tulip") ||
    s.includes("rose") ||
    s.includes("daffodil") ||
    s.includes("floral") ||
    s.includes("bed")
  ) {
    return "flower";
  }
  if (
    s.includes("tree") ||
    s.includes("pine") ||
    s.includes("oak") ||
    s.includes("palm") ||
    s.includes("birch") ||
    s.includes("fir") ||
    s.includes("cedar") ||
    s.includes("cypress") ||
    s.includes("willow") ||
    s.includes("poplar") ||
    s.includes("maple") ||
    s.includes("redwood") ||
    s.includes("cactus") ||
    g.includes("tree")
  ) {
    return "tree";
  }
  if (
    s.includes("bush") ||
    s.includes("shrub") ||
    s.includes("hedge") ||
    s.includes("fern") ||
    s.includes("topiary") ||
    s.includes("plant")
  ) {
    return "shrub";
  }
  if (
    s.includes("fountain") ||
    s.includes("statue") ||
    s.includes("sculpture") ||
    s.includes("obelisk") ||
    s.includes("monument") ||
    s.includes("totem") ||
    s.includes("urn")
  ) {
    return "fountain_statue";
  }
  if (s.includes("sign") || s.includes("banner")) return "sign_banner";
  return "prop_structure";
}

function buildSceneryGroupIndex(): Map<string, string[]> {
  const byItemId = new Map<string, string[]>();
  try {
    for (const grp of objectManager.getAllObjects("scenery_group")) {
      for (const itemId of grp.items) {
        const list = byItemId.get(itemId);
        if (list) list.push(grp.name);
        else byItemId.set(itemId, [grp.name]);
      }
    }
  } catch {
    // ignore if scenery groups unavailable
  }
  return byItemId;
}

export function createCatalogHandlers(state: BridgeState) {
  return {
    list_available_rides(params: Record<string, unknown>): { rides: RideCatalogEntry[] } {
      state.requireReadable();
      const inventedOnly = params.invented_only !== false;
      const stallsOnly = params.stalls_only === true;
      const flatRidesOnly = params.flat_rides_only === true;
      const coastersOnly = params.coasters_only === true;
      const categoryFilter = typeof params.category === "string" ? params.category.toLowerCase() : null;

      const allRideObjects = objectManager.getAllObjects("ride");
      const results: RideCatalogEntry[] = [];

      for (const obj of allRideObjects) {
        const invented = park.research.isObjectResearched("ride", obj.index);
        if (inventedOnly && !invented) continue;

        const validRideTypes = obj.rideType.filter((rt) => rt !== 255 && rt >= 0);
        const primaryType = validRideTypes.length > 0 ? validRideTypes[0] : -1;
        const spec = primaryType >= 0 ? FLAT_RIDE_SPECS[primaryType] : undefined;
        const meta = primaryType >= 0 ? RIDE_TYPE_CATALOG[primaryType] : undefined;
        const isStall = spec ? spec.is_stall : meta?.category === "shop";
        const isFlat = spec !== undefined && !spec.is_stall;
        const category = meta?.category ?? (isStall ? "shop" : isFlat ? "gentle" : "rollercoaster");

        if (stallsOnly && !isStall) continue;
        if (flatRidesOnly && !isFlat) continue;
        if (coastersOnly && category !== "rollercoaster") continue;
        if (categoryFilter && category !== categoryFilter) continue;

        results.push({
          object_index: obj.index,
          identifier: obj.identifier,
          legacy_identifier: obj.legacyIdentifier ?? "",
          name: obj.name,
          description: obj.description,
          ride_types: validRideTypes,
          primary_ride_type: primaryType,
          ride_type_name: meta?.enum_name ?? `ride_type_${primaryType}`,
          category,
          invented,
          is_stall: isStall,
          flat_track_type: spec ? spec.track_type : null,
          footprint: spec ? { width: spec.width, height: spec.height } : null,
          special_elements: primaryType >= 0 ? getRideSpecialElements(primaryType) : [],
          max_height: meta?.max_height ?? null,
          min_drop_height: meta?.min_drop_height ?? null,
          min_num_drops: meta?.min_num_drops ?? null,
          supported_modes: meta
            ? meta.ride_modes.map((id) => ({ id, name: RIDE_MODE_NAME_BY_ID[id] ?? `mode_${id}` }))
            : [],
          operating_range: meta && meta.operating_max > 0 ? { min: meta.operating_min, max: meta.operating_max } : null,
          allow_music: meta?.allow_music ?? false,
        });
      }

      return { rides: results };
    },

    get_ride_track_parts(params: Record<string, unknown>): RideTrackPartsResult {
      state.requireReadable();
      const rideType = Math.trunc(requireNumber(params, "ride_type"));
      const includeExtra = params.include_extra === true;
      const specialOnly = params.special_only === true;

      const meta = RIDE_TYPE_CATALOG[rideType];
      if (!meta) {
        throw new BridgeRpcError(JsonRpcErrorCode.InvalidParams, `Unknown ride_type: ${rideType}`);
      }

      const allowedGroups = new Set<number>(meta.enabled_track_groups);
      if (includeExtra) {
        for (const g of meta.extra_track_groups) allowedGroups.add(g);
      }

      const caps = getRideTrackCapabilities(rideType);
      const recommendedMacros: string[] = ["station:5", "lift:6", "climb:2", "drop:2", "flat:2"];
      if (caps.hasSteepDown) recommendedMacros.push("steep_drop:0", "steep_drop:1");
      if (caps.hasSteepUp) recommendedMacros.push("steep_climb:0", "steep_lift:1");
      if (caps.hasVertical) recommendedMacros.push("vertical_drop:1");
      if (caps.hasLoop) recommendedMacros.push("loop_left", "loop_right");
      if (caps.hasCorkscrew) {
        recommendedMacros.push("corkscrew_left", "corkscrew_right", "corkscrew_turn_left", "corkscrew_turn_right");
      }
      if (caps.hasLargeCorkscrew) recommendedMacros.push("large_corkscrew_left", "large_corkscrew_right");
      if (caps.hasHelixDown) {
        recommendedMacros.push(
          "helix_left_down:1",
          "helix_right_down:1",
          "helix_left_down_large:1",
          "helix_right_down_large:1"
        );
      }
      if (caps.hasHelixUp) {
        recommendedMacros.push("helix_left_up:1", "helix_right_up:1");
      }
      if (caps.hasBank && caps.hasCurve3) recommendedMacros.push("banked_turn_left_3", "banked_turn_right_3");
      if (caps.hasBank && caps.hasCurve5) recommendedMacros.push("banked_turn_left_5", "banked_turn_right_5");
      if (caps.hasCurve1) recommendedMacros.push("left_turn_1", "right_turn_1");
      if (caps.hasCurve3) recommendedMacros.push("left_turn_3", "right_turn_3");
      if (caps.hasCurve5) recommendedMacros.push("left_turn_5", "right_turn_5");
      if (caps.hasSBend) recommendedMacros.push("s_bend_left", "s_bend_right");
      if (caps.hasPhoto) recommendedMacros.push("photo");
      if (caps.hasBrakes) recommendedMacros.push("brakes");
      if (caps.hasBlockBrakes) recommendedMacros.push("block_brakes");
      if (caps.hasBooster) recommendedMacros.push("booster");

      const parts = context
        .getAllTrackSegments()
        .filter((s) => allowedGroups.has(s.trackGroup))
        .filter((s) => {
          if (!specialOnly) return true;
          return (
            s.isInversion ||
            s.isHelix ||
            s.isBankedTurn ||
            s.isSlopedTurn ||
            s.type === 38 ||
            s.type === 39 ||
            s.type === 99 ||
            s.type === 100 ||
            s.type === 114 ||
            s.type === 117 ||
            s.type === 216
          );
        })
        .map((s) => ({
          type: s.type,
          token: TRACK_ELEM_TOKEN_BY_ID[s.type] ?? `raw_${s.type}`,
          description: s.description,
          track_group: TRACK_GROUP_NAME_BY_ID[s.trackGroup] ?? `group_${s.trackGroup}`,
          begin_direction: s.beginDirection,
          end_direction: s.endDirection,
          begin_slope: s.beginSlope,
          end_slope: s.endSlope,
          begin_bank: s.beginBank,
          end_bank: s.endBank,
          begin_z: s.beginZ,
          end_z: s.endZ,
          length: s.length,
          allows_chain_lift: s.allowsChainLift,
          is_banked: s.isBanked,
          is_inversion: s.isInversion,
          is_helix: s.isHelix,
          is_sloped_turn: s.isSlopedTurn,
        }));

      return {
        ride_type: rideType,
        ride_type_name: meta.enum_name,
        category: meta.category,
        max_height: meta.max_height,
        min_drop_height: meta.min_drop_height,
        min_num_drops: meta.min_num_drops,
        special_elements: getRideSpecialElements(rideType),
        recommended_macros: recommendedMacros,
        parts,
      };
    },

    list_available_paths(): PathCatalogResult {
      state.requireReadable();
      const surfaces = objectManager.getAllObjects("footpath_surface").map((o) => ({
        object_index: o.index,
        identifier: o.identifier,
        name: o.name,
        flags: o.flags,
        is_queue: isQueueSurfaceObject(o),
        editor_only: isEditorOnlySurfaceObject(o),
      }));
      const railings = objectManager.getAllObjects("footpath_railings").map((o) => ({
        object_index: o.index,
        identifier: o.identifier,
        name: o.name,
      }));
      const additions = objectManager.getAllObjects("footpath_addition").map((o) => ({
        object_index: o.index,
        identifier: o.identifier,
        name: o.name,
        kind: classifyAdditionKind(o.name, o.identifier),
      }));
      const entrance_styles = objectManager.getAllObjects("station").map((o) => ({
        object_index: o.index,
        identifier: o.identifier,
        name: o.name,
      }));
      const dominant = findDominantParkPathStyle();
      const domSurf =
        dominant.surfaceObject !== null
          ? (surfaces.find((s) => s.object_index === dominant.surfaceObject) ?? null)
          : null;
      const domRail =
        dominant.railingsObject !== null
          ? (railings.find((r) => r.object_index === dominant.railingsObject) ?? null)
          : null;
      return {
        surfaces,
        railings,
        additions,
        entrance_styles,
        dominant_park_surface: domSurf ? { object_index: domSurf.object_index, name: domSurf.name } : null,
        dominant_park_railings: domRail ? { object_index: domRail.object_index, name: domRail.name } : null,
      };
    },

    list_scenery_groups(params: Record<string, unknown>): { groups: SceneryGroupSummary[] } {
      state.requireReadable();
      const inventedOnly = params.invented_only !== false;

      // Index loaded scenery objects by identifier for quick lookup
      const objLookup = new Map<string, { object_type: string; object_index: number; name: string }>();
      for (const objType of ["small_scenery", "large_scenery", "wall", "banner"] as const) {
        for (const o of objectManager.getAllObjects(objType)) {
          objLookup.set(o.identifier, { object_type: objType, object_index: o.index, name: o.name });
        }
      }

      const groups: SceneryGroupSummary[] = [];
      for (const grp of objectManager.getAllObjects("scenery_group")) {
        const invented = park.research.isObjectResearched("scenery_group", grp.index);
        if (inventedOnly && !invented) continue;

        const resolved: Array<{ object_type: string; object_index: number; name: string }> = [];
        for (const id of grp.items) {
          const hit = objLookup.get(id);
          if (hit) resolved.push(hit);
        }

        groups.push({
          object_index: grp.index,
          identifier: grp.identifier,
          name: grp.name,
          invented,
          item_count: resolved.length,
          sample_items: resolved.slice(0, 12),
        });
      }

      return { groups };
    },

    list_available_scenery(params: Record<string, unknown>): { items: SceneryCatalogEntry[] } {
      state.requireReadable();
      const rawType = typeof params.object_type === "string" ? params.object_type : "small_scenery";
      const inventedOnly = params.invented_only !== false;
      const limit = clamp(typeof params.limit === "number" ? Math.trunc(params.limit) : 200, 1, 1000);
      const groupFilter =
        typeof params.scenery_group === "string" && params.scenery_group.trim().length > 0
          ? params.scenery_group.trim().toLowerCase()
          : null;
      const categoryFilter =
        typeof params.category === "string" && params.category.trim().length > 0
          ? params.category.trim().toLowerCase()
          : null;

      const groupByItemId = buildSceneryGroupIndex();
      const typesToScan: Array<"small_scenery" | "large_scenery" | "wall" | "banner"> =
        rawType === "all"
          ? ["small_scenery", "large_scenery", "wall", "banner"]
          : rawType === "large_scenery" || rawType === "wall" || rawType === "banner"
            ? [rawType]
            : ["small_scenery"];

      const items: SceneryCatalogEntry[] = [];
      for (const objType of typesToScan) {
        if (objType === "small_scenery") {
          for (const o of objectManager.getAllObjects("small_scenery")) {
            const invented = park.research.isObjectResearched("small_scenery", o.index);
            if (inventedOnly && !invented) continue;
            const groups = groupByItemId.get(o.identifier) ?? [];
            if (groupFilter && !groups.some((g) => g.toLowerCase().includes(groupFilter))) continue;
            const category = classifySceneryCategory("small_scenery", o.name, o.identifier, groups);
            if (categoryFilter && category !== categoryFilter) continue;
            items.push({
              object_type: "small_scenery",
              object_index: o.index,
              identifier: o.identifier,
              name: o.name,
              price: o.price,
              invented,
              category,
              scenery_groups: groups,
            });
            if (items.length >= limit) break;
          }
        } else {
          for (const o of objectManager.getAllObjects(objType)) {
            const invented = park.research.isObjectResearched(objType, o.index);
            if (inventedOnly && !invented) continue;
            const groups = groupByItemId.get(o.identifier) ?? [];
            if (groupFilter && !groups.some((g) => g.toLowerCase().includes(groupFilter))) continue;
            const category = classifySceneryCategory(objType, o.name, o.identifier, groups);
            if (categoryFilter && category !== categoryFilter) continue;
            items.push({
              object_type: objType,
              object_index: o.index,
              identifier: o.identifier,
              name: o.name,
              invented,
              category,
              scenery_groups: groups,
            });
            if (items.length >= limit) break;
          }
        }
        if (items.length >= limit) break;
      }

      return { items };
    },

    list_available_music(): { music: MusicCatalogEntry[] } {
      state.requireReadable();
      const loaded = objectManager.getAllObjects("music");
      return {
        music: loaded.map((m) => ({
          object_index: m.index,
          identifier: m.identifier,
          name: m.name,
        })),
      };
    },

    get_track_segments(params: Record<string, unknown>): { segments: TrackSegmentInfo[] } {
      state.requireReadable();
      const rawTypes = Array.isArray(params.types) ? (params.types as number[]) : null;
      const segs: TrackSegment[] = [];
      if (rawTypes && rawTypes.length > 0) {
        for (const t of rawTypes) {
          if (typeof t === "number") {
            const seg = context.getTrackSegment(Math.trunc(t));
            if (seg) segs.push(seg);
          }
        }
      } else {
        segs.push(...context.getAllTrackSegments());
      }

      return {
        segments: segs.map((s) => ({
          type: s.type,
          token: TRACK_ELEM_TOKEN_BY_ID[s.type] ?? `raw_${s.type}`,
          description: s.description,
          track_group: TRACK_GROUP_NAME_BY_ID[s.trackGroup] ?? `group_${s.trackGroup}`,
          begin_direction: s.beginDirection,
          end_direction: s.endDirection,
          begin_slope: s.beginSlope,
          end_slope: s.endSlope,
          begin_bank: s.beginBank,
          end_bank: s.endBank,
          begin_z: s.beginZ,
          end_z: s.endZ,
          end_x: s.endX,
          end_y: s.endY,
          length: s.length,
          allows_chain_lift: s.allowsChainLift,
          is_banked: s.isBanked,
          is_inversion: s.isInversion,
          is_helix: s.isHelix,
        })),
      };
    },
  };
}
