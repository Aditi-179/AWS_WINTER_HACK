# SKILL: Google OR-Tools CP-SAT Seating Solver (V1 + V2 Pin Hook)

Read before implementing `backend/solver_lambda/solver.py` or `verifier.py`.

## 1. Variables
400–420 guests × 44 tables (`~18,000` boolean variables):
- `x[(g, t)] = model.NewBoolVar(f"x_{g}_{t}")`
- Every guest gets 1 table: `model.AddExactlyOne(x[(g, t)] for t in range(num_tables))`

## 2. Hard Constraints
1. **Seat-Unit Capacity (`seat_units` = 2 for wheelchair, 1 otherwise):**
   `model.Add(sum(guests[g].seat_units * x[(g, t)] for g in range(num_guests)) <= tables[t].max_slot_units)`
2. **Wheelchair Accessibility & Limit:**
   - If `not tables[t].wheelchair_accessible`: `model.Add(x[(g, t)] == 0)` for all wheelchair guests `g`.
   - Else: `model.Add(sum(x[(g, t)] for g in wheelchair_indices) <= tables[t].max_wheelchairs)`.
3. **Feuding Uncles (Separate Tables + Minimum 250-unit Hall Distance):**
   Precompute `bad_pairs = [(t1, t2) where dist(t1, t2) < 250]` (includes `t1 == t2`).
   For each conflict pair `(u, v)` and `(t1, t2)` in `bad_pairs`:
   `model.AddBoolOr([x[(u, t1)].Not(), x[(v, t2)].Not()])`
4. **VIP Pinning Hook (Active in V1 & V2):**
   If `guest.is_pinned` and `guest.current_table_id` is present (`cur_t`):
   `model.Add(x[(g, cur_t)] == 1)`

## 3. Linear Soft Objective (Maximize Score)
1. **Elderly Draught Penalty:** If `guest.is_elderly and table.draught_risk > 0.35`, subtract `int(table.draught_risk * 500) * x[(g, t)]`.
2. **Warmth Scarcity Allocation:** If `guest.prefers_warmth`, add `int(table.warmth_score * (25 if guest.is_elderly else 6)) * x[(g, t)]`.
3. **Family Cohesion (`O(N)` pairs, NOT `O(N^2)`):**
   For consecutive members `(fam[i], fam[i+1])` in each `family_id` and each table `t`:
   `same = model.NewBoolVar(...)`
   `model.Add(same <= x[(fam[i], t)])`
   `model.Add(same <= x[(fam[i+1], t)])`
   Add `+150 * same` to objective.
4. **Repair Stability (`mode == "repair"`):**
   If `guest.current_table_id` exists (`cur_t`) and not pinned:
   Add `(180 if guest.is_flexible else 600) * x[(g, cur_t)]`.

## 4. Solver Params & Infeasibility
- `max_time_in_seconds = 3.0`, `num_search_workers = 2`, `random_seed = 42`.
- If `INFEASIBLE`: inspect wheelchair count vs. accessible table limit and total `seat_units` vs. `sum(max_slot_units)`, then return the 2 `TradeoffOption` objects defined in `docs/SRS.md`.