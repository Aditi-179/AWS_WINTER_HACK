"""Phase 3 unit tests for parser_lambda and explainer_lambda."""

from __future__ import annotations

import io
import json
from unittest.mock import MagicMock, patch

from explainer_lambda.handler import lambda_handler as explainer_handler
from parser_lambda.handler import (
    lambda_handler as parser_handler,
    parse_with_bedrock,
)
from solver_lambda.data_generator import generate_guests, generate_tables
from solver_lambda.models import SolveRequest
from solver_lambda.solver import solve


def test_parser_lambda_with_mock_bedrock():
    expected_delta = {
        "add_families": [
            {
                "family_name": "Verma",
                "num_guests": 5,
                "wheelchair_count": 1,
                "elderly_count": 1,
                "prefers_warmth": True,
                "is_flexible": False,
            }
        ],
        "avoid_pairs": [],
    }
    mock_client = MagicMock()
    mock_client.invoke_model.return_value = {
        "body": io.BytesIO(
            json.dumps(
                {
                    "output": {
                        "message": {
                            "content": [{"text": json.dumps(expected_delta)}]
                        }
                    }
                }
            ).encode("utf-8")
        )
    }

    parsed = parse_with_bedrock(
        "Verma family aa rahi hai, 5 log, dadi wheelchair pe hain.",
        bedrock_client=mock_client,
    )
    assert parsed == expected_delta
    mock_client.invoke_model.assert_called_once()


def test_parser_lambda_regex_fallback_when_bedrock_unavailable():
    guests = [
        {"guest_id": "G010", "name": "Uncle Rajesh Sharma"},
        {"guest_id": "G020", "name": "Uncle Suresh Verma"},
    ]
    with patch(
        "parser_lambda.handler.parse_with_bedrock",
        side_effect=RuntimeError("Bedrock throttled"),
    ):
        res_verma = parser_handler(
            {
                "raw_message": "Verma family aa rahi hai, 5 log, dadi wheelchair pe hain.",
                "structured_delta": None,
                "current_guests": guests,
            }
        )
        assert res_verma["parser_source"] == "regex_fallback"
        fam = res_verma["structured_delta"]["add_families"][0]
        assert fam["family_name"] == "Verma"
        assert fam["num_guests"] == 5
        assert fam["wheelchair_count"] == 1
        assert fam["elderly_count"] == 1
        assert fam["prefers_warmth"] is True

        res_conflict = parser_handler(
            {
                "raw_message": "Sharma Uncle aur Verma Uncle ko alag rakhna.",
                "structured_delta": None,
                "current_guests": guests,
            }
        )
        assert res_conflict["parser_source"] == "regex_fallback"
        assert res_conflict["structured_delta"]["avoid_pairs"] == [
            ["G010", "G020"]
        ]

        res_wc = parser_handler(
            {
                "raw_message": "6 more guests on wheelchairs just arrived!",
                "structured_delta": None,
                "current_guests": guests,
            }
        )
        wc_fam = res_wc["structured_delta"]["add_families"][0]
        assert wc_fam["num_guests"] == 6
        assert wc_fam["wheelchair_count"] == 6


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
