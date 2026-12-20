import type { Guest, Table, VenueMetadata, VenuePoint } from "@/types/seating";

export type Climate = Record<string, number>;
export const riskLimit = 0.35;
export const warmTarget = 7.5;

// Mirror data_generator.py at 100%. A wider plume models an open door
// or window. These are relative comfort estimates, not sensor readings.
export function climateTables(tables: Table[], venue: VenueMetadata, levels: Climate) {
  return tables.map(table => {
    const influence = (point: VenuePoint, radius: number) =>
      Math.exp(-(((point.x - table.x) ** 2 + (point.y - table.y) ** 2) / radius ** 2));
    function strongest(points: VenuePoint[], radius: number, draught = false) {
      return Math.max(0, ...points.map(point => {
        const factor = (levels[point.id] ?? 100) / 100;
        return factor * influence(point, radius * (draught ? Math.max(1, factor) : 1));
      }));
    }
    const heat = strongest(venue.heaters, 320);
    const stage = influence({ ...venue.stage, id: "stage" }, 280);
    const warmth = Math.min(10, 1.2 + 9.5 * heat + 2.2 * stage);
    const risk = Math.min(1, 0.9 * strongest(venue.doors, 170, true)
      + 0.35 * 0.55 * strongest(venue.windows, 230, true));
    const warmth_score = Number(warmth.toFixed(2));
    const draught_risk = Number(risk.toFixed(2));
    const zone = table.zone === "wheelchair_aisle" ? table.zone
      : draught_risk > 0.5 ? (table.y >= 500 ? "cold_entrance" : "cold_window")
      : warmth_score >= warmTarget ? (table.x < 500 ? "warm_heater_1" : "warm_heater_2") : "neutral";
    return { ...table, warmth_score, draught_risk, zone };
  });
}

export function exposure(guests: Guest[], tables: Table[]) {
  const lookup = new Map(tables.map(t => [t.table_id, t]));
  let cold = 0, draught = 0;
  const affected = new Set<string>();
  for (const g of guests) {
    const t = lookup.get(g.current_table_id ?? "");
    if (!t) continue;
    const windy = g.is_elderly && t.draught_risk > riskLimit;
    const chilly = g.prefers_warmth && t.warmth_score < warmTarget;
    if (windy) draught++;
    if (chilly) cold++;
    if (windy || chilly) affected.add(t.table_id);
  }
  return { cold, draught, affected };
}

export function explainSeat(g: Guest, table: Table, guests: Guest[], tables: Map<string, Table>) {
  const family = guests.filter(other => other.family_id === g.family_id && other.guest_id !== g.guest_id);
  const notes = [
    g.is_pinned ? "Pinned to this table." : null,
    g.needs_wheelchair ? "Uses two seat units at a wheelchair-accessible table." : null,
    family.length ? family.filter(other => other.current_table_id === table.table_id).length
      + " of " + family.length + " other family members seated here." : "No other guests in this family group.",
    g.prefers_warmth ? (table.warmth_score >= warmTarget
      ? "Meets the warmth target of 7.5/10." : "Below the preferred warmth of 7.5/10.") : null,
    g.is_elderly ? (table.draught_risk > riskLimit
      ? "Draught risk exceeds the 35% comfort threshold." : "Draught risk is within the 35% comfort threshold.") : null,
  ];
  for (const other of guests) {
    for (const kind of ["guardian", "caregiver"] as const) {
      if (g.relationships?.[kind]?.includes(other.guest_id)) notes.push("Seated with " + other.name + ", their required " + kind + ".");
      if (other.relationships?.[kind]?.includes(g.guest_id)) notes.push("Required " + kind + " for " + other.name + " at this table.");
    }
    if (!g.avoid_guest_ids.includes(other.guest_id) && !other.avoid_guest_ids.includes(g.guest_id)) continue;
    const t = tables.get(other.current_table_id ?? "");
    if (t) notes.push(other.name + " sits at " + t.table_id + ", "
      + Math.hypot(table.x - t.x, table.y - t.y).toFixed(1) + " map units away (minimum 250).");
  }
  return notes.filter(Boolean);
}

/** Test a single move with every other assignment held fixed. */
export function checkMove(g: Guest, target: Table, guests: Guest[], tables: Map<string, Table>) {
  const reasons: string[] = [];
  if (g.is_pinned) reasons.push("This guest is pinned.");
  const seated = guests.filter(other => other.current_table_id === target.table_id);
  const free = target.max_slot_units - seated.reduce((sum, other) => sum + other.seat_units, 0);
  if (free < g.seat_units) reasons.push("Only " + free + " seat units available.");
  if (g.needs_wheelchair && (!target.wheelchair_accessible ||
      seated.filter(other => other.needs_wheelchair).length >= target.max_wheelchairs)) {
    reasons.push("No free wheelchair position.");
  }
  for (const other of guests) {
    const t = tables.get(other.current_table_id ?? "");
    if (!t) continue;
    if (t.table_id !== target.table_id && (["guardian", "caregiver"] as const).some(kind =>
      g.relationships?.[kind]?.includes(other.guest_id) || other.relationships?.[kind]?.includes(g.guest_id))) {
      reasons.push("Must sit with " + other.name + ".");
    }
    if ((g.avoid_guest_ids.includes(other.guest_id) || other.avoid_guest_ids.includes(g.guest_id))
      && Math.hypot(target.x - t.x, target.y - t.y) < 250) {
      reasons.push("Too close to " + other.name + ".");
    }
  }
  return reasons;
}
