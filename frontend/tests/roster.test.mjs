import { test } from "node:test";
import assert from "node:assert/strict";
import { parseRoster, check, units } from "../src/lib/roster.ts";

const header = "guest_id,name,family_id";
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
