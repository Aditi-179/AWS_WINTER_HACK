"""Regressions for live seating, identity changes and the AWS transport."""

import io
import json
import random
from unittest.mock import Mock

import pytest
from fastapi import HTTPException

from explainer_lambda.handler import lambda_handler as explain
from local_dev_server import solve_seating
from parser_lambda.handler import parse_hinglish_regex
from solver_lambda.data_generator import generate_custom_guests, generate_custom_tables, generate_tables
from solver_lambda.handler import lambda_handler
from solver_lambda.models import Guest, SolveRequest, Table
from solver_lambda.solver import _score_assignment, solve
from solver_lambda.verifier import table_distance, verify
from workflow.python import gateway


def guest(name, table=None, **kwargs):
    return Guest(guest_id=name, name=name, family_id=kwargs.pop("family", name),
                 current_table_id=table, **kwargs)


def hall(n=4, units=10):
    return [Table(table_id=f"T{i+1}", label=str(i), x=i * 300, y=0,
                  max_slot_units=units, wheelchair_accessible=i == 0,
                  max_wheelchairs=int(i == 0)) for i in range(n)]


def test_repair_locks_existing_seats_even_if_greedy_fails():
    tables = generate_tables()
    roster = []
    for i, table in enumerate(tables):
        table.wheelchair_accessible = table.table_id in {"T1", "T2", "T5"}
        table.max_wheelchairs = int(table.wheelchair_accessible)
        count = 8 if table.wheelchair_accessible else (10 if i >= 37 else 9)
        members = [guest(f"{i}-{j}", table.table_id) for j in range(count)]
        if 7 <= i < 27:
            members[0].relationships = {"caregiver": [members[1].guest_id]}
        roster.extend(members)
    rng = random.Random(42)
    conflicts = set()
    while len(conflicts) < 250:
        a, b = sorted(rng.sample(range(400), 2))
        ta, tb = (tables[int(roster[i].current_table_id[1:]) - 1] for i in (a, b))
        if table_distance(ta, tb) >= 250:
            conflicts.add((a, b))
    for a, b in conflicts:
        roster[a].avoid_guest_ids.append(roster[b].guest_id)
    assert verify(tables, roster).ok
    arrivals = [guest("A", needs_wheelchair=True, prefers_warmth=True, avoid_guest_ids=["B"]),
                guest("B", needs_wheelchair=True)]
    result = solve(SolveRequest(mode="repair", guests=roster, tables=tables,
                                structured_delta={"add_guests": arrivals}))
    assert result.verified and len(result.updated_guests) == 402
    assert result.metrics.moved_existing_count == 0 and not result.moved_guests
    assert {g.current_table_id for g in result.updated_guests[-2:]} == {"T1", "T5"}


def test_swaps_respect_local_demand_limits_and_consent():
    tables = hall(2)
    tables[1].wheelchair_accessible = True
    tables[1].max_wheelchairs = 1
    guests = [guest(i, "T1", needs_wheelchair=True, is_pinned=True) for i in ("A", "B")]
    req = SolveRequest(tables=tables, guests=guests)
    assert solve(req).status == "INFEASIBLE"
    req.allow_chair_swaps = True
    result = explain(lambda_handler({"workflow_request": req.model_dump()}))
    assert result["verified"] and result["wheelchair_changes"] == {"T1": 2}
    assert tables[0].max_wheelchairs == 1
    tables[0].wheelchair_limit = 1
    assert solve(req).status == "INFEASIBLE"


def test_only_sufficient_alternatives_are_offered():
    guests = [guest(str(i), needs_wheelchair=i < 2) for i in range(36)]
    req = SolveRequest(tables=hall(), guests=guests)
    options = solve(req).infeasible_details.options
    assert len(options) == 1
    assert len(options[0].override_payload["convert_tables_for_wheelchair"]) == 1
    assert solve(SolveRequest(tables=hall(), guests=guests,
                              override_options=options[0].override_payload)).verified
    with pytest.raises(ValueError, match="lacks space"):
        solve(SolveRequest(tables=hall(2, 2), guests=guests,
                           override_options={"convert_tables_for_wheelchair": ["T2"]}))
    assert not solve(SolveRequest(tables=hall(1), guests=guests)).infeasible_details.options


