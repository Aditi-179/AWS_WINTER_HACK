"""Deterministic V1 demo dataset: 44 tables + 400 Indian wedding guests.

Layout (1000 x 700 virtual units, 100 units = 3 m):
  - Stage / Mandap at the top centre.
  - Heaters H1 (200, 90) and H2 (800, 90).
  - Cold draught from doors D1 (400, 700), D2 (600, 700) and
    windows W1 (0, 350), W2 (1000, 350).
  - 10 aisle-adjacent tables are wheelchair accessible (max 1 each).

Guests are generated with a fixed seed (42) so every demo run is identical.
"""

from __future__ import annotations

import math
import random
from typing import Any

try:  # Lambda package layout vs. local package layout
    from .models import Guest, Table
except ImportError:  # pragma: no cover - Docker Lambda import path
    from models import Guest, Table

DEFAULT_SEED = 42
EVENT_ID = "sharma-winter-2026"

HALL_WIDTH = 1000
HALL_HEIGHT = 700

HEATERS = ((200, 90), (800, 90))
STAGE = (500, 40)
DOORS = ((400, 700), (600, 700))
WINDOWS = ((0, 350), (1000, 350))

ROWS_Y = (140, 300, 450, 600)
COLUMNS_X = (90, 172, 254, 336, 418, 500, 582, 664, 746, 828, 910)

# 10 accessible tables (front/aisle-adjacent). T11, T12 and T19 are the
# deliberately non-accessible wide tables used by the trade-off options.
ACCESSIBLE_TABLE_IDS = {
    "T1",
    "T2",
    "T3",
    "T9",
    "T10",
    "T23",
    "T24",
    "T25",
    "T34",
    "T35",
}

NUM_TABLES = 44
NUM_GUESTS = 400
NUM_FAMILIES = 65
NUM_ELDERLY = 35
NUM_WHEELCHAIR = 6
NUM_CONFLICT_PAIRS = 3
NUM_WARM_PREFERRING = 120
NUM_FLEXIBLE = 90

SURNAMES = [
    "Sharma", "Verma", "Gupta", "Agarwal", "Singh", "Yadav", "Mishra", "Tiwari",
    "Pandey", "Joshi", "Desai", "Patel", "Mehta", "Shah", "Nair", "Menon",
    "Iyer", "Iyengar", "Reddy", "Rao", "Naidu", "Choudhary", "Chauhan",
    "Rathore", "Sisodia", "Bhandari", "Trivedi", "Dubey", "Shukla", "Awasthi",
    "Saxena", "Srivastava", "Bhatt", "Kulkarni", "Deshpande", "Gokhale",
    "Chatterjee", "Banerjee", "Mukherjee", "Ghosh", "Das", "Bose", "Dutta",
    "Sen", "Roy", "Kapoor", "Khanna", "Malhotra", "Chopra", "Bhatia", "Arora",
    "Sethi", "Anand", "Kohli", "Gill", "Sandhu", "Bajwa", "Dhillon", "Grewal",
    "Sidhu", "Shetty", "Hegde", "Kamath", "Pillai", "Varghese",
]

