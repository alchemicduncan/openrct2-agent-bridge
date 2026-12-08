import type {
  MarketingCampaignName,
  ResearchCategoryName,
  RideSetSettingName,
  RideStatusName,
  StaffTypeName,
} from "./constants.js";

export type BridgeMode = "disabled" | "observe_only" | "enabled";

export interface BridgeConfigState {
  port: number;
  mode: BridgeMode;
  auto_follow_camera: boolean;
  allow_time_control: boolean;
  allow_raw_actions: boolean;
}

export interface PingResult {
  ok: true;
  api_version: number;
  game_mode: string;
  paused: boolean;
  game_speed: number;
  has_ui: boolean;
  bridge: BridgeConfigState;
}

export interface GameDateInfo {
  year: number;
  month: number;
  day: number;
  ticks_elapsed: number;
  months_elapsed: number;
  month_progress: number;
}

export interface GameStatusResult {
  game_mode: string;
  paused: boolean;
  game_speed: number;
  has_ui: boolean;
  date: GameDateInfo;
  scenario_status: string;
  park_rating_warning_days?: number;
  bridge: BridgeConfigState;
}

export interface ActionOutcome {
  ok: boolean;
  error?: number;
  error_title?: string;
  error_message?: string;
  cost?: number;
  position?: { x: number; y: number; z: number };
  result?: Record<string, unknown>;
}

export interface ScenarioObjectiveInfo {
  type: string;
  guests: number;
  year: number;
  length: number;
  excitement: number;
  park_value: number;
  monthly_income: number;
}

export interface ParkMessageInfo {
  type: string;
  text: string;
  month: number;
  day: number;
  tick_count: number;
  is_archived: boolean;
}

export interface ObjectiveCoasterStatus {
  ride_id: number;
  name: string;
  status: string;
  excitement: number;
  length: number;
  qualifies: boolean;
  reason?: string;
}

export interface ObjectiveProgressResult {
  scenario_name: string;
  scenario_status: string;
  objective_type: string;
  summary: string;
  current_value: number;
  target_value: number;
  remaining: number;
  percent_complete: number;
  has_deadline: boolean;
  deadline_year: number | null;
  months_remaining: number | null;
  urgency: "none" | "plenty" | "approaching" | "urgent" | "overdue" | "completed" | "failed";
  park_rating: number;
  park_rating_health?: "excellent" | "good" | "warning" | "critical";
  park_rating_warning_days?: number;
  min_required_rating: number | null;
  rating_ok: boolean;
  suggested_guest_maximum?: number;
  soft_cap_gap?: number;
  bank_loan?: number;
  loan_repaid?: boolean;
  qualifying_coasters?: ObjectiveCoasterStatus[];
  non_qualifying_coasters?: ObjectiveCoasterStatus[];
  recommended_actions: string[];
}

export interface ParkSummaryResult {
  park_name: string;
  scenario_name: string;
  scenario_details: string;
  scenario_status: string;
  objective: ScenarioObjectiveInfo;
  objective_progress?: ObjectiveProgressResult;
  date: GameDateInfo;
  cash: number;
  bank_loan: number;
  max_bank_loan: number;
  park_rating: number;
  guests: number;
  suggested_guest_maximum: number;
  entrance_fee: number;
  park_value: number;
  company_value: number;
  park_size: number;
  is_open: boolean;
  no_money: boolean;
  free_park_entry: boolean;
  unlock_all_prices: boolean;
  num_rides: number;
  num_staff: number;
  weather: {
    current: string;
    temperature: number;
    next: string;
    next_temperature: number;
  };
  recent_messages: ParkMessageInfo[];
}

export interface FinancesResult {
  cash: number;
  bank_loan: number;
  max_bank_loan: number;
  park_value: number;
  company_value: number;
  total_admissions: number;
  total_income_from_admissions: number;
  monthly_expenditure: Record<string, number[]>;
}

export interface ResearchItemInfo {
  type: string;
  category: string;
  object_index: number;
  ride_type?: number;
  name?: string;
}

export interface ResearchResult {
  funding: number;
  priorities: string[];
  stage: string;
  progress: number;
  expected_month: number | null;
  expected_day: number | null;
  last_researched_item: ResearchItemInfo | null;
  expected_item: ResearchItemInfo | null;
  invented_count: number;
  uninvented_count: number;
  invented_items: ResearchItemInfo[];
  uninvented_items: ResearchItemInfo[];
}

export interface PurchasableLandSummary {
  min_x: number;
  min_y: number;
  max_x: number;
  max_y: number;
  tile_count: number;
  adjacent_sample_rect?: {
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    tiles: number;
    estimated_cost: number;
  } | null;
}

export interface MapOverviewResult {
  width: number;
  height: number;
  park_entrances: Array<{ tile_x: number; tile_y: number; z: number; direction: number }>;
  owned_bounds: {
    min_x: number;
    min_y: number;
    max_x: number;
    max_y: number;
    owned_tile_count: number;
  } | null;
  land_price?: number;
  construction_rights_price?: number;
  land_for_sale?: PurchasableLandSummary | null;
  construction_rights_for_sale?: PurchasableLandSummary | null;
  num_rides: number;
  num_guests: number;
  num_staff: number;
  num_litter: number;
}

