"""AWS Lambda entrypoint for solver_lambda (SRS §2.4 request contract).

Supports both direct Step Functions invocation (event is the solve request)
and API Gateway proxy events (event["body"] holds the JSON request).
"""

from __future__ import annotations

import base64
import json
from typing import Any

try:  # Docker Lambda layout (solver_lambda contents copied to /var/task)
    from .data_generator import EVENT_ID, generate_guests, generate_tables
    from .models import SolveRequest
    from .solver import solve
except ImportError:  # pragma: no cover
    from data_generator import EVENT_ID, generate_guests, generate_tables
    from models import SolveRequest
    from solver import solve

CORS_HEADERS = {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type,Authorization",
    "Access-Control-Allow-Methods": "OPTIONS,POST,GET",
}


def _is_proxy_event(event: dict[str, Any]) -> bool:
    return any(key in event for key in ("body", "requestContext", "httpMethod"))


def _extract_payload(event: dict[str, Any]) -> dict[str, Any]:
    if not _is_proxy_event(event):
        return event
    body: Any = event.get("body")
    if body is None:
        return {}
    if event.get("isBase64Encoded") and isinstance(body, str):
        body = base64.b64decode(body).decode("utf-8")
    if isinstance(body, str):
        return json.loads(body or "{}")
    if isinstance(body, dict):
        return body
    raise ValueError("Request body must be a JSON object")


def _proxy_response(status_code: int, payload: dict[str, Any]) -> dict[str, Any]:
    return {
        "statusCode": status_code,
        "headers": CORS_HEADERS,
        "body": json.dumps(payload, ensure_ascii=False),
    }


def _is_init_request(event: dict[str, Any]) -> bool:
    raw_path = str(event.get("rawPath") or event.get("path") or "")
    method = str(
        event.get("httpMethod")
        or event.get("requestContext", {}).get("http", {}).get("method")
        or ""
    ).upper()
    return raw_path.endswith("/init") or method == "GET"


def _build_initial_event_state() -> dict[str, Any]:
    tables = generate_tables()
    guests = generate_guests()
    solved = solve(
        SolveRequest(
            event_id=EVENT_ID,
            mode="initial",
            current_tables=tables,
            current_guests=guests,
        )
    )
    return {
        "event_id": EVENT_ID,
        "version": 1,
        "tables": [t.model_dump(mode="json") for t in tables],
        "guests": [g.model_dump(mode="json") for g in solved.updated_guests],
    }


def lambda_handler(event: dict[str, Any], context: Any = None) -> dict[str, Any]:
    proxy = _is_proxy_event(event)
    if proxy and _is_init_request(event):
        return _proxy_response(200, _build_initial_event_state())
    try:
        payload = _extract_payload(event)
        request = SolveRequest.model_validate(payload)
        response = solve(request).model_dump(mode="json")
    except Exception as exc:  # malformed contract -> actionable 400
        error = {
            "error": "INVALID_SOLVE_REQUEST",
            "detail": str(exc),
            "required_fields": [
                "event_id",
                "mode",
                "current_tables",
                "current_guests",
            ],
        }
        if proxy:
            return _proxy_response(400, error)
        raise ValueError(error["detail"]) from exc

    if proxy:
        return _proxy_response(200, response)
    return response


# Lambda console default handler name.
handler = lambda_handler
