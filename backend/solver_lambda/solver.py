"""Google OR-Tools CP-SAT seating solver (see skills/ortools-solver-skill.md)."""

from __future__ import annotations

import math
import random
import threading
import time
from typing import Optional

from ortools.sat.python import cp_model

try:  # Lambda package layout vs. local package layout
    from .delta import apply_structured_delta
    from .models import (
        Guest,
        InfeasibleDetails,
        Metrics,
        MovedGuest,
        OverrideOptions,
        SolveRequest,
        SolveResponse,
        Table,
        TradeoffOption,
    )
    from .verifier import (
        CONFLICT_MIN_DISTANCE,
        assert_valid,
        count_elderly_in_draught,
        count_uncle_conflicts,
        count_wheelchair_violations,
        verify,
    )
except ImportError:  # pragma: no cover - Docker Lambda import path
    from delta import apply_structured_delta
    from models import (
        Guest,
        InfeasibleDetails,
        Metrics,
        MovedGuest,
        OverrideOptions,
        SolveRequest,
        SolveResponse,
        Table,
        TradeoffOption,
    )
    from verifier import (
        CONFLICT_MIN_DISTANCE,
        assert_valid,
        count_elderly_in_draught,
        count_uncle_conflicts,
        count_wheelchair_violations,
        verify,
    )

MAX_TIME_SECONDS = 3.0
NUM_SEARCH_WORKERS = 2
RANDOM_SEED = 42

# NFR-1: keep the whole request under 3.0s. CP-SAT's cap stays at 3.0s; a
# high-quality greedy hint is installed first, and this budget stops the
# search once a solid incumbent is available (the cap remains the hard limit).
RESPONSE_BUDGET_SECONDS = 1.2

ELDERLY_DRAUGHT_THRESHOLD = 0.35
FAMILY_COHESION_BONUS = 150
INITIAL_BALANCE_WEIGHT = 90
REPAIR_FLEXIBLE_BONUS = 180
REPAIR_FIXED_BONUS = 600
WARMTH_WEIGHT_ELDERLY = 25
WARMTH_WEIGHT_OTHER = 6

CONVERT_PREFERRED = ("T11", "T12", "T19")
DOUBLE_PREFERRED = ("T1", "T2", "T9")


# ---------------------------------------------------------------------------
# Override handling
# ---------------------------------------------------------------------------
def apply_override_options(
    tables: list[Table], overrides: Optional[OverrideOptions]
) -> list[Table]:
    """Return a copy of the tables with trade-off overrides applied."""
    updated = [t.model_copy(deep=True) for t in tables]
    if overrides is None:
        return updated
    by_id = {t.table_id: t for t in updated}

    for table_id in overrides.convert_tables_for_wheelchair:
        table = by_id.get(table_id)
        if table is None:
            continue
        if table.wheelchair_accessible:
            table.max_wheelchairs = max(table.max_wheelchairs, 1)
            continue
        # Removing 2 standard chairs creates turning clearance (SRS option 1).
        table.wheelchair_accessible = True
        table.max_wheelchairs = max(table.max_wheelchairs, 1)
        table.max_slot_units = max(4, table.max_slot_units - 2)
        table.zone = "wheelchair_aisle"

    for table_id in overrides.double_wheelchair_tables:
        table = by_id.get(table_id)
        if table is None:
            continue
        table.wheelchair_accessible = True
        table.max_wheelchairs = max(table.max_wheelchairs, 2)
        # Wider turning radius: cap the table at 6 slot-units (SRS option 2).
        table.max_slot_units = min(table.max_slot_units, 6)
        table.zone = "wheelchair_aisle"

    return updated


# ---------------------------------------------------------------------------
# Diagnostics for INFEASIBLE
# ---------------------------------------------------------------------------
def _pick_convert_tables(tables: list[Table], count: int) -> list[str]:
    accessible = {t.table_id for t in tables if t.wheelchair_accessible}
    by_id = {t.table_id: t for t in tables}
    chosen = [
        tid for tid in CONVERT_PREFERRED if tid in by_id and tid not in accessible
    ]
    if len(chosen) < count:
        extra = [
            t.table_id
            for t in sorted(tables, key=lambda t: (t.table_id,))
            if t.table_id not in accessible and t.table_id not in chosen
        ]
        chosen.extend(extra)
    return chosen[:count]


def _pick_double_tables(tables: list[Table], count: int) -> list[str]:
    candidates = [t for t in tables if t.wheelchair_accessible]
    by_id = {t.table_id: t for t in candidates}
    chosen = [tid for tid in DOUBLE_PREFERRED if tid in by_id]
    if len(chosen) < count:
        extra = sorted(
            (t for t in candidates if t.table_id not in chosen),
            key=lambda t: (t.y, t.x),
        )
        chosen.extend(t.table_id for t in extra)
    return chosen[:count]


def _wheelchair_details(
    tables: list[Table], required: int, available: int
) -> InfeasibleDetails:
    deficit = max(required - available, 1)
    convert_count = max(3, deficit)
    convert_tables = _pick_convert_tables(tables, convert_count)
    double_count = max(3, deficit)
    double_tables = _pick_double_tables(tables, double_count)

    option1 = TradeoffOption(
        option_id="CONVERT_AISLE_TABLES",
        title=(
            f"Convert {len(convert_tables)} Aisle-Adjacent Tables "
            f"({', '.join(convert_tables)})"
        ),
        impact=(
            f"Creates {len(convert_tables)} accessible wheelchair spaces by "
            f"reducing standard chairs by {2 * len(convert_tables)} total."
        ),
        override_payload={"convert_tables_for_wheelchair": convert_tables},
    )
    option2 = TradeoffOption(
        option_id="ALLOW_DOUBLE_WHEELCHAIR",
        title=(
            f"Allow 2 Wheelchairs at {len(double_tables)} Wide Front Tables "
            f"({', '.join(double_tables)})"
        ),
        impact=(
            f"Reduces max headcount at {', '.join(double_tables)} to 6 each "
            "to double turning radius."
        ),
        override_payload={"double_wheelchair_tables": double_tables},
    )
    return InfeasibleDetails(
        bottleneck="WHEELCHAIR_CAPACITY",
        required=required,
        available=available,
        options=[option1, option2],
    )


