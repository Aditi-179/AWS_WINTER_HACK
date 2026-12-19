import { useState } from "react";
import { GuestImport, Totals } from "./GuestUploadModal";
import { capacity, spaces, reviewSetup, seatingSetup } from "@/lib/roster";
import type { EventState, Guest, Table } from "@/types/seating";

export type Draft = EventState & { source: number | null };
export function DraftEditor({
  draft,
  change,
  saved,
  generate,
  resize,
  manual,
}: {
  draft: Draft;
  change: (d: Draft) => void;
  saved?: Guest[];
  generate: () => void;
  resize: (n: number) => void;
  manual: () => void;
}) {
  const [assignments, showAssignments] = useState(false);
  const [checked, setChecked] = useState<Draft>(),
    [pending, setPending] = useState(false);
  const { guests, tables } = draft;
  const { errors, warnings } = reviewSetup(guests, tables);
  const setup = seatingSetup(tables, guests);
  const setTables = (tables: Table[]) => change({ ...draft, tables });
  const roster = (guests: Guest[]) => change({ ...draft, guests });
  return (
    <>
      <div className="columns">
        <section id="hall">
          <h3>Banquet hall</h3>
          <p>
            {tables.length} tables · {capacity(tables)} seat units ·{" "}
            {spaces(tables)} accessible positions
          </p>
          {guests.length > 0 && setup.wheelchairs <= spaces(tables) && (
            <p
              className="rounded-lg bg-[var(--sky-light)] p-3"
              aria-live="polite"
            >
              <b>
                {setup.wheelchairs} wheelchair spaces in use · {setup.standard}{" "}
                regular chairs
              </b>
              <br />
              Each wheelchair uses two seat units.{" "}
              {setup.returned > 0 &&
                `${setup.returned / 2} unused wheelchair positions allow ${setup.returned} of those regular chairs.`}
            </p>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              resize(Number(new FormData(e.currentTarget).get("count")));
            }}
          >
            <label>
              Table count (4–80)
              <input
                key={tables.length}
                name="count"
                type="number"
                min="4"
                max="80"
                defaultValue={tables.length}
                required
              />
            </label>
            <button>Rebuild layout</button>{" "}
            <small>Restores standard table settings. Keeps guests.</small>
          </form>
          <label>
            Seat units per table
            <input
              type="number"
              min="1"
              max="20"
              value={
                tables.every(
                  (t) => t.max_slot_units === tables[0].max_slot_units,
                )
                  ? tables[0].max_slot_units
                  : ""
              }
              placeholder="Mixed capacities"
              onChange={(e) =>
                setTables(
                  tables.map((t) => ({
                    ...t,
                    max_slot_units: Number(e.target.value),
                  })),
                )
              }
            />
          </label>
          <details>
            <summary>Adjust individual tables and accessibility</summary>
            <div className="scroll">
              {tables.map((t) => (
                <div key={t.table_id} className="line">
                  {t.table_id}
                  {(["max_slot_units", "max_wheelchairs"] as const).map((k) => (
                    <label key={k}>
                      {k === "max_slot_units" ? "Units" : "Wheelchairs"}
                      <input
                        aria-label={t.table_id + " " + k}
                        type="number"
                        min={0}
                        value={t[k]}
                        onChange={(e) =>
                          setTables(
                            tables.map((x) =>
                              x === t
                                ? {
                                    ...x,
                                    [k]: Number(e.target.value),
                                    ...(k === "max_wheelchairs"
                                      ? {
                                          wheelchair_accessible:
                                            Number(e.target.value) > 0,
                                        }
                                      : {}),
                                  }
                                : x,
                            ),
                          )
                        }
                      />
                    </label>
                  ))}
                </div>
              ))}
            </div>
          </details>
          <h3>Draft roster</h3>
          <Totals guests={guests} />
          {saved && (
            <button onClick={() => roster(structuredClone(saved))}>
              Use saved guest list
            </button>
          )}{" "}
          <button onClick={manual}>Families & relationships</button>
          {guests.some((g) => g.is_pinned || g.current_table_id) && (
            <details
              onToggle={(e) => showAssignments(e.currentTarget.open)}
              open={guests.some(
                (g) =>
                  (g.current_table_id || g.is_pinned) &&
                  !tables.some((t) => t.table_id === g.current_table_id),
              )}
            >
              <summary>Assignments and pins</summary>
              <div className="scroll">
                {assignments &&
                  guests.map((g) => (
                    <label key={g.guest_id}>
                      {g.name} · {g.guest_id} {g.is_pinned ? "Pinned" : ""}{" "}
                      {g.current_table_id}
                      <select
                        value={g.current_table_id ?? ""}
                        onChange={(e) =>
                          roster(
                            guests.map((x) =>
                              x === g
                                ? {
                                    ...x,
                                    current_table_id: e.target.value || null,
                                    is_pinned: !!e.target.value,
                                  }
                                : x,
                            ),
                          )
                        }
                      >
                        <option value="">Release assignment</option>
                        {tables.map((t) => (
                          <option key={t.table_id}>{t.table_id}</option>
                        ))}
                      </select>
                    </label>
                  ))}
              </div>
            </details>
          )}
        </section>
        <GuestImport
          guests={guests}
          tables={tables}
          apply={roster}
          pending={(value) => {
            setPending(value);
            setChecked(undefined);
          }}
        />
      </div>
      <section aria-live="polite">
        {checked === draft && (
          <>
            {errors.map((s) => (
              <p role="alert" key={s}>
                {s}{" "}
                <a
                  href={
                    /capacity|units|positions|limits/.test(s)
                      ? "#hall"
                      : "#roster"
                  }
                >
                  Review inputs
                </a>
              </p>
            ))}
            {warnings.map((s) => (
              <p key={s}>Warning · {s}</p>
            ))}
            {!errors.length && (
              <p>
                <b>Ready to optimize</b> · The solver will check whether a
                complete arrangement exists.
              </p>
            )}
          </>
        )}
        <button disabled={pending} onClick={() => setChecked(draft)}>
          Check Feasibility
        </button>{" "}
        <button
          className="primary"
          disabled={pending || checked !== draft || !!errors.length}
          onClick={generate}
        >
          Generate Seating
        </button>
      </section>
    </>
  );
}
