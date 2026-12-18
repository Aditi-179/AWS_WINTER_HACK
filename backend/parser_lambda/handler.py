"""AWS Lambda: parser_lambda — Hinglish RSVP -> structured_delta JSON.

Uses Amazon Bedrock (`anthropic.claude-3-5-haiku-20241022-v1:0` by default, or
`BEDROCK_MODEL_ID` env var such as `amazon.nova-lite-v1:0`) via `boto3`
`bedrock-runtime`, with a deterministic Hinglish regex/keyword fallback when
Bedrock is unavailable, throttled, or returns invalid JSON.
"""

from __future__ import annotations

import json
import os
import re
from typing import Any

import boto3

DEFAULT_MODEL_ID = "anthropic.claude-3-5-haiku-20241022-v1:0"

NUMBER_WORDS: dict[str, int] = {
    "ek": 1,
    "do": 2,
    "teen": 3,
    "tin": 3,
    "char": 4,
    "chaar": 4,
    "panch": 5,
    "paanch": 5,
    "chhe": 6,
    "chhah": 6,
    "saat": 7,
    "aath": 8,
    "nau": 9,
    "das": 10,
}

STOPWORDS = {
    "the", "a", "an", "more", "new", "my", "our", "this", "that", "these",
    "those", "some", "all", "guests", "guest", "people", "log", "family",
    "parivaar", "parivar", "total", "whole",
}

SYSTEM_PROMPT = """You are a strict JSON parser for an Indian winter wedding seating app (Baithak).
Convert the planner's English/Hinglish message into ONLY valid JSON matching this schema:
{
  "add_families": [
    {
      "family_name": "string",
      "num_guests": int,
      "wheelchair_count": int,
      "elderly_count": int,
      "prefers_warmth": bool,
      "is_flexible": bool
    }
  ],
  "avoid_pairs": [["guest_id_1", "guest_id_2"]]
}
Rules:
- Return ONLY raw JSON (no markdown, no explanation).
- If the message asks to keep two people/uncles apart ("alag rakhna", "apart") and guest IDs are provided in context, populate `avoid_pairs`.
- If a family or walk-in guests are arriving, populate `add_families`.
- `dadi`, `dada`, `nani`, `nana`, `buzurg`, `elderly` imply elderly_count >= 1 and prefers_warmth = true.
- `wheelchair` implies wheelchair_count >= 1.
"""


def _explicit_number(text: str, unit_pattern: str) -> int | None:
    match = re.search(rf"(\d+)\s*(?:{unit_pattern})\b", text, re.IGNORECASE)
    if match:
        return int(match.group(1))
    match = re.search(
        rf"\b({'|'.join(NUMBER_WORDS)})\s+(?:{unit_pattern})\b",
        text,
        re.IGNORECASE,
    )
    if match:
        return NUMBER_WORDS[match.group(1).lower()]
    return None


def _resolve_conflict_pairs(
    raw_message: str, current_guests: list[dict[str, Any]]
) -> list[list[str]]:
    lower = raw_message.lower()
    if not re.search(
        r"\b(alag|apart|separate|conflict|avoid|mat bithana)\b", lower
    ):
        return []
    pair_match = re.search(
        r"([A-Za-z]+)(?:\s+uncle|\s+ji)?\s+(?:aur|and|&|vs)\s+([A-Za-z]+)",
        raw_message,
        re.IGNORECASE,
    )
    if not pair_match or not current_guests:
        return []

    q1, q2 = pair_match.group(1).lower(), pair_match.group(2).lower()

    def _pick(query: str, exclude_id: str | None = None) -> str | None:
        matches = [
            g
            for g in current_guests
            if g.get("guest_id") != exclude_id
            and query in str(g.get("name", "")).lower()
        ]
        if not matches:
            return None
        for g in matches:
            if "uncle" in str(g.get("name", "")).lower():
                return str(g["guest_id"])
        return str(matches[0]["guest_id"])

    g1 = _pick(q1)
    g2 = _pick(q2, exclude_id=g1)
    if g1 and g2:
        return [[g1, g2]]
    return []


