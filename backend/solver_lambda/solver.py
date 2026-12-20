"""Google OR-Tools CP-SAT seating solver (see skills/ortools-solver-skill.md)."""

from __future__ import annotations

import math
import random
import time
from collections import Counter, defaultdict
from typing import Optional

from ortools.graph.python import linear_sum_assignment
from ortools.sat.python import cp_model

try:  # Lambda package layout vs. local package layout
    from .delta import apply_structured_delta
    from .models import (
        REQUIRED,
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
        REQUIRED,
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

# Include model construction in each deadline and reserve time for verification.
ARRIVAL_SECONDS = 0.09
REPAIR_SECONDS = 0.22
SMALL_MODEL_LIMIT = 240
ANNEALING_ITERATIONS = 16_000
SEARCH_SECONDS = MAX_TIME_SECONDS - 0.25

ELDERLY_DRAUGHT_THRESHOLD = 0.35
FAMILY_COHESION_BONUS = 150
RELATION_BONUS = {"spouse": 900, "parent_child": 700, "sibling": 300, "cousin": 100}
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
    convert = set(overrides.convert_tables_for_wheelchair)
    double = set(overrides.double_wheelchair_tables)
    if (convert | double) - by_id.keys() or convert & double:
        raise ValueError("Choose one valid conversion per table")

    for table_id in overrides.convert_tables_for_wheelchair:
        table = by_id[table_id]
        if table.wheelchair_limit == 0 or table.max_slot_units < 2:
            raise ValueError(f"{table_id} has no approved conversion")
        if table.wheelchair_accessible:
            table.max_wheelchairs = max(table.max_wheelchairs, 1)
            continue
        # Removing 2 standard chairs creates turning clearance (SRS option 1).
        table.wheelchair_accessible = True
        table.max_wheelchairs = max(table.max_wheelchairs, 1)
        if table.max_slot_units < 4:
            raise ValueError(f"{table_id} lacks space for conversion")
        table.max_slot_units -= 2
        table.zone = "wheelchair_aisle"

    for table_id in overrides.double_wheelchair_tables:
        table = by_id[table_id]
        if (not table.wheelchair_accessible or table.max_slot_units < 4 or table.max_wheelchairs > 2 or
                (table.wheelchair_limit is not None and table.wheelchair_limit < 2)):
            raise ValueError(f"{table_id} cannot accommodate a second wheelchair")
        table.wheelchair_accessible = True
        table.max_wheelchairs = max(table.max_wheelchairs, 2)
        # Wider turning radius: cap the table at 6 slot-units (SRS option 2).
        table.max_slot_units = min(table.max_slot_units, 6)
        table.zone = "wheelchair_aisle"

    for tid in convert | double:
        table = by_id[tid]
        if table.wheelchair_limit is not None:
            table.wheelchair_limit = min(table.wheelchair_limit, table.max_slot_units // 2)
    return updated


# ---------------------------------------------------------------------------
# Diagnostics for INFEASIBLE
# ---------------------------------------------------------------------------
def _swap_layouts(guests: list[Guest], tables: list[Table], needed: int):
    """Try the smallest local change before searching all permitted layouts."""
    pinned = Counter()
    regular = Counter()
    occupied = Counter()
    for guest in guests:
        tid = guest.current_table_id
        occupied[tid] += guest.seat_units
        if guest.is_pinned:
            if guest.needs_wheelchair:
                pinned[tid] += 1
            else:
                regular[tid] += 1

    proposal = [t.model_copy() for t in tables]
    limits = {}
    for t in proposal:
        if not t.wheelchair_accessible:
            continue
        tid = t.table_id
        physical = (t.max_slot_units - regular[tid]) // 2
        limit = min(physical, t.wheelchair_limit) if t.wheelchair_limit is not None else physical
        limits[tid] = max(t.max_wheelchairs, limit)
        t.max_wheelchairs = max(t.max_wheelchairs, min(limit, pinned[tid]))

    shortage = needed - sum(t.max_wheelchairs for t in proposal if t.wheelchair_accessible)
    for _ in range(shortage):
        choices = [t for t in proposal if t.max_wheelchairs < limits.get(t.table_id, 0)]
        if not choices:
            break
        table = max(choices, key=lambda t: (t.max_slot_units - occupied[t.table_id], -t.max_wheelchairs))
        table.max_wheelchairs += 1
        occupied[table.table_id] += 2
    if proposal != tables:
        yield proposal
    # Companions or conflicts may force the extra positions to different tables.
    expanded = [t.model_copy(update={"max_wheelchairs": limits.get(t.table_id, t.max_wheelchairs)})
                for t in tables]
    if expanded != proposal:
        yield expanded


def _wheelchair_options(
    request: SolveRequest, tables: list[Table], guests: list[Guest], deficit: int,
    deadline: float,
) -> list[TradeoffOption]:
    """Test proposed configurations on the already-expanded roster."""
    if request.override_options.convert_tables_for_wheelchair or request.override_options.double_wheelchair_tables:
        return []
    load = Counter()
    for guest in guests:
        if guest.is_pinned:
            load[guest.current_table_id] += guest.seat_units
    convert = [t for t in tables if not t.wheelchair_accessible and t.max_slot_units >= 4
               and t.wheelchair_limit != 0 and load[t.table_id] <= t.max_slot_units - 2]
    double = [t for t in tables if t.wheelchair_accessible and t.max_wheelchairs == 1
              and t.max_slot_units >= 4 and load[t.table_id] <= 6
              and (t.wheelchair_limit is None or t.wheelchair_limit >= 2)]
    options = []
    for candidates, preferred, field, option_id, action in (
        (convert, CONVERT_PREFERRED, "convert_tables_for_wheelchair",
         "CONVERT_AISLE_TABLES", "Confirm accessible routes and convert"),
        (double, DOUBLE_PREFERRED, "double_wheelchair_tables",
         "ALLOW_DOUBLE_WHEELCHAIR", "Confirm clearance for two wheelchairs at"),
    ):
        if len(candidates) < deficit:
            continue
        priority = {tid: i for i, tid in enumerate(preferred)}
        candidates.sort(key=lambda t: (load[t.table_id], priority.get(t.table_id, len(priority))))
        for offset in range(min(4, len(candidates) - deficit + 1)):
            if time.perf_counter() >= deadline:
                return options
            ids = [t.table_id for t in candidates[offset:offset + deficit]]
            payload = {field: ids}
            changed = apply_override_options(tables, OverrideOptions(**payload))
            if sum(t.max_slot_units for t in changed) < sum(g.seat_units for g in guests):
                continue
            stop = min(deadline, time.perf_counter() + 0.35)
            try:
                plan = _search(guests, changed, request, stop)
                if plan is None and request.allow_chair_swaps:
                    needed = sum(g.needs_wheelchair for g in guests)
                    for candidate in _swap_layouts(guests, changed, needed):
                        plan = _search(guests, candidate, request, stop)
                        if plan is not None:
                            break
            except TimeoutError:
                continue
            if plan is None:
                continue
            lost = sum(a.max_slot_units - b.max_slot_units for a, b in zip(tables, changed))
            options.append(TradeoffOption(
                option_id=option_id, title=f"{action} {', '.join(ids)}",
                impact=f"Verified seating for {len(guests)} guests. {lost} fewer seat units.",
                override_payload=payload,
            ))
            break
    return options


def _conflict_reason(guests: list[Guest], tables: list[Table]) -> str:
    """Give a specific cause only when the rule alone proves a contradiction."""
    groups = list(_companions(guests))
    grouped = {i for group in groups for i in group}
    groups.extend([i] for i in range(len(guests)) if i not in grouped)
    fixed = {}
    loads = Counter()
    wheels = Counter()
    for group in groups:
        members = [guests[i] for i in group]
        ids = {g.guest_id for g in members}
        pins = {g.current_table_id for g in members if g.is_pinned}
        names = ", ".join(sorted(ids))
        if len(pins) > 1:
            return f"{names} must sit together but have different pins. Release or change a pin."
        if any(ids.intersection(g.avoid_guest_ids) for g in members):
            return f"{names} must sit together and also sit apart. Review their rules."
        units = sum(g.seat_units for g in members)
        wc = sum(g.needs_wheelchair for g in members)
        if not any((not pins or t.table_id in pins) and t.max_slot_units >= units and
                   (not wc or (t.wheelchair_accessible and t.max_wheelchairs >= wc)) for t in tables):
            return f"No eligible table for {names}. Check pins, {units} seat units and {wc} wheelchair spaces."
        if pins:
            tid = next(iter(pins))
            loads[tid] += units
            wheels[tid] += wc
            fixed.update(dict.fromkeys(ids, tid))
    by_id = {t.table_id: t for t in tables}
    for t in tables:
        if loads[t.table_id] > t.max_slot_units or wheels[t.table_id] > t.max_wheelchairs:
            return f"Pinned guests and companions exceed capacity at {t.table_id}."
    for guest in guests:
        if guest.guest_id in fixed:
            a = by_id[fixed[guest.guest_id]]
            for other in guest.avoid_guest_ids:
                if other in fixed:
                    b = by_id[fixed[other]]
                    if math.hypot(a.x - b.x, a.y - b.y) < CONFLICT_MIN_DISTANCE:
                        return f"{guest.guest_id} and {other} need pins at least 250 units apart."
    return "No seating satisfies the pins, accessibility, capacity, companions and separation rules together."


def _constraint_conflict_details(tables: list[Table], guests: list[Guest]) -> InfeasibleDetails:
    return InfeasibleDetails(
        bottleneck="CONSTRAINT_CONFLICT", required=sum(g.seat_units for g in guests),
        available=sum(t.max_slot_units for t in tables), options=[],
    )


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


def _links(guests: list[Guest], *, required_only=False):
    """Deduplicate reciprocal entries. Required links point from dependent to companion."""
    index = {g.guest_id: i for i, g in enumerate(guests)}
    pairs = {}
    for i, guest in enumerate(guests):
        for kind, ids in guest.relationships.items():
            if required_only and kind not in REQUIRED:
                continue  # Reduced feasibility models omit ordinary relatives.
            for gid in ids:
                if gid not in index or index[gid] == i:
                    message = f"Invalid {kind} for {guest.guest_id}: {gid}."
                    if kind in REQUIRED:
                        message += " Assign a replacement or explicitly unlink this companion first."
                    raise ValueError(message)
                pair = tuple(sorted((i, index[gid])))
                weight = RELATION_BONUS.get(kind, 0)
                if pair not in pairs or not weight or (pairs[pair] and weight > pairs[pair]):
                    pairs[pair] = weight
    return pairs


def _families(guests: list[Guest]) -> dict[str, list[int]]:
    families = defaultdict(list)
    for i, guest in enumerate(guests):
        families[guest.family_id].append(i)
    return families


def _rewards(guests: list[Guest]):
    """Named relatives and stable, sparse side and branch preferences."""
    groups = {}
    for i, guest in enumerate(guests):
        tags = guest.family_tags
        if tags:
            groups.setdefault((20, tags.side), []).append(i)
            if tags.branch:
                groups.setdefault((40, tags.side, tags.branch), []).append(i)
    for key, members in groups.items():
        members.sort(key=lambda i: (guests[i].family_id, guests[i].guest_id))
        for a, b in zip(members, members[1:]):
            yield a, b, key[0]
    for (a, b), weight in _links(guests).items():
        if weight:
            yield a, b, weight


def _companions(guests: list[Guest]):
    """Connected groups must fit at one table, even with shared caregivers."""
    neighbors = {}
    for a, b in _links(guests, required_only=True):
        neighbors.setdefault(a, []).append(b)
        neighbors.setdefault(b, []).append(a)
    seen = set()
    for start in neighbors:
        if start in seen:
            continue
        group = [start]
        seen.add(start)
        for i in group:
            for j in neighbors[i]:
                if j not in seen:
                    seen.add(j)
                    group.append(j)
        yield group


def _partners(guests: list[Guest]) -> list[set[int]]:
    index = {g.guest_id: i for i, g in enumerate(guests)}
    adjacent = [set() for _ in guests]
    for i, guest in enumerate(guests):
        for other_id in guest.avoid_guest_ids:
            j = index.get(other_id)
            if j is not None and j != i:
                adjacent[i].add(j)
                adjacent[j].add(i)
    return adjacent


def _soft_score(guest: Guest, table: Table, mode: str) -> int:
    score = 0
    if guest.prefers_warmth:
        weight = WARMTH_WEIGHT_ELDERLY if guest.is_elderly else WARMTH_WEIGHT_OTHER
        score += int(table.warmth_score * weight)
    if guest.is_elderly and table.draught_risk > ELDERLY_DRAUGHT_THRESHOLD:
        score -= int(table.draught_risk * 500)
    # Weather repairs can outweigh the cost of moving a guest and companion.
    # Keep comfort soft so pins, accessibility and separation always win.
    if mode == "weather":
        if guest.is_elderly and table.draught_risk > ELDERLY_DRAUGHT_THRESHOLD:
            score -= 4000
        if guest.prefers_warmth:
            score -= round(max(0, 7.5 - table.warmth_score) * (350 if guest.is_elderly else 160))
    if (
        mode in ("repair", "weather")
        and not guest.is_pinned
        and guest.current_table_id == table.table_id
    ):
        score += REPAIR_FLEXIBLE_BONUS if guest.is_flexible else REPAIR_FIXED_BONUS
    return score


def _initial_scores(guests: list[Guest], tables: list[Table]) -> list[list[int]]:
    # Initial preferences have only four profiles. Share immutable score rows.
    profiles = {}
    rows = []
    for guest in guests:
        key = (guest.is_elderly, guest.prefers_warmth)
        if key not in profiles:
            profiles[key] = [_soft_score(guest, table, "initial") for table in tables]
        rows.append(profiles[key])
    return rows


def _greedy_assignment(
    guests: list[Guest], tables: list[Table], mode: str,
    fixed: Optional[dict[int, int]] = None,
    compact: bool = False,
) -> Optional[dict[int, int]]:
    """Build a legal incumbent or return None if greedy placement gets stuck."""
    table_index = {t.table_id: ti for ti, t in enumerate(tables)}
    distances = [
        [
            math.hypot(a.x - b.x, a.y - b.y)
            for b in tables
        ]
        for a in tables
    ]
    units_left = [t.max_slot_units for t in tables]
    table_count = len(tables)
    wheelchair_left = [
        t.max_wheelchairs if t.wheelchair_accessible else -1 for t in tables
    ]
    partner_indices = _partners(guests)

    scores = _initial_scores(guests, tables) if mode == "initial" else None
    assignment: dict[int, int] = {}
    family_members = _families(guests)
    for members in family_members.values():
        members.sort(key=lambda i: (not guests[i].needs_wheelchair, guests[i].guest_id))

    def can_place(gi: int, ti: int) -> bool:
        guest = guests[gi]
        if guest.needs_wheelchair and wheelchair_left[ti] <= 0:
            return False
        return units_left[ti] >= guest.seat_units

    def conflicts_ok(members: list[int], ti: int) -> bool:
        for gi in members:
            for partner in partner_indices[gi]:
                if partner in members:
                    return False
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

    for gi, ti in (fixed or {}).items():
        place(gi, ti)

    # Repair mode, step 1: pinned guests cannot move.
    pinned = [gi for gi, g in enumerate(guests) if g.is_pinned and g.current_table_id]
    for gi in pinned:
        if gi in assignment:
            continue
        ti = table_index.get(guests[gi].current_table_id or "")
        if ti is None or not can_place(gi, ti) or not conflicts_ok([gi], ti):
            return None
        place(gi, ti)

    companions = list(_companions(guests))
    protected = {i for group in companions for i in group}
    for group in sorted(companions, key=len, reverse=True):
        pending = [i for i in group if i not in assignment]
        anchors = {assignment[i] for i in group if i in assignment}
        if len(anchors) > 1:
            return None
        if not pending:
            continue
        units = sum(guests[i].seat_units for i in pending)
        chairs = sum(guests[i].needs_wheelchair for i in pending)
        choices = [
            (sum(_soft_score(guests[i], tables[t], mode) for i in pending), t)
            for t in (anchors or range(table_count))
            if units_left[t] >= units and (not chairs or wheelchair_left[t] >= chairs)
            and conflicts_ok(group, t)
        ]
        if not choices:
            return None
        _, ti = max(choices)
        for i in pending:
            place(i, ti)

    affinity = [[] for _ in guests]
    for a, b, weight in _rewards(guests):
        affinity[a].append((b, weight))
        affinity[b].append((a, weight))

    def bonus(i, t):
        return sum(w for j, w in affinity[i] if assignment.get(j) == t)

    # Repair mode, step 2: keep every other existing guest where they are.
    if mode in ("repair", "weather"):
        for gi in range(len(guests)):
            guest = guests[gi]
            if gi in assignment or not guest.current_table_id:
                continue
            ti = table_index.get(guest.current_table_id)
            if ti is not None and can_place(gi, ti) and conflicts_ok([gi], ti):
                place(gi, ti)

    # Repair mode, step 3: reserve accessible room for newly arrived
    # wheelchair guests. Evicting a flexible guest is preferable to splitting
    # a family or using a non-accessible table.
    if mode in ("repair", "weather"):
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
                            and other not in protected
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
                score = (sum(scores[m][ti] for m in pending) if scores is not None
                         else sum(_soft_score(guests[m], table, mode) for m in pending))
                score += sum(bonus(i, ti) for i in pending if affinity[i])
                whole_candidates.append((score, ti))
        if whole_candidates:
            # Best soft score; best-fit tie-break to limit fragmentation.
            score, ti = max(
                whole_candidates,
                key=lambda item: (
                    -units_left[item[1]] if compact else 0,
                    item[0], -units_left[item[1]], -item[1],
                ),
            )
            for m in pending:
                place(m, ti)
            continue

        family_counts = [0] * len(tables)
        for member in members:
            if member in assignment:
                family_counts[assignment[member]] += 1
        for gi in pending:
            guest = guests[gi]
            occupied = [t for t, count in enumerate(family_counts) if count]
            candidates = []
            for ti, table in enumerate(tables):
                if not can_place(gi, ti):
                    continue
                if not conflicts_ok([gi], ti):
                    continue
                family_together = family_counts[ti]
                score = (scores[gi][ti] if scores is not None else _soft_score(guest, table, mode))
                score += FAMILY_COHESION_BONUS * bool(family_together) + bonus(gi, ti)
                distance = min((distances[ti][t] for t in occupied), default=0)
                candidates.append((score, -distance, -units_left[ti], -ti))
            if not candidates:
                return None
            ti = -max(candidates)[-1]
            place(gi, ti)
            family_counts[ti] += 1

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
        return []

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
    feasibility_only: bool = False,
    deadline: float = math.inf,
    reserved_seats: Optional[dict[str, int]] = None,
    minimize_moves: bool = False,
) -> tuple[cp_model.CpModel, dict[tuple[int, int], cp_model.IntVar], list]:
    def check_budget() -> None:
        if time.perf_counter() >= deadline:
            raise TimeoutError("Model construction exceeded search budget")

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
    forbidden = defaultdict(set)
    for a, b in _bad_table_pairs(tables):
        forbidden[a].add(b)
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
            if len(guest_allowed[u]) == 1:
                t1 = guest_allowed[u][0]
                guest_allowed[v] = [
                    t2 for t2 in guest_allowed[v] if t2 not in forbidden[t1]
                ]
            elif len(guest_allowed[v]) == 1 and len(guest_allowed[u]) > 1:
                t2 = guest_allowed[v][0]
                guest_allowed[u] = [
                    t1 for t1 in guest_allowed[u] if t1 not in forbidden[t2]
                ]
            else:
                conflict_pairs.append((u, v))

    # Remove slots already consumed by fixed guests before building Booleans.
    free_units = [t.max_slot_units for t in tables]
    free_wheels = [t.max_wheelchairs for t in tables]
    for guest, allowed in zip(guests, guest_allowed):
        if len(allowed) == 1:
            free_units[allowed[0]] -= guest.seat_units
            free_wheels[allowed[0]] -= int(guest.needs_wheelchair)
    for gi, allowed in enumerate(guest_allowed):
        if len(allowed) > 1:
            g = guests[gi]
            guest_allowed[gi] = [
                t for t in allowed if free_units[t] >= g.seat_units
                and (not g.needs_wheelchair or free_wheels[t] > 0)
            ]

    x: dict[tuple[int, int], cp_model.IntVar] = {}
    table_guests: list[list[int]] = [[] for _ in range(len(tables))]

    for gi, guest in enumerate(guests):
        check_budget()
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
    displaced = []
    for ti, table in enumerate(tables):
        allowed_gis = table_guests[ti]
        if allowed_gis:
            load = sum(guests[gi].seat_units * x[gi, ti] for gi in allowed_gis)
            model.Add(load <= table.max_slot_units)
            reserved = (reserved_seats or {}).get(table.table_id, 0)
            if reserved:
                loss = model.NewIntVar(0, reserved, "")
                model.Add(loss >= reserved + load - table.max_slot_units)
                displaced.append(loss)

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
        check_budget()
        other_tables = set(guest_allowed[v])
        for ti in guest_allowed[u]:
            nearby = forbidden[ti] & other_tables
            if nearby:
                # v selects exactly one table. Forbid this entire neighborhood at once.
                model.AddBoolAnd(x[v, tj].Not() for tj in nearby).OnlyEnforceIf(x[u, ti])

    for left, right in _links(guests, required_only=True):
        check_budget()
        for ti in set(guest_allowed[left]).union(guest_allowed[right]):
            model.Add(x.get((left, ti), 0) == x.get((right, ti), 0))

    moves = [
        1 - x[i, table_index[g.current_table_id]]
        for i, g in enumerate(guests)
        if g.current_table_id in table_index and (i, table_index[g.current_table_id]) in x
    ] if minimize_moves else []
    if feasibility_only:
        if minimize_moves:
            model.Minimize(sum(moves) + sum(displaced))
        return model, x, []
    obj_vars: list[cp_model.IntVar] = []
    obj_coeffs: list[int] = []
    same_vars: list[tuple[int, int, int, cp_model.IntVar]] = []
    for gi, guest in enumerate(guests):
        for ti in guest_allowed[gi]:
            coeff = _soft_score(guest, tables[ti], mode)
            if coeff != 0:
                obj_vars.append(x[(gi, ti)])
                obj_coeffs.append(coeff)

    # Each additional occupied family table costs one reward, regardless
    # of which relatives appeared next to each other in the uploaded file.
    for members in _families(guests).values():
        if len(members) < 2:
            continue
        check_budget()
        use = defaultdict(list)
        for i in members:
            for ti in guest_allowed[i]:
                use[ti].append(x[i, ti])
        for seats in use.values():
            if len(seats) == 1:
                present = seats[0]
            else:
                present = model.NewBoolVar("")
                model.AddMaxEquality(present, seats)
            obj_vars.append(present)
            obj_coeffs.append(-FAMILY_COHESION_BONUS)

    for left, right, weight in _rewards(guests):
        check_budget()
        shared_tables = [
            ti for ti in guest_allowed[left] if (right, ti) in x
        ]
        for ti in shared_tables:
            if len(guest_allowed[left]) == 1 or len(guest_allowed[right]) == 1:
                # A fixed neighbor turns this pair reward into a unary term.
                free = right if len(guest_allowed[left]) == 1 else left
                obj_vars.append(x[free, ti])
                obj_coeffs.append(weight)
                continue
            same = model.NewBoolVar("")
            model.Add(same <= x[(left, ti)])
            model.Add(same <= x[(right, ti)])
            obj_vars.append(same)
            obj_coeffs.append(weight)
            same_vars.append((left, right, ti, same))
    objective = cp_model.LinearExpr.WeightedSum(obj_vars, obj_coeffs)
    if moves:
        # One saved seat wins over every possible preference difference.
        objective -= (1 + sum(map(abs, obj_coeffs))) * sum(moves)
    model.Maximize(objective)
    return model, x, same_vars


# ---------------------------------------------------------------------------
# Local improvement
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
    partners = _partners(guests)
    cohesion_neighbors = [[] for _ in guests]
    for left, right, weight in _rewards(guests):
        cohesion_neighbors[left].append((right, weight))
        cohesion_neighbors[right].append((left, weight))
    protected = {i for group in _companions(guests) for i in group}
    counts = Counter((guests[i].family_id, t) for i, t in current.items())

    def family_gain(i: int, src: int, dest: int) -> int:
        family = guests[i].family_id
        return FAMILY_COHESION_BONUS * (
            int(counts[family, src] == 1) - int(counts[family, dest] == 0)
        )

    def move_family(i: int, src: int, dest: int) -> None:
        family = guests[i].family_id
        counts[family, src] -= 1
        counts[family, dest] += 1

    soft_table = _initial_scores(guests, tables)
    movable = [gi for gi, g in enumerate(guests) if not g.is_pinned and gi not in protected]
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
    # Prefer a more even distribution only when the seating scores tie.
    imbalance = best_imbalance = sum(n * n for n in guest_counts)

    deadline = time.perf_counter() + budget_seconds
    temp = 120.0
    for iteration in range(ANNEALING_ITERATIONS):
        if iteration % 256 == 0 and time.perf_counter() >= deadline:
            break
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
            delta += family_gain(gi, old_ti, new_ti)
            for nb, weight in cohesion_neighbors[gi]:
                nb_ti = current[nb]
                if nb_ti == new_ti:
                    delta += weight
                if nb_ti == old_ti:
                    delta -= weight

            if delta >= 0 or rng.random() < math.exp(delta / max(temp, 1.0)):
                current[gi] = new_ti
                move_family(gi, old_ti, new_ti)
                units_used[old_ti] -= g.seat_units
                units_used[new_ti] += g.seat_units
                imbalance += 2 * (guest_counts[new_ti] - guest_counts[old_ti] + 1)
                guest_counts[old_ti] -= 1
                guest_counts[new_ti] += 1
                if g.needs_wheelchair:
                    wc_used[old_ti] -= 1
                    wc_used[new_ti] += 1
                current_score += delta
                if (current_score, -imbalance) > (best_score, -best_imbalance):
                    best_imbalance = imbalance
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
            if guests[g1].family_id != guests[g2].family_id:
                delta += family_gain(g1, t1, t2) + family_gain(g2, t2, t1)
            for nb, weight in cohesion_neighbors[g1]:
                if nb == g2:  # Swapping family neighbors preserves their equality.
                    continue
                nb_ti = current[nb]
                if nb_ti == t2:
                    delta += weight
                if nb_ti == t1:
                    delta -= weight
            for nb, weight in cohesion_neighbors[g2]:
                if nb == g1:
                    continue
                nb_ti = current[nb]
                if nb_ti == t1:
                    delta += weight
                if nb_ti == t2:
                    delta -= weight

            if delta >= 0 or rng.random() < math.exp(delta / max(temp, 1.0)):
                current[g1], current[g2] = t2, t1
                move_family(g1, t1, t2)
                move_family(g2, t2, t1)
                units_used[t1] += u2 - u1
                units_used[t2] += u1 - u2
                wc_used[t1] += w2 - w1
                wc_used[t2] += w1 - w2
                current_score += delta
                if (current_score, -imbalance) > (best_score, -best_imbalance):
                    best_imbalance = imbalance
                    best_score = current_score
                    best = dict(current)

        temp *= 0.995

    return best


def _match_tables(guests: list[Guest], tables: list[Table],
                  assignment: dict[int, int]) -> dict[int, int]:
    """Optimize table locations exactly for a fixed partition of guests.

    Freeze tables involved in pins or conflicts. A permutation of the remaining
    groups preserves every family edge. Costs only depend on the destination.
    """
    scores = _initial_scores(guests, tables)
    groups = [[] for _ in tables]
    fixed = set()
    partners = _partners(guests)
    for i, t in assignment.items():
        groups[t].append(i)
        if partners[i] or guests[i].is_pinned:
            fixed.add(t)
    free = [i for i in range(len(tables)) if i not in fixed]
    if len(free) < 2:
        return assignment
    matching = linear_sum_assignment.SimpleLinearSumAssignment()
    # Break exact ties in favor of keeping room for an accessible walk-in family.
    # Even the sum of all tie bonuses is smaller than one preference point.
    weight = 1 + sum(t.max_slot_units ** 2 for t in tables)
    for row, src in enumerate(free):
        group = groups[src]
        units = sum(guests[i].seat_units for i in group)
        wheels = sum(guests[i].needs_wheelchair for i in group)
        for col, dest in enumerate(free):
            table = tables[dest]
            if units > table.max_slot_units:
                continue
            if wheels and (not table.wheelchair_accessible or wheels > table.max_wheelchairs):
                continue
            value = sum(scores[i][dest] for i in group)
            space = table.max_slot_units - units
            reserve = space ** 2 if table.wheelchair_accessible and wheels < table.max_wheelchairs else 0
            matching.add_arc_with_cost(row, col, -value * weight - reserve)
    if matching.solve() != matching.OPTIMAL:
        return assignment
    permutation = {src: free[matching.right_mate(i)] for i, src in enumerate(free)}
    return {i: permutation.get(t, t) for i, t in assignment.items()}


def _run_cpsat(
    guests: list[Guest], tables: list[Table], mode: str, deadline: float,
    hint: Optional[dict[int, int]] = None,
    locked: Optional[set[str]] = None, feasibility_only: bool = False,
    reserved_seats: Optional[dict[str, int]] = None, minimize_moves: bool = False,
) -> tuple[int, Optional[dict[int, int]]]:
    if time.perf_counter() >= deadline:
        return cp_model.UNKNOWN, None
    try:
        model, x, same_vars = _build_model(
            guests, tables, mode, locked, feasibility_only, deadline,
            reserved_seats, minimize_moves,
        )
    except TimeoutError:
        return cp_model.UNKNOWN, None
    if hint is not None:
        # Singleton domains share a constant. Hint each nonconstant only once.
        constant = model.NewConstant(1).Index()
        for (gi, ti), var in x.items():
            if var.Index() != constant:
                model.AddHint(var, int(hint[gi] == ti))
        for left, right, ti, same in same_vars:
            model.AddHint(same, int(hint[left] == ti == hint[right]))

    remaining = deadline - time.perf_counter()
    if remaining <= 0:
        return cp_model.UNKNOWN, None
    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = remaining
    solver.parameters.num_search_workers = 1 if len(x) <= SMALL_MODEL_LIMIT else NUM_SEARCH_WORKERS
    solver.parameters.random_seed = RANDOM_SEED
    status = solver.Solve(model)
    if status == cp_model.MODEL_INVALID:
        raise RuntimeError(model.Validate() or solver.ResponseStats())
    if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        return status, None
    return status, {gi: ti for (gi, ti), var in x.items() if solver.Value(var)}


def _recover(guests: list[Guest], tables: list[Table], mode: str,
             deadline: float) -> Optional[dict[int, int]]:
    """Exact feasibility reduction after checking aggregate capacity.

    Pins, required companions, conflict endpoints and wheelchairs constrain placement.
    Everyone else takes one interchangeable unit. Any feasible core extends to
    a complete plan by filling remaining units, even at full occupancy.
    """
    partners = _partners(guests)
    required = {i for group in _companions(guests) for i in group}
    core = [i for i, g in enumerate(guests)
            if i in required or g.needs_wheelchair or partners[i] or (g.is_pinned and g.current_table_id)]
    constrained = set(core)
    reserved = Counter(g.current_table_id for i, g in enumerate(guests)
                       if i not in constrained and g.current_table_id)
    status, solution = _run_cpsat(
        [guests[i] for i in core], tables, mode, deadline, feasibility_only=True,
        reserved_seats=reserved, minimize_moves=mode == "repair",
    )
    if status == cp_model.INFEASIBLE:
        return None
    if solution is None:
        raise TimeoutError("Search timed out before feasibility was established. Retry the request.")
    fixed = {core[i]: t for i, t in solution.items()}
    extended = _greedy_assignment(guests, tables, mode, fixed)
    if extended is None:
        raise RuntimeError("Failed to extend a feasible seating core")
    return extended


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
    for a, b in _links(guests):
        if guests[a].current_table_id != guests[b].current_table_id:
            locked.difference_update((guests[a].guest_id, guests[b].guest_id))
    return locked


def _spread(guests: list[Guest], tables: list[Table], assignment: dict[int, int]) -> float:
    """Distance tie-break for families that need more than one table."""
    occupied = defaultdict(set)
    for i, g in enumerate(guests):
        occupied[g.family_id].add(assignment[i])
    return sum(math.hypot(tables[a].x - tables[b].x, tables[a].y - tables[b].y)
               for seats in occupied.values() if len(seats) > 1
               for a in seats for b in seats if a < b)


def _bring_families_closer(guests, tables, assignment, deadline):
    """Swap whole groups on a preference tie, preserving pins and conflicts."""
    groups = [[] for _ in tables]
    locations = defaultdict(set)
    for i, t in assignment.items():
        groups[t].append(i)
        locations[guests[i].family_id].add(t)
    partners = _partners(guests)
    movable = [t for t, members in enumerate(groups)
               if all(not guests[i].is_pinned and not partners[i] for i in members)]
    links = [Counter() for _ in tables]
    for places in locations.values():
        if len(places) > 1:
            for t in places:
                links[t].update(places - {t})
    if not any(links):
        return assignment
    scores = _initial_scores(guests, tables)
    units = [sum(guests[i].seat_units for i in group) for group in groups]
    wheels = [sum(guests[i].needs_wheelchair for i in group) for group in groups]
    positions = list(range(len(tables)))
    distance = [[math.hypot(a.x - b.x, a.y - b.y) for b in tables] for a in tables]

    def fits(group, dest):
        t = tables[dest]
        return units[group] <= t.max_slot_units and (
            not wheels[group] or (t.wheelchair_accessible and wheels[group] <= t.max_wheelchairs)
        )

    def gain(group, dest, other):
        src = positions[group]
        return sum(weight * (distance[src][positions[neighbor]] - distance[dest][positions[neighbor]])
                   for neighbor, weight in links[group].items() if neighbor != other)

    for a in movable:
        if time.perf_counter() >= deadline:
            break
        if not links[a]:
            continue
        best, improvement = a, 0
        src = positions[a]
        for b in movable:
            dest = positions[b]
            if a == b or not fits(a, dest) or not fits(b, src):
                continue
            delta = sum(scores[i][dest] - scores[i][src] for i in groups[a])
            delta += sum(scores[i][src] - scores[i][dest] for i in groups[b])
            if delta < 0:
                continue
            saved = gain(a, dest, b) + gain(b, src, a)
            if saved > improvement:
                best, improvement = b, saved
        positions[a], positions[best] = positions[best], src
    return {i: positions[t] for i, t in assignment.items()}


def _weather_locks(guests: list[Guest], tables: list[Table]) -> set[str]:
    """Leave room for swaps at comfortable tables without freeing the entire hall."""
    by_id = {t.table_id: t for t in tables}
    unlocked = set()
    donors = {}
    for g in guests:
        t = by_id.get(g.current_table_id)
        if not t or g.is_pinned:
            continue
        windy = t.draught_risk > ELDERLY_DRAUGHT_THRESHOLD
        if (g.is_elderly and windy) or (g.prefers_warmth and t.warmth_score < 7.5):
            unlocked.add(g.guest_id)
        elif not windy and g.is_flexible and not g.is_elderly and not g.needs_wheelchair:
            donors.setdefault(t.table_id, g.guest_id)
    # Limit the extra search dimensions, preferring the warmest destinations.
    for tid in sorted(donors, key=lambda tid: -by_id[tid].warmth_score)[:8]:
        unlocked.add(donors[tid])
    for group in _companions(guests):
        if any(guests[i].guest_id in unlocked for i in group):
            unlocked.update(guests[i].guest_id for i in group)
    return {g.guest_id for g in guests if g.current_table_id and g.guest_id not in unlocked}


def _objective(request: SolveRequest) -> str:
    return "weather" if request.mode == "repair" and request.prioritize_comfort else request.mode


def _search(guests: list[Guest], tables: list[Table], request: SolveRequest,
            deadline: float) -> Optional[dict[int, int]]:
    started = time.perf_counter()
    mode = _objective(request)
    prior = {g.guest_id: g.current_table_id for g in guests}
    stable = {gid for gid, tid in prior.items() if tid}
    arrivals = len(stable) < len(guests)
    small = len(guests) * len(tables) <= SMALL_MODEL_LIMIT
    live = request.mode == "repair" and bool(stable)
    delta = request.structured_delta or {}
    protect_seats = live and (arrivals or bool(delta.get("remove_guest_ids"))
                              or bool(delta.get("pin_guests")) or bool(delta.get("avoid_pairs"))
                              or any("needs_wheelchair" in edit for edit in delta.get("update_guests", [])))
    hint = _greedy_assignment(guests, tables, request.mode)
    candidates = [hint] if hint is not None else []

    def movements(plan):
        return sum(g.guest_id in stable and tables[plan[i]].table_id != g.current_table_id
                   for i, g in enumerate(guests))

    def improve(locks, budget):
        stop = min(deadline, started + budget)
        _, plan = _run_cpsat(guests, tables, mode, stop, hint, locks,
                             minimize_moves=protect_seats)
        if plan is not None:
            candidates.append(plan)
        return plan

    if protect_seats:
        # Try the zero-disruption problem even if greedy placement got stuck.
        fixed = improve(stable, ARRIVAL_SECONDS)
        if fixed is not None:
            hint = fixed
    if small:
        # These models can search the full objective, even when a busy
        # machine consumed the short arrival budget building the first model.
        improve(set(), 0.75)
    elif live:
        if not protect_seats or not any(movements(plan) == 0 for plan in candidates):
            locked = (_weather_locks(guests, tables) if mode == "weather" else
                      _local_repair_locked_guests(guests, tables, request.override_options))
            if hint is not None:
                locked = {g.guest_id for i, g in enumerate(guests)
                          if g.guest_id in locked and tables[hint[i]].table_id == g.current_table_id}
            local = improve(locked, 1.4 if mode == "weather" else REPAIR_SECONDS)
            if local is None or (mode != "weather" and movements(local)):
                # Broaden the neighborhood around affected tables and relatives.
                affected = {g.current_table_id for g in guests if g.guest_id not in locked}
                affected_families = {g.family_id for g in guests if g.guest_id not in locked}
                broader = {g.guest_id for g in guests if g.guest_id in locked
                           and g.current_table_id not in affected and g.family_id not in affected_families}
                if broader != locked:
                    improve(broader, 1.8 if mode == "weather" else 0.45)
    elif hint is not None and time.perf_counter() < deadline:
        polished = _sa_polish_initial(guests, tables, hint, min(0.15, deadline - time.perf_counter()))
        candidates.insert(0, _match_tables(guests, tables, polished))
        candidates.append(polished)
        if polished != hint:
            candidates.append(_match_tables(guests, tables, hint))
        packed = _greedy_assignment(guests, tables, mode, compact=True)
        if packed is not None and packed != hint:
            candidates.extend([packed, _match_tables(guests, tables, packed)])

    def rank(plan):
        moves = movements(plan) if protect_seats else 0
        return (-moves, _score_assignment(guests, tables, plan, mode), -_spread(guests, tables, plan))

    for plan in sorted(candidates, key=rank, reverse=True):
        if mode == "initial" and time.perf_counter() < deadline:
            plan = _bring_families_closer(guests, tables, plan, deadline)
        updated = _materialise(guests, tables, plan)[0]
        if verify(tables, updated, prior).ok:
            return plan

    recovered = _recover(guests, tables, mode, deadline)
    if recovered is not None:
        assert_valid(tables, _materialise(guests, tables, recovered)[0], prior)
    return recovered


def _quality(guests: list[Guest], tables: list[Table], assignment: dict[int, int]) -> dict:
    """Report fulfilled preferences independently of repair bonuses and raw points."""
    def percent(actual: float, possible: float) -> float:
        return round(100 * actual / possible, 1) if possible else 100.0

    sizes = sorted((t.max_slot_units for t in tables), reverse=True)
    family_total = family_met = 0
    for members in _families(guests).values():
        if len(members) < 2:
            continue
        units = sum(guests[i].seat_units for i in members)
        minimum = 0
        for size in sizes:
            minimum += 1
            units -= size
            if units <= 0:
                break
        family_total += len(members) - minimum
        family_met += len(members) - len({assignment[i] for i in members})
    possible = family_total
    fulfilled = family_met
    for (a, b), weight in _links(guests).items():
        if weight:
            possible += 1
            fulfilled += int(assignment[a] == assignment[b])
    elderly = comfortable = 0
    for i, g in enumerate(guests):
        table = tables[assignment[i]]
        if g.prefers_warmth:
            possible += 1
            fulfilled += min(1.0, table.warmth_score / 7.5)
        if g.is_elderly:
            elderly += 1
            comfortable += int(table.draught_risk <= ELDERLY_DRAUGHT_THRESHOLD)
    return {
        "satisfaction_percent": percent(fulfilled + comfortable, possible + elderly),
        "family_cohesion_percent": percent(family_met, family_total),
        "elderly_comfort_percent": percent(comfortable, elderly),
        "utilization_percent": percent(sum(g.seat_units for g in guests), sum(t.max_slot_units for t in tables)),
    }


def solve(request: SolveRequest) -> SolveResponse:
    started = time.perf_counter()
    deadline = started + SEARCH_SECONDS
    tables = apply_override_options(request.current_tables, request.override_options)
    guests = request.current_guests
    prior = request.prior_assignments
    if prior is None:
        prior = {g.guest_id: g.current_table_id for g in guests}
    if request.structured_delta:
        guests = apply_structured_delta(
            guests, request.structured_delta,
            retired_ids=set(request.retired_guest_ids), arrival_id=request.arrival_id,
        )

    if len({g.guest_id for g in guests}) != len(guests):
        raise ValueError("Duplicate guest IDs")
    if len({t.table_id for t in tables}) != len(tables):
        raise ValueError("Duplicate table IDs")
    _links(guests)  # Validate references before any search or capacity suggestions.
    ids = {g.guest_id for g in guests}
    table_ids = {t.table_id for t in tables}
    tags = {}
    for g in guests:
        if not all(s.strip() for s in (g.guest_id, g.family_id, g.name)):
            raise ValueError("Guest ID, family ID and name are required")
        if g.is_pinned and g.current_table_id not in table_ids:
            return _infeasible_response(started, f"Invalid pin for {g.guest_id}",
                                        _constraint_conflict_details(tables, guests), guests)
        if any(other not in ids or other == g.guest_id for other in g.avoid_guest_ids):
            raise ValueError(f"Invalid separation reference for {g.guest_id}")
        tag = g.family_tags
        if tag:
            existing = tags.get(g.family_id)
            if existing and (existing.side != tag.side or (existing.branch and tag.branch and existing.branch != tag.branch)):
                raise ValueError(f"Contradictory tags for {g.family_id}")
            if not existing or tag.branch:
                tags[g.family_id] = tag
    original_assignments = {g.guest_id: g.current_table_id for g in guests}

    total_units = sum(g.seat_units for g in guests)
    total_capacity = sum(t.max_slot_units for t in tables)
    if total_units > total_capacity:
        short = total_units - total_capacity
        details = InfeasibleDetails(bottleneck="SEAT_CAPACITY", required=total_units,
                                     available=total_capacity, options=[])
        return _infeasible_response(
            started, f"Need {total_units} seat units. The hall holds {total_capacity}. "
            f"Provide {short} more units or revise attendance.", details, guests,
        )

    needed = sum(g.needs_wheelchair for g in guests)
    configured = {t.table_id: t.max_wheelchairs for t in tables}
    capacity = sum(t.max_wheelchairs for t in tables if t.wheelchair_accessible)
    assignment = None
    if needed <= capacity:
        assignment = _search(guests, tables, request, deadline)

    # Search the accessible tables jointly. Only positions actually used by
    # the verified solution are proposed for organizer confirmation.
    if assignment is None and needed and request.allow_chair_swaps:
        for proposal in _swap_layouts(guests, tables, needed):
            tables = proposal
            capacity = sum(t.max_wheelchairs for t in tables if t.wheelchair_accessible)
            if needed <= capacity:
                assignment = _search(guests, tables, request, deadline)
                if assignment is not None:
                    break

    if needed > capacity:
        base = apply_override_options(request.current_tables, request.override_options)
        options = _wheelchair_options(request, base, guests, needed - capacity, deadline)
        details = InfeasibleDetails(bottleneck="WHEELCHAIR_CAPACITY", required=needed,
                                     available=capacity, options=options)
        explanation = f"Need {needed} wheelchair positions. The hall provides {capacity}. "
        explanation += ("Review the verified alternatives and confirm venue access." if options else
                        "Review accessible routes and table limits with the venue.")
        return _infeasible_response(started, explanation, details, guests)

    if assignment is None:
        return _infeasible_response(started, _conflict_reason(guests, tables),
                                    _constraint_conflict_details(tables, guests), guests)

    occupancy = Counter(tables[assignment[i]].table_id for i, g in enumerate(guests) if g.needs_wheelchair)
    changes = {}
    for table in tables:
        tid = table.table_id
        table.max_wheelchairs = max(configured[tid], occupancy[tid])
        if table.max_wheelchairs > configured[tid]:
            changes[tid] = table.max_wheelchairs
    chosen_updated, chosen_moved, chosen_stability, chosen_moved_count = _materialise(
        guests, tables, assignment, prior
    )
    chosen_score = _score_assignment(guests, tables, assignment, _objective(request))

    # Independent verifier: raises if any hard constraint is broken.
    assert_valid(tables, chosen_updated, original_assignments)

    metrics = Metrics(
        total_guests=len(chosen_updated),
        happiness_score=chosen_score,
        **_quality(guests, tables, assignment),
        stability_percent=chosen_stability,
        moved_existing_count=chosen_moved_count,
        uncle_conflicts=count_uncle_conflicts(tables, chosen_updated),
        wheelchair_violations=count_wheelchair_violations(tables, chosen_updated),
        elderly_in_draught=count_elderly_in_draught(tables, chosen_updated),
    )

    new_guests = sum(not prior.get(g.guest_id) for g in guests)
    explanation = (
        f"Seated {len(guests)} guests ({new_guests} new, {chosen_moved_count} existing moved). "
        f"{chosen_stability:.1f}% stability. All mandatory seating rules verified."
    )

    return SolveResponse(
        status="FEASIBLE",
        verified=True,
        solve_time_ms=int((time.perf_counter() - started) * 1000),
        metrics=metrics,
        updated_guests=chosen_updated,
        wheelchair_changes=changes,
        new_guest_count=new_guests,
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
    score = sum(_soft_score(g, tables[assignment[i]], mode)
                for i, g in enumerate(guests))
    occupied = {(g.family_id, assignment[i]) for i, g in enumerate(guests)}
    score += FAMILY_COHESION_BONUS * (len(guests) - len(occupied))
    for left, right, weight in _rewards(guests):
        if assignment[left] == assignment[right]:
            score += weight
    return score


def _materialise(
    guests: list[Guest],
    tables: list[Table],
    assignment: dict[int, int],
    prior: Optional[dict[str, Optional[str]]] = None,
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
        previous = prior.get(guest.guest_id) if prior is not None else guest.current_table_id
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
    if guest.is_pinned:
        return "Placed at the requested table"
    if guest.needs_wheelchair and previous and not previous.wheelchair_accessible:
        return "Moved to an accessible table"
    current = table_by_id[guest.current_table_id]
    if (guest.is_elderly and previous and previous.draught_risk > ELDERLY_DRAUGHT_THRESHOLD
            and current.draught_risk <= ELDERLY_DRAUGHT_THRESHOLD):
        return "Moved away from a draught"
    if guest.prefers_warmth and previous and current.warmth_score > previous.warmth_score:
        return "Moved to a warmer table"
    return "Reassigned in the verified seating plan"
