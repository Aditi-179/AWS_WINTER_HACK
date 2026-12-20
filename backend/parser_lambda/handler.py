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

try:
    from snapshots import pack, unpack
except ImportError:
    from workflow.python.snapshots import pack, unpack

DEFAULT_MODEL_ID = "amazon.nova-lite-v1:0"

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


def _guest_id(query: str, guests: list[dict[str, Any]]) -> str:
    """Require a unique ID, full name or whole name token."""
    key = query.strip(" ,.!?").casefold()
    ids = [g for g in guests if g["guest_id"].casefold() == key]
    names = [g for g in guests if g["name"].casefold() == key]
    tokens = set(key.split()) - {"ji"}
    matches = ids or names or [
        g for g in guests if tokens and tokens <= set(g["name"].casefold().split())
    ]
    if len(matches) == 1:
        return matches[0]["guest_id"]
    if matches:
        choices = ", ".join(f"{g['name']} ({g['guest_id']})" for g in matches[:6])
        raise ValueError(f"Which {query}? Use a guest ID from {choices}.")
    raise ValueError(f"Could not identify {query}. Use a guest ID from the list.")


def _roster_command(text: str, guests: list[dict[str, Any]]) -> dict[str, Any] | None:
    """Route edits and questions before looking for an arrival count."""
    text = text.strip().rstrip(".!").strip()
    lower = text.lower()
    if "?" in text or re.match(r"^(how|who|what|where|are|can|is|kitne|kitni)\b", lower):
        raise ValueError("For seat counts, open Plan details. To change an RSVP, specify the guest ID and change.")
    if re.search(r"\b(cancel(?:led|ed)?|remove|not coming|can't come|nahi aa|declined)\b", lower):
        match = re.fullmatch(r"(?:cancel|remove)\s+(.+)|(.+?)\s+(?:cancelled|canceled|declined|is not coming|not coming|can't come|nahi aa rah[aei])", text, re.I)
        if not match:
            raise ValueError("Which guests cancelled? For example, remove G001, G002.")
        target = match[1] or match[2]
        if re.search(r"\b(?:guests?|people|log|family)\b", target, re.I):
            raise ValueError("Which guests cancelled? Give their names or IDs, for example remove G001, G002.")
        ids = [_guest_id(q, guests) for q in re.split(r",|\s+(?:and|aur)\s+", target, flags=re.I)]
        return {"remove_guest_ids": ids}

    pin = re.fullmatch(r"(?:pin|move|seat)\s+(.+?)\s+(?:at|to|on)\s+(?:table\s*)?(T?\d+)", text, re.I)
    if pin:
        tid = "T" + pin[2].upper().removeprefix("T")
        return {"pin_guests": [{"guest_id": _guest_id(pin[1], guests), "table_id": tid}]}
    if lower.startswith("unpin "):
        return {"unpin_guest_ids": [_guest_id(text[6:], guests)]}
    if re.search(r"\b(alag|apart|separate|conflict|avoid|mat bithana)\b", lower):
        pair = re.fullmatch(r"(?:(?:keep|separate)\s+)?(.+?)\s+(?:aur|and|&|vs)\s+(.+?)(?:\s+(?:ko\s+)?(?:apart|alag(?: rakhna)?|separate|mat bithana))?", text, re.I)
        if not pair:
            raise ValueError("Use both guest IDs, for example keep G001 and G002 apart.")
        return {"add_families": [], "avoid_pairs": [[_guest_id(q, guests) for q in pair.groups()]]}

    requirement = re.fullmatch(
        r"(.+?)\s+(now needs|needs|requires|no longer needs|does not need|prefers)\s+(?:a\s+)?(wheel\s*chair|warmth|warm seating)",
        text, re.I,
    )
    if requirement and not re.search(r"\b(guests?|people|log)\b", requirement[1], re.I):
        field = "needs_wheelchair" if requirement[3].lower().startswith("wheel") else "prefers_warmth"
        enabled = requirement[2].lower() not in ("no longer needs", "does not need")
        return {"update_guests": [{"guest_id": _guest_id(requirement[1], guests), field: enabled}]}

    if re.search(r"\b(table|pin|move|unpin|no guests|not attending|won't attend|nahi|cancel\w*)\b", lower):
        raise ValueError("Specify a guest and action, for example move G012 to T3.")
    return None


