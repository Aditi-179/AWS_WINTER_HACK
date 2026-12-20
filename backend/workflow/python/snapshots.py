"""Keep large rosters and movement reports outside Step Functions state."""

import json
import os
from uuid import uuid4

import boto3


def pack(payload, **routing):
    bucket = os.getenv("SNAPSHOT_BUCKET")
    if not bucket:
        return payload
    # Leave room for Lambda serialization and the workflow envelope.
    data = json.dumps(payload, separators=(",", ":")).encode()
    if len(data) <= 192 * 1024:
        return payload
    key = f"seating/{uuid4().hex}.json"
    boto3.client("s3").put_object(Bucket=bucket, Key=key, Body=data, ContentType="application/json")
    return {"snapshot": key, **routing}


def unpack(payload):
    if "snapshot" not in payload:
        return payload
    response = boto3.client("s3").get_object(
        Bucket=os.environ["SNAPSHOT_BUCKET"], Key=payload["snapshot"]
    )
    return json.loads(response["Body"].read())
