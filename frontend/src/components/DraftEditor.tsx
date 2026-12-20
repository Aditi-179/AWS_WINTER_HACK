import { useState, useRef, useLayoutEffect, useMemo, useEffect } from "react";
import { layout } from "@/lib/eventStore";
import { climateTables } from "@/lib/climate";
import { Pin, CheckCircle2, ClipboardCheck, Sparkles } from "lucide-react";
import { GuestImport } from "./GuestUploadModal";
import {
  capacity,
  spaces,
  reviewSetup,
  rosterChairPlan,
  seatingSetup,
  units,
} from "@/lib/roster";
import type { EventState, Guest, Table } from "@/types/seating";

export type Draft = EventState & {
  source: number | null;
  importName?: string;
  // Original venue settings stay separate from the editable import proposal.
  venueTables?: Table[];
  // Retain the venue's unused positions when fitting a smaller guest list.
  reserveTables?: Table[];
};

export function fullHall(draft: Draft): Draft {
  const { reserveTables, ...current } = draft;
  if (!reserveTables?.length) return current;
  return {
    ...current,
    tables: current.tables.concat(reserveTables),
    venueTables: current.venueTables?.concat(reserveTables),
  };
}

function fitChairs(draft: Draft): Draft {
  const venueTables = draft.venueTables ?? draft.tables;
  return { ...draft, venueTables, tables: rosterChairPlan(draft.guests, venueTables) };
}