def parse_hinglish_regex(
    raw_message: str, current_guests: list[dict[str, Any]] | None = None
) -> dict[str, Any]:
    """Deterministic Hinglish/English regex fallback."""
    text = (raw_message or "").strip()
    lower = text.lower()
    if not text:
        raise ValueError("raw_message is empty")

    avoid_pairs = _resolve_conflict_pairs(text, current_guests or [])
    if avoid_pairs:
        return {"add_families": [], "avoid_pairs": avoid_pairs}

    family_match = re.search(
        r"\b([A-Za-z]{2,})\s+(?:family|parivaar|parivar|fam)\b",
        text,
        re.IGNORECASE,
    )
    if family_match and family_match.group(1).lower() not in STOPWORDS:
        family_name = family_match.group(1).title()
    else:
        family_match = re.search(
            r"\b(?:family|parivaar|parivar)\s+([A-Za-z]{2,})\b",
            text,
            re.IGNORECASE,
        )
        if family_match and family_match.group(1).lower() not in STOPWORDS:
            family_name = family_match.group(1).title()
        else:
            family_name = "Walk-in"

    count = _explicit_number(
        text, r"log|logon|logo|guests?|people|members?|persons?|aadmi|jan"
    )
    if count is None:
        count = _explicit_number(text, r"more\s+guests?|guests?|people")
    if count is None:
        match = re.search(r"\b(\d+)\b", text)
        if match:
            count = int(match.group(1))
    if count is None and re.search(r"wheelchair|wheel\s*chair", lower):
        count = 1
    if not count or count <= 0:
        raise ValueError(
            "Could not parse guest count from raw_message."
        )

    wheelchair_count = _explicit_number(
        text,
        r"(?:guests?\s+|people\s+|log\s+)?(?:on\s+|pe\s+)?(?:wheelchairs?|wheel\s*chairs?)",
    )
    if wheelchair_count is None and re.search(r"wheelchair|wheel\s*chair", lower):
        if re.search(
            r"\b(all|sab|saare|everyone)\b[^.]{0,30}wheelchair", lower
        ) or re.search(
            r"(?:guests?|people|log)[^.]{0,20}\bon\s+wheelchairs?", lower
        ):
            wheelchair_count = count
        else:
            wheelchair_count = 1
    wheelchair_count = min(wheelchair_count or 0, count)

    elderly_count = _explicit_number(
        text, r"elderly|elders?|seniors?|buzurg|dadi|dada|nani|nana"
    )
    if elderly_count is None and re.search(
        r"\b(dadi|dada|nani|nana|elderly|senior|buzurg|dadaji|dadima)\b", lower
    ):
        elderly_count = 1
    elderly_count = min(elderly_count or 0, count)

    prefers_warmth = elderly_count > 0 or bool(
        re.search(r"\b(warm|garmi|garam|heater|sardi|thand)\b", lower)
    )
    is_flexible = bool(
        re.search(r"\b(friend|friends|colleague|colleagues|dost|office)\b", lower)
    )

    return {
        "add_families": [
            {
                "family_name": family_name,
                "num_guests": count,
                "wheelchair_count": wheelchair_count,
                "elderly_count": elderly_count,
                "prefers_warmth": prefers_warmth,
                "is_flexible": is_flexible,
            }
        ],
        "avoid_pairs": [],
    }


def _extract_json_object(text: str) -> dict[str, Any]:
    cleaned = text.strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", cleaned, flags=re.DOTALL)
    start = cleaned.find("{")
    end = cleaned.rfind("}")
    if start == -1 or end == -1 or end < start:
        raise ValueError("No JSON object found in Bedrock output")
    parsed = json.loads(cleaned[start : end + 1])
    if not isinstance(parsed, dict):
        raise ValueError("Bedrock output must be a JSON object")
    return parsed


def parse_with_bedrock(
    raw_message: str,
    current_guests: list[dict[str, Any]] | None = None,
    bedrock_client: Any = None,
) -> dict[str, Any]:
    """Invoke Amazon Bedrock (Haiku or Nova Lite) and validate JSON output."""
    model_id = os.environ.get("BEDROCK_MODEL_ID", DEFAULT_MODEL_ID)
    region = os.environ.get("AWS_REGION", "us-east-1")
    client = bedrock_client or boto3.client("bedrock-runtime", region_name=region)

    guest_hints = [
        {"guest_id": g.get("guest_id"), "name": g.get("name")}
        for g in (current_guests or [])
        if "uncle" in str(g.get("name", "")).lower()
    ][:12]

    user_prompt = (
        f"Planner message: {raw_message}\n"
        f"Known uncle guests (for avoid_pairs if needed): {json.dumps(guest_hints)}"
    )

    if "nova" in model_id.lower():
        request_body = {
            "messages": [{"role": "user", "content": [{"text": user_prompt}]}],
            "system": [{"text": SYSTEM_PROMPT}],
            "inferenceConfig": {"maxTokens": 400, "temperature": 0.0},
        }
    else:
        request_body = {
            "anthropic_version": "bedrock-2023-05-31",
            "max_tokens": 400,
            "temperature": 0.0,
            "system": SYSTEM_PROMPT,
            "messages": [{"role": "user", "content": user_prompt}],
        }

    resp = client.invoke_model(
        modelId=model_id,
        contentType="application/json",
        accept="application/json",
        body=json.dumps(request_body),
    )
    raw_body = resp["body"].read()
    if isinstance(raw_body, (bytes, bytearray)):
        raw_body = raw_body.decode("utf-8")
    payload = json.loads(raw_body)

    if "nova" in model_id.lower():
        model_text = payload["output"]["message"]["content"][0]["text"]
    else:
        model_text = payload["content"][0]["text"]

    delta = _extract_json_object(model_text)
    if "add_families" not in delta and "avoid_pairs" not in delta:
        raise ValueError("Bedrock JSON missing add_families/avoid_pairs")
    return delta


def lambda_handler(event: dict[str, Any], context: Any = None) -> dict[str, Any]:
    """Step Functions task entrypoint: returns the full request with `structured_delta`."""
    if event.get("structured_delta") is not None:
        return event

    raw_message = (event.get("raw_message") or "").strip()
    current_guests = event.get("current_guests") or []
    if not raw_message:
        return {**event, "structured_delta": {}}

    parser_source = "bedrock"
    try:
        delta = parse_with_bedrock(raw_message, current_guests=current_guests)
    except Exception:
        parser_source = "regex_fallback"
        delta = parse_hinglish_regex(raw_message, current_guests=current_guests)

    return {
        **event,
        "structured_delta": delta,
        "parser_source": parser_source,
    }


handler = lambda_handler