export interface CompactTileInfo {
  tile_x: number;
  tile_y: number;
  surface_z: number;
  slope: number;
  water_height: number;
  owned: boolean;
  construction_rights: boolean;
  land_for_sale?: boolean;
  construction_rights_for_sale?: boolean;
  has_path: boolean;
  has_queue: boolean;
  has_ride: boolean;
  ride_ids: number[];
  has_scenery: boolean;
  has_entrance: boolean;
  elements?: Array<Record<string, unknown>>;
}

export interface MapRegionResult {
  x: number;
  y: number;
  width: number;
  height: number;
  ascii_legend: string;
  ascii_map: string[];
  tiles: CompactTileInfo[];
}

export interface BuildableCandidate {
  tile_x: number;
  tile_y: number;
  width: number;
  height: number;
  surface_z: number;
  flat: boolean;
  nearest_path_distance: number | null;
  nearest_path_tile: { tile_x: number; tile_y: number; z: number } | null;
}

export interface FindBuildableAreaResult {
  width: number;
  height: number;
  candidates: BuildableCandidate[];
}

export interface PathConnectionsResult {
  tile_x: number;
  tile_y: number;
  z: number;
  found: boolean;
  connected_neighbors: Array<{
    direction: number | null;
    tile_x: number;
    tile_y: number;
    z: number;
    is_queue: boolean;
    ride_id: number | null;
  }>;
}

export interface RideCatalogEntry {
  object_index: number;
  identifier: string;
  legacy_identifier?: string;
  name: string;
  description: string;
  ride_types: number[];
  primary_ride_type: number;
  ride_type_name: string;
  category: string;
  invented: boolean;
  is_stall: boolean;
  flat_track_type: number | null;
  footprint: { width: number; height: number } | null;
  special_elements: string[];
  max_height: number | null;
  min_drop_height: number | null;
  min_num_drops: number | null;
  supported_modes?: Array<{ id: number; name: string }>;
  operating_range?: { min: number; max: number } | null;
  allow_music?: boolean;
}

export interface MusicCatalogEntry {
  object_index: number;
  identifier: string;
  name: string;
}

export interface RideTrackPartInfo {
  type: number;
  token: string;
  description: string;
  track_group: string;
  begin_direction: number;
  end_direction: number;
  begin_slope: number;
  end_slope: number;
  begin_bank: number;
  end_bank: number;
  begin_z: number;
  end_z: number;
  length: number;
  allows_chain_lift: boolean;
  is_banked: boolean;
  is_inversion: boolean;
  is_helix: boolean;
  is_sloped_turn: boolean;
}

export interface RideTrackPartsResult {
  ride_type: number;
  ride_type_name: string;
  category: string;
  max_height: number;
  min_drop_height: number | null;
  min_num_drops: number | null;
  special_elements: string[];
  recommended_macros: string[];
  parts: RideTrackPartInfo[];
}

export interface PathCatalogResult {
  surfaces: Array<{
    object_index: number;
    identifier: string;
    name: string;
    flags: number;
    is_queue?: boolean;
    editor_only?: boolean;
  }>;
  railings: Array<{ object_index: number; identifier: string; name: string }>;
  additions: Array<{
    object_index: number;
    identifier: string;
    name: string;
    kind?: "bench" | "bin" | "lamp" | "queue_tv" | "other";
  }>;
  entrance_styles?: Array<{ object_index: number; identifier: string; name: string }>;
  dominant_park_surface?: { object_index: number; name: string } | null;
  dominant_park_railings?: { object_index: number; name: string } | null;
}

export interface SurfaceCatalogResult {
  surfaces: Array<{ object_index: number; identifier: string; name: string }>;
  edges: Array<{ object_index: number; identifier: string; name: string }>;
}

export interface SceneryGroupSummary {
  object_index: number;
  identifier: string;
  name: string;
  invented: boolean;
  item_count: number;
  sample_items: Array<{ object_type: string; object_index: number; name: string }>;
}

export interface SceneryCatalogEntry {
  object_type: "small_scenery" | "large_scenery" | "wall" | "banner";
  object_index: number;
  identifier: string;
  name: string;
  price?: number;
  invented: boolean;
  category?: "tree" | "flower" | "shrub" | "fountain_statue" | "prop_structure" | "wall_fence" | "sign_banner";
  scenery_groups?: string[];
}

export interface TrackSegmentInfo {
  type: number;
  token?: string;
  description: string;
  track_group?: string;
  begin_direction: number;
  end_direction: number;
  begin_slope: number;
  end_slope: number;
  begin_bank: number;
  end_bank: number;
  begin_z: number;
  end_z: number;
  end_x: number;
  end_y: number;
  length: number;
  allows_chain_lift: boolean;
  is_banked: boolean;
  is_inversion: boolean;
  is_helix?: boolean;
}

export interface RideStationInfo {
  station_index: number;
  start: { tile_x: number; tile_y: number; z: number } | null;
  entrance: { tile_x: number; tile_y: number; z: number; direction: number } | null;
  exit: { tile_x: number; tile_y: number; z: number; direction: number } | null;
  length: number;
  queue_time: number;
}

export interface RideSummary {
  id: number;
  name: string;
  type: number;
  category?: string;
  object_identifier: string;
  object_name: string;
  classification: string;
  status: string;
  price: number[];
  excitement: number;
  intensity: number;
  nausea: number;
  total_customers: number;
  guest_count: number;
  total_profit: number;
  income_per_hour: number;
  profit: number;
  running_cost: number;
  value: number;
  age: number;
  downtime: number;
  reliability: number;
  inspection_interval: number;
  stations: RideStationInfo[];
}

