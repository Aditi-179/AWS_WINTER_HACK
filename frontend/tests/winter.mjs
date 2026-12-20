// Integration check using the real CSV importer and a running API.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseRoster } from "../src/lib/roster.ts";

const base = process.env.BAITHAK_API_URL ?? "http://127.0.0.1:8000";
const csv = readFileSync(new URL("../../Baithak-Demo/Average.csv", import.meta.url), "utf8");
const roster = parseRoster(csv, [], false).guests.map(g => ({ ...g, prefers_warmth: true }));
const hall = await fetch(base + "/init?layout_only=true&num_tables=44");
assert.ok(hall.ok);
const { tables } = await hall.json();
const byId = new Map(tables.map(t => [t.table_id, t]));
const response = await fetch(base + "/seating/solve", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    event_id: "winter-test", mode: "initial", structured_delta: {},
    current_tables: tables, current_guests: roster, allow_chair_swaps: true,
    prior_assignments: {},
  }),
});
assert.ok(response.ok);
const result = await response.json();
assert.equal(result.verified, true);
assert.equal(result.updated_guests.length, 400);
const older = result.updated_guests.filter(g => g.is_elderly);
assert.equal(older.length, 40);
const comfortable = older.filter(g => {
  const table = byId.get(g.current_table_id);
  return table.draught_risk <= 0.35 && table.warmth_score >= 7.5;
});
assert.equal(result.metrics.elderly_comfort_percent, comfortable.length * 100 / older.length);
assert.equal(comfortable.length, 40);
console.log("400 warmth requests verified", result.solve_time_ms, "ms", result.metrics);