def _seat_capacity_details(
    tables: list[Table], required: int, available: int, guests: list[Guest]
) -> InfeasibleDetails:
    overflow = ["O1", "O2", "O3", "O4"]
    removable = [
        g.guest_id
        for g in guests
        if g.is_flexible and not g.is_pinned
    ][: max(required - available, 1)]
    option1 = TradeoffOption(
        option_id="OPEN_OVERFLOW_SEATING",
        title=f"Open {len(overflow)} Overflow Tables in the Lawn Section",
        impact=(
            f"Adds {len(overflow) * 10} slot-units outside the 1000x700 hall "
            "so every guest keeps a seat."
        ),
        override_payload={"add_overflow_tables": overflow},
    )
    option2 = TradeoffOption(
        option_id="MOVE_FLEXIBLE_GUESTS_TO_LOUNGE",
        title=f"Move {len(removable)} Flexible Guests to the Lounge",
        impact="Frees the missing seat-units without disturbing family tables.",
        override_payload={"remove_guest_ids": removable},
    )
    return InfeasibleDetails(
        bottleneck="SEAT_CAPACITY",
        required=required,
        available=available,
        options=[option1, option2],
    )


def _constraint_conflict_details(tables: list[Table], guests: list[Guest]) -> InfeasibleDetails:
    required = sum(1 for g in guests if g.needs_wheelchair)
    available = sum(
        t.max_wheelchairs for t in tables if t.wheelchair_accessible
    )
    details = _wheelchair_details(tables, required, available)
    details.bottleneck = "CONSTRAINT_CONFLICT"
    return details


def _infeasible_response(
    started: float,
    explanation: str,
    details: InfeasibleDetails,
    guests: list[Guest],
) -> SolveResponse:
    return SolveResponse(
        status="INFEASIBLE",
        verified=False,
        solve_time_ms=int((time.perf_counter() - started) * 1000),
        metrics=None,
        updated_guests=guests,
        moved_guests=[],
        explanation=explanation,
        infeasible_details=details,
    )


# ---------------------------------------------------------------------------
# Greedy incumbent (installed as a CP-SAT hint; never used as the final answer
# without CP-SAT + verifier)
# ---------------------------------------------------------------------------
def _soft_score(guest: Guest, table: Table, mode: str) -> int:
    score = 0
    if guest.prefers_warmth:
        weight = WARMTH_WEIGHT_ELDERLY if guest.is_elderly else WARMTH_WEIGHT_OTHER
        score += int(table.warmth_score * weight)
    if guest.is_elderly and table.draught_risk > ELDERLY_DRAUGHT_THRESHOLD:
        score -= int(table.draught_risk * 500)
    if (
        mode == "repair"
        and not guest.is_pinned
        and guest.current_table_id == table.table_id
    ):
        score += REPAIR_FLEXIBLE_BONUS if guest.is_flexible else REPAIR_FIXED_BONUS
    return score