export interface RideDetailsResult extends RideSummary {
  mode: number;
  mode_name?: string;
  supported_modes?: Array<{ id: number; name: string }>;
  operating_range?: { min: number; max: number } | null;
  depart_flags?: number;
  min_waiting_time: number;
  max_waiting_time: number;
  min_lift_hill_speed?: number;
  lift_hill_speed: number;
  max_lift_hill_speed: number;
  music?: number;
  music_name?: string | null;
  allow_music?: boolean;
  station_style?: number;
  satisfaction?: number | null;
  popularity?: number | null;
  num_vehicles: number;
  min_cars_per_train?: number | null;
  max_cars_per_train?: number | null;
  has_on_ride_photo?: boolean;
  has_block_brakes?: boolean;
  photo_price?: number | null;
  recommended_queue_length?: number;
  track_piece_count: number;
}

export interface StaffMemberInfo {
  id: number;
  name: string;
  staff_type: string;
  tile_x: number;
  tile_y: number;
  z: number;
  orders: number;
  costume: string | number;
  patrol_tile_count: number;
}

export interface GuestSummaryResult {
  total_guests: number;
  in_park_guests: number;
  lost_guests: number;
  litter_count: number;
  averages: {
    happiness: number;
    energy: number;
    hunger: number;
    thirst: number;
    nausea: number;
    toilet: number;
    cash: number;
  };
  top_thoughts: Array<{
    type: string;
    text: string;
    count: number;
    percentage: number;
  }>;
}

export interface GuestInfo {
  id: number;
  name: string;
  tile_x: number;
  tile_y: number;
  z: number;
  happiness: number;
  energy: number;
  hunger: number;
  thirst: number;
  nausea: number;
  toilet: number;
  cash: number;
  is_lost: boolean;
  thoughts: string[];
}

export interface GameEventRecord {
  seq: number;
  type: string;
  timestamp_ms: number;
  date: GameDateInfo;
  data: Record<string, unknown>;
}

export interface CaptureImageResult {
  filename: string;
  tile_x: number | null;
  tile_y: number | null;
  width: number | null;
  height: number | null;
  zoom: number;
  rotation: number;
}

export interface StepSimulationResult {
  ticks_advanced: number;
  days_advanced: number;
  paused: boolean;
  game_speed: number;
  scenario_status?: string;
  stopped_by_scenario_end?: boolean;
  park_summary: ParkSummaryResult;
  events: GameEventRecord[];
}

export interface BridgeMethodMap {
  // Status & Simulation
  ping: { params: Record<string, never>; result: PingResult };
  get_game_status: { params: Record<string, never>; result: GameStatusResult };
  set_paused: {
    params: { paused: boolean; allow_build_while_paused?: boolean };
    result: { paused: boolean; build_in_pause_mode: boolean };
  };
  set_speed: { params: { speed: number }; result: ActionOutcome };
  step_simulation: {
    params: {
      ticks?: number;
      days?: number;
      speed?: number;
      pause_after?: boolean;
      stop_on_scenario_end?: boolean;
    };
    result: StepSimulationResult;
  };
  save_game: { params: { filename: string }; result: { saved: true; filename: string } };

  // Park, Scenario, Finances, Research & Marketing
  get_park_summary: { params: Record<string, never>; result: ParkSummaryResult };
  get_objective_progress: { params: Record<string, never>; result: ObjectiveProgressResult };
  get_finances: { params: Record<string, never>; result: FinancesResult };
  get_research: { params: Record<string, never>; result: ResearchResult };
  set_park_open: { params: { open: boolean }; result: ActionOutcome };
  set_entrance_fee: { params: { fee: number }; result: ActionOutcome };
  set_loan: { params: { amount: number }; result: ActionOutcome };
  set_research: {
    params: { funding: number; priorities: ResearchCategoryName[] };
    result: ActionOutcome;
  };
  start_marketing: {
    params: { campaign_type: MarketingCampaignName; item?: number; duration_weeks: number };
    result: ActionOutcome;
  };
  buy_land: {
    params: { x1: number; y1: number; x2: number; y2: number };
    result: ActionOutcome;
  };
  set_park_name: {
    params: { name: string };
    result: ActionOutcome;
  };
  buy_construction_rights: {
    params: { x1: number; y1: number; x2: number; y2: number };
    result: ActionOutcome;
  };

  // Spatial & Terrain
  get_map_overview: { params: Record<string, never>; result: MapOverviewResult };
  get_map_region: {
    params: { x: number; y: number; width: number; height: number; detail?: "compact" | "full" };
    result: MapRegionResult;
  };
  find_buildable_area: {
    params: {
      width: number;
      height: number;
      near_tile_x?: number;
      near_tile_y?: number;
      flat_only?: boolean;
      near_path?: boolean;
      buffer?: number;
      limit?: number;
    };
    result: FindBuildableAreaResult;
  };
  get_path_connections: {
    params: { tile_x: number; tile_y: number; z?: number };
    result: PathConnectionsResult;
  };

