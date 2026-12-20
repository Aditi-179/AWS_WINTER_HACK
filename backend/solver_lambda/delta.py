"""Delta application shared by the Lambda handler and local dev server."""

from __future__ import annotations

from typing import Any
from uuid import NAMESPACE_URL, uuid5

from pydantic import BaseModel, ConfigDict, Field, ValidationError

try:
    from .models import Guest, FamilyTags, Relationship, REQUIRED
except ImportError:  # pragma: no cover
    from models import Guest, FamilyTags, Relationship, REQUIRED

HONORIFICS = ("Dadi", "Dada", "Nani", "Nana")


class Change(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Family(Change):
    family_id: str | None = None
    family_name: str = "Walk-in"
    num_guests: int = Field(ge=1, le=800)
    wheelchair_count: int = Field(default=0, ge=0)
    elderly_count: int = Field(default=0, ge=0)
    prefers_warmth: bool | None = None
    is_flexible: bool = False
    names: list[str] = Field(default_factory=list)
    avoid_guest_ids: list[str] = Field(default_factory=list)
    family_tags: FamilyTags | None = None


class Link(Change):
    guest_id: str
    other_id: str
    kind: Relationship
    remove: bool = False


class Tags(Change):
    family_id: str
    tags: FamilyTags | None


class Pin(Change):
    guest_id: str
    table_id: str | None = Field(default=None, min_length=1)


class Requirements(Change):
    guest_id: str
    needs_wheelchair: bool | None = None
    is_elderly: bool | None = None
    prefers_warmth: bool | None = None
    is_flexible: bool | None = None


class RosterDelta(Change):
    add_families: list[Family] = Field(default_factory=list)
    add_guests: list[Guest] = Field(default_factory=list)
    update_guests: list[Requirements] = Field(default_factory=list)
    remove_guest_ids: list[str] = Field(default_factory=list)
    pin_guests: list[Pin] = Field(default_factory=list)
    unpin_guest_ids: list[str] = Field(default_factory=list)
    relationships: list[Link] = Field(default_factory=list)
    family_tags: list[Tags] = Field(default_factory=list)
    avoid_pairs: list[list[str]] = Field(default_factory=list)


def _next_numeric_suffix(ids: list[str], prefix: str) -> int:
    highest = 0
    for value in ids:
        if value.startswith(prefix):
            tail = value[len(prefix):]
            if tail.isdigit():
                highest = max(highest, int(tail))
    return highest + 1


def apply_structured_delta(
    guests: list[Guest], delta: dict[str, Any], *,
    retired_ids: set[str] | None = None, arrival_id: str | None = None,
) -> list[Guest]:
    """Validate and apply one complete roster change to an isolated copy."""
    try:
        parsed = RosterDelta.model_validate(delta)
    except ValidationError as exc:
        err = exc.errors()[0]
        field = ".".join(map(str, err["loc"]))
        raise ValueError(f"Invalid change at {field}: {err['msg']}") from exc
    result = [g.model_copy(deep=True) for g in guests]
    by_id = {g.guest_id: g for g in result}
    if len(by_id) != len(guests):
        raise ValueError("Duplicate guest IDs")
    if arrival_id is None and parsed.add_families:
        # Stateless retry key for an identical family RSVP. A different group
        # with the same details can be confirmed with an explicit arrival ID.
        signature = [(f.family_name.strip().casefold(), f.num_guests, f.family_id, f.names)
                     for f in parsed.add_families]
        arrival_id = uuid5(NAMESPACE_URL, repr(signature)).hex
    if arrival_id and any(g.arrival_id == arrival_id for g in guests):
        raise ValueError("This RSVP is already on the guest list.")

    reserved = set(by_id) | (retired_ids or set())
    for guest in parsed.add_guests:
        if guest.guest_id in reserved:
            raise ValueError(f"Guest ID {guest.guest_id} is already used or retired")
        reserved.add(guest.guest_id)
    next_guest = _next_numeric_suffix(list(reserved), "G")
    families = [g.family_id for g in result + parsed.add_guests]
    families.extend(f.family_id for f in parsed.add_families if f.family_id)
    next_family = _next_numeric_suffix(families, "FAM_")
    remove_ids = set(parsed.remove_guest_ids)
    if remove_ids - by_id.keys():
        raise ValueError(f"Unknown cancellation: {', '.join(sorted(remove_ids - by_id.keys()))}")
    if len(remove_ids) != len(parsed.remove_guest_ids):
        raise ValueError("Duplicate cancellation")
    if len(guests) + len(parsed.add_guests) - len(remove_ids) + sum(
        f.num_guests for f in parsed.add_families
    ) > 800:
        raise ValueError("The updated roster exceeds 800 guests.")
    if remove_ids:
        result = [g for g in result if g.guest_id not in remove_ids]
        by_id = {g.guest_id: g for g in result}

        for guest in result:
            guest.avoid_guest_ids = [gid for gid in guest.avoid_guest_ids if gid not in remove_ids]
            for kind, ids in list(guest.relationships.items()):
                if kind not in REQUIRED:
                    guest.relationships[kind] = [i for i in ids if i not in remove_ids]

    for family in parsed.add_families:
        count = family.num_guests
        family_name = family.family_name.strip() or "Walk-in"
        family_id = family.family_id or f"FAM_{next_family:02d}"
        next_family += 1
        wheelchair_count = family.wheelchair_count
        elderly_count = family.elderly_count
        given_names = family.names
        if max(wheelchair_count, elderly_count, len(given_names)) > count:
            raise ValueError("Guest requirements or names exceed the family size")
        prefers_warmth = family.prefers_warmth
        if prefers_warmth is None:
            prefers_warmth = elderly_count > 0
        apart = family.avoid_guest_ids
        if any(gid not in by_id for gid in apart):
            raise ValueError("Unknown guest in family separation request")

        for offset in range(count):
            if offset < len(given_names) and given_names[offset]:
                name = str(given_names[offset])
            else:
                name = f"{family_name} Guest {offset + 1}"
            is_elderly = offset < elderly_count
            needs_wheelchair = offset < wheelchair_count
            if is_elderly and offset >= len(given_names):
                name = f"{HONORIFICS[offset % len(HONORIFICS)]} {family_name}"
            guest = Guest(
                guest_id=f"G{next_guest:03d}",
                arrival_id=arrival_id,
                avoid_guest_ids=apart,
                name=name,
                family_id=family_id,
                family_tags=family.family_tags,
                is_elderly=is_elderly,
                needs_wheelchair=needs_wheelchair,
                prefers_warmth=prefers_warmth,
                is_flexible=family.is_flexible,
                is_pinned=False,
                current_table_id=None,
            )
            next_guest += 1
            result.append(guest)
            by_id[guest.guest_id] = guest

    for payload in parsed.add_guests:
        guest = payload.model_copy(deep=True)
        guest.arrival_id = arrival_id
        result.append(guest)
        by_id[guest.guest_id] = guest

    for change in parsed.update_guests:
        guest = by_id.get(change.guest_id)
        if not guest:
            raise ValueError(f"Unknown guest {change.guest_id}")
        updates = change.model_dump(exclude={"guest_id"}, exclude_none=True)
        if not updates:
            raise ValueError("Choose a guest requirement to change")
        for key, value in updates.items():
            setattr(guest, key, value)
        guest.seat_units = 2 if guest.needs_wheelchair else 1

    for change in parsed.family_tags:
        members = [g for g in result if g.family_id == change.family_id]
        if not members:
            raise ValueError("Unknown family")
        for member in members:
            member.family_tags = change.tags

    for link in parsed.relationships:
        source, target, kind = link.guest_id, link.other_id, link.kind
        if source not in by_id or source == target:
            raise ValueError("Choose two distinct guests")
        if target not in by_id and not (link.remove and target in remove_ids):
            raise ValueError(f"Unknown relative or companion {target}")
        links = by_id[source].relationships
        reverse = kind not in REQUIRED and target in by_id
        if link.remove:
            directions = [(links, target)]
            if reverse:
                directions.append((by_id[target].relationships, source))
            for mapping, other in directions:
                remaining = [i for i in mapping.pop(kind, []) if i != other]
                if remaining:
                    mapping[kind] = remaining
        elif target not in links.get(kind, []):
            if not reverse or source not in by_id[target].relationships.get(kind, []):
                links.setdefault(kind, []).append(target)

    pinned = [pin.guest_id for pin in parsed.pin_guests]
    if len(set(pinned)) != len(pinned) or set(pinned).intersection(parsed.unpin_guest_ids):
        raise ValueError("Choose one pin action per guest")
    for pin in parsed.pin_guests:
        guest = by_id.get(pin.guest_id)
        if guest is None:
            raise ValueError(f"Unknown guest to pin: {pin.guest_id}")
        guest.is_pinned = True
        if pin.table_id:
            guest.current_table_id = pin.table_id

    for guest_id in parsed.unpin_guest_ids:
        guest = by_id.get(guest_id)
        if guest is None:
            raise ValueError(f"Unknown guest to unpin: {guest_id}")
        guest.is_pinned = False

    for pair in parsed.avoid_pairs:
        if len(pair) != 2:
            raise ValueError("A separation needs two guest IDs")
        a, b = by_id.get(pair[0]), by_id.get(pair[1])
        if a is None or b is None or a.guest_id == b.guest_id:
            raise ValueError("Choose two distinct guests on the roster for separation")
        if b.guest_id not in a.avoid_guest_ids:
            a.avoid_guest_ids.append(b.guest_id)
        if a.guest_id not in b.avoid_guest_ids:
            b.avoid_guest_ids.append(a.guest_id)

    return result