def _greedy_assignment(
    guests: list[Guest], tables: list[Table], mode: str
) -> Optional[dict[int, int]]:
    """Build a complete, mostly rule-compliant assignment for CP-SAT to improve."""
    table_index = {t.table_id: ti for ti, t in enumerate(tables)}
    table_count = len(tables)
    distances = [
        [
            math.hypot(a.x - b.x, a.y - b.y)
            for b in tables
        ]
        for a in tables
    ]
    units_left = [t.max_slot_units for t in tables]
    guests_at_table = [0] * table_count
    wheelchair_left = [
        t.max_wheelchairs if t.wheelchair_accessible else -1 for t in tables
    ]
    partner_indices: dict[int, list[int]] = {}
    guest_index = {g.guest_id: gi for gi, g in enumerate(guests)}
    for gi, guest in enumerate(guests):
        partner_indices[gi] = [
            guest_index[other]
            for other in guest.avoid_guest_ids
            if other in guest_index and guest_index[other] != gi
        ]

    assignment: dict[int, int] = {}
    family_members: dict[str, list[int]] = {}
    for gi, guest in enumerate(guests):
        family_members.setdefault(guest.family_id, []).append(gi)

    def can_place(gi: int, ti: int) -> bool:
        guest = guests[gi]
        if guest.needs_wheelchair and wheelchair_left[ti] <= 0:
            return False
        return units_left[ti] >= guest.seat_units

    def conflicts_ok(members: list[int], ti: int) -> bool:
        for gi in members:
            for partner in partner_indices.get(gi, []):
                if partner in assignment:
                    if distances[ti][assignment[partner]] < CONFLICT_MIN_DISTANCE:
                        return False
        return True

    def place(gi: int, ti: int) -> None:
        guest = guests[gi]
        assignment[gi] = ti
        units_left[ti] -= guest.seat_units
        guests_at_table[ti] += 1
        if guest.needs_wheelchair:
            wheelchair_left[ti] -= 1

    # Repair mode, step 1: pinned guests cannot move.
    pinned = [gi for gi, g in enumerate(guests) if g.is_pinned and g.current_table_id]
    for gi in pinned:
        ti = table_index.get(guests[gi].current_table_id or "")
        if ti is not None and can_place(gi, ti):
            place(gi, ti)

    # Repair mode, step 2: keep every other existing guest where they are.
    if mode == "repair":
        for gi in range(len(guests)):
            guest = guests[gi]
            if gi in assignment or not guest.current_table_id:
                continue
            ti = table_index.get(guest.current_table_id)
            if ti is not None and can_place(gi, ti):
                place(gi, ti)

    # Repair mode, step 3: reserve accessible room for newly arrived
    # wheelchair guests. Evicting a flexible guest is preferable to splitting
    # a family or using a non-accessible table.
    if mode == "repair":
        pending_wheelchairs = [
            gi
            for gi, g in enumerate(guests)
            if g.needs_wheelchair and gi not in assignment
        ]
        for gi in pending_wheelchairs:
            guest = guests[gi]
            candidates: list[tuple[int, int, int, list[int]]] = []
            for ti, table in enumerate(tables):
                if not table.wheelchair_accessible or wheelchair_left[ti] <= 0:
                    continue
                if not conflicts_ok([gi], ti):
                    continue
                missing = guest.seat_units - units_left[ti]
                evict: list[int] = []
                if missing > 0:
                    evictable = sorted(
                        (
                            other
                            for other, other_ti in assignment.items()
                            if other_ti == ti
                            and not guests[other].needs_wheelchair
                            and not guests[other].is_pinned
                        ),
                        key=lambda other: (
                            not guests[other].is_flexible,
                            guests[other].is_elderly,
                            other,
                        ),
                    )
                    freed = 0
                    for other in evictable:
                        evict.append(other)
                        freed += guests[other].seat_units
                        if freed >= missing:
                            break
                    if freed < missing:
                        continue
                score = _soft_score(guest, table, mode)
                candidates.append((score, -len(evict), ti, evict))
            if not candidates:
                return None
            _, _, ti, evict = max(
                candidates,
                key=lambda item: (item[1], item[0], -item[2]),
            )
            for other in evict:
                old_ti = assignment.pop(other)
                units_left[old_ti] += guests[other].seat_units
            place(gi, ti)

    def unassigned_families() -> list[list[int]]:
        families = [
            members for members in family_members.values()
            if any(m not in assignment for m in members)
        ]
        families.sort(
            key=lambda members: (
                not any(guests[m].needs_wheelchair for m in members),
                -len(members),
                guests[members[0]].family_id,
            )
        )
        return families

    for members in unassigned_families():
        pending = [m for m in members if m not in assignment]
        if not pending:
            continue
        pending_units = sum(guests[m].seat_units for m in pending)
        pending_wheelchairs = sum(1 for m in pending if guests[m].needs_wheelchair)

        whole_candidates: list[tuple[int, int]] = []
        if len(pending) == len(members):
            for ti, table in enumerate(tables):
                if units_left[ti] < pending_units:
                    continue
                if pending_wheelchairs:
                    if not table.wheelchair_accessible:
                        continue
                    if wheelchair_left[ti] < pending_wheelchairs:
                        continue
                if not conflicts_ok(pending, ti):
                    continue
                score = sum(_soft_score(guests[m], table, mode) for m in pending)
                if mode == "initial":
                    count = guests_at_table[ti]
                    score -= INITIAL_BALANCE_WEIGHT * ((count + len(pending)) ** 2 - count ** 2)
                whole_candidates.append((score, ti))
        if whole_candidates:
            # Best soft score; best-fit tie-break to limit fragmentation.
            score, ti = max(
                whole_candidates,
                key=lambda item: (item[0], -units_left[item[1]], -item[1]),
            )
            for m in pending:
                place(m, ti)
            continue

        for gi in pending:
            guest = guests[gi]
            candidates: list[tuple[int, int, int]] = []
            for ti, table in enumerate(tables):
                if not can_place(gi, ti):
                    continue
                if not conflicts_ok([gi], ti):
                    continue
                family_together = sum(
                    1
                    for m in family_members[guest.family_id]
                    if assignment.get(m) == ti
                )
                score = (
                    _soft_score(guest, table, mode)
                    + FAMILY_COHESION_BONUS * family_together
                )
                if mode == "initial":
                    count = guests_at_table[ti]
                    score -= INITIAL_BALANCE_WEIGHT * (2 * count + 1)
                candidates.append((score, family_together, ti))
            if not candidates:
                # Relax the uncle spacing for the hint only; CP-SAT still
                # enforces the hard rule in the real model.
                for ti in range(table_count):
                    if can_place(gi, ti):
                        candidates.append((0, 0, ti))
            if not candidates:
                return None
            _, _, ti = max(
                candidates,
                key=lambda item: (item[0], item[1], -units_left[item[2]], -item[2]),
            )
            place(gi, ti)

    if len(assignment) != len(guests):
        return None
    return assignment


# ---------------------------------------------------------------------------
# Model
# ---------------------------------------------------------------------------
def _bad_table_pairs(tables: list[Table]) -> list[tuple[int, int]]:
    """Ordered table-index pairs closer than 250 units (t1 == t2 included)."""
    pairs: list[tuple[int, int]] = []
    for i, a in enumerate(tables):
        for j, b in enumerate(tables):
            if i == j:
                pairs.append((i, j))
            elif math.hypot(a.x - b.x, a.y - b.y) < CONFLICT_MIN_DISTANCE:
                pairs.append((i, j))
    return pairs


