import { useState, useRef, useLayoutEffect, useMemo, useEffect } from "react";
import { layout } from "@/lib/eventStore";
import { climateTables } from "@/lib/climate";
import { Pin, CheckCircle2, ClipboardCheck, Sparkles } from "lucide-react";
import { GuestImport } from "./GuestUploadModal";
import {
  capacity,
  spaces,
  reviewSetup,
  seatingSetup,
  units,
} from "@/lib/roster";
import type { EventState, Guest, Table } from "@/types/seating";

export type Draft = EventState & { source: number | null; importName?: string };
export function DraftEditor({
  draft,
  change,
  saved,
  generate,
  savedName,
  manual,
}: {
  draft: Draft;
  change: (d: Draft) => void;
  saved?: Guest[];
  generate: () => void;
  savedName?: string;
  manual: () => void;
}) {
  const [assignments, showAssignments] = useState(false);
  const [checked, setChecked] = useState<Draft>(),
    [pending, setPending] = useState(false);
  const { guests, tables } = draft;
  const [count, setCount] = useState(String(tables.length));
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [search, setSearch] = useState("");
  const latest = useRef(draft);
  const request = useRef(0);
  const checkAfterResize = useRef(false);
  useLayoutEffect(() => {
    latest.current = draft;
  }, [draft]);
  useLayoutEffect(
    () => () => {
      request.current++;
    },
    [],
  );
  const n = Number(count);
  const invalid = !Number.isInteger(n) || n < 4 || n > 80;
  const dirty = n !== tables.length;
  const blocked = dirty || loading || pending;
  const { errors, warnings, canFindAlternatives: alternatives } = useMemo(
    () => reviewSetup(guests, tables),
    [guests, tables],
  );
  const setup = seatingSetup(tables, guests);
  const uniform = tables.every(
    (t) => t.max_slot_units === tables[0].max_slot_units,
  );
  const perTable = tables[0].max_slot_units;
  const invalidSize = uniform && (!Number.isInteger(perTable) || perTable < 1 || perTable > 20);
  const canCheck = !invalid && !invalidSize && !pending && guests.length > 0;
  // Mixed layouts need the actual table IDs before capacity can be calculated.
  const total = invalid || invalidSize || (dirty && !uniform)
    ? null
    : uniform ? n * perTable : capacity(tables);
  const needed = units(guests);
  const ready = checked === draft && !blocked && !errors.length;
  useEffect(() => {
    if (checked === draft && errors.length)
      document.getElementById("feasibility")?.scrollIntoView({ block: "center" });
  }, [checked, draft, errors]);
  const canFindAlternatives = checked === draft && !blocked && alternatives;
  const obsolete = (g: Guest) =>
    !!g.current_table_id &&
    !tables.some((t) => t.table_id === g.current_table_id);
  const releasable = guests.filter((g) => obsolete(g) && !g.is_pinned);
  async function resize() {
    if (invalid || !dirty || loading) return;
    const id = ++request.current;
    setLoading(true);
    setLoadError("");
    try {
      const hall = await layout(n);
      if (id !== request.current) return;
      const current = latest.current;
      const byId = new Map(current.tables.map((t) => [t.table_id, t]));
      const common = current.tables.every(
        (t) => t.max_slot_units === current.tables[0].max_slot_units,
      );
      const resized = hall.tables.map((t) => {
        const old = byId.get(t.table_id);
        // Coordinates and comfort scores come from the rebuilt hall.
        return {
          ...t,
          max_slot_units:
            old?.max_slot_units ??
            (common ? current.tables[0].max_slot_units : t.max_slot_units),
          max_wheelchairs: old?.max_wheelchairs ?? t.max_wheelchairs,
          wheelchair_limit: old?.wheelchair_limit ?? t.wheelchair_limit,
          wheelchair_accessible:
            old?.wheelchair_accessible ?? t.wheelchair_accessible,
        };
      });
      const next: Draft = { ...current, ...hall, tables: resized };
      if (current.venue?.climate) {
        next.venue = { ...(hall.venue ?? current.venue), climate: current.venue.climate };
        next.tables = climateTables(resized, next.venue, current.venue.climate);
      }
      change(next);
      if (checkAfterResize.current) setChecked(next);
    } catch {
      if (id === request.current)
        setLoadError(
          "Could not update the hall. Your existing layout is still available.",
        );
    } finally {
      if (id === request.current) {
        checkAfterResize.current = false;
        setLoading(false);
      }
    }
  }
  const setTables = (tables: Table[]) => change({ ...draft, tables });
  const roster = (guests: Guest[]) => change({ ...draft, guests });
  return (
    <>
      <div className="columns">
        <section id="hall">
          <h3><span aria-hidden="true">01</span>Banquet hall</h3>
          <div className="hall-stats" role="status">
            <strong>
              {invalid ? "Check table count" : <><b>{n}</b> tables</>}
            </strong>
            {total !== null && <span><b>{total}</b> seat units</span>}
            <span>{loading ? "Updating layout…" : dirty ? "Layout pending" : <><b>{spaces(tables)}</b> wheelchair spaces</>}</span>
          </div>
          <div className="hall-fields">
            <label>
              Tables (4–80)
              <input
                name="count"
                type="number"
                min={4}
                max={80}
                required
                value={count}
                aria-invalid={invalid}
                aria-describedby="hall-help"
                onChange={(e) => {
                  request.current++;
                  checkAfterResize.current = false;
                  setLoading(false);
                  setLoadError("");
                  setCount(e.target.value);
                  setChecked(undefined);
                }}
                onBlur={() => void resize()}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    e.currentTarget.blur();
                  }
                }}
              />
            </label>
            <label>
              Units per table (1–20)
              <input
                type="number"
                min={1}
                max={20}
                aria-invalid={invalidSize}
                aria-describedby="hall-help"
                value={uniform ? tables[0].max_slot_units || "" : ""}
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
          </div>
          <small id="hall-help">
            One regular chair uses one unit. A wheelchair uses two.
          </small>
          {invalid && <p role="alert">Enter a whole number from 4 to 80.</p>}
          {invalidSize && <p role="alert">Enter 1 to 20 whole seat units per table.</p>}
          {loadError && (
            <p role="alert">
              {loadError} <button onClick={resize}>Retry</button>
            </p>
          )}
          {(invalid || loadError) && (
            <button
              onClick={() => {
                setCount(String(tables.length));
                setLoadError("");
              }}
            >
              Keep {tables.length} tables
            </button>
          )}
          {guests.length > 0 && !dirty && !invalidSize && setup.wheelchairs > 0 && (
            <p className="setup-note">
              {setup.wheelchairs} wheelchair spaces needed · {setup.standard}{" "}
              regular chairs possible
              {setup.returned > 0 && (
                <>
                  <br />
                  Includes {setup.returned} chairs in unused wheelchair space.
                </>
              )}
            </p>
          )}
          <details>
            <summary>Adjust individual tables and accessibility</summary>
            <small>
              Set a venue limit to cap wheelchair swaps. Leave it blank to review
              extra positions on accessible tables before approval.
            </small>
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
                        min={k === "max_slot_units" ? 1 : 0}
                        max={
                          k === "max_slot_units"
                            ? 20
                            : Math.floor(t.max_slot_units / 2)
                        }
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
                  <label>
                    Venue limit
                    <input
                      aria-label={t.table_id + " venue wheelchair limit"}
                      type="number"
                      min={t.max_wheelchairs}
                      max={Math.floor(t.max_slot_units / 2)}
                      placeholder="Review"
                      value={t.wheelchair_limit ?? ""}
                      onChange={(e) => {
                        const limit = e.target.value;
                        setTables(tables.map((x) => x === t ? {
                          ...x, wheelchair_limit: limit === "" ? null : Number(limit),
                        } : x));
                      }}
                    />
                  </label>
                </div>
              ))}
            </div>
          </details>
          {releasable.length > 0 && (
            <p role="alert">
              {releasable.length} guests have a table that no longer exists.{" "}
              <button
                onClick={() =>
                  roster(
                    guests.map((g) =>
                      obsolete(g) && !g.is_pinned
                        ? { ...g, current_table_id: null }
                        : g,
                    ),
                  )
                }
              >
                Release obsolete assignments
              </button>
            </p>
          )}
          {!!guests.length && (
            <details
              onToggle={(e) => showAssignments(e.currentTarget.open)}
              open={guests.some(
                (g) =>
                  (g.current_table_id || g.is_pinned) &&
                  !tables.some((t) => t.table_id === g.current_table_id),
              )}
            >
              <summary>Guest assignments and pins</summary>
              <input
                type="search"
                aria-label="Find a guest"
                placeholder="Find by name or guest ID"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <small>Choosing a table pins the guest there.</small>
              <div className="scroll assignment-list">
                {assignments &&
                  guests
                    .filter((g) =>
                      (g.name + " " + g.guest_id)
                        .toLowerCase()
                        .includes(search.toLowerCase().trim()),
                    )
                    .slice()
                    .sort((a, b) => Number(obsolete(b)) - Number(obsolete(a)))
                    .map((g) => (
                      <label key={g.guest_id}>
                        <span>
                          {g.name} <small>{g.guest_id}</small>
                          {g.is_pinned && <b><Pin size={13} aria-hidden /> Pinned</b>}
                        </span>
                        <select
                          aria-label={`Table for ${g.name} (${g.guest_id})`}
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
                          {obsolete(g) && (
                            <option disabled value={g.current_table_id!}>
                              Table removed
                            </option>
                          )}
                          <option value="">
                            {g.current_table_id
                              ? "Release assignment"
                              : "Unassigned"}
                          </option>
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
          importName={draft.importName}
          apply={(guests, importName) =>
            change({ ...draft, guests, importName })
          }
          saved={
            saved
              ? () =>
                  change({
                    ...draft,
                    guests: structuredClone(saved),
                    importName: savedName,
                  })
              : undefined
          }
          manual={manual}
          pending={(value) => {
            checkAfterResize.current = false;
            setPending(value);
            setChecked(undefined);
          }}
        />
      </div>
      <div id="feasibility" aria-live="polite">
        {checked === draft && !!errors.length && <h3>Review your seating</h3>}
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
          </>
        )}
      </div>
      <div className="draft-actions">
        <div role="status">
          <strong>
            {pending
              ? "Review the selected file"
              : invalid || invalidSize || loadError
                ? "Review your hall settings"
                : !guests.length
                  ? "Add guests to get started"
                  : canFindAlternatives
                    ? "Check for verified alternatives"
                  : ready
                    ? "Ready to generate seating"
                    : checked === draft
                      ? "Fix the issues listed above"
                      : loading ? "Updating the hall…" : "Check whether everyone fits"}
          </strong>
          <small>
            {pending
              ? "Confirm or cancel the import to continue."
              : !guests.length
                ? "Upload a CSV or add a family."
                : total === null
                  ? `${needed} seat units needed`
                  : `${needed} of ${total} seat units needed · ${Math.abs(total - needed)} ${needed > total ? "short" : "spare"}`}
          </small>
        </div>
        <div>
          <button
            className={!ready && canCheck ? "primary" : ""}
            disabled={!canCheck || ready}
            onClick={() => {
              // Clicking directly from the count input also triggers its blur.
              if (dirty) {
                checkAfterResize.current = true;
                if (!loading) void resize();
              } else setChecked(draft);
            }}
          >
            {ready ? <CheckCircle2 size={16} /> : <ClipboardCheck size={16} />}{" "}
            {ready ? "Feasibility checked" : "Check Feasibility"}
          </button>{" "}
          <button
            className={ready || canFindAlternatives ? "primary" : ""}
            disabled={!ready && !canFindAlternatives}
            onClick={generate}
          >
            <Sparkles size={16} />
            {canFindAlternatives ? "Find alternatives" : "Generate Seating"}
          </button>
        </div>
      </div>
    </>
  );
}