def test_cancel_edit_and_retry_identity():
    roster = [guest("A", "T1", avoid_guest_ids=["B"]), guest("B", "T2")]
    req = SolveRequest(mode="repair", guests=roster, tables=hall(), raw_message="B cancelled")
    remaining = solve_seating(req)
    assert remaining.verified and not remaining.updated_guests[0].avoid_guest_ids
    assert roster[0].avoid_guest_ids == ["B"]
    req.current_guests = remaining.updated_guests
    req.raw_message = "A needs a wheelchair"
    revised = solve_seating(req)
    assert revised.verified and revised.updated_guests[0].seat_units == 2
    req.raw_message = "remove A"
    empty = solve_seating(req)
    assert empty.verified and not empty.updated_guests
    req.raw_message = "Rao family coming, 3 guests"
    req.current_guests = solve_seating(req).updated_guests
    with pytest.raises(HTTPException, match="already"):
        solve_seating(req)


@pytest.mark.parametrize("delta", [
    {"pin_guests": [{"guest_id": "unknown"}]},
    {"avoid_pairs": [["A", "missing"]]},
    {"relationships": [{"guest_id": "A"}]},
    {"remove_guest_ids": ["B"], "add_guests": [guest("B").model_dump()]},
    {"add_guests": [guest("G009").model_dump()]},
    {"add_families": [{"num_guests": 1, "wheelchair_count": 2}]},
])
def test_invalid_edits_rejected(delta):
    guests = [guest("A", relationships={"guardian": ["B"]}), guest("B")]
    with pytest.raises(ValueError):
        solve(SolveRequest(guests=guests, tables=hall(), structured_delta=delta,
                           retired_guest_ids=["G009"]))


def test_language_disambiguation():
    for text in ("3 guests cancelled", "Table 12 is full", "How many guests?"):
        with pytest.raises(ValueError):
            parse_hinglish_regex(text)
    with pytest.raises(ValueError, match="Which Rahul"):
        parse_hinglish_regex("Rahul cancelled", [
            {"name": "Rahul", "guest_id": "A"}, {"name": "Rahul", "guest_id": "B"}
        ])
    assert parse_hinglish_regex("4 people, no wheelchairs needed")["add_families"][0]["wheelchair_count"] == 0


def test_arriving_family_can_request_separation_from_existing_guest():
    uncle = guest("G001", "T1", is_pinned=True)
    uncle.name = "Sharma Uncle"
    tables = hall()
    tables[1].wheelchair_accessible = True
    tables[1].max_wheelchairs = 2
    req = SolveRequest(
        mode="repair", guests=[uncle], tables=tables,
        raw_message="Verma family ke 8 log aa rahe hain, 2 wheelchair pe hain, aur Sharma Uncle se door bithana hai",
    )
    result = solve_seating(req)
    assert result.verified and len(result.updated_guests) == 9
    assert sum(g.needs_wheelchair for g in result.updated_guests) == 2
    assert all(g.current_table_id == "T2" for g in result.updated_guests[1:])
    assert all(g.avoid_guest_ids == ["G001"] for g in result.updated_guests[1:])


def test_pin_and_arrival_metrics_use_original_seats():
    req = SolveRequest(mode="repair", guests=[guest("A", "T1"), guest("B", "T2")], tables=hall(),
                       structured_delta={"pin_guests": [{"guest_id": "A", "table_id": "T2"}],
                                         "add_families": [{"num_guests": 1}]})
    direct = solve(req)
    assert direct.metrics.stability_percent == 50
    assert direct.moved_guests[0].from_table_id == "T1"
    final = explain(lambda_handler({"workflow_request": req.model_dump()}))
    assert final["metrics"] == direct.metrics.model_dump()
    assert "1 new, 1 existing shifted" in final["explanation"]


