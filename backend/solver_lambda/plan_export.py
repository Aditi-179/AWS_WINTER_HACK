"""Stateless exports for a displayed seating plan."""

from __future__ import annotations

import csv
import io
import re
from collections import defaultdict
from math import ceil, sqrt
from textwrap import wrap
from typing import Literal
from xml.sax.saxutils import escape, quoteattr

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


def _guests_by_table(plan: PlanExportRequest) -> dict[str, list[Guest]]:
    guests_by_table: dict[str, list[Guest]] = defaultdict(list)
    for guest in plan.guests:
        guests_by_table[guest.current_table_id or ""].append(guest)
    for group in guests_by_table.values():
        group.sort(key=lambda guest: (guest.name.casefold(), guest.guest_id))
    return guests_by_table


def export_csv(plan: PlanExportRequest) -> str:
    """Return an Excel-friendly UTF-8 CSV, including empty tables."""
    guests_by_table = _guests_by_table(plan)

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
        seated = guests_by_table[table.table_id]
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


# Coordinates are in SVG units. The browser rasterizes the whole sheet at once.
_CARD = 340
_GAP = 16
_MARGIN = 32
_INK = "#302824"
_WINE = "#701d2b"
_MUTED = "#625950"


def _clean(value: str) -> str:
    # Names can include quoted CSV line breaks or XML control characters.
    return re.sub(r"[\x00-\x1f\ufffe\uffff]", " ", value)


def _text(x, y, value, size=16, *, color=_INK, bold=False, anchor="start", limit=None):
    value = _clean(value)
    # Keep unusually wide glyphs inside their column even with a fallback font.
    fit = ""
    if limit and sum(0.6 if c.isascii() and not c.isupper() else 1 for c in value) * size > limit:
        fit = f' textLength="{limit}" lengthAdjust="spacingAndGlyphs"'
    return (f'<text x="{x}" y="{y}" text-anchor="{anchor}" font-size="{size}" '
            f'font-weight="{700 if bold else 400}" fill="{color}"{fit}>{escape(value)}</text>')


def _box(x, y, width, height, fill, radius=0, border="none"):
    return (f'<rect x="{x}" y="{y}" width="{width}" height="{height}" '
            f'rx="{radius}" fill="{fill}" stroke="{border}"/>')


