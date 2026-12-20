import type { Plan } from "@/lib/events";
import { capacity, units, chairs, spaces, seatingSetup, tableUsage } from "@/lib/roster";
import { computeEventMetrics } from "@/lib/eventStore";
import { ShieldCheck, Timer } from "lucide-react";
export function TopScoreboard({
  plan,
  proposed,
}: {
  plan: Plan;
  proposed: boolean;
}) {
  const { tables, guests, moves, removed } = plan;
  const { active, reserve, counts } = tableUsage(tables, guests);
  const setup = seatingSetup(active, guests);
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
              kind.replace("parent_child", "parent and child") +
              " seated separately",
          );
      }
  }
  return (
    <>
      <div className="plan-summary">
        <b className={proposed ? "badge" : "badge approved"}>
          {proposed ? "Proposed" : "Approved"} v{plan.version}
        </b>
        <span><b>{guests.length}</b> guests</span>
        <span><b>{active.length}/{tables.length}</b> tables in use</span>
        <span><b>{units(guests)}/{capacity(active)}</b> seat units</span>
        <span><b>{chairs(guests)}/{spaces(active)}</b> wheelchair spaces</span>
        {metrics.elderly_warmth_requested != null && metrics.elderly_warmth_requested > 0 && (
          <span><b>{metrics.elderly_warmth_met}/{metrics.elderly_warmth_requested}</b> warmth requests met for older guests</span>
        )}
      </div>
      <details className="report">
        <summary>Plan details & changes</summary>
        <section aria-label="Seating summary">
          <span className="eyebrow">{proposed ? "Proposed seating" : "Approved seating"} · Version {plan.version}</span>
          <h3>
            {guests.length > 0 && metrics.satisfaction_percent != null &&
              <>{metrics.satisfaction_percent}% satisfaction ·{" "}</>}
            {metrics.stability_percent.toFixed(1)}% stability
          </h3>
          {guests.length > 0 && metrics.family_cohesion_percent != null && (
            <p>
              {metrics.family_cohesion_percent}% family seating score ·{" "}
              {metrics.elderly_comfort_percent}% {metrics.elderly_warmth_requested == null
                ? "of older guests away from draughts" : "older guest comfort"} ·{" "}
              {metrics.utilization_percent}% of venue capacity used
            </p>
          )}
          {metrics.satisfaction_percent != null && guests.length > 0 && (
            <small>
              The family score accounts for groups too large for one table.
              Satisfaction also considers relationships, warmth and comfort.
              Stability shows how many returning guests kept their table.
              {metrics.elderly_warmth_requested != null && (
                <> Older guest comfort counts guests away from draughts whose warmth requests are met.
                The solver prioritizes draught protection, then warmth requests from older guests and wheelchair users.</>
              )}
            </small>
          )}
          <p>
            {metrics.uncle_conflicts} conflicts ·{" "}
            {metrics.wheelchair_violations} access violations ·{" "}
            {metrics.elderly_in_draught} older guests near a draught
          </p>
      <div className="verification-strip" aria-label="Seating checks" role="group">
        {plan.verification && <strong><ShieldCheck size={16} aria-hidden /> Rules verified</strong>}
        <span>{metrics.uncle_conflicts} conflicts</span>
        <span>{metrics.wheelchair_violations} access violations</span>
        <span className={metrics.elderly_in_draught ? "comfort-warning" : undefined}>
          {metrics.elderly_in_draught} older guests in draughts
        </span>
        <span>{metrics.moved_existing_count} existing guests moved</span>
        {plan.verification && <span><Timer size={15} aria-hidden /> Solver {plan.verification.solveMs} ms · Round trip {plan.verification.requestMs} ms</span>}
      </div>
          <details><summary>Guests per table ({active.length} of {tables.length} tables occupied)</summary>
            <ul>{active.map(t => <li key={t.table_id}>{t.label} · {counts.get(t.table_id)} guests</li>)}</ul>
          </details>
          <h3>Hall setup</h3>
          {reserve.length > 0 && (
            <p className="setup-note">
              <strong>{reserve.length} in reserve · {capacity(reserve)} seat units</strong>
              <span>{reserve.map(t => t.table_id).join(", ")}</span>
              Empty tables return automatically when guests are assigned to them.
              The full hall has {capacity(tables)} seat units.
            </p>
          )}
          {plan.scenario && <p>{plan.scenario}</p>}
          {plan.verification && <p>The solver verified assignments, table capacity, wheelchair access and limits, pins, required companions and guest separation. Warmth and draughts are comfort preferences.</p>}
          <p>
            {setup.wheelchairs} wheelchair spaces in use · {setup.standard} regular chairs
            {" "}({setup.vacant} vacant).
            {setup.returned > 0 &&
              ` This includes ${setup.returned} chairs in ${setup.returned / 2} unused wheelchair positions.`}
          </p>
          <p>{plan.summary}</p>
          <details>
            <summary>Unmet preferences · {misses.size}</summary>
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
