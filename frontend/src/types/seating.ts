/**
 * Canonical TypeScript interfaces for Baithak (matching docs/SRS.md §2 1:1,
 * including V2 hooks: `is_pinned` and `event_id`).
 */

export interface Table {
  table_id: string;
  label: string;
  x: number;
  y: number;
  max_slot_units: number;
  warmth_score: number;
  draught_risk: number;
  wheelchair_accessible: boolean;
  max_wheelchairs: number;
  wheelchair_limit?: number | null;
  zone: string;
}

export type Relationship = "spouse" | "parent_child" | "sibling" | "cousin" | "guardian" | "caregiver";
export interface FamilyTags {
  side: "bride" | "groom";
  branch?: "maternal" | "paternal" | null;
}

export interface Guest {
  arrival_id?: string | null;
  relationships?: Partial<Record<Relationship, string[]>>;
  family_tags?: FamilyTags;
  guest_id: string;
  name: string;
  family_id: string;
  is_elderly: boolean;
  needs_wheelchair: boolean;
  prefers_warmth: boolean;
  seat_units: number;
  is_flexible: boolean;
  is_pinned: boolean; // V2 hook
  avoid_guest_ids: string[];
  current_table_id: string | null;
}

export interface VenuePoint {
  id: string;
  x: number;
  y: number;
}

export interface VenueRect {
  id?: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface VenueMetadata {
  climate?: Record<string, number>;
  stage: VenueRect;
  heaters: VenuePoint[];
  doors: VenuePoint[];
  windows: VenuePoint[];
  wheelchair_aisles: VenueRect[];
  size: {
    width: number;
    height: number;
    units_per_meter: number;
  };
}

export interface EventState {
  event_id: string; // V2 hook
  version: number;
  tables: Table[];
  guests: Guest[];
  venue?: VenueMetadata;
}

export interface OverrideOptions {
  release_pins?: string[];
  convert_tables_for_wheelchair?: string[];
  double_wheelchair_tables?: string[];
}

export interface AddFamilyDelta {
  family_id?: string;
  family_name: string;
  num_guests: number;
  wheelchair_count?: number;
  elderly_count?: number;
  prefers_warmth?: boolean;
  is_flexible?: boolean;
  names?: string[];
}

export interface StructuredDelta {
  relationships?: { guest_id: string; other_id: string; kind: Relationship; remove?: boolean }[];
  family_tags?: { family_id: string; tags: FamilyTags | null }[];
  add_families?: AddFamilyDelta[];
  add_guests?: Guest[];
  update_guests?: Array<{ guest_id: string; needs_wheelchair?: boolean; prefers_warmth?: boolean }>;
  remove_guest_ids?: string[];
  pin_guests?: Array<{ guest_id: string; table_id?: string }>;
  unpin_guest_ids?: string[];
  avoid_pairs?: Array<[string, string]>;
}

export interface SolveRequest {
  event_id: string;
  mode: "initial" | "repair";
  raw_message: string | null;
  structured_delta: StructuredDelta | null;
  current_tables: Table[];
  current_guests: Guest[];
  override_options: OverrideOptions;
  allow_chair_swaps?: boolean;
  arrival_id?: string;
  retired_guest_ids?: string[];
  prior_assignments?: Record<string, string | null>;
}

export interface MovedGuest {
  guest_id: string;
  name: string;
  from_table_id: string | null;
  to_table_id: string;
  reason: string;
}

export interface Metrics {
  total_guests: number;
  happiness_score?: number; // Legacy raw solver points, independent of satisfaction.
  satisfaction_percent?: number;
  family_cohesion_percent?: number;
  elderly_comfort_percent?: number;
  elderly_warmth_requested?: number;
  elderly_warmth_met?: number;
  utilization_percent?: number;
  stability_percent: number;
  moved_existing_count: number;
  uncle_conflicts: number;
  wheelchair_violations: number;
  elderly_in_draught: number;
}

export interface TradeoffOption {
  option_id: string;
  title: string;
  impact: string;
  override_payload: OverrideOptions;
}

export interface InfeasibleDetails {
  bottleneck: string;
  required: number;
  available: number;
  options: TradeoffOption[];
}

export interface SolveResponse {
  status: "FEASIBLE" | "INFEASIBLE";
  verified: boolean;
  solve_time_ms: number;
  metrics: Metrics | null;
  updated_guests: Guest[];
  wheelchair_changes?: Record<string, number>;
  new_guest_count?: number;
  moved_guests: MovedGuest[];
  explanation: string;
  infeasible_details: InfeasibleDetails | null;
}

export type ActivityStage =
  | "idle"
  | "reading"
  | "solving"
  | "verifying"
  | "ready"
  | "infeasible"
  | "error";
