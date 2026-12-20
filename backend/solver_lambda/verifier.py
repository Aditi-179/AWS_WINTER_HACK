"""Deterministic hard-constraint verifier (SRS FR-2.2 / FR-3.2)."""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Optional

try:  # Lambda package layout vs. local package layout
    from .models import REQUIRED, Guest, Table, WHEELCHAIR_SEAT_UNITS
except ImportError:  # pragma: no cover - Docker Lambda import path
    from models import REQUIRED, Guest, Table, WHEELCHAIR_SEAT_UNITS

CONFLICT_MIN_DISTANCE = 250.0
ELDERLY_DRAUGHT_THRESHOLD = 0.35


@dataclass
class VerificationResult:
    ok: bool
    violations: list[dict] = field(default_factory=list)
    checked_guests: int = 0

    def summary(self) -> str:
        if self.ok:
            return f"0 violations across {self.checked_guests} guests"
        return f"{len(self.violations)} violation(s): " + "; ".join(
            v["message"] for v in self.violations[:5]
        )


def table_distance(a: Table, b: Table) -> float:
    return math.hypot(a.x - b.x, a.y - b.y)


def effective_units(guest: Guest) -> int:
    return WHEELCHAIR_SEAT_UNITS if guest.needs_wheelchair else 1


def conflict_pairs(guests: list[Guest]) -> list[tuple[str, str]]:
    """Unique undirected pairs of guests that must stay apart."""
    pairs: set[tuple[str, str]] = set()
    by_id = {g.guest_id: g for g in guests}
    for guest in guests:
        for other_id in guest.avoid_guest_ids:
            if other_id not in by_id or other_id == guest.guest_id:
                continue
            pairs.add(tuple(sorted((guest.guest_id, other_id))))
    return sorted(pairs)


def count_uncle_conflicts(tables: list[Table], guests: list[Guest]) -> int:
    table_by_id = {t.table_id: t for t in tables}
    by_id = {g.guest_id: g for g in guests}
    conflicts = 0
    for a_id, b_id in conflict_pairs(guests):
        a, b = by_id[a_id], by_id[b_id]
        if not a.current_table_id or not b.current_table_id:
            conflicts += 1
            continue
        ta = table_by_id.get(a.current_table_id)
        tb = table_by_id.get(b.current_table_id)
        if ta is None or tb is None or ta.table_id == tb.table_id:
            conflicts += 1
        elif table_distance(ta, tb) < CONFLICT_MIN_DISTANCE:
            conflicts += 1
    return conflicts


def count_wheelchair_violations(tables: list[Table], guests: list[Guest]) -> int:
    table_by_id = {t.table_id: t for t in tables}
    violations = 0
    wheelchair_counts: dict[str, int] = {}
    for guest in guests:
        if not guest.needs_wheelchair:
            continue
        table = table_by_id.get(guest.current_table_id or "")
        if table is None or not table.wheelchair_accessible:
            violations += 1
            continue
        wheelchair_counts[table.table_id] = wheelchair_counts.get(table.table_id, 0) + 1
    for table_id, count in wheelchair_counts.items():
        if count > table_by_id[table_id].max_wheelchairs:
            violations += count - table_by_id[table_id].max_wheelchairs
    return violations


def count_elderly_in_draught(tables: list[Table], guests: list[Guest]) -> int:
    table_by_id = {t.table_id: t for t in tables}
    return sum(
        1
        for guest in guests
        if guest.is_elderly
        and (table := table_by_id.get(guest.current_table_id or "")) is not None
        and table.draught_risk > ELDERLY_DRAUGHT_THRESHOLD
    )


