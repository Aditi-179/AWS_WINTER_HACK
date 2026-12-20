import { useMemo, useState } from "react";
import { Flame, Wind, Users, RotateCcw, ArrowRight } from "lucide-react";
import { climateTables, exposure, type Climate } from "@/lib/climate";
import { capacity, tableUsage, units } from "@/lib/roster";
import type { Plan } from "@/lib/events";
import type { StructuredDelta, Table, VenueMetadata } from "@/types/seating";
import { DEFAULT_VENUE, FloorMap } from "./FloorMap";

const sampleFamily = { name: "Verma", size: "5", older: "1", wheelchair: "1" };

export type Scenario = {
  tables: Table[];
  venue: VenueMetadata;
  description: string;
  delta: StructuredDelta;
};

export function Simulation({ plan, run, busy, clearError }: {
  plan: Plan;
  run: (scenario: Scenario) => void;
  busy: boolean;
  clearError: () => void;
}) {
  const venue = plan.venue ?? DEFAULT_VENUE;
  const [levels, setLevels] = useState<Climate>(venue.climate ?? {});
  const [arrival, setArrival] = useState(false);
  const [family, setFamily] = useState(sampleFamily);
  const size = Number(family.size);
  const wheelchair = Number(family.wheelchair);
  const older = Number(family.older);
  const room = 800 - plan.guests.length;
  const { active, reserve } = tableUsage(plan.tables, plan.guests);
  const demand = units(plan.guests) + size + wheelchair;
  const shortage = demand - capacity(plan.tables);
  const validFamily = family.name.trim() && Number.isInteger(size) && size >= 1 && size <= room &&
    [family.older, family.wheelchair].every(value => value !== "" && Number.isInteger(Number(value))
      && Number(value) >= 0 && Number(value) <= size);
  const heater = venue.heaters.find(p => (venue.climate?.[p.id] ?? 100) > 0);
  const door = venue.doors.find(p => (venue.climate?.[p.id] ?? 100) < 200);
  const sources = [
    ...venue.heaters.map(p => ({ ...p, label: "Heater", max: 100 })),
    ...venue.doors.map(p => ({ ...p, label: "Door", max: 200 })),
    ...venue.windows.map(p => ({ ...p, label: "Window", max: 200 })),
  ];
  const changes = sources.filter(p => (levels[p.id] ?? 100) !== (venue.climate?.[p.id] ?? 100));
  const weather = !arrival && changes.length > 0;
  const tables = useMemo(() => weather ? climateTables(plan.tables, venue, levels) : plan.tables,
    [weather, levels, plan.tables, venue]);
  const before = exposure(plan.guests, plan.tables);
  const after = exposure(plan.guests, tables);
  const preview = weather ? { ...venue, climate: levels } : venue;
  const description = arrival ? family.name.trim() + " family · " + size + " arriving · " + wheelchair + " wheelchair spaces"
    : changes.map(p => p.label + " " + p.id + " at " + levels[p.id] + "%").join(" · ");
  function edit(next: Climate, late = false) {
    clearError();
    setLevels(next);
    setArrival(late);
  }
  function simulate() {
    const delta = arrival ? { add_families: [{
      family_name: family.name.trim(), num_guests: size, wheelchair_count: wheelchair,
      elderly_count: older, prefers_warmth: true,
    }] } : {};
    run({ tables, venue: preview, description, delta });
  }
  return (
    <div className="scenario-grid">
      <fieldset className="scenario-controls" disabled={busy}>
        <span className="eyebrow">Approved v{plan.version} · What if?</span>
        <h2>Simulate an emergency</h2>
        <p>Choose a scenario or adjust the room. Your approved plan stays unchanged until you save.</p>
        <div className="scenario-actions">
          {heater && <button aria-pressed={!arrival && levels[heater.id] === 0}
            onClick={() => edit({ ...venue.climate, [heater.id]: 0 })}>
            <Flame size={16} aria-hidden /> Heater failure
          </button>}
          {door && <button aria-pressed={!arrival && levels[door.id] === 200}
            onClick={() => edit({ ...venue.climate, [door.id]: 200 })}>
            <Wind size={16} aria-hidden /> Open door
          </button>}
          <button aria-pressed={arrival} onClick={() => edit(venue.climate ?? {}, true)}>
            <Users size={16} aria-hidden /> Late family
          </button>
          <button onClick={() => { setFamily(sampleFamily); edit(venue.climate ?? {}); }}><RotateCcw size={15} aria-hidden /> Reset</button>
        </div>
        {arrival ? <div className="scenario-family">
          <h3>Late arrivals</h3>
          <p>Use the sample family or enter your own. Everyone in this group requests warmth.</p>
          <label>Family name
            <input value={family.name} onChange={e => {
              clearError();
              setFamily({ ...family, name: e.target.value });
            }} />
          </label>
          {(["size", "older", "wheelchair"] as const).map(key => (
            <label key={key}>
              {{size: "Total guests", older: "Older guests", wheelchair: "Wheelchair users"}[key]}
              <input type="number" min={key === "size" ? 1 : 0} max={key === "size" ? room : size}
                value={family[key]} onChange={e => {
                  clearError();
                  setFamily({ ...family, [key]: e.target.value });
                }} />
            </label>
          ))}
          <p>Counts overlap. The first guests listed as older also get wheelchair spaces, up to the number requested.</p>
          <p role="status" className="scenario-impact">
            {validFamily ? (plan.guests.length + size) + " guests in total · " + (size + wheelchair) + " extra seat units"
              : room < 1 ? "This event has reached the 800-guest limit."
              : !family.name.trim() ? "Enter a family name."
              : "Use whole numbers. Add 1–" + room + " guests and keep both counts within that total."}
            {validFamily && shortage > 0 && (
              <strong>Over the hall limit by {shortage} seat {shortage === 1 ? "unit" : "units"}. Increase capacity in the draft.</strong>
            )}
            {validFamily && shortage <= 0 && demand > capacity(active) && (
              <strong>More tables needed. Up to {reserve.length} available in reserve.</strong>
            )}
          </p>
        </div> : <>
          <h3>Heating & draughts</h3>
          <p>100% is the standard setting. Increase door or window draughts to model a wider opening.</p>
          {sources.map(p => (
            <label key={p.id}>
              <span>{p.label} {p.id}</span>
              <input type="range" min={0} max={p.max} step={10}
                aria-label={p.label + " " + p.id} value={levels[p.id] ?? 100}
                onChange={e => edit({ ...levels, [p.id]: e.target.valueAsNumber })} />
              <b>{levels[p.id] ?? 100}%</b>
            </label>
          ))}
          <div className="scenario-impact" role="status">
            <strong>Estimated impact before reseating</strong>
            <p>Older guests in draughts <b>{before.draught} → {after.draught}</b></p>
            <p>Warmth preferences unmet <b>{before.cold} → {after.cold}</b></p>
            <small>{after.affected.size ? "Check " + Array.from(after.affected).join(", ") : "No guests affected"}.</small>
          </div>
        </>}
        <button className="primary" disabled={arrival ? !validFamily : !weather} onClick={simulate}>
          {busy ? "Checking seats…" : "Run simulation"} <ArrowRight size={16} aria-hidden />
        </button>
      </fieldset>
      <div className="scenario-venue">
        <div className="scenario-baseline">
          <strong>Approved v{plan.version}</strong>
          <span>{plan.guests.length} guests</span>
          <span>{active.length} tables in use · {reserve.length} in reserve</span>
          {plan.verification && <span>Rules verified · Solver {plan.verification.solveMs} ms</span>}
          {plan.metrics && <span>{plan.metrics.uncle_conflicts} conflicts · {plan.metrics.wheelchair_violations} access violations</span>}
        </div>
        <FloorMap climatePreview tables={tables} guests={plan.guests}
          venue={preview} movedGuests={[]} isPreviewMode={false} />
      </div>
    </div>
  );
}
