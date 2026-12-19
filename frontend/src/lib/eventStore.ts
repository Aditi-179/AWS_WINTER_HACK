import type {
  EventState,
  Guest,
  Metrics,
  OverrideOptions,
  SolveRequest,
  SolveResponse,
  StructuredDelta,
  Table,
} from "@/types/seating";

export const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8000"
).replace(/\/+$/, "");

const STORAGE_KEY = "baithak_v1_event_state";

export function loadSavedEventState(): EventState | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as EventState;
    if (
      !parsed ||
      !Array.isArray(parsed.tables) ||
      !Array.isArray(parsed.guests) ||
      parsed.tables.length === 0
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveEventState(state: EventState): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors in V1 local cache
  }
}

export function clearEventState(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore
  }
}

export async function fetchInitialEventState(
  numTables?: number,
  numGuests?: number
): Promise<EventState> {
  const params = new URLSearchParams();
  if (numTables !== undefined) params.set("num_tables", String(numTables));
  if (numGuests !== undefined) params.set("num_guests", String(numGuests));
  const query = params.toString();
  const url = `${API_BASE_URL}/init${query ? `?${query}` : ""}`;

  const res = await fetch(url, {
    method: "GET",
    headers: { Accept: "application/json" },
    cache: "no-store",
  });
  if (!res.ok) {
    let detail = "";
    try {
      const errJson = (await res.json()) as { detail?: string };
      detail = errJson?.detail || "";
    } catch {
      detail = await res.text();
    }
    throw new Error(detail || `Failed to load /init (${res.status})`);
  }
  const data = (await res.json()) as EventState;
  saveEventState(data);
  return data;
}

export async function solveSeatingPlan(
  request: SolveRequest
): Promise<SolveResponse> {
  const res = await fetch(`${API_BASE_URL}/seating/solve`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(request),
  });

  if (!res.ok) {
    let message = `Solver request failed (${res.status})`;
    try {
      const errJson = (await res.json()) as { detail?: string };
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
  overrides?: OverrideOptions | null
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
        next.max_slot_units = Math.max(4, next.max_slot_units - 2);
        next.zone = "wheelchair_aisle";
      }
    }
    if (doubleSet.has(next.table_id)) {
      next.wheelchair_accessible = true;
      next.max_wheelchairs = Math.max(next.max_wheelchairs, 2);
      next.max_slot_units = Math.min(next.max_slot_units, 6);
      next.zone = "wheelchair_aisle";
    }
    return next;
  });
}

/**
 * Resolves Hinglish uncle-conflict instructions (e.g.,
 * "Sharma Uncle aur Verma Uncle ko alag rakhna.") into `avoid_pairs`
 * so the local dev solver can enforce the new constraint deterministically.
 */
export function resolveLocalConflictDelta(
  rawMessage: string,
  guests: Guest[]
): StructuredDelta | null {
  const lower = rawMessage.toLowerCase();
  const isConflictIntent =
    /\b(alag|apart|separate|door|conflict|avoid|mat bithana)\b/.test(lower);
  if (!isConflictIntent) return null;

  // Extract two surname/name tokens around "aur" / "and" / "vs"
  const pairMatch = rawMessage.match(
    /([A-Za-z]+)(?:\s+uncle|\s+ji)?\s+(?:aur|and|&|vs)\s+([A-Za-z]+)/i
  );
  if (!pairMatch) return null;

  const firstQuery = pairMatch[1].toLowerCase();
  const secondQuery = pairMatch[2].toLowerCase();

  const pickGuest = (query: string, excludeId?: string): Guest | undefined => {
    const matches = guests.filter(
      (g) =>
        g.guest_id !== excludeId && g.name.toLowerCase().includes(query)
    );
    if (matches.length === 0) return undefined;
    // Prefer an "Uncle" or non-elderly adult if available
    return (
      matches.find((g) => g.name.toLowerCase().includes("uncle")) ||
      matches.find((g) => !g.is_elderly && !g.needs_wheelchair) ||
      matches[0]
    );
  };

  const g1 = pickGuest(firstQuery);
  const g2 = pickGuest(secondQuery, g1?.guest_id);
  if (!g1 || !g2) return null;

  return {
    avoid_pairs: [[g1.guest_id, g2.guest_id]],
  };
}

/**
 * Computes live scoreboard metrics directly from committed tables & guests
 * when no recent SolveResponse metrics are active (e.g. initial load / reset).
 */
export function computeEventMetrics(
  tables: Table[],
  guests: Guest[]
): Metrics {
  const tableById = new Map<string, Table>();
  for (const t of tables) tableById.set(t.table_id, t);

  const guestById = new Map<string, Guest>();
  for (const g of guests) guestById.set(g.guest_id, g);

  const wcCounts = new Map<string, number>();
  let elderlyInDraught = 0;
  let warmthScoreSum = 0;
  let warmthEligible = 0;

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
    if (g.prefers_warmth || g.is_elderly) {
      warmthEligible += 1;
      warmthScoreSum += Math.min(1, t.warmth_score / 8.5);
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

  const warmthPct =
    warmthEligible > 0 ? (warmthScoreSum / warmthEligible) * 100 : 100;
  const penalty =
    elderlyInDraught * 10 + uncleConflicts * 20 + wheelchairViolations * 20;
  const happinessScore = Math.max(
    0,
    Math.min(100, Math.round(92 * 0.4 + warmthPct * 0.6 - penalty))
  );

  return {
    total_guests: guests.length,
    happiness_score: happinessScore,
    stability_percent: 100,
    moved_existing_count: 0,
    uncle_conflicts: uncleConflicts,
    wheelchair_violations: wheelchairViolations,
    elderly_in_draught: elderlyInDraught,
  };
}
