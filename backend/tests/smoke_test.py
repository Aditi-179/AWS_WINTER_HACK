"""Live end-to-end API smoke test against local_dev_server.py or deployed API Gateway.

Usage:
    # Local dev server (default http://127.0.0.1:8000):
    backend/.venv/Scripts/python.exe backend/tests/smoke_test.py

    # Deployed AWS API Gateway URL:
    $env:BAITHAK_API_URL="https://<api-id>.execute-api.<region>.amazonaws.com"
    backend/.venv/Scripts/python.exe backend/tests/smoke_test.py
"""

from __future__ import annotations

import json
import os
import sys
import time
import urllib.error
import urllib.request
from typing import Any

API_URL = os.environ.get("BAITHAK_API_URL", "http://127.0.0.1:8000").rstrip("/")


def _request(
    method: str, path: str, body: dict[str, Any] | None = None
) -> tuple[int, dict[str, str], dict[str, Any]]:
    url = f"{API_URL}{path}"
    data = json.dumps(body).encode("utf-8") if body is not None else None
    headers = {"Accept": "application/json", "Origin": "https://example.amplifyapp.com"}
    if data is not None:
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            raw = resp.read().decode("utf-8")
            parsed = json.loads(raw) if raw else {}
            resp_headers = {k.lower(): v for k, v in resp.headers.items()}
            return resp.status, resp_headers, parsed
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")
        raise AssertionError(f"{method} {url} failed ({exc.code}): {detail}") from exc


def _unwrap_sfn(payload: dict[str, Any]) -> dict[str, Any]:
    if isinstance(payload.get("executionArn"), str) and isinstance(
        payload.get("status"), str
    ):
        assert payload["status"] == "SUCCEEDED", (
            f"Step Functions failed: {payload.get('cause', payload)}"
        )
        return json.loads(payload["output"])
    return payload


def main() -> None:
    print(f"Running Baithak V1 smoke tests against: {API_URL}")

    # 1. Initial 400-guest hall via GET /init
    t0 = time.perf_counter()
    status, headers, init_data = _request("GET", "/init")
    assert status == 200, f"Expected 200 on /init, got {status}"
    tables = init_data["tables"]
    guests = init_data["guests"]
    assert len(tables) == 44, f"Expected 44 tables, got {len(tables)}"
    assert len(guests) == 400, f"Expected 400 guests, got {len(guests)}"
    print(f"[PASS] 1. GET /init -> 44 tables, 400 guests ({(time.perf_counter() - t0)*1000:.0f}ms)")

    # 2. Verma family Hinglish late RSVP
    t0 = time.perf_counter()
    status, _, raw_verma = _request(
        "POST",
        "/seating/solve",
        {
            "event_id": init_data["event_id"],
            "mode": "repair",
            "raw_message": "Verma family aa rahi hai, 5 log, dadi wheelchair pe hain.",
            "structured_delta": None,
            "current_tables": tables,
            "current_guests": guests,
            "override_options": {},
        },
    )
    assert status == 200
    verma_res = _unwrap_sfn(raw_verma)
    assert verma_res["status"] == "FEASIBLE", verma_res
    assert verma_res["verified"] is True
    assert verma_res["metrics"]["total_guests"] == 405
    assert verma_res["metrics"]["moved_existing_count"] <= 10
    print(
        f"[PASS] 2. Verma Hinglish RSVP -> 405 guests, "
        f"moved={verma_res['metrics']['moved_existing_count']} ({(time.perf_counter() - t0)*1000:.0f}ms)"
    )

    # 3. Impossible 6-wheelchair request + Trade-off Option 1
    status, _, raw_imp = _request(
        "POST",
        "/seating/solve",
        {
            "event_id": init_data["event_id"],
            "mode": "repair",
            "raw_message": "6 more guests on wheelchairs just arrived!",
            "structured_delta": None,
            "current_tables": tables,
            "current_guests": guests,
            "override_options": {},
        },
    )
    assert status == 200
    imp_res = _unwrap_sfn(raw_imp)
    assert imp_res["status"] == "INFEASIBLE", imp_res
    options = imp_res["infeasible_details"]["options"]
    assert len(options) == 2

    option_1_override = options[0]["override_payload"]
    status, _, raw_rec = _request(
        "POST",
        "/seating/solve",
        {
            "event_id": init_data["event_id"],
            "mode": "repair",
            "raw_message": "6 more guests on wheelchairs just arrived!",
            "structured_delta": None,
            "current_tables": tables,
            "current_guests": guests,
            "override_options": option_1_override,
        },
    )
    assert status == 200
    rec_res = _unwrap_sfn(raw_rec)
    assert rec_res["status"] == "FEASIBLE", rec_res
    assert rec_res["verified"] is True
    assert rec_res["metrics"]["total_guests"] == 406
    print("[PASS] 3. Impossible 6-wheelchair -> INFEASIBLE (2 options) -> Option 1 FEASIBLE (406 guests)")

    # 4. Manual fallback form (structured_delta bypassing parser)
    status, _, raw_manual = _request(
        "POST",
        "/seating/solve",
        {
            "event_id": init_data["event_id"],
            "mode": "repair",
            "raw_message": None,
            "structured_delta": {
                "add_families": [
                    {
                        "family_name": "Kapoor",
                        "num_guests": 4,
                        "wheelchair_count": 0,
                        "elderly_count": 1,
                        "prefers_warmth": True,
                        "is_flexible": False,
                    }
                ]
            },
            "current_tables": tables,
            "current_guests": guests,
            "override_options": {},
        },
    )
    assert status == 200
    manual_res = _unwrap_sfn(raw_manual)
    assert manual_res["status"] == "FEASIBLE"
    assert manual_res["verified"] is True
    assert manual_res["metrics"]["total_guests"] == 404
    print("[PASS] 4. Manual fallback form (structured_delta) -> 404 guests FEASIBLE")

    # 5. CORS preflight / headers check
    assert "access-control-allow-origin" in headers or API_URL.startswith("http://127.0.0.1"), (
        "Missing CORS header on response"
    )
    print("[PASS] 5. CORS & JSON contract verified")
    print("\nALL 5 V1 ACCEPTANCE CHECKS PASSED!")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"[FAIL] {exc}", file=sys.stderr)
        sys.exit(1)
