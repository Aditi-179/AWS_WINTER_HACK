import { useMemo, useState } from "react";
import { Flame, Wind, Users, RotateCcw, ArrowRight } from "lucide-react";
import { climateTables, exposure, type Climate } from "@/lib/climate";
import type { Plan } from "@/lib/events";
import type { StructuredDelta, Table, VenueMetadata } from "@/types/seating";
import { DEFAULT_VENUE, FloorMap } from "./FloorMap";

export type Scenario = {
  tables: Table[];
  venue: VenueMetadata;
  description: string;
  delta: StructuredDelta;
  weather: boolean;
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
  const description = arrival ? "Five late arrivals including one wheelchair user"
    : changes.map(p => p.label + " " + p.id + " at " + levels[p.id] + "%").join(" · ");
  function edit(next: Climate, late = false) {
    clearError();
    setLevels(next);
    setArrival(late);
  }
  function simulate() {
    const delta = arrival ? { add_families: [{
      family_name: "Verma", num_guests: 5, wheelchair_count: 1,
      elderly_count: 1, prefers_warmth: true,
    }] } : {};
    run({ tables, venue: preview, description, delta, weather });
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
          <button onClick={() => edit(venue.climate ?? {})}><RotateCcw size={15} aria-hidden /> Reset</button>
        </div>
        {arrival ? <p>Add five members of the Verma family, including one wheelchair user. They need six seat units.</p> : <>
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
        <button className="primary" disabled={!weather && !arrival} onClick={simulate}>
          {busy ? "Checking seats…" : "Run simulation"} <ArrowRight size={16} aria-hidden />
        </button>
      </fieldset>
      <FloorMap climatePreview tables={tables} guests={plan.guests}
        venue={preview} movedGuests={[]} isPreviewMode={false} />
    </div>
  );
}
