# SRS — Baithak (Shaadi Seating Solver V1 + V2 Schema Hooks)

## 1. Functional Requirements (V1)

### FR-1: Venue & Capacity Model
- **FR-1.1:** Venue has **44 round tables** (`T1`–`T44`), each with `max_slot_units = 10` (`440` total slot-units).
- **FR-1.2:** Every table has `(x, y)` coordinates on `1000 × 700` (`100 units = 3 meters`), `warmth_score` (`0.0–10.0`), `draught_risk` (`0.0–1.0`), `wheelchair_accessible` (`bool`), and `max_wheelchairs` (`int`).
- **FR-1.3:** **10 aisle-adjacent tables** have `wheelchair_accessible = true` and `max_wheelchairs = 1` (hall limit = `10` wheelchairs initially).
- **FR-1.4:** Wheelchair guests consume `seat_units = 2` (1 chair + turning clearance); standard guests consume `seat_units = 1`.

### FR-2: Initial Dataset & Constraints
- **FR-2.1:** `data_generator.py` creates **400 guests** across ~65 families: ~35 elderly, `6` wheelchair guests, `3` feuding uncle pairs, ~120 warm-preferring guests, and ~90 `is_flexible = true` friends/colleagues.
- **FR-2.2:** Hard Constraints (NEVER VIOLATED):
  1. Each guest is assigned to exactly 1 table.
  2. `sum(seat_units at table t) <= t.max_slot_units`.
  3. Wheelchair guest (`needs_wheelchair = true`) ONLY at `t.wheelchair_accessible = true`.
  4. `count(wheelchair guests at table t) <= t.max_wheelchairs`.
  5. Conflict pair `(u, v)`: `table(u) != table(v)` AND Euclidean distance between tables `>= 250` units.
  6. **(V2 Hook already active in V1):** If `guest.is_pinned == true` and `guest.current_table_id != null`, guest MUST stay at `current_table_id`.
- **FR-2.3:** Soft Constraints (Objective Maximization):
  1. **Elderly Draught Protection:** Heavy penalty if `is_elderly` placed at `draught_risk > 0.35`.
  2. **Family Cohesion:** Reward keeping `family_id` members at the same table.
  3. **Warmth Priority:** Reward `prefers_warmth` guests on high `warmth_score` tables (4x weight for elderly).
  4. **Repair Stability:** In `mode == "repair"`, reward keeping already-seated guests at `current_table_id` (`+180` if `is_flexible`, `+600` otherwise).

### FR-3: Infeasibility & Verifier
- **FR-3.1:** On `INFEASIBLE`, diagnose wheelchair/seat bottlenecks and return `2` `TradeoffOption` objects.
- **FR-3.2:** `verifier.py` independently asserts all 6 Hard Constraints in FR-2.2 before any plan is returned.

---

## 2. Canonical JSON Data Contracts

### 2.1 `EventState` (V1 local state / V2 DynamoDB item)
```json
{
  "event_id": "sharma-winter-2026",
  "version": 1,
  "tables": [ /* Table[] */ ],
  "guests": [ /* Guest[] */ ]
}

2.2 Table
JSON
{
  "table_id": "T1",
  "label": "Table 1",
  "x": 160,
  "y": 150,
  "max_slot_units": 10,
  "warmth_score": 9.4,
  "draught_risk": 0.08,
  "wheelchair_accessible": true,
  "max_wheelchairs": 1,
  "zone": "warm_heater_1"
}
2.3 Guest
JSON
{
  "guest_id": "G001",
  "name": "Dada Sharma",
  "family_id": "FAM_01",
  "is_elderly": true,
  "needs_wheelchair": false,
  "prefers_warmth": true,
  "seat_units": 1,
  "is_flexible": false,
  "is_pinned": false,
  "avoid_guest_ids": [],
  "current_table_id": "T1"
}
2.4 POST /seating/solve Request
JSON
{
  "event_id": "sharma-winter-2026",
  "mode": "repair",
  "raw_message": "Verma family aa rahi hai, 5 log, dadi wheelchair pe hain.",
  "structured_delta": null,
  "current_tables": [ /* Table[] */ ],
  "current_guests": [ /* Guest[] */ ],
  "override_options": {
    "convert_tables_for_wheelchair": [],
    "double_wheelchair_tables": []
  }
}
2.5 POST /seating/solve Response (FEASIBLE vs INFEASIBLE)
FEASIBLE: Returns status: "FEASIBLE", verified: true, solve_time_ms, metrics (total_guests, happiness_score, stability_percent, moved_existing_count, uncle_conflicts, wheelchair_violations, elderly_in_draught), updated_guests, moved_guests ([{guest_id, name, from_table_id, to_table_id, reason}]), explanation, infeasible_details: null.
INFEASIBLE: Returns status: "INFEASIBLE", verified: false, explanation, and infeasible_details:
JSON
{
  "bottleneck": "WHEELCHAIR_CAPACITY",
  "required": 13,
  "available": 10,
  "options": [
    {
      "option_id": "CONVERT_AISLE_TABLES",
      "title": "Convert 3 Aisle-Adjacent Tables (T11, T12, T19)",
      "impact": "Creates 3 accessible wheelchair spaces by reducing standard chairs by 6 total.",
      "override_payload": { "convert_tables_for_wheelchair": ["T11", "T12", "T19"] }
    },
    {
      "option_id": "ALLOW_DOUBLE_WHEELCHAIR",
      "title": "Allow 2 Wheelchairs at 3 Wide Front Tables (T1, T2, T9)",
      "impact": "Reduces max headcount at T1, T2, T9 to 6 each to double turning radius.",
      "override_payload": { "double_wheelchair_tables": ["T1", "T2", "T9"] }
    }
  ]
}
3. Non-Functional Requirements
NFR-1: End-to-end API response < 5.0s (OR-Tools time limit 3.0s).
NFR-2: Fixed random_seed = 42 for reproducible demos.
Code
---