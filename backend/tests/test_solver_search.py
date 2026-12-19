"""Regression tests for search, feasibility and the independent verifier."""

import json
from itertools import product
from pathlib import Path
from time import perf_counter

import pytest

from solver_lambda import solver
from explainer_lambda.handler import lambda_handler as explain
from solver_lambda.data_generator import generate_custom_guests, generate_custom_tables
from solver_lambda.handler import lambda_handler
from solver_lambda.models import Guest, SolveRequest, Table
from solver_lambda.verifier import verify


def guest(name, **kwargs):
    return Guest(guest_id=name, name=name, family_id=kwargs.pop("family", name), **kwargs)


def table(i, x, units=3, wheels=0, warmth=0):
    return Table(table_id=str(i), label=str(i), x=x, y=0, max_slot_units=units,
                 wheelchair_accessible=bool(wheels), max_wheelchairs=wheels,
                 warmth_score=warmth)


def test_greedy_trap_requires_global_recovery():
    # The middle table is too close to both ends. Greedy puts A there first.
    tables = [table(0, 150, 30), table(1, 0, 30), table(2, 300, 30)]
    guests = [guest("A", avoid_guest_ids=["B"]), guest("B")]
    guests.extend(guest(f"C{i}") for i in range(83))
    assert solver._greedy_assignment(guests, tables, "initial") is None
    result = solver.solve(SolveRequest(tables=tables, guests=guests))
    assert result.verified and len(result.updated_guests) == 85
    assert {g.current_table_id for g in result.updated_guests[:2]} == {"1", "2"}
    assert verify(tables, result.updated_guests).ok


@pytest.mark.parametrize("distance", [249, 250])
@pytest.mark.parametrize("reverse", [False, True])
def test_conflict_within_family(distance, reverse):
    guests = [guest("A", family="F", avoid_guest_ids=["B"]), guest("B", family="F")]
    tables = [table(0, 0), table(1, distance)]
    result = solver.solve(SolveRequest(tables=tables, guests=guests[::-1] if reverse else guests))
    assert result.status == ("FEASIBLE" if distance == 250 else "INFEASIBLE")
    if distance == 249:
        assert result.infeasible_details.options == []


@pytest.mark.parametrize("pinned", ["missing", "1"])
def test_invalid_wheelchair_pin_cannot_move(pinned):
    tables = [table(0, 0, wheels=1), table(1, 300)]
    guests = [guest("A", needs_wheelchair=True, is_pinned=True, current_table_id=pinned)]
    result = solver.solve(SolveRequest(tables=tables, guests=guests, mode="repair"))
    assert result.status == "INFEASIBLE"


@pytest.mark.parametrize("mode", ["initial", "repair"])
@pytest.mark.parametrize("distance", [170, 250, 500])
@pytest.mark.parametrize("units", [2, 3])
def test_small_hall_against_exhaustive_oracle(mode, distance, units):
    tables = [table(0, 0, units, 1, 2), table(1, distance, units, 1, 9),
              table(2, 320, 2, 0, 7)]
    tables[2].draught_risk = 0.8
    guests = [
        guest("A", family="F", needs_wheelchair=True, prefers_warmth=True,
              is_elderly=True, current_table_id="0", avoid_guest_ids=["D"]),
        guest("B", family="F", current_table_id="1", is_flexible=True),
        guest("C", family="F", is_pinned=True, current_table_id="1"),
        guest("D", is_elderly=True, prefers_warmth=True),
        guest("E", current_table_id="2"),
    ]
    prior = {g.guest_id: g.current_table_id for g in guests}
    scores = []
    for placement in product(range(len(tables)), repeat=len(guests)):
        seated = [g.model_copy(update={"current_table_id": str(t)})
                  for g, t in zip(guests, placement)]
        if not verify(tables, seated, prior).ok:
            continue
        a, b, c, d, e = placement
        value = 150 * ((a == b) + (b == c))
        value += 25 * (tables[a].warmth_score + tables[d].warmth_score)
        value -= 400 * (d == 2)
        if mode == "repair":
            value += 600 * ((a == 0) + (e == 2)) + 180 * (b == 1)
        scores.append(value)
    result = solver.solve(SolveRequest(tables=tables, guests=guests, mode=mode))
    assert result.verified == bool(scores)
    if scores:
        assert result.metrics.happiness_score == max(scores)
    core = solver._recover(guests, tables, mode, perf_counter() + 2)
    assert (core is not None) == bool(scores)


def test_timeout_is_retryable_and_keeps_valid_incumbent(monkeypatch):
    monkeypatch.setattr(solver, "SEARCH_SECONDS", 0)
    tables = [table(0, 150), table(1, 0), table(2, 300)]
    request = SolveRequest(tables=tables, guests=[guest("A"), guest("B")])
    assert solver.solve(request).verified
    request.current_guests[0].avoid_guest_ids = ["B"]
    with pytest.raises(TimeoutError):
        solver.solve(request)
    assert lambda_handler({"body": request.model_dump_json()})["statusCode"] == 503


def test_large_repair_workflow_fits_state_limit():
    states = json.loads((Path(__file__).parents[1] / "infra" / "step_functions.asl.json")
                        .read_text())["States"]
    assert states["InvokeSolverLambda"]["Parameters"] == {"workflow_request.$": "$"}
    assert states["InvokeSolverLambda"]["ResultPath"] == "$"
    tables = generate_custom_tables(80)
    initial = solver.solve(SolveRequest(tables=tables, guests=generate_custom_guests(800, 80)))
    request = SolveRequest(mode="repair", tables=tables, guests=initial.updated_guests,
                           structured_delta={"pin_guests": [{"guest_id": "G001"}]})
    event = {"workflow_request": request.model_dump()}
    output = lambda_handler(event)
    final = explain(output)
    assert final["verified"] and len(final["updated_guests"]) == 800
    for state in (event, output, final):
        assert len(json.dumps(state, separators=(",", ":")).encode()) <= 256 * 1024
    output["request"]["pin_targets"]["G001"] = "wrong"
    assert not explain(output)["verified"]
