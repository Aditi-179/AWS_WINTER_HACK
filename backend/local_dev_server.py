"""Local FastAPI dev server: real OR-Tools solver + Hinglish parser.

Run from `backend/`:
    .venv/Scripts/python.exe -m uvicorn local_dev_server:app --reload --port 8000

Endpoints
    GET  /init              -> initial 44 tables + 400 solved guests
    POST /seating/solve     -> SRS §2.4 request (raw_message allowed)
"""

from __future__ import annotations

import re
import sys
from functools import lru_cache
from pathlib import Path
from typing import Any

# Allow `uvicorn local_dev_server:app` from backend/, and also from the repo root.
sys.path.insert(0, str(Path(__file__).resolve().parent))

from fastapi import FastAPI, HTTPException  # noqa: E402
from fastapi.middleware.cors import CORSMiddleware  # noqa: E402
from fastapi.responses import JSONResponse  # noqa: E402

from solver_lambda.data_generator import (  # noqa: E402
    DOORS,
    EVENT_ID,
    HEATERS,
    STAGE,
    WINDOWS,
    generate_custom_guests,
    generate_custom_tables,
    generate_guests,
    generate_tables,
)
from solver_lambda.models import SolveRequest, SolveResponse  # noqa: E402
from solver_lambda.solver import solve  # noqa: E402

app = FastAPI(title="Baithak Local Dev API", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

@app.exception_handler(TimeoutError)
async def search_timeout(request, exc: TimeoutError):
    return JSONResponse(status_code=503, content={"detail": str(exc)})


NUMBER_WORDS = {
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


def _explicit_number(text: str, unit_pattern: str) -> int | None:
    match = re.search(rf"(\d+)\s*(?:{unit_pattern})\b", text, re.IGNORECASE)
    if match:
        return int(match.group(1))
    match = re.search(
        rf"\b({'|'.join(NUMBER_WORDS)})\s+(?:{unit_pattern})\b", text, re.IGNORECASE
    )
    if match:
        return NUMBER_WORDS[match.group(1).lower()]
    return None


def parse_hinglish(raw_message: str) -> dict[str, Any]:
    """Regex/rule parser for the V1 demo phrases (no Bedrock call locally)."""
    text = (raw_message or "").strip()
    lower = text.lower()
    if not text:
        raise ValueError("raw_message is empty")

    family_match = re.search(
        r"\b([A-Za-z]{2,})\s+(?:family|parivaar|parivar|fam)\b", text, re.IGNORECASE
    )
    if family_match and family_match.group(1).lower() not in STOPWORDS:
        family_name = family_match.group(1).title()
    else:
        family_match = re.search(
            r"\b(?:family|parivaar|parivar)\s+([A-Za-z]{2,})\b", text, re.IGNORECASE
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
            "Could not find a guest count. Try: 'Verma family aa rahi hai, 5 log.'"
        )

    wheelchair_count = _explicit_number(
        text,
        r"(?:guests?\s+|people\s+|log\s+)?(?:on\s+|pe\s+)?(?:wheelchairs?|wheel\s*chairs?)",
    )
    if wheelchair_count is None and re.search(r"wheelchair|wheel\s*chair", lower):
        if re.search(r"\b(all|sab|saare|everyone)\b[^.]{0,30}wheelchair", lower) or re.search(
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
        ]
    }


def _venue_metadata() -> dict[str, Any]:
    return {
        "stage": {"x": STAGE[0], "y": STAGE[1], "width": 220, "height": 70},
        "heaters": [
            {"id": "H1", "x": HEATERS[0][0], "y": HEATERS[0][1]},
            {"id": "H2", "x": HEATERS[1][0], "y": HEATERS[1][1]},
        ],
        "doors": [
            {"id": "D1", "x": DOORS[0][0], "y": DOORS[0][1]},
            {"id": "D2", "x": DOORS[1][0], "y": DOORS[1][1]},
        ],
        "windows": [
            {"id": "W1", "x": WINDOWS[0][0], "y": WINDOWS[0][1]},
            {"id": "W2", "x": WINDOWS[1][0], "y": WINDOWS[1][1]},
        ],
        "wheelchair_aisles": [
            {"id": "A1", "x": 40, "y": 205, "width": 920, "height": 75},
            {"id": "A2", "x": 40, "y": 520, "width": 920, "height": 75},
        ],
        "size": {"width": 1000, "height": 700, "units_per_meter": 100 / 3},
    }


@lru_cache(maxsize=1)
def _initial_state() -> dict[str, Any]:
    tables = generate_tables()
    guests = generate_guests()
    result = solve(
        SolveRequest(
            event_id=EVENT_ID,
            mode="initial",
            current_tables=tables,
            current_guests=guests,
        )
    )
    if result.status != "FEASIBLE":
        raise RuntimeError(f"Initial demo seating failed: {result.explanation}")
    return {
        "event_id": EVENT_ID,
        "version": 1,
        "tables": [t.model_dump() for t in tables],
        "guests": [g.model_dump() for g in result.updated_guests],
        "venue": _venue_metadata(),
    }


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "event_id": EVENT_ID}


@app.get("/init")
def init_event(num_tables: int = 44, num_guests: int = 400, layout_only: bool = False) -> dict[str, Any]:
    """Solved banquet layout (default 44 tables + 400 guests, or custom counts)."""
    if layout_only and 4 <= num_tables <= 80:
        return {"tables": [t.model_dump() for t in generate_custom_tables(num_tables)],
                "venue": _venue_metadata()}
    if num_tables == 44 and num_guests == 400:
        return _initial_state()

    if not (4 <= num_tables <= 80):
        raise HTTPException(
            status_code=422,
            detail="Number of tables must be between 4 and 80.",
        )
    if not (1 <= num_guests <= num_tables * 10):
        raise HTTPException(
            status_code=422,
            detail=f"Number of guests must be between 1 and {num_tables * 10} (10 slot-units per table).",
        )

    tables = generate_custom_tables(num_tables)
    guests = generate_custom_guests(num_guests, num_tables)
    result = solve(
        SolveRequest(
            event_id=f"custom-{num_tables}t-{num_guests}g",
            mode="initial",
            current_tables=tables,
            current_guests=guests,
        )
    )
    if result.status != "FEASIBLE":
        raise HTTPException(
            status_code=422,
            detail=f"Could not fit {num_guests} guests into {num_tables} tables: {result.explanation}",
        )
    return {
        "event_id": f"custom-{num_tables}t-{num_guests}g",
        "version": 1,
        "tables": [t.model_dump() for t in tables],
        "guests": [g.model_dump() for g in result.updated_guests],
        "venue": _venue_metadata(),
    }


@app.post("/seating/solve", response_model=SolveResponse)
def solve_seating(request: SolveRequest) -> SolveResponse:
    """Raw Hinglish is parsed locally when structured_delta is absent."""
    if request.structured_delta is None and (request.raw_message or "").strip():
        try:
            delta = parse_hinglish(request.raw_message or "")
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        request = request.model_copy(update={"structured_delta": delta})
    try:
        return solve(request)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


if __name__ == "__main__":  # pragma: no cover
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=8000)