  // Catalog
  list_available_rides: {
    params: {
      invented_only?: boolean;
      stalls_only?: boolean;
      flat_rides_only?: boolean;
      coasters_only?: boolean;
      category?: string;
    };
    result: { rides: RideCatalogEntry[] };
  };
  get_ride_track_parts: {
    params: { ride_type: number; include_extra?: boolean; special_only?: boolean };
    result: RideTrackPartsResult;
  };
  list_available_paths: { params: Record<string, never>; result: PathCatalogResult };
  list_scenery_groups: {
    params: { invented_only?: boolean };
    result: { groups: SceneryGroupSummary[] };
  };
  list_available_scenery: {
    params: {
      object_type?: "small_scenery" | "large_scenery" | "wall" | "banner" | "all";
      invented_only?: boolean;
      scenery_group?: string;
      category?: string;
      limit?: number;
    };
    result: { items: SceneryCatalogEntry[] };
  };
  list_available_music: {
    params: Record<string, never>;
    result: { music: MusicCatalogEntry[] };
  };
  get_track_segments: {
    params: { types?: number[] };
    result: { segments: TrackSegmentInfo[] };
  };

  // Rides & Stalls
  list_rides: { params: Record<string, never>; result: { rides: RideSummary[] } };
  get_ride_details: { params: { ride_id: number }; result: RideDetailsResult };
  build_stall: {
    params: {
      ride_type: number;
      ride_object: number;
      tile_x: number;
      tile_y: number;
      z?: number;
      direction?: number;
      auto_face_path?: boolean;
      price?: number;
      open?: boolean;
      name?: string;
    };
    result: ActionOutcome & { ride_id?: number; direction?: number; rolled_back?: boolean };
  };
  build_flat_ride: {
    params: {
      ride_type: number;
      ride_object: number;
      tile_x: number;
      tile_y: number;
      z?: number;
      direction?: number;
      track_type?: number;
      entrance_tile_x?: number;
      entrance_tile_y?: number;
      entrance_direction?: number;
      exit_tile_x?: number;
      exit_tile_y?: number;
      exit_direction?: number;
      auto_connect_paths?: boolean;
      queue_length?: number;
      surface_object?: number;
      queue_surface_object?: number;
      railings_object?: number;
      track_colour_main?: number;
      track_colour_additional?: number;
      track_colour_supports?: number;
      vehicle_colour_body?: number;
      vehicle_colour_trim?: number;
      entrance_style?: number;
      mode?: number;
      operation?: number;
      departure?: number;
      min_waiting_time?: number;
      max_waiting_time?: number;
      inspection_interval?: number;
      music_enabled?: boolean;
      music_type?: number;
      price?: number;
      open?: boolean;
      name?: string;
    };
    result: ActionOutcome & {
      ride_id?: number;
      rolled_back?: boolean;
      entrance?: { tile_x: number; tile_y: number; direction: number; path_tile_x: number; path_tile_y: number };
      exit?: { tile_x: number; tile_y: number; direction: number; path_tile_x: number; path_tile_y: number };
      auto_connected_entrance?: boolean;
      auto_connected_exit?: boolean;
      queue_tiles_placed?: number;
      valid_slots?: Array<{
        tile_x: number;
        tile_y: number;
        direction: number;
        path_tile_x: number;
        path_tile_y: number;
      }>;
    };
  };
  create_tracked_ride: {
    params: {
      ride_type: number;
      ride_object: number;
      entrance_object?: number;
      colour1?: number;
      colour2?: number;
      inspection_interval?: number;
    };
    result: ActionOutcome & { ride_id?: number };
  };
  place_track_piece: {
    params: {
      ride_id: number;
      tile_x: number;
      tile_y: number;
      z: number;
      direction: number;
      track_type: number;
      ride_type?: number;
      brake_speed?: number;
      chain_lift?: boolean;
      query_only?: boolean;
    };
    result: ActionOutcome & {
      next_cursor?: { tile_x: number; tile_y: number; z: number; direction: number };
    };
  };
  remove_track_piece: {
    params: {
      tile_x: number;
      tile_y: number;
      z: number;
      direction: number;
      track_type: number;
      sequence?: number;
    };
    result: ActionOutcome;
  };
  place_ride_entrance_exit: {
    params: {
      ride_id: number;
      station?: number;
      tile_x: number;
      tile_y: number;
      direction?: number;
      is_exit: boolean;
    };
    result: ActionOutcome & {
      direction?: number;
      path_tile_x?: number;
      path_tile_y?: number;
      valid_slots?: Array<{
        tile_x: number;
        tile_y: number;
        direction: number;
        path_tile_x: number;
        path_tile_y: number;
      }>;
    };
  };
  set_ride_status: {
    params: { ride_id: number; status: RideStatusName };
    result: ActionOutcome;
  };
  set_ride_price: {
    params: { ride_id: number; price: number; is_primary_price?: boolean };
    result: ActionOutcome;
  };
  set_ride_setting: {
    params: { ride_id: number; setting: RideSetSettingName; value: number };
    result: ActionOutcome;
  };
  demolish_ride: {
    params: { ride_id: number; renew?: boolean };
    result: ActionOutcome;
  };
  set_ride_appearance: {
    params: {
      ride_id: number;
      track_colour_main?: number;
      track_colour_additional?: number;
      track_colour_supports?: number;
      vehicle_colour_body?: number;
      vehicle_colour_trim?: number;
      vehicle_colour_tertiary?: number;
      vehicle_colour_scheme?: number;
      entrance_style?: number;
      colour_scheme_index?: number;
    };
    result: ActionOutcome & { ride_id?: number };
  };
  build_queue_line: {
    params: {
      ride_id: number;
      station?: number;
      target_length?: number;
      max_distance?: number;
      place_queue_tvs?: boolean;
      queue_surface_object?: number;
      railings_object?: number;
    };
    result: {
      ok: boolean;
      connected?: boolean;
      tiles_placed?: number;
      cost?: number;
      doorway_tile_x?: number;
      doorway_tile_y?: number;
      error_message?: string;
    };
  };
  get_valid_booth_slots: {
    params: { ride_id: number; station?: number };
    result: {
      ride_id: number;
      station: number;
      slots: Array<{ tile_x: number; tile_y: number; direction: number; path_tile_x: number; path_tile_y: number }>;
    };
  };
  set_ride_vehicles: {
    params: {
      ride_id: number;
      num_trains?: number;
      cars_per_train?: number;
      ride_object?: number;
      colour?: number;
    };
    result: ActionOutcome & { ride_id?: number };
  };
  set_ride_name: {
    params: { ride_id: number; name: string };
    result: ActionOutcome;
  };
  place_maze_tile: {
    params: {
      ride_id: number;
      tile_x: number;
      tile_y: number;
      z?: number;
      maze_entry?: number;
    };
    result: ActionOutcome;
  };
  carve_maze_path: {
    params: {
      ride_id: number;
      tile_x: number;
      tile_y: number;
      z?: number;
      direction?: number;
      mode?: "build" | "move" | "fill";
      is_initial_placement?: boolean;
    };
    result: ActionOutcome;
  };
  remove_ride_entrance_exit: {
    params: {
      ride_id: number;
      station?: number;
      tile_x?: number;
      tile_y?: number;
      is_exit: boolean;
    };
    result: ActionOutcome;
  };
  set_track_brake_speed: {
    params: {
      tile_x: number;
      tile_y: number;
      z?: number;
      track_type: number;
      brake_speed: number;
    };
    result: ActionOutcome;
  };
  set_ride_colour_scheme: {
    params: {
      tile_x: number;
      tile_y: number;
      z?: number;
      direction: number;
      track_type: number;
      colour_scheme: number;
    };
    result: ActionOutcome;
  };
  build_coaster: {
    params: {
      ride_type: number;
      ride_object: number;
      tile_x: number;
      tile_y: number;
      z?: number;
      direction?: number;
      preset?:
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
      pieces?: string[];
      auto_close?: boolean;
      allow_open_circuit?: boolean;
      station_length?: number;
      lift_height?: number;
      turn_direction?: "left" | "right";
      turn_radius?: 1 | 3 | 5;
      banked_turns?: boolean;
      entrance_side?: "left" | "right";
      auto_connect_paths?: boolean;
      queue_length?: number;
      surface_object?: number;
      queue_surface_object?: number;
      railings_object?: number;
      track_colour_main?: number;
      track_colour_additional?: number;
      track_colour_supports?: number;
      vehicle_colour_body?: number;
      vehicle_colour_trim?: number;
      entrance_style?: number;
      num_trains?: number;
      cars_per_train?: number;
      mode?: number;
      block_sectioned?: boolean;
      auto_relocate?: boolean;
      buffer?: number;
      operation?: number;
      num_circuits?: number;
      departure?: number;
      min_waiting_time?: number;
      max_waiting_time?: number;
      inspection_interval?: number;
      lift_hill_speed?: number;
      music_enabled?: boolean;
      music_type?: number;
      photo_price?: number;
      price?: number;
      status?: "closed" | "testing" | "open";
      name?: string;
      query_only?: boolean;
    };
    result: ActionOutcome & {
      ride_id?: number;
      tile_x?: number;
      tile_y?: number;
      z?: number;
      direction?: number;
      relocated?: boolean;
      piece_count?: number;
      preset_used?: string;
      closing_tokens?: string[];
      closed_circuit?: boolean;
      num_trains?: number;
      mode?: number;
      has_on_ride_photo?: boolean;
      has_block_brakes?: boolean;
      rolled_back?: boolean;
      entrance?: { tile_x: number; tile_y: number; direction: number; path_tile_x: number; path_tile_y: number };
      exit?: { tile_x: number; tile_y: number; direction: number; path_tile_x: number; path_tile_y: number };
      auto_connected_entrance?: boolean;
      auto_connected_exit?: boolean;
      queue_tiles_placed?: number;
      end_cursor?: { tile_x: number; tile_y: number; z: number; direction: number };
    };
  };
  place_prebuilt_track: {
    params: {
      ride_type: number;
      ride_object: number;
      track_elements: Array<{
        track_type: number;
        chain_lift?: boolean;
        inverted?: boolean;
        colour_scheme?: number;
        brake_speed?: number;
        seat_rotation?: number;
      }>;
      entrances: Array<{
        tile_x: number;
        tile_y: number;
        z_steps: number;
        direction: number;
        is_exit: boolean;
      }>;
      track_colours?: Array<{ main: number; additional: number; supports: number }>;
      vehicle_colours?: Array<{ body: number; trim: number; tertiary: number }>;
      vehicle_colour_scheme?: number;
      entrance_style?: number;
      ride_mode?: number;
      depart_flags?: number;
      num_trains?: number;
      cars_per_train?: number;
      min_waiting_time?: number;
      max_waiting_time?: number;
      operation_setting?: number;
      lift_hill_speed?: number;
      num_circuits?: number;
      inspection_interval?: number;
      music_enabled?: boolean;
      music_type?: number;
      tile_x?: number;
      tile_y?: number;
      z?: number;
      direction?: number;
      near_tile_x?: number;
      near_tile_y?: number;
      auto_find_spot?: boolean;
      buffer?: number;
      auto_connect_paths?: boolean;
      queue_length?: number;
      surface_object?: number;
      queue_surface_object?: number;
      railings_object?: number;
      price?: number;
      photo_price?: number;
      status?: "closed" | "testing" | "open";
      name?: string;
      query_only?: boolean;
    };
    result: ActionOutcome & {
      ride_id?: number;
      name?: string;
      tile_x?: number;
      tile_y?: number;
      z?: number;
      direction?: number;
      piece_count?: number;
      num_trains?: number;
      mode?: number;
      has_on_ride_photo?: boolean;
      rolled_back?: boolean;
      entrances?: Array<{
        tile_x: number;
        tile_y: number;
        z: number;
        direction: number;
        station: number;
        is_exit: boolean;
        path_tile_x: number;
        path_tile_y: number;
      }>;
      auto_connected_entrance?: boolean;
      auto_connected_exit?: boolean;
      queue_tiles_placed?: number;
    };
  };
  place_track_sequence: {
    params: {
      ride_id: number;
      tile_x: number;
      tile_y: number;
      z: number;
      direction: number;
      pieces: string[];
      ride_type?: number;
      query_only?: boolean;
    };
    result: ActionOutcome & {
      placed_count?: number;
      failed_index?: number;
      failed_piece?: string;
      end_cursor?: { tile_x: number; tile_y: number; z: number; direction: number };
    };
  };