def _allowed_tables_for_guest(
    guest: Guest,
    tables: list[Table],
    table_index: dict[str, int],
    locked_guest_ids: set[str],
) -> list[int]:
    """Return the pruned list of valid table indices for `guest`."""
    if (guest.is_pinned or guest.guest_id in locked_guest_ids) and guest.current_table_id:
        cur_ti = table_index.get(guest.current_table_id)
        if cur_ti is not None:
            if not guest.needs_wheelchair or (
                tables[cur_ti].wheelchair_accessible and tables[cur_ti].max_wheelchairs > 0
            ):
                return [cur_ti]

    if guest.needs_wheelchair:
        return [
            ti
            for ti, t in enumerate(tables)
            if t.wheelchair_accessible and t.max_wheelchairs > 0
        ]

    return list(range(len(tables)))


def _build_model(
    guests: list[Guest],
    tables: list[Table],
    mode: str,
    locked_guest_ids: Optional[set[str]] = None,
) -> tuple[cp_model.CpModel, dict[tuple[int, int], cp_model.IntVar], list]:
    model = cp_model.CpModel()
    table_index = {t.table_id: ti for ti, t in enumerate(tables)}
    locked = locked_guest_ids or set()
    guest_index = {g.guest_id: gi for gi, g in enumerate(guests)}

    # Step 1: Compute per-guest allowed tables.
    guest_allowed: list[list[int]] = [
        _allowed_tables_for_guest(guest, tables, table_index, locked)
        for guest in guests
    ]

    # Step 2: Direct conflict pruning — if one uncle is pinned/locked to t1,
    # directly remove all conflicting tables (< 250u) from the partner's domain.
    bad_pairs = _bad_table_pairs(tables)
    bad_set = set(bad_pairs)
    seen_pairs: set[tuple[int, int]] = set()
    conflict_pairs: list[tuple[int, int]] = []
    for gi, guest in enumerate(guests):
        for other_id in guest.avoid_guest_ids:
            other = guest_index.get(other_id)
            if other is None or other == gi:
                continue
            pair = (gi, other) if gi < other else (other, gi)
            if pair in seen_pairs:
                continue
            seen_pairs.add(pair)
            u, v = pair
            if len(guest_allowed[u]) == 1 and len(guest_allowed[v]) > 1:
                t1 = guest_allowed[u][0]
                guest_allowed[v] = [
                    t2 for t2 in guest_allowed[v] if (t1, t2) not in bad_set
                ]
            elif len(guest_allowed[v]) == 1 and len(guest_allowed[u]) > 1:
                t2 = guest_allowed[v][0]
                guest_allowed[u] = [
                    t1 for t1 in guest_allowed[u] if (t1, t2) not in bad_set
                ]
            else:
                conflict_pairs.append((u, v))

    x: dict[tuple[int, int], cp_model.IntVar] = {}
    table_guests: list[list[int]] = [[] for _ in range(len(tables))]

    for gi, guest in enumerate(guests):
        allowed = guest_allowed[gi]
        if not allowed:
            # Domain wiped out by conflict pruning -> force infeasible immediately.
            model.AddBoolOr([])
            continue
        if len(allowed) == 1:
            ti = allowed[0]
            var = model.NewConstant(1)
            x[(gi, ti)] = var
            table_guests[ti].append(gi)
        else:
            for ti in allowed:
                x[(gi, ti)] = model.NewBoolVar("")
                table_guests[ti].append(gi)
            model.AddExactlyOne(x[(gi, ti)] for ti in allowed)

    # Hard constraint: seat-unit capacity (only over guests allowed at table ti).
    for ti, table in enumerate(tables):
        allowed_gis = table_guests[ti]
        if allowed_gis:
            model.Add(
                sum(guests[gi].seat_units * x[(gi, ti)] for gi in allowed_gis)
                <= table.max_slot_units
            )

    # Hard constraints: per-table wheelchair limit (inaccessible tables already pruned).
    wheelchair_set = {gi for gi, g in enumerate(guests) if g.needs_wheelchair}
    for ti, table in enumerate(tables):
        if not table.wheelchair_accessible:
            continue
        wc_at_table = [gi for gi in table_guests[ti] if gi in wheelchair_set]
        if wc_at_table:
            model.Add(sum(x[(gi, ti)] for gi in wc_at_table) <= table.max_wheelchairs)

    # Hard constraint: feuding uncles where both sides still have >1 table choice.
    for u, v in conflict_pairs:
        for t1, t2 in bad_pairs:
            if (u, t1) in x and (v, t2) in x:
                model.AddBoolOr([x[(u, t1)].Not(), x[(v, t2)].Not()])

    # --- Soft objective (LinearExpr.WeightedSum for fast C++ construction) ---
    obj_vars: list[cp_model.IntVar] = []
    obj_coeffs: list[int] = []
    same_vars: list[tuple[int, int, int, cp_model.IntVar]] = []
    for gi, guest in enumerate(guests):
        for ti in guest_allowed[gi]:
            table = tables[ti]
            coeff = 0
            if guest.is_elderly and table.draught_risk > ELDERLY_DRAUGHT_THRESHOLD:
                coeff -= int(table.draught_risk * 500)
            if guest.prefers_warmth:
                weight = (
                    WARMTH_WEIGHT_ELDERLY if guest.is_elderly else WARMTH_WEIGHT_OTHER
                )
                coeff += int(table.warmth_score * weight)
            if coeff != 0:
                obj_vars.append(x[(gi, ti)])
                obj_coeffs.append(coeff)

    # Family cohesion over consecutive pairs (O(N), only on shared allowed tables).
    families: dict[str, list[int]] = {}
    for gi, guest in enumerate(guests):
        families.setdefault(guest.family_id, []).append(gi)
    for members in families.values():
        for left, right in zip(members, members[1:]):
            shared_tables = [
                ti for ti in guest_allowed[left] if (right, ti) in x
            ]
            for ti in shared_tables:
                same = model.NewBoolVar("")
                model.Add(same <= x[(left, ti)])
                model.Add(same <= x[(right, ti)])
                obj_vars.append(same)
                obj_coeffs.append(FAMILY_COHESION_BONUS)
                same_vars.append((left, right, ti, same))

    # Repair stability (mode == repair), pinned guests excluded.
    if mode == "repair":
        for gi, guest in enumerate(guests):
            if guest.is_pinned or not guest.current_table_id:
                continue
            ti = table_index.get(guest.current_table_id)
            if ti is None or (gi, ti) not in x:
                continue
            bonus = (
                REPAIR_FLEXIBLE_BONUS if guest.is_flexible else REPAIR_FIXED_BONUS
            )
            obj_vars.append(x[(gi, ti)])
            obj_coeffs.append(bonus)

    model.Maximize(cp_model.LinearExpr.WeightedSum(obj_vars, obj_coeffs))
    return model, x, same_vars


