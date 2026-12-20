import type { EventState, Metrics, MovedGuest } from "@/types/seating";
import { tableUsage } from "@/lib/roster";
export type Plan = EventState & {
  verification?: { solveMs: number; requestMs: number };
  scenario?: string;
  importName?: string;
  approvedAt: number | null;
  source: number | null;
  metrics: Metrics | null;
  moves: MovedGuest[];
  removed: string[];
  summary: string;
};
export type Wedding = {
  id: string;
  name: string;
  couple: string;
  date: string;
  venue: string;
  updated: number;
  latest: number | null;
  guests: number;
  tables: number;
  activeTables?: number;
};

function request<T>(op: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    op.onsuccess = () => resolve(op.result);
    op.onerror = () => reject(op.error);
  });
}
async function transact<T>(
  write: boolean,
  fn: (
    events: IDBObjectStore,
    plans: IDBObjectStore,
    meta: IDBObjectStore,
  ) => Promise<T>,
) {
  const open = indexedDB.open("baithak-events", 1);
  open.onupgradeneeded = () => {
    open.result.createObjectStore("events", { keyPath: "id" });
    open.result.createObjectStore("plans", {
      keyPath: ["event_id", "version"],
    });
    open.result.createObjectStore("meta");
  };
  const db = await request(open);
  const tx = db.transaction(
    ["events", "plans", "meta"],
    write ? "readwrite" : "readonly",
  );
  db.close();
  const done = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () =>
      reject(tx.error ?? new Error("Storage transaction aborted"));
  });
  try {
    const result = await fn(
      tx.objectStore("events"),
      tx.objectStore("plans"),
      tx.objectStore("meta"),
    );
    await done;
    return result;
  } catch (error) {
    try {
      tx.abort();
    } catch {}
    await done.catch(() => {});
    throw error;
  }
}
function validate(p: EventState) {
  if (
    !p?.event_id ||
    !Number.isInteger(p.version) ||
    !Array.isArray(p.tables) ||
    !p.tables.length ||
    !Array.isArray(p.guests) ||
    p.tables.some((t) => !t.table_id || !t.max_slot_units) ||
    p.guests.some(
      (g) =>
        !g.guest_id ||
        !g.name ||
        !g.family_id ||
        !Array.isArray(g.avoid_guest_ids) ||
        !p.tables.some((t) => t.table_id === g.current_table_id),
    )
  )
    throw Error(
      "Saved seating data is unreadable. The original record has been kept.",
    );
}
export function listEvents() {
  return transact(true, async (events, plans, meta) => {
    if (!(await request(meta.get("legacy")))) {
      const raw = localStorage.getItem("baithak_v1_event_state");
      if (raw !== null) {
        const old: EventState = JSON.parse(raw);
        validate(old);
        const copy: Plan = {
          ...old,
          approvedAt: null,
          source: null,
          metrics: null,
          moves: [],
          removed: [],
          summary: "Imported from the previous browser record",
        };
        const key = await request(plans.add(copy));
        await request(
          events.add({
            id: old.event_id,
            name: old.event_id,
            couple: "",
            date: "",
            venue: "",
            updated: Date.now(),
            latest: old.version,
            guests: old.guests.length,
            tables: old.tables.length,
            activeTables: tableUsage(old.tables, old.guests).active.length,
          }),
        );
        if (
          JSON.stringify(await request(plans.get(key))) !== JSON.stringify(copy)
        )
          throw Error("Could not verify saved plan");
      }
      await request(meta.add(true, "legacy"));
    }
    const all: Wedding[] = await request(events.getAll());
    if (all.some((w) => !w.id || !w.name || !Number.isFinite(w.updated)))
      throw Error("Unreadable event metadata");
    return all.sort((a, b) => b.updated - a.updated);
  });
}
export function createEvent(
  fields: Pick<Wedding, "name" | "couple" | "date" | "venue">,
) {
  const event: Wedding = {
    ...fields,
    id: crypto.randomUUID(),
    updated: Date.now(),
    latest: null,
    tables: 0,
    guests: 0,
  };
  return transact(true, async (events) => {
    await request(events.add(event));
    return event;
  });
}
export function loadEvent(id: string) {
  return transact(false, async (events, plans) => {
    const event: Wedding = await request(events.get(id));
    const history: Plan[] = await request(
      plans.getAll(IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER])),
    );
    history.reverse().forEach(validate);
    if ((history[0]?.version ?? null) !== event.latest)
      throw Error("Approved version missing. Reload the event.");
    return { event, history };
  });
}
export function approve(plan: Plan, base: number | null) {
  return transact(true, async (events, plans) => {
    const w: Wedding = await request(events.get(plan.event_id));
    if (w.latest !== base || plan.version !== (base ?? 0) + 1)
      throw Error("A newer plan was approved. Reload and reapply your draft.");
    validate(plan);
    await request(plans.add(plan));
    const updated = {
      ...w,
      latest: plan.version,
      updated: Date.now(),
      tables: plan.tables.length,
      activeTables: tableUsage(plan.tables, plan.guests).active.length,
      guests: plan.guests.length,
    };
    await request(events.put(updated));
    return updated;
  });
}
