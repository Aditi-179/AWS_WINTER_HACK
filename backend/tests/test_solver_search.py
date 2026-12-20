"""Regression tests for search, feasibility and the independent verifier."""

import json
from itertools import product
from pathlib import Path
from time import perf_counter

import pytest

from solver_lambda import solver
from explainer_lambda.handler import lambda_handler as explain, verify_seating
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


def test_late_grandmother_gets_warm_seat_before_minimizing_moves():
    tables = [table(0, 0, 2, warmth=10), table(1, 300, 2, warmth=1)]
    tables[1].draught_risk = 0.8
    guests = [guest("flex", current_table_id="0", is_flexible=True),
              guest("fixed", current_table_id="0"),
              guest("Gran", is_elderly=True, prefers_warmth=True)]
    plan = solver.solve(SolveRequest(tables=tables, guests=guests, mode="repair"))
    assert plan.verified and plan.metrics.moved_existing_count == 1
    assert [g.current_table_id for g in plan.updated_guests] == ["1", "0", "0"]
    assert plan.metrics.elderly_comfort_percent == 100


def test_draught_beats_warmth_and_pins_beat_both():
    tables = [table(0, 0, warmth=10), table(1, 300, warmth=1)]
    tables[0].draught_risk = 0.8
    guests = [guest("Gran", is_elderly=True, prefers_warmth=True),
              guest("Pinned", is_pinned=True, current_table_id="0", is_elderly=True)]
    plan = solver.solve(SolveRequest(tables=tables, guests=guests))
    assert [g.current_table_id for g in plan.updated_guests] == ["1", "0"]
    assert plan.metrics.elderly_warmth_met == 0 and plan.metrics.elderly_warmth_requested == 1
    assert plan.metrics.elderly_in_draught == 1 and plan.metrics.elderly_comfort_percent == 0


