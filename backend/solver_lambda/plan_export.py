"""Stateless exports for a displayed seating plan."""

from __future__ import annotations

import csv
import io
from collections import defaultdict
from typing import Literal
from xml.sax.saxutils import escape

from pydantic import BaseModel, Field, model_validator

try:
    from .models import Guest, Table
except ImportError:  # Lambda image layout
    from models import Guest, Table


class PlanExportRequest(BaseModel):
    event_name: str = Field(min_length=1, max_length=120)
    version: int = Field(ge=1)
    status: Literal["approved", "proposed"] = "approved"
    format: Literal["csv", "svg"]
    # Removing the last guest leaves no tables to set up. valid_plan still
    # requires a table in the export for every guest on a nonempty roster.
    tables: list[Table]
    guests: list[Guest]

    @model_validator(mode="after")
    def valid_plan(self) -> "PlanExportRequest":
        table_ids = [table.table_id for table in self.tables]
        if len(set(table_ids)) != len(table_ids):
            raise ValueError("The plan contains duplicate table IDs.")
        if len({guest.guest_id for guest in self.guests}) != len(self.guests):
            raise ValueError("The plan contains duplicate guest IDs.")
        known = set(table_ids)
        if any(guest.current_table_id not in known for guest in self.guests):
            raise ValueError("Every guest must have a valid table before export.")
        return self


def export_csv(plan: PlanExportRequest) -> str:
    """Return an Excel-friendly UTF-8 CSV, including empty tables."""
    guests_by_table: dict[str, list[Guest]] = defaultdict(list)
    for guest in plan.guests:
        guests_by_table[guest.current_table_id or ""].append(guest)

    output = io.StringIO(newline="")
    writer = csv.writer(output)
    writer.writerow([
        "Table No", "Table Label", "Guest Name", "Guest ID", "Family ID",
        "Seat Units", "Wheelchair", "Elderly", "Guests at Table", "Used Seat Units",
    ])

    def safe(value: str) -> str:
        # Prevent spreadsheet apps from treating a guest-entered value as a formula.
        return "'" + value if value.lstrip().startswith(("=", "+", "-", "@")) else value

    for table in plan.tables:
        seated = sorted(guests_by_table[table.table_id], key=lambda guest: (guest.name.casefold(), guest.guest_id))
        used = sum(guest.seat_units for guest in seated)
        if not seated:
            writer.writerow([safe(table.table_id), safe(table.label), "", "", "", "", "", "", 0, 0])
        for guest in seated:
            writer.writerow([
                safe(table.table_id), safe(table.label), safe(guest.name), safe(guest.guest_id),
                safe(guest.family_id), guest.seat_units, "Yes" if guest.needs_wheelchair else "No",
                "Yes" if guest.is_elderly else "No", len(seated), used,
            ])
    return "\ufeff" + output.getvalue()


def export_svg(plan: PlanExportRequest) -> str:
    """Render a portable overhead image with table IDs and guest counts."""
    counts: dict[str, int] = defaultdict(int)
    for guest in plan.guests:
        counts[guest.current_table_id or ""] += 1

    title = escape(plan.event_name)
    state = "Proposed" if plan.status == "proposed" else "Approved"
    parts = [
        '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900" viewBox="0 0 1200 900">',
        '<rect width="1200" height="900" fill="#f8f3e9"/>',
        f'<text x="70" y="57" font-family="Arial,sans-serif" font-size="29" font-weight="700" fill="#30281f">{title}</text>',
        f'<text x="70" y="84" font-family="Arial,sans-serif" font-size="16" fill="#685b48">{state} plan · Version {plan.version} · {len(plan.guests)} guests · {len(plan.tables)} tables</text>',
        '<rect x="70" y="112" width="1060" height="742" rx="14" fill="#e7d6b9" stroke="#8b7350" stroke-width="5"/>',
        '<g transform="translate(100 133) scale(1.0)">',
        '<rect x="0" y="0" width="1000" height="700" fill="#b77d49"/>',
        '<rect x="390" y="5" width="220" height="66" rx="12" fill="#6e442b"/>',
        '<text x="500" y="46" text-anchor="middle" font-family="Arial,sans-serif" font-size="18" font-weight="700" fill="#fff6e7">STAGE</text>',
        '<rect x="390" y="265" width="220" height="170" rx="10" fill="#ebd9b5" stroke="#d6ba83" stroke-width="5"/>',
        '<text x="500" y="357" text-anchor="middle" font-family="Arial,sans-serif" font-size="22" fill="#9c825c">DANCE FLOOR</text>',
    ]
    for table in plan.tables:
        x = max(25, min(975, table.x))
        y = max(95, min(670, table.y))
        border = "#0b9db3" if table.wheelchair_accessible else "#e5bb54"
        label = escape(table.table_id)
        parts.extend([
            f'<circle cx="{x}" cy="{y}" r="24" fill="#362e31" stroke="{border}" stroke-width="4"/>',
            f'<text x="{x}" y="{y - 1}" text-anchor="middle" dominant-baseline="central" font-family="Arial,sans-serif" font-size="13" font-weight="700" fill="#ffffff">{label}</text>',
            f'<text x="{x}" y="{y + 40}" text-anchor="middle" font-family="Arial,sans-serif" font-size="12" font-weight="700" fill="#261d1e">{counts[table.table_id]} guests</text>',
        ])
    parts.extend([
        '</g>',
        '<text x="70" y="884" font-family="Arial,sans-serif" font-size="14" fill="#594a3a">Cyan ring: wheelchair accessible · Gold ring: standard table · Full guest names are in the CSV export</text>',
        '</svg>',
    ])
    return "".join(parts)


def render_export(plan: PlanExportRequest) -> tuple[str, str]:
    if plan.format == "csv":
        return export_csv(plan), "text/csv; charset=utf-8"
    return export_svg(plan), "image/svg+xml; charset=utf-8"
