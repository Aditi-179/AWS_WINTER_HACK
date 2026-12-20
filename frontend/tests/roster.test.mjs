import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseRoster,
  check,
  units,
  seatingSetup,
  tablePlaces,
  swapCandidate,
  reviewSetup,
  rosterTableCount,
  rosterChairPlan,
  tableUsage,
  capacity,
  spaces,
  setupChanges,
} from "../src/lib/roster.ts";

const header = "guest_id,name,family_id";
test("an empty table stays in reserve until assigned, without changing the hall", () => {
  const hall = Array.from({ length: 20 }, (_, index) => ({
    ...tables[0], table_id: "T" + (index + 1), max_slot_units: 5,
    wheelchair_accessible: index === 18, max_wheelchairs: index === 18 ? 1 : 0,
  }));
  const seated = Array.from({ length: 80 }, (_, i) => ({
    guest_id: "G" + i, current_table_id: "T" + (1 + Math.floor(i / 5)),
  }));
  const before = tableUsage(hall, seated);
  assert.equal(before.active.length, 16);
  assert.equal(capacity(before.active), 80);
  assert.deepEqual(before.reserve.map(t => t.table_id), ["T17", "T18", "T19", "T20"]);
  const arrived = { current_table_id: "T19", is_pinned: true, needs_wheelchair: true };
  const after = tableUsage(hall, [...seated, arrived]);
  assert.equal(after.counts.get("T19"), 1);
  assert.equal(after.active.at(-1), hall[18]);
  assert.equal(spaces(after.active), 1);
  assert.equal(capacity(after.active) + capacity(after.reserve), 100);
  const cancelled = tableUsage(hall, seated);
  assert.deepEqual(cancelled, before);
  assert.deepEqual(tableUsage(hall, []).reserve, hall);
  assert.equal(hall.length, 20);
});

test("extra wheelchair positions require two units together and an accessible route", () => {
  const hall = [
    { ...tables[0], max_slot_units: 4 },
    {
      ...tables[0],
      table_id: "T2",
      wheelchair_accessible: false,
      max_wheelchairs: 0,
    },
  ];
  const { guests } = parseRoster(
    header + ",needs_wheelchair\nA,A,F,true\nB,B,F,true",
    [],
    false,
  );
  const proposed = swapCandidate(guests, hall);
  assert.equal(proposed[0].max_wheelchairs, 2);
  assert.equal(proposed[0].max_slot_units, 4);
  assert.equal(hall[0].max_wheelchairs, 1);
  assert.deepEqual(reviewSetup(guests, hall).errors, []);
  assert.equal(swapCandidate(guests, tables), tables);
  const pin = {
    ...guests[0],
    guest_id: "C",
    needs_wheelchair: false,
    is_pinned: true,
    current_table_id: "T1",
  };
  assert.equal(swapCandidate([...guests, pin], hall), hall);
  assert.ok(reviewSetup([...guests, pin], hall).errors.length);
});
test("only occupied wheelchair spaces replace regular chairs", () => {
  const hall = Array.from({ length: 5 }, (_, i) => ({
    ...tables[0],
    table_id: String(i),
    max_slot_units: 10,
  }));
  const guests = Array.from({ length: 48 }, (_, i) => ({
    needs_wheelchair: i < 2,
  }));
  assert.deepEqual(seatingSetup(hall, guests), {
    standard: 46,
    wheelchairs: 2,
    returned: 6,
    vacant: 0,
  });
  assert.equal(tablePlaces(hall[0], []).length, 10);
  const places = tablePlaces(hall[0], [guests[0], guests[2]]);
  assert.equal(places.length, 9);
  assert.equal(places.filter((p) => !p.guest).length, 7);
  assert.ok(
    places[1].angle - places[0].angle > places[2].angle - places[1].angle,
  );
});
const tables = [
  {
    table_id: "T1",
    max_slot_units: 3,
    max_wheelchairs: 1,
    wheelchair_accessible: true,
    x: 0,
    y: 0,
  },
];

test("a conflicting pair of pins can request alternatives without changing the roster", () => {
  const { guests } = parseRoster(header + ",is_pinned,current_table_id,avoid_guest_ids\nA,A,F,true,T1,B\nB,B,G,true,T1,", [], false);
  const result = reviewSetup(guests, [...tables, { ...tables[0], table_id: "T2", x: 300 }]);
  assert.ok(result.errors.length && result.canFindAlternatives);
  assert.ok(guests.every(g => g.is_pinned));
});