  // Scenery
  place_small_scenery: {
    params: {
      object_index: number;
      tile_x: number;
      tile_y: number;
      z?: number;
      quadrant?: number;
      direction?: number;
      primary_colour?: number;
      secondary_colour?: number;
      tertiary_colour?: number;
      query_only?: boolean;
    };
    result: ActionOutcome;
  };
  place_scenery_batch: {
    params: {
      items: Array<{
        object_index: number;
        tile_x: number;
        tile_y: number;
        z?: number;
        quadrant?: number;
        direction?: number;
        primary_colour?: number;
        secondary_colour?: number;
      }>;
    };
    result: {
      placed_count: number;
      failed_count: number;
      total_cost: number;
      results: Array<{ tile_x: number; tile_y: number; ok: boolean; error_message?: string }>;
    };
  };
  place_large_scenery: {
    params: {
      object_index: number;
      tile_x: number;
      tile_y: number;
      z?: number;
      direction?: number;
      primary_colour?: number;
      secondary_colour?: number;
      tertiary_colour?: number;
      query_only?: boolean;
    };
    result: ActionOutcome;
  };
  place_wall: {
    params: {
      object_index: number;
      tile_x: number;
      tile_y: number;
      z?: number;
      edge: number;
      primary_colour?: number;
      secondary_colour?: number;
      tertiary_colour?: number;
      query_only?: boolean;
    };
    result: ActionOutcome;
  };
  clear_scenery: {
    params: {
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      clear_small_scenery?: boolean;
      clear_large_scenery?: boolean;
      clear_footpaths?: boolean;
      clear_walls?: boolean;
      clear_path_additions?: boolean;
    };
    result: ActionOutcome;
  };
  decorate_ride: {
    params: {
      ride_id?: number;
      x1?: number;
      y1?: number;
      x2?: number;
      y2?: number;
      style?: "garden" | "forest" | "plaza" | "themed";
      scenery_group?: string;
      density?: "light" | "medium" | "lush";
      add_path_furniture?: boolean;
      budget?: number;
    };
    result: {
      ok: boolean;
      style?: string;
      scenery_group?: string | null;
      total_placed?: number;
      trees_placed?: number;
      flowers_shrubs_placed?: number;
      props_placed?: number;
      focal_placed?: number;
      path_furniture_placed?: number;
      total_cost?: number;
      bounds?: { min_x: number; min_y: number; max_x: number; max_y: number };
      error_message?: string;
    };
  };
  remove_small_scenery: {
    params: { tile_x: number; tile_y: number; z?: number; object_index: number; quadrant?: number };
    result: ActionOutcome;
  };
  remove_large_scenery: {
    params: { tile_x: number; tile_y: number; z?: number; direction: number; tile_index?: number };
    result: ActionOutcome;
  };
  remove_wall: {
    params: { tile_x: number; tile_y: number; z?: number; edge: number };
    result: ActionOutcome;
  };
  build_station_building: {
    params: {
      ride_id: number;
      station?: number;
      enclose_booths?: boolean;
      portal_headers?: boolean;
      use_track_doors?: boolean;
      scenery_group?: string;
      wall_object?: number;
      roof_object?: number;
      height_tiers?: number;
      primary_colour?: number;
      secondary_colour?: number;
      budget?: number;
    };
    result: {
      ok: boolean;
      ride_id?: number;
      ride_name?: string;
      stations_housed?: number;
      booths_enclosed?: boolean;
      detected_biome?: string;
      wall_object?: number | null;
      wall_name?: string | null;
      roof_object?: number | null;
      roof_name?: string | null;
      walls_placed: number;
      roofs_placed: number;
      track_portals_created?: number;
      track_doors_placed?: number;
      path_doorways_created?: number;
      roof_z?: number;
      total_cost?: number;
      error_message?: string;
    };
  };
  build_ride_building: {
    params: {
      ride_id: number;
      mode?: "auto" | "track_passthrough" | "station_hall" | "flat_ride";
      x1?: number;
      y1?: number;
      x2?: number;
      y2?: number;
      width?: number;
      height?: number;
      station?: number;
      use_track_doors?: boolean;
      scenery_group?: string;
      wall_object?: number;
      roof_object?: number;
      height_tiers?: number;
      primary_colour?: number;
      secondary_colour?: number;
      budget?: number;
    };
    result: {
      ok: boolean;
      ride_id?: number;
      ride_name?: string;
      building_mode?: string;
      bounds?: { min_x: number; min_y: number; max_x: number; max_y: number };
      detected_biome?: string;
      wall_object?: number | null;
      wall_name?: string | null;
      roof_object?: number | null;
      roof_name?: string | null;
      door_name?: string | null;
      walls_placed: number;
      roofs_placed: number;
      track_portals_created?: number;
      track_doors_placed?: number;
      path_doorways_created?: number;
      roof_z?: number;
      total_cost?: number;
      error_message?: string;
    };
  };
  build_themed_structure: {
    params: {
      kind: "landmark_building" | "pavilion" | "gateway" | "courtyard_enclosure";
      x1?: number;
      y1?: number;
      x2?: number;
      y2?: number;
      tile_x?: number;
      tile_y?: number;
      z?: number;
      direction?: number;
      text?: string;
      scenery_group?: string;
      wall_object?: number;
      roof_object?: number;
      height_tiers?: number;
      primary_colour?: number;
      secondary_colour?: number;
      budget?: number;
    };
    result: {
      ok: boolean;
      kind?: string;
      detected_biome?: string;
      wall_object?: number | null;
      wall_name?: string | null;
      roof_object?: number | null;
      roof_name?: string | null;
      banners_placed?: number;
      walls_placed: number;
      roofs_placed: number;
      props_placed?: number;
      total_cost?: number;
      bounds?: { min_x: number; min_y: number; max_x: number; max_y: number };
      error_message?: string;
    };
  };
  build_food_court: {
    params: {
      tile_x?: number;
      tile_y?: number;
      scenery_group?: string;
      primary_colour?: number;
      secondary_colour?: number;
      add_roofs?: boolean;
      budget?: number;
    };
    result: {
      ok: boolean;
      bounds?: { min_x: number; min_y: number; max_x: number; max_y: number };
      center?: { tile_x: number; tile_y: number; z: number };
      detected_biome?: string;
      connected_to_network?: boolean;
      stalls_built?: Array<{ ride_id: number; name: string; tile_x: number; tile_y: number }>;
      paths_placed?: number;
      furniture_placed?: number;
      walls_placed?: number;
      roofs_placed?: number;
      scenery_placed?: number;
      total_cost?: number;
      error_message?: string;
    };
  };
  build_garden_plaza: {
    params: {
      tile_x?: number;
      tile_y?: number;
      size?: 5 | 7;
      scenery_group?: string;
      primary_colour?: number;
      secondary_colour?: number;
      budget?: number;
    };
    result: {
      ok: boolean;
      size?: number;
      bounds?: { min_x: number; min_y: number; max_x: number; max_y: number };
      center?: { tile_x: number; tile_y: number; z: number };
      detected_biome?: string;
      connected_to_network?: boolean;
      paths_placed?: number;
      furniture_placed?: number;
      walls_placed?: number;
      scenery_placed?: number;
      total_cost?: number;
      error_message?: string;
    };
  };