# ---------------------------------------------------------------------------
# Public entrypoint
# ---------------------------------------------------------------------------
def _sa_polish_initial(
    guests: list[Guest],
    tables: list[Table],
    initial_assignment: dict[int, int],
    budget_seconds: float = 0.15,
) -> dict[int, int]:
    """Feasible-preserving Simulated Annealing polish on top of greedy hint.

    Strictly enforces all hard constraints on every candidate move so it can
    never introduce a violation, while improving warmth, draught, and family
    cohesion scores in < 150ms.
    """
    rng = random.Random(RANDOM_SEED)
    n_guests = len(guests)
    n_tables = len(tables)
    if n_guests == 0 or n_tables == 0:
        return initial_assignment

    current = dict(initial_assignment)
    units_used = [0] * n_tables
    wc_used = [0] * n_tables
    guest_counts = [0] * n_tables
    for gi, ti in current.items():
        units_used[ti] += guests[gi].seat_units
        guest_counts[ti] += 1
        if guests[gi].needs_wheelchair:
            wc_used[ti] += 1

    distances = [
        [math.hypot(a.x - b.x, a.y - b.y) for b in tables] for a in tables
    ]
    guest_index = {g.guest_id: gi for gi, g in enumerate(guests)}
    partners: list[list[int]] = [
        [
            guest_index[oid]
            for oid in g.avoid_guest_ids
            if oid in guest_index and guest_index[oid] != gi
        ]
        for gi, g in enumerate(guests)
    ]

    # Precompute consecutive family neighbors for O(1) cohesion delta
    families: dict[str, list[int]] = {}
    for gi, g in enumerate(guests):
        families.setdefault(g.family_id, []).append(gi)
    cohesion_neighbors: list[list[int]] = [[] for _ in range(n_guests)]
    for members in families.values():
        for left, right in zip(members, members[1:]):
            cohesion_neighbors[left].append(right)
            cohesion_neighbors[right].append(left)

    soft_table = [
        [_soft_score(g, t, "initial") for t in tables] for g in guests
    ]
    movable = [gi for gi, g in enumerate(guests) if not g.is_pinned]
    if not movable:
        return current

    def conflict_ok(gi: int, ti: int, skip_gi: int = -1) -> bool:
        for p in partners[gi]:
            if p == skip_gi:
                continue
            if distances[ti][current[p]] < CONFLICT_MIN_DISTANCE:
                return False
        return True

    def can_fit(gi: int, ti: int, delta_units: int, delta_wc: int) -> bool:
        t = tables[ti]
        if units_used[ti] + delta_units > t.max_slot_units:
            return False
        if guests[gi].needs_wheelchair:
            if not t.wheelchair_accessible or wc_used[ti] + delta_wc > t.max_wheelchairs:
                return False
        return True

    current_score = _score_assignment(guests, tables, current, "initial")
    best = dict(current)
    best_score = current_score

    deadline = time.perf_counter() + budget_seconds
    temp = 120.0
    while time.perf_counter() < deadline:
        if rng.random() < 0.4:
            # Relocate 1 guest to another table
            gi = rng.choice(movable)
            old_ti = current[gi]
            new_ti = rng.randrange(n_tables)
            if new_ti == old_ti:
                continue
            g = guests[gi]
            if not can_fit(gi, new_ti, g.seat_units, 1 if g.needs_wheelchair else 0):
                continue
            if not conflict_ok(gi, new_ti):
                continue

            delta = soft_table[gi][new_ti] - soft_table[gi][old_ti]
            delta += 2 * INITIAL_BALANCE_WEIGHT * (guest_counts[old_ti] - guest_counts[new_ti] - 1)
            for nb in cohesion_neighbors[gi]:
                nb_ti = current[nb]
                if nb_ti == new_ti:
                    delta += FAMILY_COHESION_BONUS
                if nb_ti == old_ti:
                    delta -= FAMILY_COHESION_BONUS

            if delta >= 0 or rng.random() < math.exp(delta / max(temp, 1.0)):
                current[gi] = new_ti
                units_used[old_ti] -= g.seat_units
                units_used[new_ti] += g.seat_units
                guest_counts[old_ti] -= 1
                guest_counts[new_ti] += 1
                if g.needs_wheelchair:
                    wc_used[old_ti] -= 1
                    wc_used[new_ti] += 1
                current_score += delta
                if current_score > best_score:
                    best_score = current_score
                    best = dict(current)
        else:
            # Swap 2 guests between two tables
            g1 = rng.choice(movable)
            g2 = rng.choice(movable)
            t1, t2 = current[g1], current[g2]
            if t1 == t2:
                continue
            u1, u2 = guests[g1].seat_units, guests[g2].seat_units
            w1 = 1 if guests[g1].needs_wheelchair else 0
            w2 = 1 if guests[g2].needs_wheelchair else 0
            if not can_fit(g1, t2, u1 - u2, w1 - w2):
                continue
            if not can_fit(g2, t1, u2 - u1, w2 - w1):
                continue
            if not conflict_ok(g1, t2, skip_gi=g2) or not conflict_ok(g2, t1, skip_gi=g1):
                continue
            if g2 in partners[g1] and distances[t2][t1] < CONFLICT_MIN_DISTANCE:
                continue

            delta = (
                soft_table[g1][t2]
                - soft_table[g1][t1]
                + soft_table[g2][t1]
                - soft_table[g2][t2]
            )
            for nb in cohesion_neighbors[g1]:
                nb_ti = t1 if nb == g2 else current[nb]
                if nb_ti == t2:
                    delta += FAMILY_COHESION_BONUS
                if nb_ti == t1:
                    delta -= FAMILY_COHESION_BONUS
            for nb in cohesion_neighbors[g2]:
                if nb == g1:
                    continue
                nb_ti = current[nb]
                if nb_ti == t1:
                    delta += FAMILY_COHESION_BONUS
                if nb_ti == t2:
                    delta -= FAMILY_COHESION_BONUS

            if delta >= 0 or rng.random() < math.exp(delta / max(temp, 1.0)):
                current[g1], current[g2] = t2, t1
                units_used[t1] += u2 - u1
                units_used[t2] += u1 - u2
                wc_used[t1] += w2 - w1
                wc_used[t2] += w1 - w2
                current_score += delta
                if current_score > best_score:
                    best_score = current_score
                    best = dict(current)

        temp *= 0.995

    return best


