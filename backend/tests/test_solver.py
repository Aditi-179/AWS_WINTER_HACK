"""Phase 1 acceptance tests for the Baithak OR-Tools solver."""

from __future__ import annotations

import time

import pytest

from solver_lambda.data_generator import generate_guests, generate_tables
from solver_lambda.models import Guest, OverrideOptions, SolveRequest, SolveResponse
from solver_lambda.solver import apply_override_options, solve
from solver_lambda.verifier import verify


@pytest.fixture(scope="module")
def baseline() -> tuple[list, list, SolveResponse, float]:
    tables = generate_tables()
    guests = generate_guests()
    started = time.perf_counter()
    response = solve(
        SolveRequest(
            event_id="sharma-winter-2026",
            mode="initial",
            current_tables=tables,
            current_guests=guests,
        )
    )
    elapsed = time.perf_counter() - started
    return tables, guests, response, elapsed


def _verma_family() -> list[Guest]:
    return [
        Guest(
            guest_id=f"G{401 + i:03d}",
            name=f"Verma Guest {i + 1}",
            family_id="FAM_66",
            is_elderly=(i == 0),
            needs_wheelchair=(i == 0),
            prefers_warmth=True,
            is_flexible=False,
            is_pinned=False,
            current_table_id=None,
        )
        for i in range(5)
    ]


def _wheelchair_walkins(count: int) -> list[Guest]:
    return [
        Guest(
            guest_id=f"G{401 + i:03d}",
            name=f"Wheelchair Walk-in {i + 1}",
            family_id=f"FAM_{66 + i:02d}",
            is_elderly=(i < 2),
            needs_wheelchair=True,
            prefers_warmth=True,
            is_flexible=True,
            is_pinned=False,
            current_table_id=None,
        )
        for i in range(count)
    ]


def test_initial_400_guests_solve_under_3s_with_zero_violations(baseline):
    tables, guests, response, elapsed = baseline

    assert response.status == "FEASIBLE"
    assert response.verified is True
    assert elapsed < 3.0, f"initial solve took {elapsed:.2f}s"
    assert response.solve_time_ms < 3000

    assert len(guests) == 400
    assert len(response.updated_guests) == 400
    assert response.metrics is not None
    assert response.metrics.total_guests == 400
    assert response.metrics.uncle_conflicts == 0
    assert response.metrics.wheelchair_violations == 0
    assert response.metrics.elderly_in_draught == 0

    result = verify(tables, response.updated_guests)
    assert result.ok, result.summary()
    assert len(result.violations) == 0

    # Dataset mix required by SRS FR-2.1.
    assert sum(1 for g in guests if g.is_elderly) == 35
    assert sum(1 for g in guests if g.needs_wheelchair) == 6
    assert sum(1 for g in guests if g.prefers_warmth) == 120
    assert sum(1 for g in guests if g.is_flexible) == 90
    assert all(g.is_pinned is False for g in guests)
    assert len({g.family_id for g in guests}) == 65
    conflict_pairs = {
        tuple(sorted((g.guest_id, other)))
        for g in guests
        for other in g.avoid_guest_ids
    }
    assert len(conflict_pairs) == 3

    # Venue shape required by SRS FR-1.
    assert len(tables) == 44
    accessible = [t for t in tables if t.wheelchair_accessible]
    assert len(accessible) == 10
    assert all(t.max_wheelchairs == 1 for t in accessible)
    assert all(t.max_slot_units == 10 for t in tables)
    assert {"T11", "T12", "T19"}.isdisjoint({t.table_id for t in accessible})


def test_repair_verma_family_moves_at_most_10_guests(baseline):
    tables, _, initial, _ = baseline
    verma = _verma_family()

    response = solve(
        SolveRequest(
            event_id="sharma-winter-2026",
            mode="repair",
            raw_message=(
                "Verma family aa rahi hai, 5 log, dadi wheelchair pe hain."
            ),
            current_tables=tables,
            current_guests=initial.updated_guests + verma,
        )
    )

    assert response.status == "FEASIBLE"
    assert response.verified is True
    assert response.metrics is not None
    assert response.metrics.total_guests == 405
    assert len(response.updated_guests) == 405
    assert response.metrics.moved_existing_count <= 10
    assert len(response.moved_guests) <= 10
    assert response.metrics.stability_percent >= 97.5

    result = verify(tables, response.updated_guests)
    assert result.ok, result.summary()

    table_by_id = {t.table_id: t for t in tables}
    new_family = [g for g in response.updated_guests if g.family_id == "FAM_66"]
    assert len(new_family) == 5
    assert all(g.current_table_id for g in new_family)
    wheelchair_guest = next(g for g in new_family if g.needs_wheelchair)
    assert table_by_id[wheelchair_guest.current_table_id].wheelchair_accessible
    assert sum(1 for g in response.updated_guests if g.needs_wheelchair) == 7


def test_infeasible_wheelchair_request_returns_actionable_tradeoffs(baseline):
    tables, _, initial, _ = baseline
    guests = initial.updated_guests + _wheelchair_walkins(6)

    response = solve(
        SolveRequest(
            event_id="sharma-winter-2026",
            mode="repair",
            raw_message="6 more guests on wheelchairs just arrived.",
            current_tables=tables,
            current_guests=guests,
        )
    )

    assert response.status == "INFEASIBLE"
    assert response.verified is False
    assert response.infeasible_details is not None
    details = response.infeasible_details
    assert details.bottleneck == "WHEELCHAIR_CAPACITY"
    assert details.required == 12
    assert details.available == 10
    assert len(details.options) == 2

    option_one, option_two = details.options
    assert option_one.option_id == "CONVERT_AISLE_TABLES"
    assert sorted(
        option_one.override_payload["convert_tables_for_wheelchair"]
    ) == ["T11", "T12", "T19"]
    assert option_two.option_id == "ALLOW_DOUBLE_WHEELCHAIR"
    assert sorted(
        option_two.override_payload["double_wheelchair_tables"]
    ) == ["T1", "T2", "T9"]

    # Clicking Option 1 must make the exact same request feasible.
    recovered = solve(
        SolveRequest(
            event_id="sharma-winter-2026",
            mode="repair",
            current_tables=tables,
            current_guests=guests,
            override_options=OverrideOptions(**option_one.override_payload),
        )
    )

    assert recovered.status == "FEASIBLE"
    assert recovered.verified is True
    assert recovered.metrics is not None
    assert recovered.metrics.total_guests == 406
    assert len(recovered.updated_guests) == 406
    assert sum(1 for g in recovered.updated_guests if g.needs_wheelchair) == 12
    assert recovered.metrics.uncle_conflicts == 0
    assert recovered.metrics.wheelchair_violations == 0

    effective_tables = apply_override_options(
        tables, OverrideOptions(**option_one.override_payload)
    )
    for table_id in option_one.override_payload["convert_tables_for_wheelchair"]:
        table = next(t for t in effective_tables if t.table_id == table_id)
        assert table.wheelchair_accessible is True
        assert table.max_slot_units == 8

    result = verify(effective_tables, recovered.updated_guests)
    assert result.ok, result.summary()