def parse_hinglish_regex(
    raw_message: str, current_guests: list[dict[str, Any]] | None = None
) -> dict[str, Any]:
    """Deterministic Hinglish/English regex fallback."""
    text = (raw_message or "").strip()
    lower = text.lower()
    if not text:
        raise ValueError("raw_message is empty")

    guests = current_guests or []
    # A single family may arrive with an instruction to avoid an existing guest.
    away = re.search(
        r"(?:,\s*(?:aur\s+|and\s+)?|\s+aur\s+)(?:keep (?:them )?away from (.+?)|"
        r"([^,]+?)\s+se\s+(?:door|dur|alag)(?:\s+bithana)?(?:\s+hai)?)[.!]*$",
        text, re.I,
    )
    avoid = []
    if away:
        avoid = [_guest_id(away[1] or away[2], guests)]
        text = text[:away.start()].strip()
        lower = text.lower()
    if re.search(r"\b(?:door|dur|away from)\b", lower):
        raise ValueError("Who should sit apart? Use guest IDs to specify both people.")
    command = _roster_command(text, guests)
    if command is not None:
        if avoid:
            raise ValueError("Send one seating instruction at a time.")
        return command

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
    if count is None and re.search(r"\b(arrived|arriving|coming|aa rah[iae]|add|walk-ins?|family)\b", lower):
        match = re.search(r"\b(\d+)\b", text)
        if match:
            count = int(match.group(1))
        elif re.search(r"\b(?:one|a)\s+(?:guest|person)\b", lower):
            count = 1
    if not count or count <= 0:
        raise ValueError(
            "Could not parse guest count from raw_message."
        )

    wheelchair_count = _explicit_number(
        text,
        r"(?:guests?\s+|people\s+|log\s+)?(?:on\s+|pe\s+)?(?:wheelchairs?|wheel\s*chairs?)",
    )
    if re.search(r"\b(?:no|without|zero)\s+wheel\s*chairs?\b", lower):
        wheelchair_count = 0
    if wheelchair_count is None and re.search(r"wheelchair|wheel\s*chair", lower):
        if re.search(
            r"\b(all|sab|saare|everyone)\b[^.]{0,30}wheelchair", lower
        ) or re.search(
            r"(?:guests?|people|log)[^.]{0,20}\bon\s+wheelchairs?", lower
        ):
            wheelchair_count = count
        else:
            wheelchair_count = 1
    wheelchair_count = wheelchair_count or 0

    elderly_count = _explicit_number(
        text, r"elderly|elders?|seniors?|buzurg|dadi|dada|nani|nana"
    )
    if elderly_count is None and re.search(
        r"\b(dadi|dada|nani|nana|elderly|senior|buzurg|dadaji|dadima)\b", lower
    ):
        elderly_count = 1
    if re.search(r"\b(?:no|without|zero)\s+(?:elders?|elderly|seniors?)\b", lower):
        elderly_count = 0
    elderly_count = elderly_count or 0
    if max(elderly_count, wheelchair_count) > count:
        raise ValueError("The reported requirements exceed the number of guests.")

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
                **({"avoid_guest_ids": avoid} if avoid else {}),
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
    event = unpack(event)
    if event.get("structured_delta") is not None:
        return pack(event)

    raw_message = (event.get("raw_message") or "").strip()
    current_guests = event.get("current_guests") or []
    if not raw_message:
        return pack({**event, "structured_delta": {}})

    # Resolve identities and intent locally. The model may enrich an arrival,
    # but cannot invent edits or change the validated headcount or requirements.
    delta = parse_hinglish_regex(raw_message, current_guests)
    parser_source = "regex_fallback"
    if delta.get("add_families") and not delta["add_families"][0].get("avoid_guest_ids"):
        try:
            proposed = parse_with_bedrock(raw_message, current_guests=current_guests)
            families = proposed.get("add_families")
            family = delta["add_families"][0]
            if isinstance(families, list) and len(families) == 1 and isinstance(families[0], dict):
                name = families[0].get("family_name")
                # Accept a missing surname only if it is present in the planner's own words.
                if (family["family_name"] == "Walk-in" and isinstance(name, str)
                        and name.strip() and name.casefold() in raw_message.casefold()):
                    family["family_name"] = name.strip()
                if families == [family] and not proposed.get("avoid_pairs"):
                    parser_source = "bedrock"
        except Exception:
            parser_source = "regex_fallback"

    return pack({
        **event,
        "structured_delta": delta,
        "parser_source": parser_source,
    })


handler = lambda_handler