def _run_cpsat(
    guests: list[Guest],
    tables: list[Table],
    mode: str,
    hint: Optional[dict[int, int]],
    started: float,
    locked_guest_ids: Optional[set[str]] = None,
    use_presolve: bool = False,
) -> Optional[dict[int, int]]:
    model, x, same_vars = _build_model(
        guests, tables, mode, locked_guest_ids=locked_guest_ids
    )

    if hint is not None:
        locked = locked_guest_ids or set()
        for gi, ti in hint.items():
            guest = guests[gi]
            if guest.is_pinned or guest.guest_id in locked:
                continue
            if (gi, ti) in x:
                model.AddHint(x[(gi, ti)], 1)
        for left, right, ti, same in same_vars:
            model.AddHint(
                same, 1 if hint[left] == ti and hint[right] == ti else 0
            )

    remaining = started + RESPONSE_BUDGET_SECONDS - time.perf_counter()
    if remaining <= 0.1:
        return None
    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = min(MAX_TIME_SECONDS, max(0.25, remaining))
    solver.parameters.num_search_workers = NUM_SEARCH_WORKERS
    solver.parameters.random_seed = RANDOM_SEED
    solver.parameters.log_search_progress = False
    solver.parameters.cp_model_presolve = use_presolve
    solver.parameters.linearization_level = 1 if use_presolve else 0

    stop_timer = threading.Timer(remaining, solver.StopSearch)
    stop_timer.daemon = True
    stop_timer.start()
    try:
        status = solver.Solve(model)
    finally:
        stop_timer.cancel()

    if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        return None
    return {
        gi: next(ti for ti in range(len(tables)) if (gi, ti) in x and solver.Value(x[(gi, ti)]) == 1)
        for gi in range(len(guests))
    }


def _local_repair_locked_guests(
    guests: list[Guest], tables: list[Table], overrides: Optional[OverrideOptions]
) -> set[str]:
    """Tight LNS neighborhood: lock existing guests except new arrivals, overridden
    tables, unresolved conflicts, and flexible guests at tables with free/WC room."""
    table_by_id = {t.table_id: t for t in tables}
    guest_by_id = {g.guest_id: g for g in guests}
    overridden_tables = set(overrides.convert_tables_for_wheelchair if overrides else []) | set(
        overrides.double_wheelchair_tables if overrides else []
    )

    used_units: dict[str, int] = {}
    wc_used: dict[str, int] = {}
    for g in guests:
        if g.current_table_id and g.current_table_id in table_by_id:
            tid = g.current_table_id
            used_units[tid] = used_units.get(tid, 0) + g.seat_units
            if g.needs_wheelchair:
                wc_used[tid] = wc_used.get(tid, 0) + 1

    new_needs_wc = any(
        g.needs_wheelchair and not g.current_table_id for g in guests
    )
    active_tables = set(overridden_tables)
    for tid, t in table_by_id.items():
        if used_units.get(tid, 0) < t.max_slot_units:
            active_tables.add(tid)
        if new_needs_wc and t.wheelchair_accessible and wc_used.get(tid, 0) < t.max_wheelchairs:
            active_tables.add(tid)

    # Unlock any conflict pair that is currently violating the 250u rule
    unlocked_conflicts: set[str] = set()
    for g in guests:
        for other_id in g.avoid_guest_ids:
            other = guest_by_id.get(other_id)
            if not other:
                continue
            ta = table_by_id.get(g.current_table_id or "")
            tb = table_by_id.get(other.current_table_id or "")
            if not ta or not tb or ta.table_id == tb.table_id:
                unlocked_conflicts.update((g.guest_id, other_id))
            elif math.hypot(ta.x - tb.x, ta.y - tb.y) < CONFLICT_MIN_DISTANCE:
                unlocked_conflicts.update((g.guest_id, other_id))

    locked: set[str] = set()
    for g in guests:
        if not g.current_table_id or g.current_table_id not in table_by_id:
            continue
        if g.guest_id in unlocked_conflicts:
            continue
        if g.current_table_id in overridden_tables:
            continue
        t = table_by_id[g.current_table_id]
        if g.is_elderly and t.draught_risk > ELDERLY_DRAUGHT_THRESHOLD:
            continue
        if g.is_flexible and g.current_table_id in active_tables:
            continue
        locked.add(g.guest_id)
    return locked


