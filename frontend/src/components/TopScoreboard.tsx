import type { Plan } from "@/lib/events";
import { capacity, units, chairs, spaces, seatingSetup } from "@/lib/roster";
import { computeEventMetrics } from "@/lib/eventStore";
export function TopScoreboard({
  plan,
  proposed,
}: {
  plan: Plan;
  proposed: boolean;
}) {
  const { tables, guests, moves, removed } = plan;
  const setup = seatingSetup(tables, guests);
  const metrics = plan.metrics ?? computeEventMetrics(tables, guests);
  const misses = new Set<string>();
  const byId = new Map(guests.map((g) => [g.guest_id, g]));
  for (const g of guests) {
    if (
      g.prefers_warmth &&
      tables.some(
        (t) => t.table_id === g.current_table_id && t.warmth_score < 7.5,
      )
    )
      misses.add(g.name + " · away from warm zone");
    for (const [kind, ids] of Object.entries(g.relationships ?? {}))
      for (const id of ids) {
        const other = byId.get(id);
        if (other && other.current_table_id !== g.current_table_id)
          misses.add(
            [g.name, other.name].sort().join(" & ") +
              " · " +
              kind +
              " seated separately",
          );
      }
  }
  return (
    <>
      <span>
        {proposed ? "Proposed" : "Approved"} v{plan.version} · {guests.length}{" "}
        guests · {units(guests)}/{capacity(tables)} units · {chairs(guests)}/
        {spaces(tables)} wheelchair spaces
      </span>
      <details className="report">
        <summary>Plan details & changes</summary>
        <section>
          <h3>
            {guests.length > 0 && metrics.satisfaction_percent != null &&
              <>{metrics.satisfaction_percent}% satisfaction ·{" "}</>}
            {metrics.stability_percent.toFixed(1)}% stability
          </h3>
          {guests.length > 0 && metrics.family_cohesion_percent != null && (
            <p>
              {metrics.family_cohesion_percent}% family cohesion ·{" "}
              {metrics.elderly_comfort_percent}% elderly comfort ·{" "}
              {metrics.utilization_percent}% capacity used
            </p>
          )}
          {metrics.satisfaction_percent != null && guests.length > 0 && (
            <small>
              Satisfaction combines family seating, requested relationships, warmth and
              elderly comfort. Stability counts returning guests who kept their table.
            </small>
          )}
          <p>
            {metrics.uncle_conflicts} conflicts ·{" "}
            {metrics.wheelchair_violations} access violations ·{" "}
            {metrics.elderly_in_draught} elderly in draught
          </p>
          <h3>Hall setup</h3>
          <p>
            {setup.wheelchairs} wheelchair spaces in use · {setup.standard} regular chairs
            {" "}({setup.vacant} vacant).
            {setup.returned > 0 &&
              ` This includes ${setup.returned} chairs in ${setup.returned / 2} unused wheelchair positions.`}
          </p>
          <p>{plan.summary}</p>
          <details>
            <summary>Preference gaps · {misses.size}</summary>
            {[...misses].map((s) => (
              <p key={s}>{s}</p>
            ))}
          </details>
          <h3>
            {moves.filter((m) => m.from_table_id).length} moved ·{" "}
            {moves.filter((m) => !m.from_table_id).length} new ·{" "}
            {removed.length} removed
          </h3>
          {removed.map((s) => (
            <p key={s}>Removed · {s}</p>
          ))}
          {moves.map((m) => (
            <p key={m.guest_id}>
              {m.name} ({m.guest_id}) · {m.from_table_id ?? "New"} →{" "}
              {m.to_table_id} {m.reason}
            </p>
          ))}
        </section>
      </details>
    </>
  );
}
