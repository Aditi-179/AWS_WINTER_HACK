"""Canonical data contracts for Baithak V1 (see docs/SRS.md §2)."""
from __future__ import annotations

from typing import Any, Literal, Optional

from pydantic import AliasChoices, BaseModel, ConfigDict, Field, model_serializer, model_validator

WHEELCHAIR_SEAT_UNITS = 2
STANDARD_SEAT_UNITS = 1


class Table(BaseModel):
    model_config = ConfigDict(extra="ignore")

    table_id: str
    label: str
    x: int
    y: int
    max_slot_units: int = 10
    warmth_score: float = 0.0
    draught_risk: float = 0.0
    wheelchair_accessible: bool = False
    max_wheelchairs: int = 0
    zone: str = "neutral"


Relationship = Literal["spouse", "parent_child", "sibling", "cousin", "guardian", "caregiver"]
REQUIRED = {"guardian", "caregiver"}


class FamilyTags(BaseModel):
    side: Literal["bride", "groom"]
    branch: Optional[Literal["maternal", "paternal"]] = None


class Guest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    guest_id: str
    name: str
    family_id: str
    is_elderly: bool = False
    needs_wheelchair: bool = False
    prefers_warmth: bool = False
    seat_units: int = STANDARD_SEAT_UNITS
    is_flexible: bool = False
    is_pinned: bool = False
    avoid_guest_ids: list[str] = Field(default_factory=list)
    current_table_id: Optional[str] = None

    relationships: dict[Relationship, list[str]] = Field(default_factory=dict)
    family_tags: Optional[FamilyTags] = None

    @model_serializer(mode="wrap")
    def _compact(self, handler):
        # Preserve the legacy wire format and Step Functions payload budget.
        data = handler(self)
        for key in ("relationships", "family_tags"):
            if not data.get(key):
                data.pop(key, None)
        return data

    @model_validator(mode="after")
    def _normalise_seat_units(self) -> "Guest":
        # Hard rule FR-1.4: wheelchair guests always consume 2 slot-units.
        self.seat_units = (
            WHEELCHAIR_SEAT_UNITS
            if self.needs_wheelchair
            else STANDARD_SEAT_UNITS
        )
        return self


class OverrideOptions(BaseModel):
    model_config = ConfigDict(extra="ignore")

    convert_tables_for_wheelchair: list[str] = Field(default_factory=list)
    double_wheelchair_tables: list[str] = Field(default_factory=list)


class SolveRequest(BaseModel):
    model_config = ConfigDict(extra="ignore", populate_by_name=True)

    event_id: str = "sharma-winter-2026"
    mode: Literal["initial", "repair"] = "initial"
    raw_message: Optional[str] = None
    structured_delta: Optional[dict[str, Any]] = None
    current_tables: list[Table] = Field(
        validation_alias=AliasChoices("current_tables", "tables")
    )
    current_guests: list[Guest] = Field(
        validation_alias=AliasChoices("current_guests", "guests")
    )
    override_options: OverrideOptions = Field(default_factory=OverrideOptions)


class MovedGuest(BaseModel):
    guest_id: str
    name: str
    from_table_id: Optional[str] = None
    to_table_id: str
    reason: str


class Metrics(BaseModel):
    total_guests: int
    happiness_score: int
    stability_percent: float
    moved_existing_count: int
    uncle_conflicts: int
    wheelchair_violations: int
    elderly_in_draught: int


class TradeoffOption(BaseModel):
    option_id: str
    title: str
    impact: str
    override_payload: dict[str, list[str]]


class InfeasibleDetails(BaseModel):
    bottleneck: str
    required: int
    available: int
    options: list[TradeoffOption]


class SolveResponse(BaseModel):
    status: Literal["FEASIBLE", "INFEASIBLE"]
    verified: bool
    solve_time_ms: int
    metrics: Optional[Metrics] = None
    updated_guests: list[Guest] = Field(default_factory=list)
    moved_guests: list[MovedGuest] = Field(default_factory=list)
    explanation: str = ""
    infeasible_details: Optional[InfeasibleDetails] = None