FIRST_NAMES = [
    "Anil", "Sunil", "Rajesh", "Rakesh", "Suresh", "Mahesh", "Mukesh",
    "Dinesh", "Naresh", "Ramesh", "Vikram", "Ajay", "Vijay", "Sanjay",
    "Manoj", "Arjun", "Karan", "Rohit", "Amit", "Sumit", "Rahul", "Nikhil",
    "Varun", "Aditya", "Abhishek", "Harsh", "Yash", "Dev", "Om", "Shiv",
    "Aryan", "Kabir", "Rohan", "Ishaan", "Vivaan", "Reyansh", "Krishna",
    "Vishal", "Deepak", "Gaurav", "Saurabh", "Siddharth", "Pranav", "Aniket",
    "Kunal", "Tarun", "Chirag", "Jignesh", "Hitesh", "Bhavesh", "Ketan",
    "Dhaval", "Nirav", "Parth", "Manav", "Aakash", "Ansh", "Rudra", "Vihaan",
    "Advait", "Samar", "Jai", "Veer", "Ranbir", "Farhan", "Imran", "Salman",
    "Aamir", "Zaid", "Rizwan", "Sunita", "Anita", "Kavita", "Savita", "Mamta",
    "Rekha", "Sushma", "Sharda", "Kamla", "Radha", "Sita", "Gita", "Nisha",
    "Pooja", "Priya", "Neha", "Sneha", "Ritu", "Meena", "Reena", "Kavya",
    "Aisha", "Fatima", "Zoya", "Sana", "Riya", "Anjali", "Divya", "Shreya",
    "Aditi", "Tanvi", "Isha", "Aarti", "Diya", "Myra", "Sara", "Navya",
    "Anaya", "Kiara", "Mishti", "Ishita", "Nandini", "Vaishali", "Shalini",
    "Poonam", "Komal", "Rupal", "Hetal", "Mitali", "Kinjal", "Nidhi", "Swati",
    "Preeti", "Jyoti", "Kiran", "Lata", "Asha", "Usha", "Vimla", "Shakuntala",
    "Parvati", "Durga", "Lakshmi", "Saraswati",
]

ELDER_HONORIFICS = ("Dada", "Dadi", "Nana", "Nani")


def _clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


def _distance(a: tuple[float, float], b: tuple[float, float]) -> float:
    return math.hypot(a[0] - b[0], a[1] - b[1])


def _warmth_for(x: float, y: float) -> float:
    heater_warm = 9.5 * math.exp(-((_distance((x, y), min(HEATERS, key=lambda h: _distance((x, y), h))) / 320) ** 2))
    stage_warm = 2.2 * math.exp(-((_distance((x, y), STAGE) / 280) ** 2))
    return round(_clamp(1.2 + heater_warm + stage_warm, 0.0, 10.0), 2)


def _draught_for(x: float, y: float) -> float:
    door = max(0.9 * math.exp(-((_distance((x, y), d) / 170) ** 2)) for d in DOORS)
    window = max(0.55 * math.exp(-((_distance((x, y), w) / 230) ** 2)) for w in WINDOWS)
    return round(_clamp(door + 0.35 * window, 0.0, 1.0), 2)


def _zone_for(table_id: str, x: int, y: int, warmth: float, draught: float) -> str:
    if draught > 0.5:
        return "cold_entrance" if y >= 500 else "cold_window"
    if warmth >= 7.5:
        return "warm_heater_1" if x < 500 else "warm_heater_2"
    return "neutral"


def generate_tables() -> list[Table]:
    """Return the deterministic 44-table banquet layout."""
    tables: list[Table] = []
    index = 1
    for y in ROWS_Y:
        for x in COLUMNS_X:
            table_id = f"T{index}"
            warmth = _warmth_for(x, y)
            draught = _draught_for(x, y)
            accessible = table_id in ACCESSIBLE_TABLE_IDS
            tables.append(
                Table(
                    table_id=table_id,
                    label=f"Table {index}",
                    x=x,
                    y=y,
                    max_slot_units=10,
                    warmth_score=warmth,
                    draught_risk=draught,
                    wheelchair_accessible=accessible,
                    max_wheelchairs=1 if accessible else 0,
                    zone=_zone_for(table_id, x, y, warmth, draught),
                )
            )
            index += 1
    return tables


def _family_sizes(rng: random.Random) -> list[int]:
    """65 family sizes summing to exactly 400 (range 4..9)."""
    sizes = [4] * NUM_FAMILIES
    remaining = NUM_GUESTS - sum(sizes)
    while remaining > 0:
        idx = rng.randrange(NUM_FAMILIES)
        if sizes[idx] < 9:
            sizes[idx] += 1
            remaining -= 1
    return sizes