  // Landscaping & Water
  list_available_surfaces: { params: Record<string, never>; result: SurfaceCatalogResult };
  raise_land: {
    params: { x1: number; y1: number; x2: number; y2: number; selection_type?: number };
    result: ActionOutcome;
  };
  lower_land: {
    params: { x1: number; y1: number; x2: number; y2: number; selection_type?: number };
    result: ActionOutcome;
  };
  smooth_land: {
    params: { x1: number; y1: number; x2: number; y2: number; is_lowering?: boolean; selection_type?: number };
    result: ActionOutcome;
  };
  flatten_land: {
    params: { x1: number; y1: number; x2: number; y2: number; target_z?: number };
    result: ActionOutcome & {
      target_z: number;
      flat_tiles: number;
      total_tiles: number;
      steps_applied: number;
    };
  };
  paint_surface: {
    params: { x1: number; y1: number; x2: number; y2: number; surface_style?: number; edge_style?: number };
    result: ActionOutcome;
  };
  raise_water: {
    params: { x1: number; y1: number; x2: number; y2: number };
    result: ActionOutcome;
  };
  lower_water: {
    params: { x1: number; y1: number; x2: number; y2: number };
    result: ActionOutcome;
  };

  // Paths
  place_footpath: {
    params: {
      tile_x: number;
      tile_y: number;
      z?: number;
      surface_object?: number;
      railings_object?: number;
      is_queue?: boolean;
      slope_direction?: number;
      query_only?: boolean;
    };
    result: ActionOutcome;
  };
  place_footpath_line: {
    params: {
      start_tile_x: number;
      start_tile_y: number;
      end_tile_x: number;
      end_tile_y: number;
      start_z?: number;
      end_z?: number;
      height_aware?: boolean;
      allow_bridges?: boolean;
      surface_object?: number;
      railings_object?: number;
      is_queue?: boolean;
    };
    result: {
      ok?: boolean;
      placed_count: number;
      failed_count: number;
      cost?: number;
      height_aware?: boolean;
      steps: Array<{ tile_x: number; tile_y: number; z: number; ok: boolean; error_message?: string }>;
    };
  };
  connect_footpath: {
    params: {
      start_tile_x: number;
      start_tile_y: number;
      start_z?: number;
      end_tile_x?: number;
      end_tile_y?: number;
      end_z?: number;
      connect_to_nearest_path?: boolean;
      is_queue?: boolean;
      surface_object?: number;
      railings_object?: number;
      max_tiles?: number;
      allow_bridges?: boolean;
      query_only?: boolean;
    };
    result: {
      ok: boolean;
      placed_count: number;
      cost: number;
      surface_object?: number;
      railings_object?: number;
      steps: Array<{ tile_x: number; tile_y: number; z: number; slope_type: number; slope_direction: number }>;
      connected_to?: { tile_x: number; tile_y: number; z: number };
      rolled_back?: boolean;
      error_message?: string;
    };
  };
  audit_park_hygiene: {
    params: Record<string, never>;
    result: {
      park_entrance_count: number;
      reachable_path_count: number;
      stranded_path_tiles: Array<{ tile_x: number; tile_y: number; z: number }>;
      orphan_queue_tiles: Array<{ tile_x: number; tile_y: number; z: number }>;
      dead_end_stubs: Array<{ tile_x: number; tile_y: number; z: number }>;
      double_wide_path_tiles: Array<{ tile_x: number; tile_y: number; z: number }>;
      trapping_banners: Array<{
        tile_x: number;
        tile_y: number;
        z: number;
        direction: number;
        ride_id: number;
        ride_name: string;
      }>;
      unconnected_rides: Array<{ ride_id: number; name: string; status: string; issue: string }>;
      closed_empty_rides: Array<{ ride_id: number; name: string; age: number }>;
    };
  };
  cleanup_stranded_paths: {
    params: { dry_run?: boolean; remove_dead_end_stubs?: boolean };
    result: {
      ok: boolean;
      dry_run?: boolean;
      removed_count?: number;
      attempted_count?: number;
      would_remove_count?: number;
      unconnected_rides?: Array<{ ride_id: number; name: string; status: string; issue: string }>;
      closed_empty_rides?: Array<{ ride_id: number; name: string; age: number }>;
    };
  };
  remove_footpath: {
    params: { tile_x: number; tile_y: number; z?: number };
    result: ActionOutcome;
  };
  place_footpath_addition: {
    params: { tile_x: number; tile_y: number; z?: number; object_index: number };
    result: ActionOutcome;
  };
  place_banner: {
    params: {
      tile_x: number;
      tile_y: number;
      z?: number;
      direction?: number;
      object_index?: number;
      primary_colour?: number;
      text?: string;
      no_entry?: boolean;
    };
    result: ActionOutcome & { banner_id?: number };
  };
  remove_footpath_addition: {
    params: { tile_x: number; tile_y: number; z?: number };
    result: ActionOutcome;
  };
  remove_banner: {
    params: { tile_x: number; tile_y: number; z?: number; direction: number };
    result: ActionOutcome;
  };

