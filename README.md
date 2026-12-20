<h1 align="center">Baithak</h1>

<p align="center">
  Plan seating for an Indian winter wedding, from the first guest list to the last RSVP.
</p>

<p align="center">
  <a href="#run-locally"><strong>Run locally</strong></a> &nbsp;·&nbsp;
  <a href="#demo-guest-lists">Demo guest lists</a> &nbsp;·&nbsp;
  <a href="#planner-flow">Planner flow</a> &nbsp;·&nbsp;
  <a href="#seating-model-and-rules">Seating rules</a> &nbsp;·&nbsp;
  <a href="#api-and-architecture">API</a> &nbsp;·&nbsp;
  <a href="#deployment-and-scope">AWS</a>
</p>

[![Baithak home page — A seat for every guest, with a flower-lined aisle leading to the mandap](docs/screens/wedding-planner.jpg)](#run-locally)

Baithak turns a hall layout and a guest list into a seating plan. It keeps required companions together, places wheelchair users at accessible tables and leaves pinned guests at their assigned tables. When an RSVP changes, review **who would move** before approving a new version.

**No AWS credentials are needed locally.** The Next.js planner calls a Python solver through FastAPI. The browser stores your events and approved plans.

## Features

| [Inspect a table in 2D](docs/screens/table-inspector.jpg) | [Walk through the hall in 3D](docs/screens/seating-3d.jpg) |
| :---: | :---: |
| [![Overhead plan with Table 1 selected, showing a wheelchair user and her caregiver](docs/screens/table-inspector.jpg)](docs/screens/table-inspector.jpg) | [![The same 44-table hall in perspective, facing the stage across the dance floor](docs/screens/seating-3d.jpg)](docs/screens/seating-3d.jpg) |

- **Manage weddings.** Search by event or couple, start a hall with 4–80 tables, or make a draft from an approved version.
- **Import guests.** Preview additions, updates and removals before merging or replacing a CSV roster. Reuse a saved list or add a family manually.
- **Set up the hall.** Adjust capacities, wheelchair spaces and venue limits by table. Assign guests, pin seats and review proposed chair swaps in either direction.
- **Explore the plan.** Inspect guests, warmth and draught risk at a table. Toggle thermal and conflict layers, zoom the overhead map or take a 3D aisle tour.
- **Handle late changes.** Use **Families & relationships**. Compare the proposed plan with the latest approval and review moves, unmet preferences and scores.

## Run locally

Use **Python 3.11 or 3.12** and **Node.js 22.19+** with npm. Open two terminals at the repository root.

### 1. Start the API

**Windows PowerShell**

```powershell
cd backend
py -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r solver_lambda\requirements.txt -r requirements-dev.txt
.\.venv\Scripts\python.exe -m uvicorn local_dev_server:app --reload --port 8000
```

<details>
<summary><strong>macOS and Linux</strong></summary>

```bash
cd backend
python3 -m venv .venv
.venv/bin/python -m pip install -r solver_lambda/requirements.txt -r requirements-dev.txt
.venv/bin/python -m uvicorn local_dev_server:app --reload --port 8000
```

</details>

Open the [health check](http://127.0.0.1:8000/health) and look for `"status": "ok"`. FastAPI also serves [interactive API docs](http://127.0.0.1:8000/docs).

### 2. Start the planner

```sh
cd frontend
npm ci
npm run dev
```

Open [Baithak](http://localhost:3000) for the 24-table sample hall, or go straight to [My Events](http://localhost:3000/events). If PowerShell blocks `npm.ps1`, use `npm.cmd` in place of `npm`.

<details>
<summary><strong>Connect the planner to another API</strong></summary>

The planner defaults to the local API. To change it, set the base URL in `frontend/.env.local` before starting Next.js or building the frontend.

```dotenv
NEXT_PUBLIC_API_URL=http://127.0.0.1:8000
```

Omit endpoint paths such as `/init` and `/seating/solve`. The browser can read this value, so keep credentials out of it.

</details>

## Demo guest lists

Start with **[Average.csv](Baithak-Demo/Average.csv)**. It includes 80 families, six wheelchair users, six caregiver links and 20 guardian links. A new event starts with an empty roster, even though the home page shows a sample hall.

With **44 tables × 10 units**, the default hall has 440 seat units. Each wheelchair user needs one extra unit. The figures below use the original 44-table capacity for comparison. Baithak automatically fits the draft to the imported roster and keeps the existing layout when shrinking could disrupt pinned guests or custom table settings.

| CSV | Guests | Units | Result |
| --- | ---: | ---: | --- |
| [Best.csv](Baithak-Demo/Best.csv) | 80 | 80 | 360 spare |
| [Average.csv](Baithak-Demo/Average.csv) | 400 | 406 | 34 spare |
| [Stress.csv](Baithak-Demo/Stress.csv) | 430 | 440 | Full hall |
| [Worst.csv](Baithak-Demo/Worst.csv) | 440 | 452 | **12 short** |

[Download the demo pack](Baithak-Demo.zip) · [Open the Excel workbook](Baithak-Demo/Baithak.xlsx)

The uploader accepts **UTF-8 CSV**. If you edit the workbook in Excel, export the selected sheet as CSV UTF-8 before uploading.

## Planner flow

```mermaid
flowchart LR
    A[Draft] --> B[Check feasibility]
    B -->|Generate| C[Verified proposal]
    C -->|Approve and save| D[New version]
    C -->|Revise| A
    B -->|Fix inputs| A
    classDef draft fill:#FAF5DC,stroke:#92662B,color:#34251C
    classDef review fill:#E3EFF4,stroke:#52798B,color:#243D48
    classDef approved fill:#67121B,stroke:#B99257,color:#FFF9E8
    class A,B draft
    class C review
    class D approved
```

1. **Create an event.** Select **Get started → Create Event**. Only the event name is required. Couple, date and venue are optional.
2. **Choose a hall.** Keep the default 44 tables and select **Create seating draft**, or choose **Use previous** to copy a saved version. In the draft, changing the table count updates capacity when you leave the field.
3. **Build the roster.** Upload a CSV under **Guest list**, review the proposed changes and select **Confirm import to draft**. Baithak automatically calculates the table count from the combined roster, seat units and wheelchair needs. The hall summary and individual wheelchair inputs update together. The imported filename stays visible as you edit.
4. **Check feasibility.** Resolve any flagged inputs, then select **Generate Seating**. The API solves the draft and verifies the result. If a chair swap is proposed, review the affected tables before selecting **Allow swap**.
5. **Inspect the simulation.** Select a table to inspect individual assignments. Open **Plan details & changes** to review satisfaction, stability, family seating, elderly comfort, capacity and moves. **Show approved** and **Show proposed** switch between versions when a prior approval exists.
6. **Approve or revise.** Choose **Approve Plan → Confirm & Save** to create a version. **Edit Draft** and **Deny / Discard** leave the approved plan unchanged.

With **Average.csv** and the original 44 tables, the hall has ten wheelchair positions and six are needed. The draft proposes replacing four unused positions with eight regular chairs. If a larger roster needs access at additional tables, confirm step-free routes and clearance with the venue before allowing the swap. **Restore venue settings** keeps the imported guests and reverts the proposed wheelchair changes.

### Tables in reserve

Set the hall size to the number of tables the venue can provide. If 16 of 20 tables have guests, the maps and downloads show those 16. **Plan details & changes** lists the four spare tables and their capacity. The map totals cover the tables in use.

When an RSVP changes, the solver can use any of the 20 tables subject to the existing seating rules. Tables return to reserve when their last guest leaves. Check which tables to set up or clear in **Approve Plan** before saving. To go beyond the configured hall size, edit the hall in a draft.

### Download the seating plan

Open an approved plan or a proposal and select **Download image**. The PNG includes the hall map and an alphabetical guest list for each occupied table. Match the table number on the map to the names and guest IDs below it. Underlined table numbers indicate wheelchair access. For a spreadsheet, select **Download guest list**.

### Try a late RSVP

After approving the Average roster, open **Simulation**, choose **Late family**, and run the Verma example.

The proposal adds five guests, including one wheelchair user. The headcount rises from **400 to 405** and demand rises from **406 to 412 seat units**. Review the chair swap and open **Plan details & changes** to see which returning guests would move.

<details>
<summary><strong>See the comparison for this example</strong></summary>

![Proposed version 2 showing 405 guests, five arrivals and two returning guests moved in this run](docs/screens/rsvp-changes.jpg)

In this run, 398 of 400 returning guests kept their table, giving 99.5% stability. Assignments can vary between solves.

</details>

## Seating model and rules

| Mandatory rules | Preferences |
| --- | --- |
| Assign each guest to exactly one valid table within its capacity. | Keep families close, including groups too large for one table. |
| Respect accessible routes, wheelchair limits and pinned assignments. | Favour warmth and reduce draught exposure for guests who need it. |
| Seat guests with all their required guardians and caregivers. | Prefer shared tables for spouses, parents and children, siblings and cousins. |
| Seat avoid pairs at different tables at least 250 hall units apart. | Keep returning guests at their previous tables when repairing a plan. |

**Seat units measure space.** Baithak counts one unit per regular chair and two per wheelchair space. A wheelchair user can attend independently. Any guest can have a required caregiver, who must appear separately in the roster and counts once toward the headcount.

For example, Table 1 in the [overhead view](docs/screens/table-inspector.jpg) seats **nine people in ten units**. One wheelchair user occupies two units. Eight guests, including the caregiver, use one each.

**Chair swaps preserve total capacity.** If a hall has five wheelchair spaces and only two are needed, the planner can propose six regular chairs in the unused positions. If two more wheelchair spaces are needed, it looks for four regular chairs in pairs at accessible tables, subject to pins and venue limits. Allowing a swap opens the simulation. Saving the plan is a separate decision.

The solver combines OR-Tools CP-SAT with construction and repair heuristics. An [independent verifier](backend/solver_lambda/verifier.py) checks mandatory rules before a plan is returned as `FEASIBLE`. Large-hall search has a time limit, so a verified result carries no claim of global optimality. See the [solver review](docs/SOLVER_REVIEW.md).

### CSV format

Use **1–800 guests** in a file up to **1 MiB**. Each row requires a stable `guest_id`, `name` and `family_id`. Download the full template from **Guest list** or start with this example.

```csv
guest_id,name,family_id,needs_wheelchair,caregiver_ids,prefers_warmth
G001,Preeti Rao,F001,true,G002,true
G002,Ishaan Rao,F001,false,,false
```

- Put the caregiver or guardian ID on the row of the person who needs support. Reassign or explicitly unlink a required companion before cancelling their attendance.
- Use commas between columns, double quotes around values containing commas and semicolons between linked IDs such as `G002;G003`.
- **Merge** keeps guests missing from the new file and preserves omitted columns. An explicitly blank optional cell clears that value.
- **Replace** removes guests absent from the file. Review additions, matching IDs and removals before confirming.

See the [CSV parser and validation rules](frontend/src/lib/roster.ts) for all supported columns.

## Persistence and approval

> [!IMPORTANT]
> Save your plan before leaving the workspace. Drafts and simulations live in memory. Return to the **same browser, site and port** to reopen saved events. Clearing site data removes local history.

- IndexedDB database `baithak-events` stores event metadata and immutable plan snapshots keyed by event ID and version.
- Approval checks the latest version and writes the new snapshot in one transaction. If another tab saved first, reload the latest plan and review your draft again.
- On first listing events, the planner can migrate a legacy `baithak_v1_event_state` record from localStorage while preserving the original.

See [event workflow notes](docs/EVENTS.md) and the [event store](frontend/src/lib/events.ts).

## Technology

| Area | Implementation |
| --- | --- |
| Web planner | Next.js 16 App Router, React 19, TypeScript, Tailwind CSS 4, Framer Motion, Lucide |
| Hall views | SVG overhead map, Three.js, React Three Fiber and Drei |
| Local API | Python, FastAPI, Uvicorn and Pydantic |
| Optimization | Google OR-Tools CP-SAT, bounded search and independent verification |
| AWS configuration | Amplify, API Gateway HTTP API, Lambda, Express Step Functions, S3 |

## API and architecture

| Endpoint | Local behavior | AWS path |
| --- | --- | --- |
| [`GET /health`](http://127.0.0.1:8000/health) | API health and event ID | Local only |
| [`GET /init`](http://127.0.0.1:8000/init) | Solved demo or empty hall | Solver Lambda |
| `POST /seating/solve` | Parse, solve and verify | Gateway Lambda → Express workflow |

By default, `GET /init` generates a solved demo with 44 tables and 400 guests. Pass `num_tables` and `num_guests` for custom counts. A fresh draft requests [an empty layout](http://127.0.0.1:8000/init?layout_only=true&num_tables=44) with `layout_only=true` and the selected table count.

A solve request includes `event_id`, `mode` (`initial` or `repair`), current tables and guests. Optional fields include `structured_delta`, prior assignments, permission to propose chair swaps and table overrides. See the [Python models](backend/solver_lambda/models.py) and [TypeScript contracts](frontend/src/types/seating.ts).

- **Solving.** A `FEASIBLE` result includes verified assignments, metrics and moves. An `INFEASIBLE` result explains the bottleneck and may offer wheelchair-access changes. Invalid input and search timeouts have separate error paths.
- **Delivery.** The [AWS workflow](backend/infra/step_functions.asl.json) sends feasible results through the explainer/verifier Lambda. The [gateway](backend/workflow/python/gateway.py) returns JSON. The frontend also accepts a Step Functions execution envelope.

## Repository map

| Path | Purpose |
| --- | --- |
| [`frontend/src/app/`](frontend/src/app/) | Landing page at `/`, event manager at `/events`, layouts and styles |
| [`frontend/src/components/`](frontend/src/components/) | Workspace, draft editor, imports, hall views, plan details and family editing |
| [`frontend/src/lib/`](frontend/src/lib/) | IndexedDB, API client, CSV parser and local validation |
| [`local_dev_server.py`](backend/local_dev_server.py) | Local FastAPI server in `backend/` |
| [`backend/solver_lambda/`](backend/solver_lambda/) | Generator, models, roster changes, solver, verifier and Lambda image |
| [Explainer](backend/explainer_lambda/) | Verified result explanations |
| [Gateway](backend/workflow/python/) · [Infrastructure](backend/infra/) | Gateway, temporary snapshots and Step Functions definition |
| [`Baithak-Demo/`](Baithak-Demo/) · [`docs/`](docs/) | Sample rosters, requirements, design notes and screenshots |

## Checks

From `backend/` in PowerShell, run the tests with the environment created above. The smoke test needs a running API and defaults to localhost. Set `BAITHAK_API_URL` to target a deployed API.

```powershell
.\.venv\Scripts\python.exe -m pytest tests -q
.\.venv\Scripts\python.exe tests/smoke_test.py
```

From `frontend/`, run the code and roster checks.

```sh
npm run lint
npx tsc --noEmit
node --experimental-strip-types --test tests/roster.test.mjs
npm run build
```

<details>
<summary><strong>Optional browser checks</strong></summary>

Start both servers and install Chrome. From `frontend/`, install Playwright locally under `.checks` and run the two scenarios. The event script writes screenshots to `docs/screens/`.

```sh
npm install --prefix .checks --no-save --ignore-scripts playwright-core
node tests/events.mjs
node tests/hall.mjs
```

</details>

## Deployment and scope

> [!WARNING]
> The [SAM template](backend/template.yaml) currently references `BaithakDataTable` and `BaithakStorageBucket` in its outputs without declaring either resource. Resolve those references before deploying the stack. Local development is unaffected.

The [Amplify build](amplify.yml) runs from `frontend/`. The [Amplify CLI configuration](frontend/amplify.jsonc) uses the Next.js adapter. After deploying the backend, supply the stack's `ApiUrl` output as `NEXT_PUBLIC_API_URL` when building the frontend.

The AWS path uses a private S3 bucket, `SeatingSnapshots`, for [workflow payloads larger than 192 KiB](backend/workflow/python/snapshots.py). A one-day lifecycle rule expires those objects. Approved wedding plans remain in the browser. Shared cloud history, cross-device sync and mobile usher workflows are future work.

Baithak is a hackathon prototype. The [product requirements](docs/PRD.md), [system requirements](docs/SRS.md), [V2 roadmap](docs/V2_BAITHAK_ROADMAP.md) and [venue scene notes](docs/VENUE_SCENE_DESIGN.md) cover the project goals and design.

<p align="center"><a href="#baithak">Back to top ↑</a></p>
