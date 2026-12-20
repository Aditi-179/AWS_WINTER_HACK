"""Phase 3 unit tests for explainer_lambda."""

from __future__ import annotations

from explainer_lambda.handler import lambda_handler as explainer_handler
from solver_lambda.data_generator import generate_guests, generate_tables
from solver_lambda.models import SolveRequest
from solver_lambda.solver import solve


def test_explainer_lambda_verifies_diff_and_catches_violation():
    tables = generate_tables()
    guests = generate_guests()
    solved = solve(
        SolveRequest(
            event_id="sharma-winter-2026",
            mode="initial",
            current_tables=tables,
            current_guests=guests,
        )
    ).model_dump(mode="json")

    tables_json = [t.model_dump(mode="json") for t in tables]
    prior_json = [g.model_dump(mode="json") for g in guests]

    explained = explainer_handler(
        {
            "request": {
                "current_tables": tables_json,
                "current_guests": prior_json,
            },
            "solver_result": solved,
        }
    )
    assert explained["status"] == "FEASIBLE"
    assert explained["verified"] is True
    assert len(explained["moved_guests"]) == 400
    assert "Seated 400 guests" in explained["explanation"]
    assert "All hard rules verified" in explained["explanation"]

    # Mutate a wheelchair guest onto a non-accessible table (T11) to test verifier
    broken_guests = [dict(g) for g in solved["updated_guests"]]
    wc_guest = next(g for g in broken_guests if g["needs_wheelchair"])
    wc_guest["current_table_id"] = "T11"

    flagged = explainer_handler(
        {
            "request": {
                "current_tables": tables_json,
                "current_guests": prior_json,
            },
            "solver_result": {**solved, "updated_guests": broken_guests},
        }
    )
    assert flagged["verified"] is False
    assert "Violations:" in flagged["explanation"]
