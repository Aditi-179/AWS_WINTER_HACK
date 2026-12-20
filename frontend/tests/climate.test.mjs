import { test } from "node:test";
import assert from "node:assert/strict";
import { checkMove, climateTables, explainSeat, exposure } from "../src/lib/climate.ts";

const venue = {
  stage: { x: 500, y: 40 },
  heaters: [{ id: "H1", x: 200, y: 90 }, { id: "H2", x: 800, y: 90 }],
  doors: [{ id: "D1", x: 400, y: 700 }, { id: "D2", x: 600, y: 700 }],
  windows: [{ id: "W1", x: 0, y: 350 }, { id: "W2", x: 1000, y: 350 }],
};
const tables = [
  { table_id: "T1", x: 172, y: 140, max_slot_units: 4 },
  { table_id: "T2", x: 418, y: 450, max_slot_units: 2 },
  { table_id: "T3", x: 500, y: 450, max_slot_units: 3 },
];
const guest = { guest_id: "A", current_table_id: "T2", name: "Asha", is_elderly: true,
  prefers_warmth: true, seat_units: 2, needs_wheelchair: true, avoid_guest_ids: [] };

test("weather settings use absolute levels, leave the original alone and reset cleanly", () => {
  const normal = climateTables(tables, venue, {});
  const changed = climateTables(normal, venue, { H1: 0, D1: 200 });
  assert.ok(normal[0].warmth_score >= 7.5);
  assert.ok(changed[0].warmth_score < 7.5);
  assert.equal(exposure([guest], normal).draught, 0);
  assert.equal(exposure([guest], changed).draught, 1);
  assert.deepEqual(climateTables(changed, venue, {}), normal);
  assert.deepEqual(climateTables(changed, venue, { H1: 0, D1: 200 }), changed);
});

test("a solo move checks pins, seat units, access and rules supplied by other guests", () => {
  const map = new Map(tables.map(t => [t.table_id, t]));
  const others = [
    { guest_id: "B", current_table_id: "T2", name: "Dev", relationships: { guardian: ["A"] }, avoid_guest_ids: [] },
    { guest_id: "C", current_table_id: "T3", name: "Raj", seat_units: 2, avoid_guest_ids: ["A"] },
  ];
  const guests = [guest, ...others];
  const reasons = checkMove({ ...guest, is_pinned: true }, tables[2], guests, map);
  assert.equal(reasons.length, 5);
  assert.ok(reasons.includes("Too close to Raj."));
  assert.ok(reasons.includes("Must sit with Dev."));
  assert.ok(explainSeat(guest, tables[1], guests, map).some(s => s.includes("Raj")));
  assert.deepEqual(checkMove({ ...guest, needs_wheelchair: false, seat_units: 1 }, tables[0], [guest], map), []);
});
