"""Google OR-Tools CP-SAT seating solver (see skills/ortools-solver-skill.md)."""

from __future__ import annotations

import math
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

    x: dict[tuple[int, int], cp_model.IntVar] = {}
    guest_allowed: list[list[int]] = []
    table_guests: list[list[int]] = [[] for _ in range(len(tables))]

    for gi, guest in enumerate(guests):
        allowed = _allowed_tables_for_guest(guest, tables, table_index, locked)
        guest_allowed.append(allowed)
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

    # Hard constraint: feuding uncles stay >= 250 units apart.
    guest_index = {g.guest_id: gi for gi, g in enumerate(guests)}
    seen_pairs: set[tuple[int, int]] = set()
    bad_pairs = _bad_table_pairs(tables)
    for guest in guests:
        for other_id in guest.avoid_guest_ids:
            other = guest_index.get(other_id)
            if other is None or other == guest_index[guest.guest_id]:
                continue
            pair = tuple(sorted((guest_index[guest.guest_id], other)))
            if pair in seen_pairs:
                continue
            seen_pairs.add(pair)
            u, v = pair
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
    if request.mode == "repair":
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
    for gi, guest in enumerate(guests):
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