def test_large_neighborhood_repair_keeps_required_group_and_external_conflict():
    tables = [table(i, i * 300, 10, warmth=10 if i == 0 else 1) for i in range(10)]
    guests = [guest(str(i), current_table_id=str(i // 10)) for i in range(100)]
    guests[-1].is_elderly = guests[-1].prefers_warmth = True
    guests[-1].relationships = {"caregiver": ["98"]}
    guests[0].avoid_guest_ids = ["99"]
    guests[10].is_pinned = True
    result = solver.solve(SolveRequest(tables=tables, guests=guests, mode="repair"))
    assert result.verified and result.metrics.elderly_warmth_met == 1
    assert result.updated_guests[-2].current_table_id == "0"
    assert result.updated_guests[0].current_table_id != "0"
    assert result.updated_guests[10].current_table_id == "1"


def test_joint_conflict_explains_triangle_without_relaxing_separation():
    guests = [guest("A", avoid_guest_ids=["B", "C"]),
              guest("B", avoid_guest_ids=["C"]), guest("C")]
    result = solver.solve(SolveRequest(tables=[table(0, 0), table(1, 300)], guests=guests))
    assert result.status == "INFEASIBLE" and not result.infeasible_details.options
    assert result.explanation.count("need tables farther apart") == 3


def test_unused_wheelchair_positions_can_be_filled_and_restored():
    tables = [table(i, i * 300, units=10, wheels=1) for i in range(5)]
    guests = [guest(str(i), needs_wheelchair=i < 2) for i in range(48)]
    full = solver.solve(SolveRequest(tables=tables, guests=guests))
    assert full.verified and len(full.updated_guests) == 48
    # Six standard chairs become three wheelchair spaces again after RSVP changes.
    repair = solver.solve(SolveRequest(
        mode="repair", tables=tables, guests=full.updated_guests,
        structured_delta={"remove_guest_ids": [str(i) for i in range(42, 48)],
                          "add_families": [{"family_name": "Rao", "num_guests": 3,
                                            "wheelchair_count": 3}]},
    ))
    assert repair.verified and len(repair.updated_guests) == 45
    assert {g.current_table_id for g in repair.updated_guests if g.needs_wheelchair} == {
        t.table_id for t in tables
    }
    assert verify(tables, repair.updated_guests).ok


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
        value = 150 * (3 - len({a, b, c}))
        value += 25 * (tables[a].warmth_score + tables[d].warmth_score)
        value -= 400 * (d == 2)
        if mode == "repair":
            value += 600 * ((a == 0) + (e == 2)) + 180 * (b == 1)
        moves = (a != 0) + (b != 1) + (e != 2) if mode == "repair" else 0
        draughts = sum(tables[i].draught_risk > 0.35 for i in (a, d))
        cold = sum(tables[i].warmth_score < 7.5 for i in (a, d))
        scores.append((-draughts, -cold, -moves, value))
    result = solver.solve(SolveRequest(tables=tables, guests=guests, mode=mode))
    assert result.verified == bool(scores)
    if scores:
        moves = result.metrics.moved_existing_count if mode == "repair" else 0
        metrics = result.metrics
        assert (-metrics.elderly_in_draught, metrics.elderly_warmth_met - 2,
                -moves, metrics.happiness_score) == max(scores)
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


@pytest.mark.parametrize("kind,bonus", [
    ("spouse", 900), ("parent_child", 700), ("sibling", 300), ("cousin", 100),
])
def test_relative_preferences_cross_families_without_double_counting(kind, bonus):
    tables = [table(0, 0, 2), table(1, 300, 2)]
    guests = [guest("A", relationships={kind: ["B"]}),
              guest("B", relationships={kind: ["A"]})]
    result = solver.solve(SolveRequest(tables=tables, guests=guests))
    assert result.verified and result.metrics.happiness_score == bonus
    guests[1].avoid_guest_ids = ["A"]
    result = solver.solve(SolveRequest(tables=tables, guests=guests))
    assert result.verified and result.metrics.happiness_score == 0


def test_required_group_repair_and_independent_verifiers():
    tables = [table(0, 0, 4, 1), table(1, 300, 3)]
    guests = [guest("A", current_table_id="0", needs_wheelchair=True),
              guest("B", current_table_id="1"), guest("C", current_table_id="1")]
    delta = {"relationships": [
        {"guest_id": "A", "other_id": "B", "kind": "caregiver"},
        {"guest_id": "C", "other_id": "B", "kind": "guardian"},
    ]}
    result = solver.solve(SolveRequest(tables=tables, guests=guests, mode="repair",
                                       structured_delta=delta))
    assert result.verified and not guests[0].relationships
    assert {g.current_table_id for g in result.updated_guests} == {"0"}
    request = SolveRequest(tables=tables, guests=result.model_dump()["updated_guests"],
                           mode="repair")
    assert solver.solve(request).metrics.moved_existing_count == 0
    request.current_guests[1].current_table_id = "1"
    assert not verify(tables, request.current_guests).ok
    assert not verify_seating([t.model_dump() for t in tables],
                              [g.model_dump() for g in request.current_guests])[0]
    request.current_guests[1].is_pinned = True
    assert solver.solve(request).status == "INFEASIBLE"
    request.current_guests[1].is_pinned = False
    request.current_guests[0].avoid_guest_ids = ["C"]
    assert solver.solve(request).status == "INFEASIBLE"


def test_missing_guardian_and_explicit_unlink():
    guests = [guest("A", relationships={"guardian": ["B"]}), guest("B")]
    delta = {"remove_guest_ids": ["B"]}
    request = SolveRequest(tables=[table(0, 0)], guests=guests, structured_delta=delta)
    with pytest.raises(ValueError, match="Invalid guardian"):
        solver.solve(request)
    request.structured_delta["relationships"] = [
        {"guest_id": "A", "other_id": "B", "kind": "guardian", "remove": True}
    ]
    assert solver.solve(request).verified


@pytest.mark.parametrize("side,branch,expected", [
    ("bride", "maternal", 60), ("bride", "paternal", 20), ("groom", "maternal", 0),
])
def test_branch_is_scoped_to_wedding_side(side, branch, expected):
    guests = [guest("A", family_tags={"side": "bride", "branch": "maternal"}), guest("B")]
    delta = {"family_tags": [{"family_id": "B", "tags": {"side": side, "branch": branch}}]}
    result = solver.solve(SolveRequest(tables=[table(0, 0)], guests=guests, structured_delta=delta))
    assert result.metrics.happiness_score == expected


def test_reverse_unlink_and_repair_of_spouses():
    tables = [table(0, 0), table(1, 300)]
    guests = [guest("A", current_table_id="0"), guest("B", current_table_id="1")]
    link = {"guest_id": "A", "other_id": "B", "kind": "spouse"}
    result = solver.solve(SolveRequest(tables=tables, guests=guests, mode="repair",
                                       structured_delta={"relationships": [link]}))
    assert result.verified and result.metrics.moved_existing_count == 1
    unlink = {"guest_id": "B", "other_id": "A", "kind": "spouse", "remove": True}
    updated = solver.solve(SolveRequest(tables=tables, guests=result.updated_guests, mode="repair",
                                        structured_delta={"relationships": [unlink]}))
    assert updated.verified and all(not g.relationships for g in updated.updated_guests)