def _hall(tables: list[Table], width: int, top: int) -> tuple[str, int]:
    """Match table IDs to their physical rows. Keep gaps for unused positions."""
    rows = defaultdict(list)
    for table in tables:
        rows[table.y].append(table)
    # A dedicated gap in the schematic keeps table labels off the dance floor.
    floor_row = sum(y < 350 for y in rows)
    height = 118 + len(rows) * 48
    middle = width // 2
    floor_y = top + 46 + floor_row * 48
    parts = [
        _box(_MARGIN, top, width - 2 * _MARGIN, height, "#f3e7d1", 12, "#dcc5a0"),
        _box(middle - 105, top, 210, 32, _WINE, 6),
        _text(middle, top + 22, "STAGE / MANDAP", 14, color="white", bold=True, anchor="middle"),
        _box(middle - 85, floor_y, 170, 26, "#fff8ea", 3, "#dcc5a0"),
        _text(middle, floor_y + 18, "DANCE FLOOR", 13, color=_MUTED, bold=True, anchor="middle"),
        _text(round(width * 0.4), top + height - 14, "DOOR D1", 14, color=_WINE, bold=True, anchor="middle"),
        _text(round(width * 0.6), top + height - 14, "DOOR D2", 14, color=_WINE, bold=True, anchor="middle"),
    ]
    for row, (_, group) in enumerate(sorted(rows.items())):
        y = top + 47 + row * 48 + (32 if row >= floor_row else 0)
        group.sort(key=lambda t: t.x)
        # Preserve horizontal positions, enforcing a minimum gap for dense rows.
        span = width - 2 * (_MARGIN + 12)
        step = min(80, span // len(group))
        left = _MARGIN + 12
        for i, table in enumerate(group):
            x = round(_MARGIN + 12 + span * table.x / 1000 - step / 2)
            x = min(max(x, left), width - _MARGIN - 12 - (len(group) - i) * step)
            left = x + step
            if table.wheelchair_accessible:
                parts.append(_box(x + 3, y, step - 6, 34, "#d8efea", 8, "#267367"))
                parts.append(_box(x + 9, y + 27, step - 18, 3, "#267367", 1))
            else:
                parts.append(_box(x + 3, y, step - 6, 34, "#fffdf6", 8, "#bd9a6b"))
            parts.append(_text(x + step // 2, y + 23, table.table_id, 17, bold=True,
                               anchor="middle", color=_WINE, limit=step - 13))
    return "".join(parts), height


def _table_card(table: Table, guests: list[Guest]) -> tuple[str, int]:
    """Return an independently sized table list and the height it needs."""
    table_id = _clean(table.table_id)
    label = table.label.strip()
    if label.casefold() == "table " + table_id.removeprefix("T").casefold() or label == table_id:
        label = ""
    used = sum(g.seat_units for g in guests)
    count = "1 guest" if len(guests) == 1 else f"{len(guests)} guests"
    parts = [
        _box(0, 0, _CARD, 44, "#e1edf1", 9),
        _box(0, 34, _CARD, 10, "#e1edf1"),
        _text(15, 29, table_id, 21, color=_WINE, bold=True, limit=125),
        _text(_CARD - 15, 27, f"{count}  ·  {used}/{table.max_slot_units} units", 14,
              anchor="end", color="#2a4853", bold=True),
    ]
    y = 44
    if label:
        parts.append(_text(15, y + 21, label, 15, color=_MUTED, bold=True, limit=_CARD - 30))
        y += 28
    if not guests:
        parts.append(_text(15, y + 24, "No guests assigned", color=_MUTED))
        y += 32
    for guest in guests:
        # Common IDs sit on the right. Long IDs get a full line below the name.
        long_id = len(guest.guest_id) > 8
        name_width = _CARD - (30 if long_id else 121)
        names = wrap(_clean(guest.name), width=name_width // 10, break_on_hyphens=False) or [""]
        ids = wrap(_clean(guest.guest_id), width=32, break_on_hyphens=False) or [""]
        parts.append(_box(14, y, _CARD - 28, 1, "#ebe3d7"))
        for i, name in enumerate(names):
            parts.append(_text(15, y + 22 + i * 21, name, limit=name_width))
        offset = len(names) if long_id else 0
        for i, guest_id in enumerate(ids):
            parts.append(_text(_CARD - 15, y + 22 + (offset + i) * 21, guest_id, 14,
                               color=_MUTED, anchor="end", limit=310 if long_id else 80))
        y += 32 + 21 * (len(names) - 1 + (len(ids) if long_id else 0))
    height = y + 5
    return _box(0, 0, _CARD, height, "#ffffff", 9, "#dacdbb") + "".join(parts), height


def export_svg(plan: PlanExportRequest) -> str:
    """One printable floor key and guest directory for the displayed version."""
    columns = max(1, min(8, ceil(sqrt(len(plan.tables) * 0.8))))
    width = _MARGIN * 2 + columns * (_CARD + _GAP) - _GAP
    state = "Proposed" if plan.status == "proposed" else "Approved"
    parts = [
        _text(_MARGIN, 34, "BAITHAK   /   SEATING PLAN", 13, color=_WINE, bold=True),
        _text(width - _MARGIN, 34, f"{state}  ·  v{plan.version}", 15, anchor="end", color=_WINE, bold=True),
    ]
    y = 76
    for line in wrap(_clean(plan.event_name), width=(width - 2 * _MARGIN) // 20, break_on_hyphens=False):
        parts.append(_text(_MARGIN, y, line, 32, bold=True, limit=width - 2 * _MARGIN))
        y += 38
    guests = "1 guest" if len(plan.guests) == 1 else f"{len(plan.guests)} guests"
    tables = "1 table" if len(plan.tables) == 1 else f"{len(plan.tables)} tables"
    parts.append(_text(_MARGIN, y - 7, f"{guests} · {tables}", 17, color=_MUTED))
    if any(t.wheelchair_accessible for t in plan.tables):
        if columns == 1:
            y += 24
        parts.append(_text(width - _MARGIN, y - 7, "Underlined tables have wheelchair access",
                           15, color="#235b53", anchor="end"))
    y += 15
    if plan.tables:
        hall, height = _hall(plan.tables, width, y)
        parts.append(hall)
        y += height + 38
        parts.append(_text(_MARGIN, y, "Guest list by table", 20, bold=True, color=_WINE))
        parts.append(_text(width - _MARGIN, y, "Name   /   Guest ID", 15, color=_MUTED, anchor="end"))
        y += 18
    else:
        parts.append(_text(_MARGIN, y + 24, "No guests assigned to tables.", color=_MUTED))
        y += 32

    groups = _guests_by_table(plan)
    for start in range(0, len(plan.tables), columns):
        tallest = 0
        for column, table in enumerate(plan.tables[start:start + columns]):
            x = _MARGIN + column * (_CARD + _GAP)
            card, height = _table_card(table, groups[table.table_id])
            parts.append(f'<g data-table={quoteattr(_clean(table.table_id))} transform="translate({x} {y})">{card}</g>')
            tallest = max(tallest, height)
        y += tallest + _GAP
    height = y + _MARGIN - _GAP
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" '
            f'viewBox="0 0 {width} {height}" font-family="Arial, sans-serif">'
            + _box(0, 0, width, height, "#fcf8ee") + "".join(parts) + "</svg>")


def render_export(plan: PlanExportRequest) -> tuple[str, str]:
    if plan.format == "csv":
        return export_csv(plan), "text/csv; charset=utf-8"
    return export_svg(plan), "image/svg+xml; charset=utf-8"
