import type { Guest, Relationship, Table } from "@/types/seating";
const links: Relationship[] = [
  "spouse",
  "parent_child",
  "sibling",
  "cousin",
  "guardian",
  "caregiver",
];
const required = ["guest_id", "name", "family_id"];
export const template = [
  ...required,
  "is_elderly",
  "needs_wheelchair",
  "prefers_warmth",
  "is_flexible",
  "is_pinned",
  "current_table_id",
  "avoid_guest_ids",
  ...links.map((k) => k + "_ids"),
  "side",
  "branch",
];
function csv(text: string) {
  const rows: string[][] = [];
  let row: string[] = [],
    field = "",
    quoted = false,
    end = false;
  text = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n") + "\n";
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') {
        field += c;
        i++;
      } else {
        quoted = false;
        end = true;
      }
    } else if (c === "," || c === "\n") {
      row.push(field.trim());
      field = "";
      end = false;
      if (c === "\n") {
        if (row.length > 1 || row[0]) rows.push(row);
        row = [];
      }
    } else if (c === '"' && !field && !end) quoted = true;
    else if (end || c === '"')
      throw Error("Invalid quotes near row " + (rows.length + 1));
    else field += c;
  }
  if (quoted) throw Error("Unclosed quoted field");
  return rows;
}
export function parseRoster(text: string, previous: Guest[], merge: boolean) {
  const [header, ...rows] = csv(text);
  if (
    !header ||
    required.some((k) => !header.includes(k)) ||
    new Set(header).size !== header.length ||
    header.some((k) => !template.includes(k))
  )
    throw Error(
      "Check headers against the template. Include guest_id, name and family_id exactly once.",
    );
  if (!rows.length || rows.length > 800) throw Error("Provide 1–800 guests.");
  const old = new Map(previous.map((g) => [g.guest_id, g]));
  const seen = new Set<string>();
  const imported = rows.map((row, i): Guest => {
    const fail = (s: string): never => {
      throw Error("Row " + (i + 2) + ": " + s);
    };
    if (row.length !== header.length) fail("Incorrect column count");
    const data = Object.fromEntries(header.map((k, j) => [k, row[j]]));
    for (const key of required) if (!data[key]) fail("Missing " + key);
    const { guest_id, name, family_id } = data;
    if (seen.has(guest_id)) fail("Duplicate ID " + guest_id);
    seen.add(guest_id);
    const g = merge ? old.get(guest_id) : undefined;
    if (g && g.name !== name && previous.some((other) =>
      other.relationships?.guardian?.includes(guest_id) ||
      other.relationships?.caregiver?.includes(guest_id)
    )) fail("Confirm the guardian or caregiver identity before changing their name.");
    function flag(
      k:
        | "is_elderly"
        | "needs_wheelchair"
        | "prefers_warmth"
        | "is_flexible"
        | "is_pinned",
    ) {
      if (data[k] === undefined) return g?.[k] ?? false;
      if (/^(yes|true|1|y)$/i.test(data[k])) return true;
      if (/^(no|false|0|n|)$/i.test(data[k])) return false;
      return fail("Use true or false for " + k);
    }
    function ids(k: string, prior: string[] = []) {
      if (data[k] === undefined) return prior;
      const values = data[k]
        .split(";")
        .map((x) => x.trim())
        .filter(Boolean);
      if (new Set(values).size !== values.length)
        fail("Duplicate reference in " + k);
      return values;
    }
    const relationships: Guest["relationships"] = {};
    for (const k of links) {
      const v = ids(k + "_ids", g?.relationships?.[k]);
      if (v.length) relationships[k] = v;
    }
    const side = data.side ?? g?.family_tags?.side,
      branch = data.branch ?? g?.family_tags?.branch;
    if (side && side !== "bride" && side !== "groom")
      fail("Invalid wedding side");
    if (branch && (!side || !["maternal", "paternal"].includes(branch)))
      fail("Branch requires a side and maternal or paternal");
    const wc = flag("needs_wheelchair");
    return {
      guest_id,
      arrival_id: old.get(guest_id)?.arrival_id,
      name,
      family_id,
      relationships,
      family_tags: side
        ? {
            side: side as "bride" | "groom",
            branch: (branch || null) as "maternal" | "paternal" | null,
          }
        : undefined,
      needs_wheelchair: wc,
      seat_units: wc ? 2 : 1,
      is_elderly: flag("is_elderly"),
      prefers_warmth: flag("prefers_warmth"),
      is_flexible: flag("is_flexible"),
      is_pinned: flag("is_pinned"),
      current_table_id: (data.current_table_id ?? g?.current_table_id) || null,
      avoid_guest_ids: ids("avoid_guest_ids", g?.avoid_guest_ids),
    };
  });
  const guests = imported.concat(
    merge ? previous.filter((g) => !seen.has(g.guest_id)) : [],
  );
  if (guests.length > 800) throw Error("Merged roster exceeds 800 guests.");
  return {
    guests,
    imported,
    removed: merge ? [] : previous.filter((g) => !seen.has(g.guest_id)),
  };
}
export const capacity = (tables: Table[]) =>
  tables.reduce((n, t) => n + t.max_slot_units, 0);