def verify(
    tables: list[Table],
    guests: list[Guest],
    original_assignments: Optional[dict[str, Optional[str]]] = None,
) -> VerificationResult:
    """Independently check all hard constraints. Pure and deterministic."""
    violations: list[dict] = []

    table_by_id = {t.table_id: t for t in tables}
    if len(table_by_id) != len(tables):
        violations.append(
            {"code": "DUPLICATE_TABLE_ID", "message": "Duplicate table_id values"}
        )

    guest_ids = [g.guest_id for g in guests]
    if len(set(guest_ids)) != len(guest_ids):
        violations.append(
            {"code": "DUPLICATE_GUEST_ID", "message": "Duplicate guest_id values"}
        )

    # Hard constraint 1: every guest at exactly one existing table.
    for guest in guests:
        if not guest.current_table_id:
            violations.append(
                {
                    "code": "UNSEATED_GUEST",
                    "message": f"{guest.guest_id} ({guest.name}) has no table",
                    "guest_ids": [guest.guest_id],
                }
            )
        elif guest.current_table_id not in table_by_id:
            violations.append(
                {
                    "code": "UNKNOWN_TABLE",
                    "message": f"{guest.guest_id} points at unknown {guest.current_table_id}",
                    "guest_ids": [guest.guest_id],
                }
            )

    # Hard constraint 2: seat-unit capacity.
    units_by_table: dict[str, int] = {}
    wheelchairs_by_table: dict[str, int] = {}
    for guest in guests:
        table = table_by_id.get(guest.current_table_id or "")
        if table is None:
            continue
        units_by_table[table.table_id] = (
            units_by_table.get(table.table_id, 0) + effective_units(guest)
        )
        if guest.needs_wheelchair:
            wheelchairs_by_table[table.table_id] = (
                wheelchairs_by_table.get(table.table_id, 0) + 1
            )

    for table_id, units in units_by_table.items():
        table = table_by_id[table_id]
        if units > table.max_slot_units:
            violations.append(
                {
                    "code": "CAPACITY_EXCEEDED",
                    "message": (
                        f"{table_id} holds {units} units > {table.max_slot_units}"
                    ),
                    "table_ids": [table_id],
                }
            )

    # Hard constraints 3 & 4: wheelchair accessibility and per-table limit.
    for guest in guests:
        if not guest.needs_wheelchair:
            continue
        table = table_by_id.get(guest.current_table_id or "")
        if table is None:
            continue
        if not table.wheelchair_accessible:
            violations.append(
                {
                    "code": "WHEELCHAIR_INACCESSIBLE_TABLE",
                    "message": f"{guest.guest_id} needs wheelchair access but is at {table.table_id}",
                    "guest_ids": [guest.guest_id],
                    "table_ids": [table.table_id],
                }
            )

    for table_id, count in wheelchairs_by_table.items():
        table = table_by_id[table_id]
        if count > table.max_wheelchairs:
            violations.append(
                {
                    "code": "WHEELCHAIR_LIMIT_EXCEEDED",
                    "message": (
                        f"{table_id} has {count} wheelchairs > {table.max_wheelchairs}"
                    ),
                    "table_ids": [table_id],
                }
            )

    # Hard constraint 5: feuding uncles separated by >= 250 units.
    by_id = {g.guest_id: g for g in guests}
    for a_id, b_id in conflict_pairs(guests):
        a, b = by_id[a_id], by_id[b_id]
        ta = table_by_id.get(a.current_table_id or "")
        tb = table_by_id.get(b.current_table_id or "")
        if ta is None or tb is None:
            continue
        if ta.table_id == tb.table_id:
            violations.append(
                {
                    "code": "UNCLE_SAME_TABLE",
                    "message": f"Conflict pair {a_id}/{b_id} share {ta.table_id}",
                    "guest_ids": [a_id, b_id],
                    "table_ids": [ta.table_id],
                }
            )
        elif table_distance(ta, tb) < CONFLICT_MIN_DISTANCE:
            violations.append(
                {
                    "code": "UNCLE_TOO_CLOSE",
                    "message": (
                        f"Conflict pair {a_id}/{b_id} are "
                        f"{table_distance(ta, tb):.1f} units apart (< 250)"
                    ),
                    "guest_ids": [a_id, b_id],
                    "table_ids": [ta.table_id, tb.table_id],
                }
            )

    for guest in guests:
        for kind, ids in guest.relationships.items():
            if kind in REQUIRED:
                for other in ids:
                    if (other == guest.guest_id or other not in by_id or
                            by_id[other].current_table_id != guest.current_table_id):
                        violations.append({"code": "COMPANION_REQUIRED",
                                           "message": f"{guest.guest_id} needs {kind} {other} at their table",
                                           "guest_ids": [guest.guest_id, other]})

    # Hard constraint 6: pinned guests stay put (V2 hook active in V1).
    if original_assignments:
        for guest in guests:
            if not guest.is_pinned:
                continue
            original = original_assignments.get(guest.guest_id)
            if original and guest.current_table_id != original:
                violations.append(
                    {
                        "code": "PINNED_GUEST_MOVED",
                        "message": (
                            f"Pinned {guest.guest_id} moved "
                            f"{original} -> {guest.current_table_id}"
                        ),
                        "guest_ids": [guest.guest_id],
                        "table_ids": [original, guest.current_table_id or ""],
                    }
                )

    return VerificationResult(
        ok=not violations, violations=violations, checked_guests=len(guests)
    )


def assert_valid(
    tables: list[Table],
    guests: list[Guest],
    original_assignments: Optional[dict[str, Optional[str]]] = None,
) -> VerificationResult:
    result = verify(tables, guests, original_assignments)
    if not result.ok:
        raise AssertionError(f"Hard constraint violation(s): {result.summary()}")
    return result