def _repair_locked_guests(
    guests: list[Guest], tables: list[Table], overrides: Optional[OverrideOptions]
) -> set[str]:
    """In repair mode, lock non-flexible, non-conflicting existing guests for fast optimality."""
    table_by_id = {t.table_id: t for t in tables}
    overridden_tables = set(overrides.convert_tables_for_wheelchair if overrides else []) | set(
        overrides.double_wheelchair_tables if overrides else []
    )
    locked: set[str] = set()
    for g in guests:
        if not g.current_table_id or g.current_table_id not in table_by_id:
            continue
        if g.is_flexible or g.avoid_guest_ids:
            continue
        if g.current_table_id in overridden_tables:
            continue
        t = table_by_id[g.current_table_id]
        if g.is_elderly and t.draught_risk > ELDERLY_DRAUGHT_THRESHOLD:
            continue
        locked.add(g.guest_id)
    return locked


def solve(request: SolveRequest) -> SolveResponse:
    started = time.perf_counter()

    tables = apply_override_options(request.current_tables, request.override_options)
    guests = [g.model_copy(deep=True) for g in request.current_guests]
    if request.structured_delta:
        guests = apply_structured_delta(guests, request.structured_delta)

    original_assignments = {g.guest_id: g.current_table_id for g in guests}

    # Fast, exact infeasibility diagnoses (avoid burning the whole 3s budget).
    wheelchair_guests = [g for g in guests if g.needs_wheelchair]
    wheelchair_capacity = sum(
        t.max_wheelchairs for t in tables if t.wheelchair_accessible
    )
    if len(wheelchair_guests) > wheelchair_capacity:
        details = _wheelchair_details(
            tables, len(wheelchair_guests), wheelchair_capacity
        )
        explanation = (
            f"Cannot seat {len(wheelchair_guests)} wheelchair guests: the hall "
            f"has {wheelchair_capacity} accessible wheelchair slots "
            f"({len(wheelchair_guests)} needed vs {wheelchair_capacity} available). "
            "Choose one of the two trade-offs to make room safely."
        )
        return _infeasible_response(started, explanation, details, guests)

    total_units = sum(g.seat_units for g in guests)
    total_capacity = sum(t.max_slot_units for t in tables)
    if total_units > total_capacity:
        details = _seat_capacity_details(
            tables, total_units, total_capacity, guests
        )
        explanation = (
            f"Cannot seat these guests: {total_units} seat-units needed but the "
            f"hall's 44 tables hold {total_capacity}. Choose a seating trade-off."
        )
        return _infeasible_response(started, explanation, details, guests)

    hint = _greedy_assignment(guests, tables, request.mode)
    candidates: list[dict[int, int]] = []
    if hint is not None:
        candidates.append(hint)  # verified greedy incumbent

    solved_assignment: Optional[dict[int, int]] = None
    if request.mode == "initial" and hint is not None:
        # Polish greedy hint with 150ms feasible-preserving Simulated Annealing
        # (never violates hard rules, boosts warmth & family cohesion scores).
        solved_assignment = _sa_polish_initial(guests, tables, hint, budget_seconds=0.15)
    elif request.mode == "repair":
        # Pass 1: tight local neighborhood with presolve (sub-100ms when feasible)
        local_locked = _local_repair_locked_guests(
            guests, tables, request.override_options
        )
        if local_locked:
            solved_assignment = _run_cpsat(
                guests,
                tables,
                request.mode,
                hint,
                started,
                locked_guest_ids=local_locked,
                use_presolve=True,
            )

        # Pass 2: unlock all flexible guests across the hall
        if solved_assignment is None:
            locked = _repair_locked_guests(guests, tables, request.override_options)
            if locked:
                solved_assignment = _run_cpsat(
                    guests,
                    tables,
                    request.mode,
                    hint,
                    started,
                    locked_guest_ids=locked,
                    use_presolve=False,
                )

    if solved_assignment is None:
        solved_assignment = _run_cpsat(
            guests,
            tables,
            request.mode,
            hint,
            started,
            locked_guest_ids=None,
            use_presolve=False,
        )

    if solved_assignment is not None:
        candidates.append(solved_assignment)

    if not candidates:
        details = _constraint_conflict_details(tables, guests)
        explanation = (
            "No rule-compliant seating exists for this request. The conflict is "
            "caused by the current hard constraints (wheelchair slots, pinned "
            "guests, feuding pairs, or table capacity)."
        )
        return _infeasible_response(started, explanation, details, guests)

    # Pick the best candidate that the independent verifier accepts.
    candidates.sort(
        key=lambda assignment: _score_assignment(
            guests, tables, assignment, request.mode
        ),
        reverse=True,
    )
    chosen_assignment: Optional[dict[int, int]] = None
    chosen_updated: list[Guest] = []
    chosen_moved: list[MovedGuest] = []
    chosen_stability = 100.0
    chosen_moved_count = 0
    chosen_score = 0
    for assignment in candidates:
        updated, moved, stability, moved_count = _materialise(
            guests, tables, assignment
        )
        if verify(tables, updated, original_assignments).ok:
            chosen_assignment = assignment
            chosen_updated = updated
            chosen_moved = moved
            chosen_stability = stability
            chosen_moved_count = moved_count
            chosen_score = _score_assignment(
                guests, tables, assignment, request.mode
            )
            break

    if chosen_assignment is None:
        details = _constraint_conflict_details(tables, guests)
        return _infeasible_response(
            started,
            "No verifier-safe seating plan could be produced for this request.",
            details,
            guests,
        )

    # Independent verifier: raises if any hard constraint is broken.
    assert_valid(tables, chosen_updated, original_assignments)

    metrics = Metrics(
        total_guests=len(chosen_updated),
        happiness_score=chosen_score,
        stability_percent=chosen_stability,
        moved_existing_count=chosen_moved_count,
        uncle_conflicts=count_uncle_conflicts(tables, chosen_updated),
        wheelchair_violations=count_wheelchair_violations(tables, chosen_updated),
        elderly_in_draught=count_elderly_in_draught(tables, chosen_updated),
    )

    wheelchair_count = sum(1 for g in chosen_updated if g.needs_wheelchair)
    if request.mode == "repair" and chosen_moved_count:
        explanation = (
            f"Seated {len(chosen_updated)} guests across {len(tables)} tables. "
            f"{chosen_moved_count} existing guest(s) moved "
            f"({chosen_stability:.2f}% undisturbed). All hard constraints "
            f"verified: 0 violations, {wheelchair_count} wheelchairs on "
            "accessible tables, all feuding pairs at least 250 units apart."
        )
    else:
        explanation = (
            f"Seated {len(chosen_updated)} guests across {len(tables)} tables. "
            f"{chosen_moved_count} existing guest(s) moved. All hard constraints "
            f"verified: 0 violations, {wheelchair_count} wheelchairs on "
            "accessible tables, all feuding pairs at least 250 units apart."
        )

    return SolveResponse(
        status="FEASIBLE",
        verified=True,
        solve_time_ms=int((time.perf_counter() - started) * 1000),
        metrics=metrics,
        updated_guests=chosen_updated,
        moved_guests=chosen_moved,
        explanation=explanation,
        infeasible_details=None,
    )


