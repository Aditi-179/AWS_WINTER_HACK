"""AWS Lambda: explainer_lambda — independent verifier + diff + 2-sentence summary.

Invoked by Step Functions after `solver_lambda` returns `status == "FEASIBLE"`.
Receives `{ "request": ..., "solver_result": ... }` (or a flat dict containing
`current_tables`, `current_guests`, and `updated_guests`) and returns the
final `SolveResponse` JSON contract.
"""

from __future__ import annotations

import math
from typing import Any

try:
    from snapshots import pack, unpack
except ImportError:
    from workflow.python.snapshots import pack, unpack

CONFLICT_MIN_DISTANCE = 250.0
WHEELCHAIR_SEAT_UNITS = 2


def _apply_table_overrides(
    tables: list[dict[str, Any]], overrides: dict[str, Any] | None
) -> list[dict[str, Any]]:
    if not overrides:
        return tables
    convert_set = set(overrides.get("convert_tables_for_wheelchair") or [])
    double_set = set(overrides.get("double_wheelchair_tables") or [])
    if not convert_set and not double_set:
        return tables

    updated: list[dict[str, Any]] = []
    for raw in tables:
        t = dict(raw)
        tid = t["table_id"]
        if tid in convert_set:
            if t.get("wheelchair_accessible"):
                t["max_wheelchairs"] = max(int(t.get("max_wheelchairs", 0)), 1)
            else:
                t["wheelchair_accessible"] = True
                t["max_wheelchairs"] = max(int(t.get("max_wheelchairs", 0)), 1)
                t["max_slot_units"] = int(t.get("max_slot_units", 10)) - 2
        if tid in double_set:
            t["wheelchair_accessible"] = True
            t["max_wheelchairs"] = max(int(t.get("max_wheelchairs", 0)), 2)
            t["max_slot_units"] = min(int(t.get("max_slot_units", 10)), 6)
        updated.append(t)
    return updated


def verify_seating(
    tables: list[dict[str, Any]],
    guests: list[dict[str, Any]],
    prior_guests: list[dict[str, Any]] | None = None,
) -> tuple[bool, list[str]]:
    """Verify hard constraints including required companions from SRS FR-2.2."""
    violations: list[str] = []
    table_by_id = {t["table_id"]: t for t in tables}
    guest_by_id = {g["guest_id"]: g for g in guests}
    prior_by_id = {g["guest_id"]: g for g in (prior_guests or [])}
    if len(guest_by_id) != len(guests) or len(table_by_id) != len(tables):
        violations.append("Guest and table IDs must be unique")

    slot_usage: dict[str, int] = {}
    wc_usage: dict[str, int] = {}

    for g in guests:
        gid = g["guest_id"]
        tid = g.get("current_table_id")
        if not tid or tid not in table_by_id:
            violations.append(f"Guest {gid} is not assigned to a valid table")
            continue

        t = table_by_id[tid]
        units = (
            WHEELCHAIR_SEAT_UNITS
            if g.get("needs_wheelchair")
            else int(g.get("seat_units", 1))
        )
        slot_usage[tid] = slot_usage.get(tid, 0) + units

        if g.get("needs_wheelchair"):
            if not t.get("wheelchair_accessible"):
                violations.append(
                    f"Wheelchair guest {gid} assigned to non-accessible {tid}"
                )
            wc_usage[tid] = wc_usage.get(tid, 0) + 1

        prior = prior_by_id.get(gid)
        if (
            prior
            and prior.get("is_pinned")
            and prior.get("current_table_id")
            and tid != prior.get("current_table_id")
        ):
            violations.append(
                f"Pinned guest {gid} moved from {prior['current_table_id']} to {tid}"
            )

    for tid, used in slot_usage.items():
        cap = int(table_by_id[tid].get("max_slot_units", 10))
        if used > cap:
            violations.append(f"Table {tid} exceeds capacity ({used}/{cap})")

    for tid, wc_count in wc_usage.items():
        max_wc = int(table_by_id[tid].get("max_wheelchairs", 0))
        if wc_count > max_wc:
            violations.append(
                f"Table {tid} exceeds wheelchair limit ({wc_count}/{max_wc})"
            )

    seen_pairs: set[tuple[str, str]] = set()
    for g in guests:
        gid = g["guest_id"]
        for kind in ("guardian", "caregiver"):
            for other in (g.get("relationships") or {}).get(kind, []):
                if (other == gid or other not in guest_by_id or
                        guest_by_id[other].get("current_table_id") != g.get("current_table_id")):
                    violations.append(f"{gid} needs {kind} {other} at their table")
        for other_id in g.get("avoid_guest_ids") or []:
            if other_id not in guest_by_id or other_id == gid:
                violations.append(f"Invalid separation for {gid}")
                continue
            pair = tuple(sorted((gid, other_id)))
            if pair in seen_pairs:
                continue
            seen_pairs.add(pair)
            ta = table_by_id.get(g.get("current_table_id") or "")
            tb = table_by_id.get(guest_by_id[other_id].get("current_table_id") or "")
            if not ta or not tb or ta["table_id"] == tb["table_id"]:
                violations.append(f"Conflict pair {pair} seated at same/invalid table")
            else:
                dist = math.hypot(ta["x"] - tb["x"], ta["y"] - tb["y"])
                if dist < CONFLICT_MIN_DISTANCE:
                    violations.append(
                        f"Conflict pair {pair} too close ({dist:.1f}u < 250u)"
                    )

    return len(violations) == 0, violations


