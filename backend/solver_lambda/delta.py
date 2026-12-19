"""Delta application shared by the Lambda handler and local dev server."""

from __future__ import annotations

from typing import Any, get_args

try:
    from .models import Guest, FamilyTags, Relationship, REQUIRED
except ImportError:  # pragma: no cover
    from models import Guest, FamilyTags, Relationship, REQUIRED

HONORIFICS = ("Dadi", "Dada", "Nani", "Nana")


def _next_numeric_suffix(ids: list[str], prefix: str, width: int) -> int:
    highest = 0
    for value in ids:
        if value.startswith(prefix):
            tail = value[len(prefix):]
            if tail.isdigit():
                highest = max(highest, int(tail))
    return highest + 1


def apply_structured_delta(guests: list[Guest], delta: dict[str, Any]) -> list[Guest]:
    """Apply a parser/manual-form delta to the current guest roster.

    Supported keys:
      add_families: [{family_id?, family_name, num_guests, wheelchair_count?,
                      elderly_count?, prefers_warmth?, is_flexible?, names?}]
      add_guests:   [Guest dict]
      remove_guest_ids: [str]
      pin_guests:   [{guest_id, table_id}]
      unpin_guest_ids: [str]
      relationships: [{guest_id, other_id, kind, remove?}]
      family_tags: [{family_id, tags: {side, branch?} | null}]
      avoid_pairs:  [[guest_id, guest_id]]
    """
    result = [g.model_copy(deep=True) for g in guests]
    by_id = {g.guest_id: g for g in result}

    # Reserve IDs before removal so a new arrival cannot inherit a link.
    next_guest = _next_numeric_suffix(list(by_id), "G", 3)
    next_family = _next_numeric_suffix([g.family_id for g in result], "FAM_", 2)
    remove_ids = set(delta.get("remove_guest_ids") or [])
    if remove_ids:
        result = [g for g in result if g.guest_id not in remove_ids]
        by_id = {g.guest_id: g for g in result}

        for guest in result:
            for kind, ids in list(guest.relationships.items()):
                if kind not in REQUIRED:
                    guest.relationships[kind] = [i for i in ids if i not in remove_ids]

    for family in delta.get("add_families") or []:
        count = int(family.get("num_guests") or 0)
        if count <= 0:
            continue
        family_name = str(family.get("family_name") or "Walk-in").strip()
        family_id = family.get("family_id") or f"FAM_{next_family:02d}"
        next_family += 1
        wheelchair_count = min(int(family.get("wheelchair_count") or 0), count)
        elderly_count = min(int(family.get("elderly_count") or 0), count)
        prefers_warmth = bool(family.get("prefers_warmth", elderly_count > 0))
        is_flexible = bool(family.get("is_flexible", False))
        given_names = family.get("names") or []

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
                name=name,
                family_id=family_id,
                family_tags=family.get("family_tags"),
                is_elderly=is_elderly,
                needs_wheelchair=needs_wheelchair,
                prefers_warmth=prefers_warmth,
                is_flexible=is_flexible,
                is_pinned=False,
                current_table_id=None,
            )
            next_guest += 1
            result.append(guest)
            by_id[guest.guest_id] = guest

    for payload in delta.get("add_guests") or []:
        guest = payload if isinstance(payload, Guest) else Guest(**payload)
        if guest.guest_id in by_id:
            guest.guest_id = f"G{next_guest:03d}"
            next_guest += 1
        result.append(guest)
        by_id[guest.guest_id] = guest

    for change in delta.get("family_tags") or []:
        members = [g for g in result if g.family_id == change["family_id"]]
        if not members:
            raise ValueError("Unknown family")
        tags = FamilyTags(**change["tags"]) if change.get("tags") else None
        for member in members:
            member.family_tags = tags

    for link in delta.get("relationships") or []:
        source, target, kind = link["guest_id"], link["other_id"], link["kind"]
        if source not in by_id or source == target:
            raise ValueError("Choose two distinct guests")
        if kind not in get_args(Relationship):
            raise ValueError("Unknown relationship")
        links = by_id[source].relationships
        reverse = kind not in REQUIRED and target in by_id
        if link.get("remove"):
            directions = [(links, target)]
            if reverse:
                directions.append((by_id[target].relationships, source))
            for mapping, other in directions:
                remaining = [i for i in mapping.pop(kind, []) if i != other]
                if remaining:
                    mapping[kind] = remaining
        elif target not in by_id:
            raise ValueError("Unknown relative or companion")
        elif target not in links.get(kind, []):
            if not reverse or source not in by_id[target].relationships.get(kind, []):
                links.setdefault(kind, []).append(target)

    for pin in delta.get("pin_guests") or []:
        guest = by_id.get(pin.get("guest_id", ""))
        if guest is None:
            continue
        guest.is_pinned = True
        if pin.get("table_id"):
            guest.current_table_id = str(pin["table_id"])

    for guest_id in delta.get("unpin_guest_ids") or []:
        guest = by_id.get(guest_id)
        if guest is not None:
            guest.is_pinned = False

    for pair in delta.get("avoid_pairs") or []:
        if len(pair) != 2:
            continue
        a, b = by_id.get(pair[0]), by_id.get(pair[1])
        if a is None or b is None or a.guest_id == b.guest_id:
            continue
        if b.guest_id not in a.avoid_guest_ids:
            a.avoid_guest_ids.append(b.guest_id)
        if a.guest_id not in b.avoid_guest_ids:
            b.avoid_guest_ids.append(a.guest_id)

    return result