def generate_guests(seed: int = DEFAULT_SEED) -> list[Guest]:
    """Generate exactly 400 guests with the demographic mix from SRS FR-2.1."""
    rng = random.Random(seed)
    sizes = _family_sizes(rng)

    guests: list[Guest] = []
    family_members: list[list[int]] = []
    guest_index = 0

    for fam_idx, size in enumerate(sizes, start=1):
        surname = SURNAMES[fam_idx - 1]
        first_names = rng.sample(FIRST_NAMES, size)
        members: list[int] = []
        for first_name in first_names:
            guest_index += 1
            members.append(len(guests))
            guests.append(
                Guest(
                    guest_id=f"G{guest_index:03d}",
                    name=f"{first_name} {surname}",
                    family_id=f"FAM_{fam_idx:02d}",
                    is_elderly=False,
                    needs_wheelchair=False,
                    prefers_warmth=False,
                    seat_units=1,
                    is_flexible=False,
                    is_pinned=False,
                    avoid_guest_ids=[],
                    current_table_id=None,
                )
            )
        family_members.append(members)

    # --- 6 wheelchair guests, at most one per family, in families that fit ---
    wheelchair_families = [
        i for i, size in enumerate(sizes) if size <= 8
    ]
    rng.shuffle(wheelchair_families)
    wheelchair_indices: list[int] = []
    for fam_idx in wheelchair_families:
        if len(wheelchair_indices) >= NUM_WHEELCHAIR:
            break
        member_idx = rng.choice(family_members[fam_idx])
        wheelchair_indices.append(member_idx)
    if len(wheelchair_indices) != NUM_WHEELCHAIR:  # pragma: no cover
        raise RuntimeError("Could not place 6 wheelchair guests")

    for idx in wheelchair_indices:
        guests[idx].needs_wheelchair = True
        guests[idx].seat_units = 2

    # --- ~35 elderly, 4 of whom are wheelchair guests ---
    elderly_indices = set(wheelchair_indices[:4])
    available = [
        i for i in range(NUM_GUESTS) if i not in elderly_indices
    ]
    elderly_indices.update(rng.sample(available, NUM_ELDERLY - len(elderly_indices)))
    for idx in elderly_indices:
        guests[idx].is_elderly = True

    # --- 3 feuding uncle pairs (distinct families, not wheelchair/elderly) ---
    candidate_families = [
        i
        for i, members in enumerate(family_members)
        if all(
            not guests[m].needs_wheelchair and not guests[m].is_elderly
            for m in members
        )
    ]
    rng.shuffle(candidate_families)
    uncle_indices: list[int] = []
    for fam_idx in candidate_families:
        if len(uncle_indices) >= NUM_CONFLICT_PAIRS * 2:
            break
        member_idx = rng.choice(family_members[fam_idx])
        if not guests[member_idx].needs_wheelchair:
            uncle_indices.append(member_idx)

    if len(uncle_indices) < NUM_CONFLICT_PAIRS * 2:  # pragma: no cover
        raise RuntimeError("Could not create 3 feuding uncle pairs")

    for pair in range(NUM_CONFLICT_PAIRS):
        u = uncle_indices[pair * 2]
        v = uncle_indices[pair * 2 + 1]
        guests[u].name = f"Uncle {guests[u].name}"
        guests[v].name = f"Uncle {guests[v].name}"
        guests[u].avoid_guest_ids.append(guests[v].guest_id)
        guests[v].avoid_guest_ids.append(guests[u].guest_id)

    # --- ~90 flexible friends/colleagues (never uncles or elders) ---
    uncle_set = set(uncle_indices)
    flexible_candidates = [
        i
        for i in range(NUM_GUESTS)
        if not guests[i].is_elderly
        and not guests[i].needs_wheelchair
        and i not in uncle_set
    ]
    flexible_indices = rng.sample(flexible_candidates, NUM_FLEXIBLE)
    for idx in flexible_indices:
        guests[idx].is_flexible = True

    # --- ~120 warm-preferring guests: all 35 elderly + 85 others ---
    warm_non_elderly = [
        i
        for i in range(NUM_GUESTS)
        if i not in elderly_indices and not guests[i].needs_wheelchair
    ]
    warm_indices = set(elderly_indices)
    warm_indices.update(
        rng.sample(warm_non_elderly, NUM_WARM_PREFERRING - NUM_ELDERLY)
    )
    for idx in warm_indices:
        guests[idx].prefers_warmth = True

    # Elderly honourifics for readable demo names.
    for idx in elderly_indices:
        honorific = rng.choice(ELDER_HONORIFICS)
        guests[idx].name = f"{honorific} {guests[idx].name}"

    return guests


