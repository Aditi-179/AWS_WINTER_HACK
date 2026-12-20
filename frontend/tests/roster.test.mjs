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
} from "../src/lib/roster.ts";

const header = "guest_id,name,family_id";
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
