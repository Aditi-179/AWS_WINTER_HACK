import type {
  EventState,
  Guest,
  Metrics,
  OverrideOptions,
  SolveRequest,
  SolveResponse,
  Table,
} from "@/types/seating";

export const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8000"
).replace(/\/+$/, "");

export async function layout(
  count: number,
): Promise<Pick<EventState, "tables" | "venue">> {
  const response = await fetch(
    API_BASE_URL + "/init?layout_only=true&num_tables=" + count,
    { signal: AbortSignal.timeout(15000) },
  );
  if (!response.ok)
    throw Error("Could not load hall. Check the table count and retry.");
  const { tables, venue } = await response.json();
  return { tables, venue };
}

export async function solveSeatingPlan(
  request: SolveRequest,
): Promise<SolveResponse> {
  const body = JSON.stringify(request, (key, value) =>
    key === "seat_units" ||
    (key === "relationships" && value && !Object.keys(value).length)
      ? undefined
      : value,
  );
  const res = await fetch(`${API_BASE_URL}/seating/solve`, {
    method: "POST",
    signal: AbortSignal.timeout(30000),
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body,
  });

  if (!res.ok) {
    let message = `Solver request failed (${res.status})`;
    try {
      const errJson = (await res.clone().json()) as { detail?: string };
      if (errJson?.detail) message = errJson.detail;
    } catch {
      const text = await res.text();
      if (text) message = text;
    }
    throw new Error(message);
  }

  const rawJson = (await res.json()) as Record<string, unknown>;

  // Unwrap AWS API Gateway -> Step Functions StartSyncExecution envelope if present
  if (
    typeof rawJson.executionArn === "string" &&
    typeof rawJson.status === "string"
  ) {
    if (rawJson.status !== "SUCCEEDED" || typeof rawJson.output !== "string") {
      const cause =
        typeof rawJson.cause === "string"
          ? rawJson.cause
          : `Step Functions execution ${rawJson.status}`;
      throw new Error(cause);
    }
    return JSON.parse(rawJson.output) as SolveResponse;
  }

  return rawJson as unknown as SolveResponse;
}

/**
 * Mirrors backend `apply_override_options` so approved trade-offs persist
 * on the local `Table[]` state for subsequent solves and UI inspection.
 */
export function applyOverrideOptionsToTables(
  tables: Table[],
  overrides?: OverrideOptions | null,
): Table[] {
  if (!overrides) return tables;
  const convertSet = new Set(overrides.convert_tables_for_wheelchair ?? []);
  const doubleSet = new Set(overrides.double_wheelchair_tables ?? []);
  if (convertSet.size === 0 && doubleSet.size === 0) return tables;

  return tables.map((table) => {
    const next = { ...table };
    if (convertSet.has(next.table_id)) {
      if (next.wheelchair_accessible) {
        next.max_wheelchairs = Math.max(next.max_wheelchairs, 1);
      } else {
        next.wheelchair_accessible = true;
        next.max_wheelchairs = Math.max(next.max_wheelchairs, 1);
        next.max_slot_units -= 2;
        next.zone = "wheelchair_aisle";
      }
    }
    if (doubleSet.has(next.table_id)) {
      next.wheelchair_accessible = true;
      next.max_wheelchairs = Math.max(next.max_wheelchairs, 2);
      next.max_slot_units = Math.min(next.max_slot_units, 6);
      next.zone = "wheelchair_aisle";
    }
    if (next.wheelchair_limit != null) {
      next.wheelchair_limit = Math.min(next.wheelchair_limit, Math.floor(next.max_slot_units / 2));
    }
    return next;
  });
}

/**
 * Computes live scoreboard metrics directly from committed tables & guests
 * when no recent SolveResponse metrics are active (e.g. initial load / reset).
 */
export function computeEventMetrics(tables: Table[], guests: Guest[]): Metrics {
  const tableById = new Map<string, Table>();
  for (const t of tables) tableById.set(t.table_id, t);

  const guestById = new Map<string, Guest>();
  for (const g of guests) guestById.set(g.guest_id, g);

  const wcCounts = new Map<string, number>();
  let elderlyInDraught = 0;

  for (const g of guests) {
    if (!g.current_table_id) continue;
    const t = tableById.get(g.current_table_id);
    if (!t) continue;

    if (g.needs_wheelchair) {
      wcCounts.set(t.table_id, (wcCounts.get(t.table_id) ?? 0) + 1);
    }
    if (g.is_elderly && t.draught_risk > 0.35) {
      elderlyInDraught += 1;
    }
  }

  let wheelchairViolations = 0;
  for (const [tid, count] of wcCounts.entries()) {
    const t = tableById.get(tid);
    if (!t || !t.wheelchair_accessible || count > t.max_wheelchairs) {
      wheelchairViolations += count;
    }
  }

  const seenPairs = new Set<string>();
  let uncleConflicts = 0;
  for (const g of guests) {
    for (const otherId of g.avoid_guest_ids) {
      const key =
        g.guest_id < otherId
          ? `${g.guest_id}:${otherId}`
          : `${otherId}:${g.guest_id}`;
      if (seenPairs.has(key)) continue;
      seenPairs.add(key);

      const other = guestById.get(otherId);
      if (!g.current_table_id || !other?.current_table_id) continue;
      const t1 = tableById.get(g.current_table_id);
      const t2 = tableById.get(other.current_table_id);
      if (!t1 || !t2) continue;
      const dist = Math.hypot(t1.x - t2.x, t1.y - t2.y);
      if (t1.table_id === t2.table_id || dist < 250) {
        uncleConflicts += 1;
      }
    }
  }

  return {
    total_guests: guests.length,
    stability_percent: 100,
    moved_existing_count: 0,
    uncle_conflicts: uncleConflicts,
    wheelchair_violations: wheelchairViolations,
    elderly_in_draught: elderlyInDraught,
  };
}