  // Staff & Guests
  list_staff: { params: Record<string, never>; result: { staff: StaffMemberInfo[] } };
  hire_staff: {
    params: { staff_type: StaffTypeName; tile_x?: number; tile_y?: number; z?: number };
    result: ActionOutcome & { peep_id?: number; placed?: boolean; place_error?: string };
  };
  fire_staff: { params: { staff_id: number }; result: ActionOutcome };
  set_staff_orders: { params: { staff_id: number; orders: number }; result: ActionOutcome };
  set_staff_patrol: {
    params: { staff_id: number; x1: number; y1: number; x2: number; y2: number; mode?: "set" | "unset" | "clear" };
    result: ActionOutcome;
  };
  move_peep: {
    params: { entity_id: number; tile_x: number; tile_y: number; z?: number };
    result: ActionOutcome;
  };
  set_staff_costume: {
    params: { staff_id: number; costume: number };
    result: ActionOutcome;
  };
  set_staff_name: {
    params: { staff_id: number; name: string };
    result: ActionOutcome;
  };
  get_guest_summary: { params: Record<string, never>; result: GuestSummaryResult };
  list_guests: {
    params: {
      filter?: "all" | "lost" | "hungry" | "thirsty" | "nauseous" | "unhappy";
      limit?: number;
      offset?: number;
    };
    result: { total_matched: number; guests: GuestInfo[] };
  };

  // Visual & Camera
  capture_image: {
    params: {
      filename?: string;
      tile_x?: number;
      tile_y?: number;
      width?: number;
      height?: number;
      zoom?: number;
      rotation?: number;
      transparent?: boolean;
    };
    result: CaptureImageResult;
  };
  move_camera: {
    params: { tile_x: number; tile_y: number; z?: number; rotation?: number; zoom?: number };
    result: { moved: boolean; reason?: string };
  };

  // Raw Escape Hatch & Events
  query_action: {
    params: { action: string; args: Record<string, unknown> };
    result: ActionOutcome;
  };
  execute_action: {
    params: { action: string; args: Record<string, unknown> };
    result: ActionOutcome;
  };
  get_events: {
    params: { since_seq?: number; limit?: number };
    result: { latest_seq: number; events: GameEventRecord[] };
  };
}

export type BridgeMethodName = keyof BridgeMethodMap;
