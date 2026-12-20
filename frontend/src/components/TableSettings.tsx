import { useState } from "react";
import { Armchair, Accessibility, Minus, Plus } from "lucide-react";
import type { Table } from "@/types/seating";

type Field = "max_slot_units" | "max_wheelchairs" | "wheelchair_limit";
const labels: Record<Field, string> = {
  max_slot_units: "Seat units", max_wheelchairs: "Wheelchair spaces", wheelchair_limit: "Venue wheelchair limit",
};

function selectedIds(input: string, tables: Table[]) {
  const ids = new Set<string>();
  const known = new Map(tables.map(t => [t.table_id.toUpperCase(), t.table_id]));
  for (const part of input.toUpperCase().split(",")) {
    const token = part.trim();
    if (known.has(token)) { ids.add(known.get(token)!); continue; }
    const range = /^T?(\d+)(?:\s*-\s*T?(\d+))?$/.exec(token);
    if (!range) return null;
    const first = Number(range[1]), last = Number(range[2] ?? range[1]);
    if (last < first || last - first >= tables.length) return null;
    for (let n = first; n <= last; n++) {
      const id = known.get("T" + n);
      if (!id) return null;
      ids.add(id);
    }
  }
  return ids;
}

type Props = {
  tables: Table[];
  disabled: boolean;
  apply: (next: Table[], ids: Set<string>, spacesChanged: boolean) => void;
};

function Counter({ label, count, less, more, change, wheelchairs = false }: {
  label: string; count: number; less: boolean; more: boolean;
  change: (step: number) => void; wheelchairs?: boolean;
}) {
  const Icon = wheelchairs ? Accessibility : Armchair;
  return <div className="seat-counter">
    <span><Icon size={19} aria-hidden />{label}</span>
    <button type="button" aria-label={"Remove one " + (wheelchairs ? "wheelchair space" : "chair")} disabled={!less} onClick={() => change(-1)}><Minus size={18}/></button>
    <output aria-label={label}>{count}</output>
    <button type="button" aria-label={"Add one " + (wheelchairs ? "wheelchair space" : "chair")} disabled={!more} onClick={() => change(1)}><Plus size={18}/></button>
  </div>;
}

export function TableSettings(props: Props) {
  const { tables, disabled, apply } = props;
  const [id, setId] = useState("");
  const table = tables.find(t => t.table_id === id) ?? tables[0];
  if (!table) return null;
  const spaces = table.max_wheelchairs;
  const units = table.max_slot_units;
  const chairs = units - 2 * spaces;
  function update(patch: Partial<Table>) {
    apply(tables.map(t => t.table_id === table.table_id ? { ...t, ...patch } : t),
      new Set([table.table_id]), patch.max_wheelchairs !== undefined);
  }
  return <details className="simple-tables">
    <summary>Change seats at a table</summary>
    <fieldset disabled={disabled}>
      <label>Pick a table<select value={table.table_id} onChange={e => setId(e.target.value)}>
        {tables.map(t => <option key={t.table_id} value={t.table_id}>{t.label || t.table_id}</option>)}
      </select></label>
      <Counter label="Chairs" count={chairs} less={chairs > 0 && units > Math.max(1, 2 * (table.wheelchair_limit ?? 0))}
        more={units < 20} change={step => update({ max_slot_units: units + step })}/>
      <Counter label="Wheelchair spaces" count={spaces} less={spaces > 0}
        more={chairs >= 2 && spaces < (table.wheelchair_limit ?? 10)} wheelchairs
        change={step => update({ max_wheelchairs: spaces + step, wheelchair_accessible: spaces + step > 0 })}/>
      <small>One wheelchair space takes the room of two chairs.</small>
    </fieldset>
    <BulkSettings {...props} />
  </details>;
}

function BulkSettings({ tables, disabled, apply }: Props) {
  const [scope, setScope] = useState("specific");
  const [selection, setSelection] = useState("");
  const [field, setField] = useState<Field>("max_slot_units");
  const [value, setValue] = useState("");
  const [notice, setNotice] = useState("");
  const ids = scope === "specific" ? selectedIds(selection, tables)
    : new Set(tables.filter(t => scope === "all" || t.wheelchair_accessible).map(t => t.table_id));
  const selected = tables.filter(t => ids?.has(t.table_id));
  const clear = field === "wheelchair_limit" && value === "";
  const n = Number(value);
  const validNumber = clear || (value !== "" && Number.isInteger(n) && n >= (field === "max_slot_units" ? 1 : 0));
  const invalid = selected.find(t => {
    if (clear) return false;
    const capacity = field === "max_slot_units" ? n : t.max_slot_units;
    const spaces = field === "max_wheelchairs" ? n : t.max_wheelchairs;
    const limit = field === "wheelchair_limit" ? n : t.wheelchair_limit;
    return capacity > 20 || spaces * 2 > capacity ||
      (limit != null && (limit < spaces || limit * 2 > capacity));
  });
  const current = [...new Set(selected.map(t => t[field] ?? "Review"))];
  const changed = selected.filter(t => (t[field] ?? null) !== (clear ? null : n));
  return <details className="batch-tables">
    <summary>More options: change several tables or set limits</summary>
    <fieldset disabled={disabled} onChange={() => setNotice("")}>
      <label>Apply to<select value={scope} onChange={e => setScope(e.target.value)}>
        <option value="specific">Specific tables</option><option value="accessible">Accessible tables</option>
        <option value="all">All active tables</option>
      </select></label>
      {scope === "specific" && <label>Table numbers<input placeholder="e.g. 1-8, 12, 15" value={selection}
        onChange={e => setSelection(e.target.value)} /></label>}
      {selection && scope === "specific" && !ids && <small role="alert">Enter existing table numbers or ranges separated by commas.</small>}
      <label>Setting<select value={field} onChange={e => { setField(e.target.value as Field); setValue(""); }}>
        {Object.entries(labels).map(([key,label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
      {!!selected.length && <small>{selected.length} selected · Current {labels[field].toLowerCase()}: {current.join(", ")}</small>}
      <label>New value<input type="number" min={field === "max_slot_units" ? 1 : 0}
        max={field === "max_slot_units" ? 20 : 10} value={value} onChange={e => setValue(e.target.value)} /></label>
      {field === "wheelchair_limit" && <small>Leave blank to review extra positions before approval.</small>}
      {invalid && validNumber && <small role="alert">Check {invalid.table_id}: each wheelchair needs two seat units, and its venue limit must fit the table and cover its wheelchair spaces.</small>}
      {scope === "accessible" && !selected.length && <small>No active tables have wheelchair access.</small>}
      <button type="button" disabled={!ids || !validNumber || !!invalid || !changed.length} onClick={() => {
        const targets = new Set(changed.map(t => t.table_id));
        apply(tables.map(t => targets.has(t.table_id) ? { ...t, [field]: clear ? null : n,
          ...(field === "max_wheelchairs" ? { wheelchair_accessible: n > 0 } : {}) } : t),
          targets, field === "max_wheelchairs");
        setNotice("Updated " + targets.size + (targets.size === 1 ? " table." : " tables."));
      }}>Apply to {validNumber && !invalid ? changed.length : selected.length} {((validNumber && !invalid ? changed.length : selected.length) === 1) ? "table" : "tables"}</button>
      <span role="status">{notice}</span>
    </fieldset>
  </details>;
}