def test_family_score_is_permutation_independent():
    roster = [guest(str(i), family="F") for i in range(4)]
    plan = {0: 0, 1: 0, 2: 1, 3: 1}
    first = _score_assignment(roster, hall(), plan, "initial")
    roster[1], roster[2] = roster[2], roster[1]
    plan[1], plan[2] = plan[2], plan[1]
    assert _score_assignment(roster, hall(), plan, "initial") == first


def test_large_family_minimum_split_and_distance():
    tables = hall()
    tables[1].x = 950
    tables[2].x = 80
    guests = [guest(str(i), family="Rao") for i in range(16)]
    result = solve(SolveRequest(guests=guests, tables=tables))
    assert {g.current_table_id for g in result.updated_guests} == {"T1", "T3"}
    assert result.metrics.family_cohesion_percent == 100
    assert result.metrics.satisfaction_percent == 100
    assert result.metrics.utilization_percent == 40


def test_separate_single_chairs_cannot_hold_a_wheelchair():
    tables = hall(2, 3)
    tables[1].wheelchair_accessible = True
    tables[1].max_wheelchairs = 1
    guests = [guest(str(i), f"T{i // 2 + 1}", is_pinned=True) for i in range(4)]
    guests.append(guest("arrival", needs_wheelchair=True))
    result = solve(SolveRequest(guests=guests, tables=tables, allow_chair_swaps=True))
    assert result.status == "INFEASIBLE"
    assert len(result.infeasible_details.options) == 2
    for option in result.infeasible_details.options:
        released = option.override_payload["release_pins"]
        assert len(released) == 1
        retry = SolveRequest(guests=guests, tables=tables, allow_chair_swaps=True,
                             override_options=option.override_payload)
        plan = solve(retry)
        assert plan.verified and verify(tables, plan.updated_guests).ok
        assert all(g.is_pinned == (g.guest_id not in released) for g in plan.updated_guests[:4])
        assert explain(lambda_handler({"workflow_request": retry.model_dump()}))["verified"]
    assert all(g.is_pinned for g in guests[:4])


def test_large_initial_workflow_offloads_payloads(monkeypatch):
    monkeypatch.setenv("SNAPSHOT_BUCKET", "bucket")
    monkeypatch.setenv("WORKFLOW_ARN", "workflow")
    stored = {}
    s3 = Mock()
    s3.put_object.side_effect = lambda **kwargs: stored.update({kwargs["Key"]: kwargs["Body"]})
    s3.get_object.side_effect = lambda **kwargs: {"Body": io.BytesIO(stored[kwargs["Key"]])}

    def execute(**kwargs):
        request = json.loads(kwargs["input"])
        assert "snapshot" in request and "structured_delta" in request
        solved = lambda_handler({"workflow_request": request})
        final = explain(solved)
        for state in [request, solved, final]:
            assert len(json.dumps(state).encode()) <= 256 * 1024
        return {"status": "SUCCEEDED", "output": json.dumps(final)}

    sfn = Mock()
    sfn.start_sync_execution.side_effect = execute
    monkeypatch.setattr(gateway.boto3, "client", {"s3": s3, "stepfunctions": sfn}.__getitem__)
    guests = generate_custom_guests(800, 80)
    for g in guests:
        g.name += " Kumari " * 12
    req = SolveRequest(guests=guests, tables=generate_custom_tables(80), structured_delta={})
    response = gateway.lambda_handler({"body": req.model_dump_json()})
    result = json.loads(response["body"])
    assert result["verified"] and len(result["updated_guests"]) == 800
    assert result["new_guest_count"] == 800 and not result["moved_guests"]
    assert gateway.lambda_handler({"body": '{"snapshot":"foreign"}'})["statusCode"] == 400
