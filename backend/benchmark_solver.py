"""Run from backend/ with python benchmark_solver.py --runs 3."""

import argparse
from pathlib import Path
from statistics import median
from time import perf_counter

from solver_lambda.data_generator import generate_custom_guests, generate_custom_tables
from solver_lambda.models import Guest, SolveRequest, Table
from solver_lambda.solver import solve
from solver_lambda.verifier import verify


def measure(name, request, runs):
    times, scores, splits, moves = [], [], [], []
    for _ in range(runs):
        start = perf_counter()
        result = solve(request)
        times.append(round(1000 * (perf_counter() - start), 1))
        if result.status != "FEASIBLE":
            print(name, result.status, times[-1], flush=True)
            return None
        original = {g.guest_id: g.current_table_id for g in request.current_guests}
        check = verify(request.current_tables, result.updated_guests, original)
        assert result.verified and check.ok, check.summary()
        families = {}
        for guest in result.updated_guests:
            families.setdefault(guest.family_id, set()).add(guest.current_table_id)
        splits.append(sum(len(t) > 1 for t in families.values()))
        scores.append(result.metrics.happiness_score)
        moves.append(result.metrics.moved_existing_count)
    print(name, "median ms, score, split families, moved:",
          *(median(values) for values in (times, scores, splits, moves)), flush=True)
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--runs", type=int, default=3)
    fixtures = parser.add_mutually_exclusive_group()
    fixtures.add_argument("--save-repair", type=Path, help="Save the synthetic arrival request")
    fixtures.add_argument("--load-repair", type=Path, help="Reuse the same starting seats")
    args = parser.parse_args()
    runs = args.runs
    if runs < 1:
        parser.error("--runs must be positive")
    for n, count in [(12, 90), (24, 200), (44, 400), (60, 540), (80, 800)]:
        tables = generate_custom_tables(n)
        guests = generate_custom_guests(count, n)
        initial = measure(f"{n}/{count}", SolveRequest(tables=tables, guests=guests), runs)
        if n == 44 and initial:
            repair = SolveRequest(
                mode="repair", tables=tables, guests=initial.updated_guests,
                structured_delta={"add_families": [dict(
                    family_name="Verma", num_guests=5, wheelchair_count=1,
                    elderly_count=1, prefers_warmth=True)]})
            if args.save_repair:
                args.save_repair.write_text(repair.model_dump_json(), encoding="utf8")
            if args.load_repair:
                repair = SolveRequest.model_validate_json(args.load_repair.read_bytes())
            measure("arrival", repair, runs)
    measure("same-family conflict", SolveRequest(
        tables=[Table(table_id=str(i), label=str(i), x=i*300, y=0) for i in range(2)],
        guests=[Guest(guest_id="a", name="A", family_id="F", avoid_guest_ids=["b"]),
                Guest(guest_id="b", name="B", family_id="F")]), runs)