export function DraftEditor({
  draft,
  change,
  saved,
  generate,
  savedName,
  manual,
  customHall,
}: {
  draft: Draft;
  change: (d: Draft) => void;
  saved?: Guest[];
  generate: () => void;
  savedName?: string;
  manual: () => void;
  customHall: boolean;
}) {
  const [assignments, showAssignments] = useState(false);
  const [checked, setChecked] = useState<Draft>(),
    [pending, setPending] = useState(false);
  const { guests, tables } = draft;
  const venue = draft.venueTables ?? tables;
  const suggested = tables.some((t, i) => t.max_wheelchairs !== venue[i].max_wheelchairs);
  const routes = tables.filter((t, i) => t.wheelchair_accessible && !venue[i].wheelchair_accessible);
  const [editedHall, setEditedHall] = useState(false);
  const fixedHall = useRef(customHall || draft.source !== null);
  const editedTables = useRef(new Set<string>());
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
  async function resize(target = n) {
    if (target < 4 || target > 80 || !Number.isInteger(target) || target === tables.length || loading) return;
    const id = ++request.current;
    setLoading(true);
    setLoadError("");
    try {
      const hall = await layout(target);
      if (id !== request.current) return;
      const current = fullHall(latest.current);
      const byId = new Map((current.venueTables ?? current.tables).map((t) => [t.table_id, t]));
      const common = current.tables.every(
        (t) => t.max_slot_units === current.tables[0].max_slot_units,
      );
      const resized = hall.tables.map((t) => {
        // A new layout has different aisle positions. Only carry over access
        // settings the planner explicitly edited or copied from a saved plan.
        const old = current.source !== null || editedTables.current.has(t.table_id)
          ? byId.get(t.table_id) : undefined;
        return {
          ...t,
          max_slot_units:
            byId.get(t.table_id)?.max_slot_units ??
            (common ? current.tables[0].max_slot_units : t.max_slot_units),
          max_wheelchairs: old?.max_wheelchairs ?? t.max_wheelchairs,
          wheelchair_limit: old?.wheelchair_limit ?? t.wheelchair_limit,
          wheelchair_accessible:
            old?.wheelchair_accessible ?? t.wheelchair_accessible,
        };
      });
      const rebuilt: Draft = { ...current, ...hall, tables: resized, venueTables: undefined };
      if (current.venue?.climate) {
        rebuilt.venue = { ...(hall.venue ?? current.venue), climate: current.venue.climate };
        rebuilt.tables = climateTables(resized, rebuilt.venue, current.venue.climate);
      }
      const next = current.venueTables ? fitChairs(rebuilt) : rebuilt;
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
  function importRoster(guests: Guest[], importName: string | undefined, target: number) {
    setChecked(undefined);
    setCount(String(target));
    setLoadError("");
    if (fixedHall.current || draft.reserveTables?.length) {
      const hall = fullHall(draft);
      const original = hall.venueTables ?? hall.tables;
      if (target <= original.length) {
        // Preserve table coordinates and aisle access for later arrivals.
        change(fitChairs({
          ...hall, guests, importName,
          venueTables: original.slice(0, target),
          reserveTables: original.slice(target),
        }));
        return;
      }
    }
    change(fitChairs({ ...draft, guests, importName }));
    if (target !== tables.length) void resize(target);
  }
  function setTables(next: Table[], manualSpace?: string, uniformSize?: number) {
    const reserveTables = uniformSize === undefined ? draft.reserveTables
      : draft.reserveTables?.map(t => ({ ...t, max_slot_units: uniformSize }));
    if (!draft.venueTables) {
      change({ ...draft, tables: next, reserveTables });
      return;
    }
    const venueTables = venue.map((t, i) => {
      const updated = next[i];
      if (t.table_id === manualSpace) return updated;
      return { ...t, max_slot_units: updated.max_slot_units, wheelchair_limit: updated.wheelchair_limit };
    });
    if (manualSpace) change({ ...draft, tables: next, venueTables, reserveTables });
    else change(fitChairs({ ...draft, venueTables, reserveTables }));
  }
  function roster(guests: Guest[]) {
    const next = { ...draft, guests };
    change(draft.venueTables ? fitChairs(next) : next);
  }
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
            <span>
              {loading ? "Updating layout…" : dirty ? "Layout pending" : (
                <><b>{spaces(tables)}</b> wheelchair spaces{suggested && " proposed"}</>
              )}
            </span>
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
                  fixedHall.current = true;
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
                onChange={(e) => {
                  const size = Number(e.target.value);
                  setTables(tables.map(t => ({ ...t, max_slot_units: size })), undefined, size);
                }}
              />
            </label>
          </div>
          <small id="hall-help">
            One regular chair uses one unit. A wheelchair uses two.
            {!!draft.reserveTables?.length && !dirty && (
              <> {draft.reserveTables.length} additional tables in reserve.</>
            )}
          </small>
          {invalid && <p role="alert">Enter a whole number from 4 to 80.</p>}
          {invalidSize && <p role="alert">Enter 1 to 20 whole seat units per table.</p>}
          {loadError && (
            <p role="alert">
              {loadError} <button onClick={() => void resize()}>Retry</button>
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
          {guests.length > 0 && !dirty && !invalidSize && (setup.wheelchairs > 0 || suggested) && (
            <div className="setup-note" role="status">
              <strong>{guests.length - setup.wheelchairs} regular chairs · {setup.wheelchairs} wheelchair spaces needed</strong>
              {suggested && (
                <>
                  <span>
                    {spaces(venue) === spaces(tables)
                      ? "Wheelchair spaces have moved between tables."
                      : `The draft adjusts wheelchair spaces from ${spaces(venue)} to ${spaces(tables)}.`}
                    {routes.length > 0 && <> Confirm step-free access to {routes.map(t => t.table_id).join(", ")} when you review the swap.</>}
                  </span>
                  <button type="button" onClick={() => change({ ...draft, tables: venue, venueTables: undefined })}>
                    Restore venue settings
                  </button>
                </>
              )}
              {setup.wheelchairs > spaces(tables) && (
                <span role="alert">{setup.wheelchairs - spaces(tables)} more wheelchair spaces required. Check the table sizes and venue limits.</span>
              )}
            </div>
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
                        onChange={(e) => {
                          setEditedHall(true);
                          editedTables.current.add(t.table_id);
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
                            k === "max_wheelchairs" ? t.table_id : undefined,
                          );
                        }}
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
                        setEditedHall(true);
                        editedTables.current.add(t.table_id);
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
          tables={draft.reserveTables?.length ? venue.concat(draft.reserveTables) : venue}
          keepLayout={editedHall}
          resizePending={dirty || loading}
          importName={draft.importName}
          apply={importRoster}
          saved={
            saved
              ? () => importRoster(structuredClone(saved), savedName, tables.length)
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
          {canCheck && !ready && <small>Select Check Feasibility to enable Generate Seating.</small>}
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