def generate_custom_tables(num_tables: int) -> list[Table]:
    """Generate a custom number of tables (4..80) arranged in banquet rows."""
    if num_tables == NUM_TABLES:
        return generate_tables()

    num_rows = 2 if num_tables <= 12 else 3 if num_tables <= 24 else 4 if num_tables <= 48 else 5
    y_positions = [
        round(140 + r * (460 / max(1, num_rows - 1))) for r in range(num_rows)
    ]

    # Distribute tables as evenly as possible across rows
    base_per_row, extra = divmod(num_tables, num_rows)
    row_counts = [base_per_row + (1 if r < extra else 0) for r in range(num_rows)]

    # ~25% of tables (at least 2) are wheelchair accessible along aisle rows
    target_accessible = max(2, round(num_tables * 0.23))
    tables: list[Table] = []
    index = 1
    accessible_count = 0

    for r_idx, count in enumerate(row_counts):
        y = y_positions[r_idx]
        for c_idx in range(count):
            x = (
                500
                if count == 1
                else round(90 + c_idx * (820 / (count - 1)))
            )
            table_id = f"T{index}"
            warmth = _warmth_for(x, y)
            draught = _draught_for(x, y)
            is_aisle_col = c_idx in (0, 1, count - 1) or r_idx in (0, num_rows - 2)
            accessible = is_aisle_col and accessible_count < target_accessible
            if accessible:
                accessible_count += 1
            tables.append(
                Table(
                    table_id=table_id,
                    label=f"Table {index}",
                    x=x,
                    y=y,
                    max_slot_units=10,
                    warmth_score=warmth,
                    draught_risk=draught,
                    wheelchair_accessible=accessible,
                    max_wheelchairs=1 if accessible else 0,
                    zone=_zone_for(table_id, x, y, warmth, draught),
                )
            )
            index += 1
    return tables


