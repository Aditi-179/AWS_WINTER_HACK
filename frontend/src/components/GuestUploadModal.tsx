import { useState, useRef, useMemo } from "react";
import {
  template,
  parseRoster,
  chairs,
  units,
  reviewSetup,
  rosterTableCount,
  rosterChairPlan,
} from "@/lib/roster";
import { FileSpreadsheet, Upload } from "lucide-react";
import type { Guest, Table } from "@/types/seating";

export function GuestImport({
  guests,
  tables,
  apply,
  importName,
  saved,
  manual,
  pending,
  autoSize,
  resizePending,
}: {
  guests: Guest[];
  tables: Table[];
  apply: (guests: Guest[], name: string, count: number) => void;
  autoSize: boolean;
  resizePending: boolean;
  importName?: string;
  saved?: () => void;
  manual: () => void;
  pending: (value: boolean) => void;
}) {
  const [file, setFile] = useState(""),
    [merge, setMerge] = useState(false),
    [error, setError] = useState("");
  const [selected, setSelected] = useState("");
  const [fit, setFit] = useState<boolean>();
  const read = useRef(0);
  async function choose(f?: File) {
    if (!f) return;
    const id = ++read.current;
    setSelected(f.name);
    setFit(undefined);
    setError("");
    setFile("");
    pending(true);
    try {
      if (!/\.csv$/i.test(f.name) || f.size > 1048576)
        throw Error("Choose a CSV up to 1 MB.");
      const text = new TextDecoder("utf-8", { fatal: true }).decode(
        await f.arrayBuffer(),
      );
      if (!text.trim()) throw Error("File is empty");
      if (read.current === id) setFile(text);
    } catch (e) {
      if (read.current === id)
        setError(
          e instanceof TypeError
            ? "Save this file as CSV UTF-8 and try again."
            : e instanceof Error
              ? e.message
              : "Could not read this file.",
        );
    }
  }
  const { review, issue } = useMemo(() => {
    if (!file) return { issue: error };
    try {
      return { review: parseRoster(file, guests, merge) };
    } catch (e) {
      return { issue: e instanceof Error ? e.message : String(e) };
    }
  }, [file, error, guests, merge]);
  function clear() {
    read.current++;
    setMerge(false);
    setSelected("");
    setFile("");
    setError("");
    pending(false);
  }
  const ids = new Set(guests.map((g) => g.guest_id));
  const added =
    review?.imported.filter((g) => !ids.has(g.guest_id)).length ?? 0;
  const target = review ? rosterTableCount(review.guests, tables) : null;
  const resize = target !== null && target !== tables.length;
  // A smaller layout can move an accessible aisle away from a pinned table.
  const pinnedLayout = resize && target < tables.length && review?.guests.some(g => g.is_pinned);
  const useTarget = resize && (fit ?? (target > tables.length || (autoSize && !pinnedLayout)));
  const problems = useMemo(() => {
    if (!review || useTarget) return [];
    return reviewSetup(review.guests, rosterChairPlan(review.guests, tables)).errors;
  }, [review, tables, useTarget]);
  return (
    <section id="roster">
      <h3><span aria-hidden="true">02</span>Guest list</h3>
      {importName && (
        <div className="filename" role="status">
          <FileSpreadsheet size={19} />
          <span>Imported · {importName}</span>
        </div>
      )}
      {!!guests.length && <Totals guests={guests} />}
      <div
        className={importName && !selected ? "drop compact-drop" : "drop"}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          void choose(e.dataTransfer.files[0]);
        }}
      >
        <label>
          <span className="pick-file">
            <Upload size={17} />
            {selected || importName ? "Change file" : "Choose a CSV or drop it here"}
          </span>
          {(!importName || selected) && <small>CSV UTF-8 · up to 1 MB and 800 guests</small>}
          <input
            type="file"
            className="sr-only"
            aria-label="Upload guest list"
            accept=".csv,text/csv"
            onChange={(e) => {
              void choose(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </label>
        <a
          download="baithak.csv"
          href={
            "data:text/csv;charset=utf-8," +
            encodeURIComponent("\uFEFF" + template.join(",") + "\r\n")
          }
        >
          Download template
        </a>
      </div>
      {!selected && (
        <div className="roster-buttons">
          {saved && <button onClick={saved}>Use saved guest list</button>}{" "}
          <button onClick={manual}>Families &amp; relationships</button>
        </div>
      )}
      <details>
        <summary>CSV columns and requirements</summary>
        <p>
          Include guest_id, name and family_id. Use true or false and separate
          linked IDs with semicolons. List caregivers and guardians on the
          dependent’s row.
        </p>
      </details>
      {selected && (
        <p className="filename" role="status">
          <FileSpreadsheet size={18} />
          <span>{selected} ·{" "}
          {issue
            ? "Needs correction"
            : review
              ? "Ready for review"
              : "Reading…"}</span>
        </p>
      )}
      {selected && !!guests.length && (
        <>
          <label>
            Import mode
            <select
              value={merge ? "merge" : "replace"}
              onChange={(e) => {
                setFit(undefined);
                setMerge(e.target.value === "merge");
              }}
            >
              <option value="replace">Replace roster</option>
              <option value="merge">Merge by guest ID</option>
            </select>
          </label>
          <p>
            {merge
              ? "Missing columns keep their previous values. Blank cells clear optional fields."
              : "Guests missing from this file and their seating rules will be removed."}
          </p>
        </>
      )}
      {issue && <p role="alert">{issue}</p>}
      {review && (
        <>
          <h3>Import review</h3>
          <Totals guests={review.guests} />
          {resize && (
            <label className="import-sizing">
              <input type="checkbox" checked={useTarget}
                onChange={e => setFit(e.target.checked)} />
              <span>
                Resize the draft from {tables.length} to {target} tables
                <small>{tables[0].max_slot_units} units per table · {target * tables[0].max_slot_units} total units</small>
                {pinnedLayout && <small>Some guests are pinned. Resizing can change aisle access at their tables.</small>}
              </span>
            </label>
          )}
          <small>Wheelchair spaces will follow the guest list. Review any swaps before approving the plan.</small>
          <p>
            {added} additions · {review.imported.length - added} matching IDs to
            update · {review.removed.length} removals
          </p>
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Row</th>
                  <th>Change</th>
                  <th>Guest</th>
                  <th>Family</th>
                  <th>Needs and relationships</th>
                </tr>
              </thead>
              <tbody>
                {[...review.imported, ...review.removed].map((g, i) => (
                  <tr key={g.guest_id}>
                    <td>{i < review.imported.length ? i + 2 : "—"}</td>
                    <td>
                      {i >= review.imported.length
                        ? "Remove"
                        : ids.has(g.guest_id)
                          ? "Update"
                          : "Add"}
                    </td>
                    <td>
                      {g.name} · {g.guest_id}
                    </td>
                    <td>
                      {g.family_id} {g.family_tags?.side}{" "}
                      {g.family_tags?.branch}
                    </td>
                    <td>
                      {[
                        g.needs_wheelchair && "Wheelchair",
                        g.is_elderly && "Elderly",
                        g.prefers_warmth && "Warmth",
                        g.is_flexible && "Flexible",
                        g.is_pinned && "Pinned",
                        g.current_table_id,
                        g.avoid_guest_ids.length
                          ? "Apart from " + g.avoid_guest_ids.join(", ")
                          : "",
                        ...Object.entries(g.relationships ?? {}).map(
                          ([k, v]) => k + " " + v.join(", "),
                        ),
                      ]
                        .filter(Boolean)
                        .join(" · ") || "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {problems.map((s) => (
            <p key={s} role="alert">
              {s}
            </p>
          ))}
          <button
            className="primary"
            disabled={resizePending}
            onClick={() => {
              apply(review.guests, selected, useTarget ? target : tables.length);
              clear();
            }}
          >
            Confirm import to draft
          </button>
        </>
      )}
      {selected && <button onClick={clear}>Cancel import</button>}
    </section>
  );
}
export function Totals({ guests }: { guests: Guest[] }) {
  const families = new Set(guests.map((g) => g.family_id)).size;
  const wheelchairUsers = chairs(guests);
  return (
    <p>
      {guests.length} {guests.length === 1 ? "guest" : "guests"} · {families}{" "}
      {families === 1 ? "family" : "families"} · {wheelchairUsers} wheelchair{" "}
      {wheelchairUsers === 1 ? "user" : "users"} · {units(guests)} seat units
    </p>
  );
}
