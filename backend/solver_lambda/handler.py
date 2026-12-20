"""AWS Lambda entrypoint for solver_lambda (SRS §2.4 request contract).

Supports both direct Step Functions invocation (event is the solve request)
and API Gateway proxy events (event["body"] holds the JSON request).
"""

from __future__ import annotations

import base64
import json
from typing import Any

try:
    from snapshots import pack, unpack
except ImportError:
    from workflow.python.snapshots import pack, unpack

try:  # Docker Lambda layout (solver_lambda contents copied to /var/task)
    from .data_generator import EVENT_ID, generate_custom_guests, generate_custom_tables, generate_guests, generate_tables
    from .models import SolveRequest
    from .plan_export import PlanExportRequest, render_export
    from .solver import solve
except ImportError:  # pragma: no cover
    from data_generator import EVENT_ID, generate_custom_guests, generate_custom_tables, generate_guests, generate_tables
    from models import SolveRequest
    from plan_export import PlanExportRequest, render_export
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


def _build_initial_event_state(num_tables: int = 44, num_guests: int = 400) -> dict[str, Any]:
    if not 4 <= num_tables <= 80:
        raise ValueError("Number of tables must be between 4 and 80.")
    if not 1 <= num_guests <= num_tables * 10:
        raise ValueError(f"Number of guests must be between 1 and {num_tables * 10}.")
    custom = (num_tables, num_guests) != (44, 400)
    event_id = f"custom-{num_tables}t-{num_guests}g" if custom else EVENT_ID
    tables = generate_custom_tables(num_tables) if custom else generate_tables()
    guests = generate_custom_guests(num_guests, num_tables) if custom else generate_guests()
    solved = solve(
        SolveRequest(
            event_id=event_id,
            mode="initial",
            current_tables=tables,
            current_guests=guests,
        )
    )
    if solved.status != "FEASIBLE":
        raise ValueError(f"Could not fit {num_guests} guests into {num_tables} tables: {solved.explanation}")
    return {
        "event_id": event_id,
        "version": 1,
        "tables": [t.model_dump(mode="json") for t in tables],
        "guests": [g.model_dump(mode="json") for g in solved.updated_guests],
    }


def _workflow_output(request: SolveRequest, result: dict[str, Any]) -> dict[str, Any]:
    """Keep only the previous assignments and pin targets needed by the explainer."""
    if result["status"] != "FEASIBLE":
        return {"solver_result": pack(result, status=result["status"])}
    prior = request.prior_assignments
    if prior is None:
        prior = {g.guest_id: g.current_table_id for g in request.current_guests}
    pins = {g.guest_id: g.current_table_id for g in request.current_guests if g.is_pinned}
    delta = request.structured_delta or {}
    for pin in delta.get("pin_guests") or []:
        gid = pin.get("guest_id")
        pins[gid] = pin.get("table_id") or next(
            (g.current_table_id for g in request.current_guests if g.guest_id == gid), None
        )
    for gid in delta.get("unpin_guest_ids") or []:
        pins.pop(gid, None)
    for gid in request.override_options.release_pins:
        pins.pop(gid, None)
    output = {
        "request": {
            "current_tables": [t.model_dump() for t in request.current_tables],
            "override_options": request.override_options.model_dump(),
            "prior_assignments": {gid: tid for gid, tid in prior.items() if tid},
            "allow_chair_swaps": request.allow_chair_swaps,
            "pin_targets": pins,
        },
        "solver_result": result,
    }
    return pack(output, solver_result={"status": result["status"]})


def lambda_handler(event: dict[str, Any], context: Any = None) -> dict[str, Any]:
    proxy = _is_proxy_event(event)
    if proxy and str(event.get("rawPath") or event.get("path") or "").endswith("/seating/export"):
        try:
            plan = PlanExportRequest.model_validate(_extract_payload(event))
            content, media_type = render_export(plan)
            return {
                "statusCode": 200,
                "headers": {**CORS_HEADERS, "Content-Type": media_type},
                "body": content,
            }
        except (TypeError, ValueError) as exc:
            return _proxy_response(422, {"detail": str(exc)})
    if proxy and _is_init_request(event):
        try:
            query = event.get("queryStringParameters") or {}
            num_tables = int(query.get("num_tables", 44))
            num_guests = int(query.get("num_guests", 400))
            if query.get("layout_only") == "true" and 4 <= num_tables <= 80:
                return _proxy_response(200, {"tables": [t.model_dump() for t in generate_custom_tables(num_tables)]})
            return _proxy_response(200, _build_initial_event_state(num_tables, num_guests))
        except TimeoutError as exc:
            return _proxy_response(503, {"detail": str(exc)})
        except (TypeError, ValueError) as exc:
            return _proxy_response(422, {"detail": str(exc)})
    try:
        workflow = not proxy and "workflow_request" in event
        payload = unpack(event["workflow_request"]) if workflow else _extract_payload(event)
        request = SolveRequest.model_validate(payload)
        response = solve(request).model_dump(mode="json")
    except TimeoutError as exc:
        if proxy:
            return _proxy_response(503, {"detail": str(exc)})
        raise
    except (TypeError, ValueError) as exc:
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
    return _workflow_output(request, response) if workflow else response


# Lambda console default handler name.
handler = lambda_handler