def generate_custom_guests(
    num_guests: int,
    num_tables: int,
    seed: int = DEFAULT_SEED,
) -> list[Guest]:
    """Generate a custom number of guests scaled to the requested hall size."""
    if num_tables == NUM_TABLES and num_guests == NUM_GUESTS:
        return generate_guests(seed)

    rng = random.Random(seed + num_guests * 17 + num_tables * 31)

    # Build family sizes summing to num_guests (each family 2..9 guests, or 1 if tiny)
    if num_guests <= 4:
        sizes = [num_guests]
    else:
        num_families = max(1, min(num_guests // 2, round(num_guests / 6.0)))
        sizes = [min(4, num_guests // num_families)] * num_families
        remaining = num_guests - sum(sizes)
        while remaining > 0:
            idx = rng.randrange(num_families)
            if sizes[idx] < 9:
                sizes[idx] += 1
                remaining -= 1
            elif all(s >= 9 for s in sizes):
                sizes.append(min(9, remaining))
                remaining -= sizes[-1]

    guests: list[Guest] = []
    family_members: list[list[int]] = []
    guest_index = 0

    for fam_idx, size in enumerate(sizes, start=1):
        surname = SURNAMES[(fam_idx - 1) % len(SURNAMES)]
        first_names = rng.sample(FIRST_NAMES, min(size, len(FIRST_NAMES)))
        members: list[int] = []
        for first_name in first_names:
            guest_index += 1
            members.append(len(guests))
            guests.append(
                Guest(
                    guest_id=f"G{guest_index:03d}",
                    name=f"{first_name} {surname}",
                    family_id=f"FAM_{fam_idx:02d}",
                    is_elderly=False,
                    needs_wheelchair=False,
                    prefers_warmth=False,
                    seat_units=1,
                    is_flexible=False,
                    is_pinned=False,
                    avoid_guest_ids=[],
                    current_table_id=None,
                )
            )
        family_members.append(members)

    # Wheelchair guests (capped by accessible tables and available space)
    max_accessible = max(2, round(num_tables * 0.23))
    free_slots = max(0, num_tables * 10 - num_guests)
    target_wc = min(
        max_accessible,
        free_slots,
        max(1 if num_guests >= 15 else 0, round(num_guests * 0.015)),
    )
    wc_fams = [i for i, sz in enumerate(sizes) if sz <= 8]
    rng.shuffle(wc_fams)
    wc_indices: list[int] = []
    for f_idx in wc_fams:
        if len(wc_indices) >= target_wc:
            break
        wc_indices.append(rng.choice(family_members[f_idx]))
    for idx in wc_indices:
        guests[idx].needs_wheelchair = True
        guests[idx].seat_units = 2

    # Elderly (~9%)
    target_elderly = min(num_guests, max(0, round(num_guests * 0.088)))
    elderly_indices = set(wc_indices[: min(len(wc_indices), target_elderly)])
    avail_elderly = [i for i in range(num_guests) if i not in elderly_indices]
    if target_elderly > len(elderly_indices) and avail_elderly:
        elderly_indices.update(
            rng.sample(avail_elderly, min(len(avail_elderly), target_elderly - len(elderly_indices)))
        )
    for idx in elderly_indices:
        guests[idx].is_elderly = True

    # Feuding uncle pairs (0..3 pairs depending on hall size)
    target_pairs = 0 if num_tables < 10 or num_guests < 30 else min(3, num_tables // 12)
    cand_fams = [
        i
        for i, members in enumerate(family_members)
        if all(not guests[m].needs_wheelchair and not guests[m].is_elderly for m in members)
    ]
    rng.shuffle(cand_fams)
    uncle_indices: list[int] = []
    for f_idx in cand_fams:
        if len(uncle_indices) >= target_pairs * 2:
            break
        uncle_indices.append(rng.choice(family_members[f_idx]))
    for pair in range(len(uncle_indices) // 2):
        u = uncle_indices[pair * 2]
        v = uncle_indices[pair * 2 + 1]
        guests[u].name = f"Uncle {guests[u].name}"
        guests[v].name = f"Uncle {guests[v].name}"
        guests[u].avoid_guest_ids.append(guests[v].guest_id)
        guests[v].avoid_guest_ids.append(guests[u].guest_id)

    # Flexible (~22%)
    uncle_set = set(uncle_indices)
    flex_cands = [
        i
        for i in range(num_guests)
        if not guests[i].is_elderly and not guests[i].needs_wheelchair and i not in uncle_set
    ]
    target_flex = min(len(flex_cands), round(num_guests * 0.22))
    for idx in rng.sample(flex_cands, target_flex):
        guests[idx].is_flexible = True

    # Warm-preferring (~30%)
    warm_cands = [
        i for i in range(num_guests) if i not in elderly_indices and not guests[i].needs_wheelchair
    ]
    target_warm = round(num_guests * 0.30)
    warm_indices = set(elderly_indices)
    if target_warm > len(warm_indices) and warm_cands:
        warm_indices.update(
            rng.sample(warm_cands, min(len(warm_cands), target_warm - len(warm_indices)))
        )
    for idx in warm_indices:
        guests[idx].prefers_warmth = True

    for idx in elderly_indices:
        honorific = rng.choice(ELDER_HONORIFICS)
        guests[idx].name = f"{honorific} {guests[idx].name}"

    return guests


def generate_event(seed: int = DEFAULT_SEED) -> dict[str, Any]:
    """Return the canonical EventState dict (tables + 400 unseated guests)."""
    return {
        "event_id": EVENT_ID,
        "version": 1,
        "tables": [t.model_dump() for t in generate_tables()],
        "guests": [g.model_dump() for g in generate_guests(seed)],
    }


if __name__ == "__main__":  # pragma: no cover
    state = generate_event()
    guests = state["guests"]
    print(
        f"{len(state['tables'])} tables, {len(guests)} guests, "
        f"{sum(1 for g in guests if g['is_elderly'])} elderly, "
        f"{sum(1 for g in guests if g['needs_wheelchair'])} wheelchair, "
        f"{sum(1 for g in guests if g['prefers_warmth'])} warm-preferring, "
        f"{sum(1 for g in guests if g['is_flexible'])} flexible"
    )