test("local wheelchair demand respects venue ceilings even when total spaces match", () => {
  const hall = ["T1", "T2"].map(table_id => ({
    ...tables[0], table_id, max_slot_units: 6,
  }));
  const { guests } = parseRoster(
    header + ",needs_wheelchair,is_pinned,current_table_id\nA,Ria,F,true,true,T1\nB,Uma,F,true,true,T1",
    [], false,
  );
  assert.equal(swapCandidate(guests, hall)[0].max_wheelchairs, 2);
  assert.deepEqual(reviewSetup(guests, hall).errors, []);
  const capped = hall.map(t => ({ ...t, wheelchair_limit: 1 }));
  assert.ok(reviewSetup(guests, capped).errors.length);
  assert.equal(swapCandidate(guests, capped), capped);
});

test("Unicode, quoted fields, forward references and partial merges", () => {
  const { guests } = parseRoster(
    header +
      ',guardian_ids,needs_wheelchair\r\nA,"राव, अ",F,B,true\r\n\r\nB,"राव, अ",F,,false',
    [],
    false,
  );
  assert.equal(guests[0].name, "राव, अ");
  assert.equal(units(guests), 3);
  assert.deepEqual(check(guests, tables).errors, []);
  const merged = parseRoster(header + "\nA,Rao,F", guests, true);
  assert.equal(merged.guests.length, 2);
  assert.deepEqual(merged.guests[0].relationships.guardian, ["B"]);
  assert.equal(merged.guests[0].needs_wheelchair, true);
  const cleared = parseRoster(
    header + ",guardian_ids\nA,Rao,F,",
    merged.guests,
    true,
  );
  assert.equal(cleared.guests[0].relationships.guardian, undefined);
  assert.deepEqual(guests[0].relationships.guardian, ["B"]);
});

test("reject duplicates, dangling links and incompatible companion pins", () => {
  assert.throws(
    () => parseRoster(header + "\nA,X,F\nA,Y,F", [], false),
    /Duplicate/,
  );
  const { guests } = parseRoster(
    header +
      ",caregiver_ids,is_pinned,current_table_id\nA,X,F,B,true,T1\nB,Y,F,,true,T2",
    [],
    false,
  );
  assert.match(
    check(guests, [...tables, { ...tables[0], table_id: "T2" }]).errors.join(),
    /cannot sit together/,
  );
  assert.match(check(guests.slice(0, 1), tables).errors.join(), /caregiver/);
});

test("a 45-person roster proposes five positions without changing the venue", () => {
  const hall = Array.from({ length: 10 }, (_, i) => ({
    ...tables[0], table_id: "T" + (i + 1), max_slot_units: 5,
    wheelchair_accessible: i < 2, max_wheelchairs: i < 2 ? 1 : 0,
    draught_risk: 0, warmth_score: 8,
  }));
  const csv = header + ",needs_wheelchair\n" + Array.from({ length: 45 },
    (_, i) => `G${i},Guest ${i},F${i},${i < 5}`).join("\n");
  const { guests } = parseRoster(csv, [], false);
  const plan = rosterChairPlan(guests, hall);
  assert.equal(rosterTableCount(guests, hall), 10);
  assert.equal(units(guests), 50);
  assert.equal(spaces(hall), 2);
  assert.equal(spaces(plan), 5);
  assert.deepEqual(plan.map(t => t.max_wheelchairs), [1,1,1,1,1,0,0,0,0,0]);
  assert.deepEqual(reviewSetup(guests, plan).errors, []);
  assert.deepEqual(reviewSetup(guests, plan).warnings, []);
  const seated = guests.slice(0, 5).map((g, i) => ({ ...g, current_table_id: "T" + (i + 1) }));
  assert.deepEqual(setupChanges(hall, seated).map(c => c.id), ["T3", "T4", "T5"]);
  const capped = hall.map(t => ({ ...t, wheelchair_limit: t.max_wheelchairs }));
  assert.equal(rosterChairPlan(guests, capped), capped);
  assert.ok(reviewSetup(guests, capped).errors.length);
});

test("sizing uses the merged roster, keeps table references and respects bounds", () => {
  const hall = Array.from({ length: 12 }, (_, i) => ({
    ...tables[0], table_id: "T" + (i + 1), max_slot_units: 5,
  }));
  const { guests } = parseRoster(header + ",needs_wheelchair\nA,Anya,F,true", [], false);
  assert.equal(rosterTableCount(guests, hall), 4);
  assert.equal(rosterTableCount(guests, hall, true), 12);
  assert.equal(rosterTableCount([{...guests[0], is_pinned: true, current_table_id:"T3"}], hall), 12);
  const merged = parseRoster(header + ",current_table_id\nB,Ajay,F,T9", guests, true);
  assert.equal(rosterTableCount(merged.guests, hall), 9);
  assert.equal(rosterTableCount(guests, [...hall, tables[0]]), null);
  assert.equal(rosterTableCount(Array(161).fill(guests[0]), hall), null);
  assert.equal(spaces(rosterChairPlan(guests, hall)), 1);
  assert.equal(spaces(rosterChairPlan(merged.guests.slice(0, 1), hall)), 0);
  assert.equal(spaces(hall), 12);
});
