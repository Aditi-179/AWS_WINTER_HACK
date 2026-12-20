# Baithak seating solver review

## Recommendation

Keep OR-Tools. The hard rules combine weighted capacity, individual eligibility, pins, required companions and pairwise distances. [Google's assignment guide](https://developers.google.com/optimization/assignment) covers the trade-off between a general constraint model and specialized assignment solvers. A single cost per guest and table cannot express how far apart two guests must sit. The specialized solver does fit one smaller step, choosing locations for groups already seated together.

## What runs where

1. FastAPI serves local initialization and repair. It caches the default initialization. AWS routes initialization directly to the solver container and repairs through API Gateway and an Express Step Functions workflow. Local regex parsing and Lambda Bedrock parsing with a regex fallback can interpret the same message differently. Structured deltas bypass parsing.
2. Pydantic normalizes wheelchair guests to two units. The solver applies overrides and roster edits, checks IDs, counts physical units and limits wheelchair capacity by both access and physical space. An explicit pin target takes effect before the solver snapshots pins.
3. The solver ranks complete plans by the existing integer objective. The independent Python verifier checks assignments, capacity, accessibility, wheelchair limits, pair distances, required companions and pins. Only verified assignments are returned as solutions. The app owns approval and persistence.
4. The AWS explainer rechecks the result. The previous workflow carried the full request and result together. For 800 generated guests the two guest lists plus venue state measured about 382 KB, above the [256 KiB Step Functions limit](https://docs.aws.amazon.com/step-functions/latest/dg/service-quotas.html). The new workflow replaces the input with the result, tables, overrides, prior table IDs and pin targets. Deploy the workflow and both handlers together. The direct solver contract stays the same.

## Family relationships

Open **Family & Relationships** to link two roster entries or label a family. Preview and approve the plan to save changes. Select the same pair and relationship to remove it. For a guardian or caregiver, select the dependent first. The app never infers a relationship from names, age or wheelchair use. Existing guests can omit both new fields.

The solver accepts the following structured delta, using actual roster IDs.

```json
{
  "relationships": [
    {"guest_id": "G001", "other_id": "G002", "kind": "caregiver"},
    {"guest_id": "G003", "other_id": "G004", "kind": "spouse"}
  ],
  "family_tags": [
    {"family_id": "FAM_01", "tags": {"side": "bride", "branch": "maternal"}}
  ]
}
```

Each guest can carry a `relationships` map from kind to guest ID list and optional `family_tags`. Use `remove: true` on a link or `tags: null` on a family to clear it. Unlink or replace a required companion before removing them. All designated guardians and caregivers must share a table with their dependents. Shared companions form one group. This guarantees table placement only.

Same-table bonuses in solver.py are 900 for spouses, 700 for parent and child, 300 for siblings and 100 for cousins. Each pair gets its strongest explicit preference once. Required links take precedence. Existing consecutive family links still earn 150. Bride or groom side earns 20 and a matching maternal or paternal branch on that side earns another 40. Side and branch bonuses use consecutive links sorted by family and guest ID to keep the number of terms linear. Stability, warmth and other preferences can outweigh these bonuses. Even occupancy breaks ties during local improvement.

## Algorithm and correctness

- **Construction** tries whole families before splitting them. It checks conflicts in both directions, including within a family. The old construction could bypass a conflict, then fail verification and call a solvable hall impossible. Two relatives with one avoid entry and two tables 300 units apart reproduce this.
- **Initial placement** compares preference-first and compact packing, using four cached warmth and draught profiles. Seeded annealing tries up to 16,000 relocations or swaps with a time guard. Swapping adjacent relatives preserves their mutual family reward. The solver then uses [OR-Tools linear assignment](https://developers.google.com/optimization/assignment/linear_assignment) to place whole groups. Each source table maps to one destination. Pinned and conflict tables stay fixed. Only compatible destinations are allowed. The permutation preserves all family links. A bounded tie-break favors free accessible space without outweighing one objective point.
- **Repairs** first optimize arrivals around retained assignments, then release affected guests, including conflict endpoints and flexible guests near spare capacity. This follows the [large neighborhood search](https://backend.orbit.dtu.dk/ws/files/5293785/Pisinger.pdf) approach. Shared elapsed budgets of 90 and 220 ms include model building. Fixed seats reduce residual capacity before variables are created. A family link to a fixed neighbor needs only one linear term. Small cases up to 240 guest-table combinations search the full objective directly.
- **Recovery** removes all temporary locks. CP-SAT only needs pins, wheelchairs, required companion groups and conflict endpoints for feasibility. Every other guest consumes one unit and can go anywhere. After the aggregate capacity check, any legal placement of the constrained guests therefore extends to the full roster. Conversely, every full solution contains a legal placement of that subset. This argument relies on the current rules. Revisit it if adding hard dietary zones, group constraints or different seat sizes.
- **Timeouts** retain a verified candidate when one exists. Without one, [CP-SAT UNKNOWN](https://developers.google.com/optimization/cp/cp_solver) becomes a retryable error, HTTP 503 locally and through the Lambda proxy, or a failed direct workflow task. Only capacity proofs and unrestricted feasibility proofs produce infeasibility. Generic conflicts no longer suggest unrelated wheelchair changes.

The two-stage approach is informed by [Lewis's wedding seating research](https://rhydlewis.eu/papers/WSPTabu.pdf). Global optimality is not established for large halls. Matching is exact only for the permitted table permutation. The objective rewards consecutive relatives in input order, so split-family counts are measured separately. Repair scores include stability bonuses and should only be compared on identical starting seats.

## Local results

Python 3.12.10, OR-Tools 9.14.6206, baseline commit `4e5caab`. Each entry shows the median of three solver calls in one process, before and after. The arrival comparison used the final baseline seating for both versions. The measurement excludes network, parsing, cold starts and rendering.

| Tables / guests | Time in ms | Objective points | Split families |
| --- | ---: | ---: | ---: |
| 12 / 90 | 153.8 → 39.1 | 13,459 → 13,870 | 0 → 0 |
| 24 / 200 | 160.4 → 50.9 | 29,284 → 30,090 | 6 → 1 |
| 44 / 400 | 179.3 → 64.2 | 56,537 → 57,098 | 19 → 11 |
| 60 / 540 | 194.2 → 91.6 | 74,952 → 76,461 | 28 → 19 |
| 80 / 800 | 212.7 → 146.5 | 105,648 → 110,085 | 50 → 48 |
| 44 / 405, five arrivals | 1,226.7 → 249.9 | 259,289 → 259,289 | 20 → 20 |

Both repairs moved zero existing guests. In the new default hall, the incoming family needs six units and the largest accessible opening with wheelchair clearance has four. The family spans two tables under the existing stability weights.

Run from `backend/` with the backend virtual environment active. To compare revisions, use the same benchmark script on each checkout and share the synthetic repair fixture.

```sh
python -m pytest tests -q
python benchmark_solver.py --runs 3 --save-repair ../arrival.json
python benchmark_solver.py --runs 3 --load-repair ../arrival.json
```

## Next decisions

1. Evaluate split-family counts for families without named companions. An order-independent penalty per extra family table is another option, but would change the scoring contract.
2. Validate proposed capacity fixes before offering them. The existing overflow and waitlist suggestions have no corresponding fields in OverrideOptions. The UI also computes a separate 0–100 score after approval. It cannot be compared directly to the solver's raw objective.
3. Measure p95 and cold starts on the deployed Lambda with realistic conflict density. Conflict clauses can still grow with the number of pairs times the square of table count. The three-second target is a budget, not a guarantee. The workflow size test covers the generated 800-guest repair. Long names, many moves or longer conflict lists can still exceed the limit. Store large rosters externally and pass references if those cases become common.