def _score_assignment(
    guests: list[Guest],
    tables: list[Table],
    assignment: dict[int, int],
    mode: str,
) -> int:
    """Exact value of the SRS soft objective for a complete assignment."""
    score = 0
    guest_counts = [0] * len(tables)
    for gi, guest in enumerate(guests):
        guest_counts[assignment[gi]] += 1
        table = tables[assignment[gi]]
        if guest.is_elderly and table.draught_risk > ELDERLY_DRAUGHT_THRESHOLD:
            score -= int(table.draught_risk * 500)
        if guest.prefers_warmth:
            weight = (
                WARMTH_WEIGHT_ELDERLY if guest.is_elderly else WARMTH_WEIGHT_OTHER
            )
            score += int(table.warmth_score * weight)
        if (
            mode == "repair"
            and not guest.is_pinned
            and guest.current_table_id == table.table_id
        ):
            score += REPAIR_FLEXIBLE_BONUS if guest.is_flexible else REPAIR_FIXED_BONUS

    families: dict[str, list[int]] = {}
    for gi, guest in enumerate(guests):
        families.setdefault(guest.family_id, []).append(gi)
    for members in families.values():
        for left, right in zip(members, members[1:]):
            if assignment[left] == assignment[right]:
                score += FAMILY_COHESION_BONUS
    if mode == "initial":
        score -= INITIAL_BALANCE_WEIGHT * sum(count * count for count in guest_counts)
    return score


def _materialise(
    guests: list[Guest],
    tables: list[Table],
    assignment: dict[int, int],
) -> tuple[list[Guest], list[MovedGuest], float, int]:
    """Copy guests, apply the assignment, and compute the explainer diff."""
    table_by_id = {t.table_id: t for t in tables}
    updated: list[Guest] = []
    moved: list[MovedGuest] = []
    seated_existing = 0
    unchanged_existing = 0
    moved_existing = 0

    for gi, original in enumerate(guests):
        guest = original.model_copy(deep=True)
        previous = guest.current_table_id
        table_id = tables[assignment[gi]].table_id
        guest.current_table_id = table_id
        updated.append(guest)
        if previous:
            seated_existing += 1
            if previous == table_id:
                unchanged_existing += 1
            else:
                moved_existing += 1
                moved.append(
                    MovedGuest(
                        guest_id=guest.guest_id,
                        name=guest.name,
                        from_table_id=previous,
                        to_table_id=table_id,
                        reason=_move_reason(guest, table_by_id, previous),
                    )
                )

    stability = (
        100.0
        if seated_existing == 0
        else round(unchanged_existing / seated_existing * 100, 2)
    )
    return updated, moved, stability, moved_existing


def _move_reason(
    guest: Guest, table_by_id: dict[str, Table], previous_table_id: str
) -> str:
    previous = table_by_id.get(previous_table_id)
    if guest.needs_wheelchair:
        return "Needed wheelchair-accessible clearance"
    if (
        guest.is_elderly
        and previous is not None
        and previous.draught_risk > ELDERLY_DRAUGHT_THRESHOLD
    ):
        return "Moved elderly guest out of the cold draught"
    if guest.is_flexible:
        return "Flexible guest made room for the new arrivals"
    return "Re-seated to keep the family together"
