"""HTTP boundary for the synchronous seating workflow."""

import base64
import json
import os

import boto3

try:
    from .snapshots import pack, unpack
except ImportError:
    from snapshots import pack, unpack


def response(status, payload):
    return {
        "statusCode": status,
        "headers": {"Content-Type": "application/json"},
        "body": json.dumps(payload, ensure_ascii=False, separators=(",", ":")),
    }


def lambda_handler(event, context=None):
    try:
        body = event.get("body") or ""
        if event.get("isBase64Encoded"):
            body = base64.b64decode(body)
        request = json.loads(body)
    except (TypeError, ValueError):
        return response(400, {"detail": "Expected a JSON seating request."})
    # Only server-generated keys may cross the workflow boundary.
    if not isinstance(request, dict) or "snapshot" in request:
        return response(400, {"detail": "Invalid seating request."})
    route = {} if request.get("structured_delta") is None else {"structured_delta": {}}
    result = boto3.client("stepfunctions").start_sync_execution(
        stateMachineArn=os.environ["WORKFLOW_ARN"],
        input=json.dumps(pack(request, **route), separators=(",", ":")),
    )
    if result["status"] != "SUCCEEDED":
        try:
            error = json.loads(result.get("cause") or "{}")
        except ValueError:
            error = {}
        if isinstance(error, dict) and error.get("errorType") in ("ValueError", "ValidationError"):
            return response(422, {"detail": error.get("errorMessage", "Check the seating request.")})
        return response(503, {"detail": "The seating workflow could not finish. Retry the request."})
    return response(200, unpack(json.loads(result["output"])))
