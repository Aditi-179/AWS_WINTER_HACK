import { useState, useRef } from "react";
import {
  template,
  parseRoster,
  chairs,
  units,
  reviewSetup,
} from "@/lib/roster";
import type { Guest, Table } from "@/types/seating";

export function GuestImport({
  guests,
  tables,
  apply,
  pending,
}: {
  guests: Guest[];
  tables: Table[];
  apply: (guests: Guest[]) => void;
  pending: (value: boolean) => void;
}) {
  const [file, setFile] = useState(""),
    [merge, setMerge] = useState(false),
    [error, setError] = useState("");
  const read = useRef(0);
  async function choose(f?: File) {
    if (!f) return;
    const id = ++read.current;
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
      if (read.current === id) setError(String(e));
    }
  }
  let result,
    issue = error;
  if (file)
    try {
      result = parseRoster(file, guests, merge);
    } catch (e) {
      issue = String(e);
    }
  const review = result;
  const ids = new Set(guests.map((g) => g.guest_id));
  const added =
    review?.imported.filter((g) => !ids.has(g.guest_id)).length ?? 0;
  const problems = review ? reviewSetup(review.guests, tables).errors : [];
  return (
    <section id="roster">
      <h3>Guest list</h3>
      <div
        className="drop"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          void choose(e.dataTransfer.files[0]);
        }}
      >
        <label>
          Drop or select a UTF-8 CSV · 1 MB · 800 rows maximum
          <input
            type="file"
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
      <p>
        Include guest_id, name and family_id. Use true or false and separate
        linked IDs with semicolons. List caregivers and guardians on the
        dependent’s row.
      </p>
      {!!guests.length && (
        <>
          <label>
            Import mode
            <select
              value={merge ? "merge" : "replace"}
              onChange={(e) => setMerge(e.target.value === "merge")}
            >
              <option value="replace">Replace roster</option>
              <option value="merge">Merge by guest ID</option>
            </select>
          </label>
          <p>
            Merge keeps omitted columns. A blank cell clears an optional field.
            Replacement removes absent IDs and their rules.
          </p>
        </>
      )}
      {issue && <p role="alert">{issue}</p>}
      {review && (
        <>
          <h3>Import review</h3>
          <Totals guests={review.guests} />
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
                  <th>Requirements & links</th>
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
            onClick={() => {
              apply(review.guests);
              setFile("");
              pending(false);
            }}
          >
            Confirm import to draft
          </button>
        </>
      )}
      {(file || issue) && (
        <button
          onClick={() => {
            setFile("");
            setError("");
            pending(false);
          }}
        >
          Cancel import
        </button>
      )}
    </section>
  );
}
export function Totals({ guests }: { guests: Guest[] }) {
  return (
    <p>
      {guests.length} guests · {new Set(guests.map((g) => g.family_id)).size}{" "}
      {new Set(guests.map((g) => g.family_id)).size === 1
        ? "family"
        : "families"}{" "}
      · {chairs(guests)} wheelchair users · {units(guests)} seat units
    </p>
  );
}