def build_moved_guests_diff(
    prior_guests: list[dict[str, Any]],
    updated_guests: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    prior_table = {g["guest_id"]: g.get("current_table_id") for g in prior_guests}
    diff: list[dict[str, Any]] = []
    for g in updated_guests:
        gid = g["guest_id"]
        old_tid = prior_table.get(gid)
        new_tid = g.get("current_table_id")
        if not new_tid:
            continue
        if old_tid != new_tid:
            diff.append(
                {
                    "guest_id": gid,
                    "name": g.get("name", gid),
                    "from_table_id": old_tid,
                    "to_table_id": new_tid,
                    "reason": (
                        "New arrival seated"
                        if old_tid is None
                        else "Reassigned in the verified seating plan"
                    ),
                }
            )
    return diff


def generate_explanation(
    total_guests: int,
    moved_guests: list[dict[str, Any]],
    metrics: dict[str, Any],
    verified: bool,
) -> str:
    new_arrivals = sum(1 for m in moved_guests if m.get("from_table_id") is None)
    shifted = len(moved_guests) - new_arrivals
    stability = metrics.get("stability_percent", 100.0)
    sentence_1 = (
        f"Seated {total_guests} guests ({new_arrivals} new, {shifted} existing shifted) "
        f"with {stability:.1f}% hall stability."
    )
    if verified:
        sentence_2 = (
            f"All hard rules verified: {metrics.get('uncle_conflicts', 0)} uncle conflicts, "
            f"{metrics.get('wheelchair_violations', 0)} wheelchair violations, and "
            f"{metrics.get('elderly_in_draught', 0)} elderly in cold draught."
        )
    else:
        sentence_2 = "Verifier flagged a constraint violation; please review table assignments."
    return f"{sentence_1} {sentence_2}"


def lambda_handler(event: dict[str, Any], context: Any = None) -> dict[str, Any]:
    """Step Functions task entrypoint."""
    event = unpack(event)
    request = event.get("request") or event
    solver_result = event.get("solver_result") or event

    tables = _apply_table_overrides(
        request.get("current_tables") or [],
        request.get("override_options"),
    )
    changes = solver_result.get("wheelchair_changes", {})
    if changes:
        tables = [dict(t) for t in tables]
        by_id = {t["table_id"]: t for t in tables}
        for tid, count in changes.items():
            t = by_id[tid]
            ceiling = t.get("wheelchair_limit")
            if (not request.get("allow_chair_swaps") or not t["wheelchair_accessible"]
                    or count * 2 > t["max_slot_units"] or (ceiling is not None and count > ceiling)):
                raise ValueError(f"Invalid wheelchair configuration at {tid}")
            t["max_wheelchairs"] = count
    prior_guests = request.get("current_guests") or []
    updated_guests = solver_result.get("updated_guests") or []
    pin_reference = prior_guests
    if "prior_assignments" in request:
        prior_guests = [
            {"guest_id": gid, "current_table_id": tid}
            for gid, tid in request["prior_assignments"].items()
        ]
        pin_reference = [
            {"guest_id": gid, "current_table_id": tid, "is_pinned": True}
            for gid, tid in request["pin_targets"].items()
        ]

    verified, violations = verify_seating(
        tables=tables,
        guests=updated_guests,
        prior_guests=pin_reference,
    )

    diff = build_moved_guests_diff(prior_guests, updated_guests)
    reasons = {m["guest_id"]: m["reason"] for m in solver_result.get("moved_guests", [])}
    for item in diff:
        item["reason"] = reasons.get(item["guest_id"], item["reason"])
    moved_guests = [m for m in diff if m["from_table_id"] is not None]
    new_count = len(diff) - len(moved_guests)

    metrics = dict(solver_result.get("metrics") or {})
    prior_ids = {g["guest_id"] for g in prior_guests if g.get("current_table_id")}
    retained = sum(g["guest_id"] in prior_ids for g in updated_guests)
    metrics.update(total_guests=len(updated_guests), moved_existing_count=len(moved_guests),
                   stability_percent=round(100 * (retained - len(moved_guests)) / retained, 2)
                   if retained else 100.0)

    explanation = generate_explanation(
        total_guests=len(updated_guests),
        moved_guests=diff,
        metrics=metrics,
        verified=verified,
    )
    if not verified and violations:
        explanation = f"{explanation} Violations: {'; '.join(violations[:3])}"
    releases = (request.get("override_options") or {}).get("release_pins")
    if releases and verified:
        explanation += " Released pins for " + ", ".join(sorted(releases)) + "."

    return pack({
        "status": solver_result.get("status", "FEASIBLE"),
        "verified": verified,
        "solve_time_ms": solver_result.get("solve_time_ms", 0),
        "metrics": metrics,
        "updated_guests": updated_guests,
        "wheelchair_changes": changes,
        "new_guest_count": new_count,
        "moved_guests": moved_guests if "prior_assignments" in request else diff,
        "explanation": explanation,
        "infeasible_details": solver_result.get("infeasible_details"),
    })


handler = lambda_handler