export const spaces = (tables: Table[]) =>
  tables.reduce(
    (n, t) =>
      n +
      (t.wheelchair_accessible
        ? Math.min(t.max_wheelchairs, Math.floor(t.max_slot_units / 2))
        : 0),
    0,
  );
export const units = (guests: Guest[]) =>
  guests.reduce((n, g) => n + (g.needs_wheelchair ? 2 : 1), 0);
export const chairs = (guests: Guest[]) =>
  guests.filter((g) => g.needs_wheelchair).length;

// A plan retains the entire venue for the next solve. Only tables with an
// assignment need to be set up. Never renumber a gap or move a pinned table.
export function tableUsage(tables: Table[], guests: Guest[]) {
  const counts = new Map<string, number>();
  for (const { current_table_id: id } of guests) {
    if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const active: Table[] = [], reserve: Table[] = [];
  for (const table of tables) {
    (counts.has(table.table_id) ? active : reserve).push(table);
  }
  return { active, reserve, counts };
}

// Schematic coordinates for rendering only. The solver uses the venue coordinates.
export function layoutActiveTables(hall: Table[], active: Table[]): Table[] {
  if (!active.length || active.length === hall.length) return active;
  const rowCount = Math.min(new Set(hall.map(t => t.y)).size,
    active.length <= 2 ? 1 : active.length <= 12 ? 2 : active.length <= 24 ? 3 : active.length <= 48 ? 4 : 5);
  const ordered = [...active].sort((a, b) => a.y - b.y || a.x - b.x);
  const base = Math.floor(active.length / rowCount);
  const extra = active.length % rowCount;
  const columns = Math.ceil(active.length / rowCount);
  const step = Math.min(180, 820 / Math.max(1, columns - 1));
  let index = 0;
  for (let row = 0; row < rowCount; row++) {
    const count = base + Number(row < extra);
    const y = rowCount === 1 ? 370 : Math.round(140 + 460 * row / (rowCount - 1));
    for (let col = 0; col < count; col++, index++) {
      ordered[index] = { ...ordered[index], x: Math.round(500 + (col - (count - 1) / 2) * step), y };
    }
  }
  return ordered;
}

// The CSV describes people, not furniture. Keep the planner's table size
// and keep any table IDs referenced by the imported or merged roster.
export function rosterTableCount(guests: Guest[], tables: Table[], keepLayout = false) {
  const size = tables[0]?.max_slot_units;
  if (!guests.length || !size || tables.some(t => !validCapacity(t) || t.max_slot_units !== size))
    return null;
  const wheelchairs = chairs(guests);
  if (wheelchairs && size < 2) return null;
  const count = Math.max(
    4,
    Math.ceil(units(guests) / size),
    wheelchairs ? Math.ceil(wheelchairs / Math.floor(size / 2)) : 0,
    ...guests.map(g => Number(/^T(\d+)$/.exec(g.current_table_id ?? "")?.[1] ?? 0)),
  );
  // Shrinking can remove a customized table or move an aisle away from a pin.
  if (count < tables.length && (keepLayout || guests.some(g => g.is_pinned)))
    return tables.length;
  return count <= 80 ? count : null;
}

// Preview only. Never treat a newly proposed route as venue-confirmed.
// Existing accessible tables take priority. If those cannot hold the
// roster, spread positions over additional tables for explicit review.
export function rosterChairPlan(guests: Guest[], tables: Table[]) {
  if (!guests.length || units(guests) > capacity(tables) ||
      tables.some(t => !validCapacity(t))) return tables;
  const required = chairs(guests);
  const rows = tables.map(table => {
    const assigned = guests.filter(g => g.current_table_id === table.table_id);
    const pins = assigned.filter(g => g.is_pinned);
    const limit = Math.min(table.wheelchair_limit ?? Infinity,
      Math.floor((table.max_slot_units - pins.length + chairs(pins)) / 2));
    return { table, limit, count: chairs(pins), seated: chairs(assigned) };
  });
  if (rows.some(r => r.count > r.limit)) return tables;
  const accessible = rows.filter(r => r.table.wheelchair_accessible);
  const candidates = accessible.reduce((n, r) => n + r.limit, 0) >= required &&
    rows.every(r => !r.count || r.table.wheelchair_accessible)
    ? accessible : rows;
  let left = required - rows.reduce((n, r) => n + r.count, 0);
  while (left > 0) {
    const next = candidates.filter(r => r.count < r.limit).sort((a, b) =>
      Number(b.count < b.seated) - Number(a.count < a.seated) ||
      Number(b.count < b.table.max_wheelchairs) - Number(a.count < a.table.max_wheelchairs) ||
      a.count - b.count ||
      Number(b.table.wheelchair_accessible) - Number(a.table.wheelchair_accessible) ||
      a.table.draught_risk - b.table.draught_risk ||
      b.table.warmth_score - a.table.warmth_score
    )[0];
    if (!next) return tables;
    next.count++;
    left--;
  }
  if (rows.every(r => r.count === r.table.max_wheelchairs)) return tables;
  return rows.map(({table, count}) => count === table.max_wheelchairs ? table : {
    ...table, max_wheelchairs: count, wheelchair_accessible: table.wheelchair_accessible || count > 0,
  });
}

// Candidate layout only. A pair of chairs must fit at the same accessible
// table. Never increase total units, move a pin or invent an accessible route.
export function swapCandidate(guests: Guest[], tables: Table[]) {
  let missing = chairs(guests) - spaces(tables);
  if (units(guests) > capacity(tables)) return tables;
  const candidates = tables
    .filter((t) => t.wheelchair_accessible)
    .map((t) => {
      const seated = guests.filter((g) => g.current_table_id === t.table_id);
      const pinned = seated.filter((g) => g.is_pinned);
      const fixedChairs = pinned.length - chairs(pinned);
      return {
        table: t,
        limit: Math.min(t.wheelchair_limit ?? Infinity,
          Math.floor((t.max_slot_units - fixedChairs) / 2)),
        pinned: chairs(pinned),
        free: t.max_slot_units - units(seated),
        count: t.max_wheelchairs,
      };
    });
  // Cover pinned arrivals first, then prefer tables with vacant chairs.
  for (const c of candidates) {
    const needed = Math.max(0, c.pinned - c.count);
    if (c.pinned > c.limit) return tables;
    c.count += needed;
    missing -= needed;
  }
  while (missing > 0) {
    const next = candidates
      .filter((c) => c.count < c.limit)
      .sort((a, b) => b.free - a.free || a.count - b.count)[0];
    if (!next) return tables;
    next.count++;
    next.free -= 2;
    missing--;
  }
  return tables.map((t) => {
    const c = candidates.find((c) => c.table === t);
    return c && c.count !== t.max_wheelchairs
      ? { ...t, max_wheelchairs: c.count }
      : t;
  });
}

export function reviewSetup(guests: Guest[], tables: Table[]) {
  if (tables.some(t => !validCapacity(t))) {
    return { ...check(guests, tables), canFindAlternatives: false };
  }
  const candidate = swapCandidate(guests, tables);
  // Feasibility checks use the potential layout. The server chooses the
  // actual tables and the organizer must confirm each proposed change.
  const potential = tables.map(t => t.wheelchair_accessible ? {
    ...t, max_wheelchairs: t.wheelchair_limit ?? Math.floor(t.max_slot_units / 2),
  } : t);
  const result = check(guests, potential);
  const extra = spaces(candidate) - spaces(tables);
  if (extra > 0 && !result.errors.length) {
    result.warnings.push(
      `Swap available. Remove ${extra * 2} regular chairs for ${extra} more wheelchair spaces. You’ll review the tables before accepting.`,
    );
  }
  // Only invite a pin review if removing the pins clears all local errors.
  // The server must still verify a concrete alternative before showing it.
  const pinConflict = result.errors.length > 0 && guests.some(g => g.is_pinned) &&
    !check(guests.map(g => g.is_pinned ? { ...g, is_pinned: false } : g), potential).errors.length;
  const canFindAlternatives = pinConflict || chairs(guests) > spaces(potential) &&
    units(guests) <= capacity(tables) &&
    tables.some(t => !t.wheelchair_accessible && t.max_slot_units >= 4 &&
      t.wheelchair_limit !== 0);
  return { ...result, canFindAlternatives };
}

export function setupChanges(
  tables: Table[],
  guests: Guest[],
  previous?: Guest[],
) {
  const countAt = (list: Guest[], id: string) =>
    list.filter((g) => g.needs_wheelchair && g.current_table_id === id).length;
  return tables.flatMap((t) => {
    const before = previous ? countAt(previous, t.table_id) : spaces([t]);
    const after = countAt(guests, t.table_id);
    if (before === after && after <= t.max_wheelchairs) return [];
    return [{ id: t.table_id, before, after, limit: t.max_wheelchairs }];
  });
}

// Wheelchair limits describe possible setups, not permanently reserved seats.
export function seatingSetup(tables: Table[], guests: Guest[]) {
  const wheelchairs = chairs(guests);
  const standard = Math.max(0, capacity(tables) - 2 * wheelchairs);
  return {
    wheelchairs,
    standard,
    returned: 2 * Math.max(0, spaces(tables) - wheelchairs),
    vacant: Math.max(0, standard - (guests.length - wheelchairs)),
  };
}

// Each wheelchair spans two adjacent units with a single place setting.
export function tablePlaces(table: Table, guests: Guest[]) {
  const places: { guest?: Guest; angle: number }[] = [];
  const step = (2 * Math.PI) / table.max_slot_units;
  let unit = 0;
  for (const guest of guests) {
    const width = guest.needs_wheelchair ? 2 : 1;
    places.push({ guest, angle: (unit + (width - 1) / 2) * step });
    unit += width;
  }
  for (; unit < table.max_slot_units; unit++)
    places.push({ angle: unit * step });
  return places;
}
function validCapacity(t: Table) {
  return Number.isInteger(t.max_slot_units) && t.max_slot_units >= 1 && t.max_slot_units <= 20 &&
    Number.isInteger(t.max_wheelchairs) && t.max_wheelchairs >= 0 &&
    t.max_wheelchairs * 2 <= t.max_slot_units &&
    (t.wheelchair_limit == null || (Number.isInteger(t.wheelchair_limit) &&
      t.wheelchair_limit >= t.max_wheelchairs && t.wheelchair_limit * 2 <= t.max_slot_units));
}

export function check(guests: Guest[], tables: Table[]) {
  const errors: string[] = [],
    warnings: string[] = [];
  const byId = new Map(guests.map((g) => [g.guest_id, g])),
    hall = new Map(tables.map((t) => [t.table_id, t]));
  if (!guests.length) errors.push("Upload or reuse a guest list.");
  if (byId.size !== guests.length || hall.size !== tables.length)
    errors.push("Guest and table IDs must be unique.");
  for (const t of tables)
    if (!t.table_id || !validCapacity(t))
      errors.push(
        t.table_id +
          " needs 1–20 seat units and two units per wheelchair position.",
      );
  if (units(guests) > capacity(tables))
    errors.push(
      "Roster requires " +
        units(guests) +
        " seat units. Hall provides " +
        capacity(tables) +
        ". Add " +
        (units(guests) - capacity(tables)) +
        " units.",
    );
  if (chairs(guests) > spaces(tables))
    errors.push(
      "Provide " +
        chairs(guests) +
        " wheelchair positions. Currently " +
        spaces(tables) +
        ".",
    );
  const graph = new Map(guests.map((g) => [g.guest_id, new Set<string>()]));
  const tags = new Map<string, string[]>();
  for (const g of guests) {
    const id = g.guest_id;
    if (!id || !g.name || !g.family_id)
      errors.push("Missing name or ID for " + id);
    if (
      (g.is_pinned || g.current_table_id) &&
      !hall.has(g.current_table_id ?? "")
    )
      errors.push(id + " needs a valid table. Remap or release assignment.");
    if (g.family_tags) {
      const { side, branch } = g.family_tags,
        prior = tags.get(g.family_id);
      if (
        prior &&
        (side !== prior[0] || (branch && prior[1] && branch !== prior[1]))
      )
        errors.push(id + " has contradictory family tags for " + g.family_id);
      tags.set(g.family_id, [side, branch || prior?.[1] || ""]);
    }
    for (const [kind, ids] of Object.entries({
      ...g.relationships,
      avoid: g.avoid_guest_ids,
    }))
      for (const other of ids) {
        if (!byId.has(other) || other === id) {
          errors.push(
            id + " has missing or self " + kind + " reference " + other,
          );
          continue;
        }
        if (kind === "guardian" || kind === "caregiver") {
          graph.get(id)!.add(other);
          graph.get(other)!.add(id);
        }
      }
  }
  const visited = new Set<string>(),
    pinned = new Map<string, Table>(),
    loads = new Map<Table, Guest[]>();
  for (const g of guests) {
    if (visited.has(g.guest_id)) continue;
    const group = new Set([g.guest_id]);
    for (const id of group) {
      visited.add(id);
      for (const link of graph.get(id)!) group.add(link);
    }
    const members = Array.from(group, (id) => byId.get(id)!);
    const pins = new Set(
      members.filter((m) => m.is_pinned).map((m) => m.current_table_id),
    );
    const eligible = tables.filter(
      (t) =>
        (!pins.size || pins.has(t.table_id)) &&
        capacity([t]) >= units(members) &&
        spaces([t]) >= chairs(members),
    );
    if (
      pins.size > 1 ||
      !eligible.length ||
      members.some((m) => m.avoid_guest_ids.some((id) => group.has(id)))
    )
      errors.push(
        [...group].join(", ") +
          " cannot sit together. Check pins, separation and accessible capacity.",
      );
    if (pins.size && eligible.length) {
      const t = eligible[0];
      loads.set(t, [...(loads.get(t) ?? []), ...members]);
      for (const id of group) pinned.set(id, t);
    }
  }
  for (const [t, list] of loads)
    if (units(list) > t.max_slot_units || chairs(list) > spaces([t]))
      errors.push(
        t.table_id +
          " exceeds pinned capacity. Release a pin or increase capacity.",
      );
  const remainingAccess = tables.reduce((total, table) => {
    const fixed = loads.get(table) ?? [];
    const free = Math.max(0, table.max_slot_units - units(fixed));
    const available = Math.max(0, spaces([table]) - chairs(fixed));
    return total + Math.min(available, Math.floor(free / 2));
  }, 0);
  if (chairs(guests.filter(g => !pinned.has(g.guest_id))) > remainingAccess &&
      chairs(guests) <= spaces(tables)) {
    errors.push("Pinned guests leave too few pairs of free units at accessible tables.");
  }
  for (const g of guests)
    for (const id of g.avoid_guest_ids) {
      const a = pinned.get(g.guest_id),
        b = pinned.get(id);
      if (a && b && Math.hypot(a.x - b.x, a.y - b.y) < 250)
        errors.push(
          g.name + " (" + a.table_id + ") and " + byId.get(id)!.name + " (" + b.table_id + ") need to sit farther apart.",
        );
    }
  if (
    guests.some((g) => g.prefers_warmth) &&
    !tables.some((t) => t.warmth_score >= 7.5)
  )
    warnings.push("No warm tables available for warmth preferences.");
  return { errors: [...new Set(errors)], warnings };
}
