# Baithak

Baithak is a winter wedding seating planner. It turns a hall layout and guest roster into a seating plan that respects wheelchair access, required companions, pinned guests, and people who must sit apart. It also considers warmth, draught exposure, family proximity, and keeping existing seats stable after late RSVPs. Every proposal is reviewed before it becomes an approved version.

The repository contains a Next.js planner, a Python optimization engine, a local FastAPI server, and an AWS serverless deployment definition. Events and approved plans are currently saved in the browser.

![Seating simulation](docs/screens/simulation.png)

## Features

- Create and search multiple wedding events; start a new 4–80 table hall or copy an approved version.
- Import a UTF-8 CSV roster, preview additions, updates, and removals, then merge or replace it. A template is available in the app.
- Add families, relationships, preferences, and late RSVP changes through forms or the English/Hinglish planner copilot.
- Edit seat capacity, wheelchair spaces, individual assignments, and pins.
- Check draft feasibility, generate a verified proposal, inspect moves and scores, and explicitly approve a version.
- Explore 2D and 3D hall views, thermal and conflict overlays, table details, and 3D camera modes.
- See explanations and available wheelchair-capacity trade-offs when a request is infeasible.

The data generator can produce a 44-table, 400-guest demonstration hall. New events in the current UI start empty and let the planner choose a layout and roster.

## Technology

| Area | Implementation |
| --- | --- |
| Web planner | Next.js 16 App Router, React 19, TypeScript, Tailwind CSS 4, Framer Motion, Lucide |
| Hall views | SVG 2D map; Three.js, React Three Fiber, Drei for 3D |
| Local persistence | IndexedDB event metadata and immutable approved plan snapshots |
| API and contracts | Python, FastAPI, Uvicorn, Pydantic |
| Optimization | Google OR-Tools CP-SAT, construction and repair heuristics, independent verification |
| AWS path | API Gateway HTTP API, Express Step Functions, Lambda, optional Amazon Bedrock parsing, Amplify frontend build |
| Checks | Pytest, ESLint, TypeScript/Next.js build, Node tests, optional browser checks |

## Run locally

Use Python 3.11 or 3.12 and a recent Node.js release. Run the API and planner in separate terminals. The frontend defaults to `http://127.0.0.1:8000` for its API.

### Start the API

From the repository root, on Windows PowerShell:

```powershell
cd backend
py -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r solver_lambda\requirements.txt -r requirements-dev.txt
.\.venv\Scripts\python.exe -m uvicorn local_dev_server:app --reload --port 8000
```

On macOS/Linux, use `python3 -m venv .venv` and `.venv/bin/python` in place of `.\.venv\Scripts\python.exe`. Check `http://127.0.0.1:8000/health`.

### Start the planner

In a second terminal:

```powershell
cd frontend
npm install
npm run dev
```

Open `http://localhost:3000`. If PowerShell blocks `npm.ps1`, use `npm.cmd install` and `npm.cmd run dev`.

For another API, create `frontend/.env.local` before starting Next.js:

```dotenv
NEXT_PUBLIC_API_URL=http://127.0.0.1:8000
```

Use only the base URL, without `/init` or `/seating/solve`. `NEXT_PUBLIC_API_URL` is browser-visible configuration.

## Planner flow

```mermaid
flowchart LR
    A[Create or open event] --> B[New hall or approved version]
    B --> C[Import or edit roster]
    C --> D[Check feasibility]
    D --> E[Generate seating]
    E --> F{Verified and feasible?}
    F -->|Yes| G[Review simulation and moves]
    F -->|No| C
    G --> H{Approve?}
    H -->|Confirm and save| I[New approved version]
    H -->|Edit or discard| C
```

1. **Create an event.** The name is required; couple, date, and venue are optional. Events are listed by recent update.
2. **Choose a starting hall.** A new hall calls `GET /init?layout_only=true&num_tables=N`. Copying a previous version brings its roster and tables into a draft. In a draft, changing the table count applies when the field loses focus.
3. **Build a roster.** Upload a CSV of up to 1 MiB and 800 guests, review its proposed changes, and confirm it into the draft. You can also use the family and relationship form or reuse a saved roster. The imported filename stays visible in the draft.
4. **Check feasibility.** Local checks flag capacity and setup problems. The highlighted **Check Feasibility** action leads to **Generate Seating** when the draft passes.
5. **Generate and inspect.** The planner sends the draft to `POST /seating/solve`. A proposal is offered only if the result is verified and every guest is assigned. Review the map, scores, changed seats, and any chair-swap review.
6. **Approve or revise.** A simulation is unsaved. **Approve Plan** opens a confirmation; **Confirm & Save** creates the next approved version. Edit or discard the proposal to return to drafting. Infeasible results explain the bottleneck and may offer wheelchair-table changes.

See [the event workflow notes](docs/EVENTS.md) for detailed import and browser behavior.

## Seating model and rules

Tables have coordinates, seat-unit capacity, wheelchair access and limits, warmth score, and draught risk. A regular guest uses one seat unit; a wheelchair guest uses two. The backend derives seat units from `needs_wheelchair`.

Hard rules require one valid table per guest, capacity and wheelchair limits, accessible placement for wheelchair guests, fixed seats for pinned guests, and shared tables for designated guardians and caregivers. An avoid pair must use different tables at least 250 hall units apart. The solver then scores feasible arrangements for warmth, lower draught exposure, family and relationship proximity, and stability during repairs. Spouse, parent/child, sibling, and cousin links are preferences; guardian and caregiver links are requirements. A separate verifier checks a proposed arrangement before it is returned as feasible.

Large-hall search uses bounded heuristics, so a feasible result is not a claim of global optimality. The backend contracts are in [`backend/solver_lambda/models.py`](backend/solver_lambda/models.py), frontend types in [`frontend/src/types/seating.ts`](frontend/src/types/seating.ts), and the algorithm review in [docs/SOLVER_REVIEW.md](docs/SOLVER_REVIEW.md).

### CSV format

Every row needs `guest_id`, `name`, and `family_id`. Keep IDs stable across imports. Use UTF-8, comma delimiters, double quotes around values containing commas, and semicolons inside linked-ID fields. The downloadable template lists supported columns. **Merge** keeps omitted columns and clears an optional field when its cell is explicitly blank. **Replace** removes guests absent from the new file. The import review shows additions, matching IDs, and removals before confirmation.

## API and architecture

| Endpoint | Local behavior | AWS path |
| --- | --- | --- |
| `GET /health` | FastAPI health response | Local only |
| `GET /init` | Default demo or custom initial state; `layout_only=true` returns hall tables and venue | HTTP API route to solver Lambda |
| `POST /seating/solve` | Optional local phrase parsing, then solver | HTTP API starts a synchronous Express Step Functions execution |

The solve request includes `event_id`, `mode` (`initial` or `repair`), current tables and guests, optional `raw_message` or `structured_delta`, and optional overrides. A response includes `FEASIBLE` or `INFEASIBLE`, verification status, guests, moves, metrics, and an explanation. The frontend handles direct local JSON and the API Gateway/Step Functions execution envelope.

[`backend/local_dev_server.py`](backend/local_dev_server.py) serves the local API and uses a deterministic English/Hinglish parser when raw text arrives without a structured delta. In the AWS workflow, a parser Lambda can use Amazon Bedrock (`BEDROCK_MODEL_ID`) with a regex fallback; a structured delta bypasses it. The solver Lambda runs OR-Tools. Feasible output goes through an explainer/verifier Lambda; infeasible output returns its bottleneck. The infrastructure is defined in [`backend/template.yaml`](backend/template.yaml) and [`backend/infra/step_functions.asl.json`](backend/infra/step_functions.asl.json).

The AWS definition covers solving and hosting. Current event history remains in each browser's IndexedDB; shared event storage and cross-device sync are roadmap ideas.

## Persistence and approval

- IndexedDB database `baithak-events` stores event metadata and approved snapshots keyed by event ID and version.
- Drafts and simulations live in React state. Reloading or leaving a workspace discards unsaved work.
- Approval checks the expected latest version in a transaction before adding a new snapshot.
- The first event listing can migrate one legacy `baithak_v1_event_state` localStorage record. It keeps the original record.
- Data belongs to the browser origin. Clearing site data or changing browser/origin loses access to locally stored events.

## Repository map

| Path | Purpose |
| --- | --- |
| [`frontend/src/app/`](frontend/src/app/) | Next.js page, layout, and styles |
| [`frontend/src/components/`](frontend/src/components/) | Workspace, draft, import, maps, dialogs, scoreboard, copilot |
| [`frontend/src/lib/`](frontend/src/lib/) | IndexedDB store, API client, CSV parser, local validation |
| [`backend/local_dev_server.py`](backend/local_dev_server.py) | Local FastAPI server |
| [`backend/solver_lambda/`](backend/solver_lambda/) | Generator, models, solver, verifier, Lambda image and handler |
| [`backend/parser_lambda/`](backend/parser_lambda/) | AWS RSVP parser |
| [`backend/explainer_lambda/`](backend/explainer_lambda/) | AWS explanation and verification |
| [`backend/infra/`](backend/infra/) | Step Functions definition |
| [`docs/`](docs/) | Requirements, roadmap, design notes, review, screenshots |
| [`amplify.yml`](amplify.yml) | Amplify frontend build configuration |

## Checks

From `backend/`, after installing dependencies:

```powershell
.\.venv\Scripts\python.exe -m pytest tests -q
```

From `frontend/`:

```powershell
npm run lint
npm run build
node --experimental-strip-types --test tests/roster.test.mjs
```

`backend/tests/smoke_test.py` exercises a running local API or a deployed API selected with `BAITHAK_API_URL`. Browser scripts `frontend/tests/events.mjs` and `frontend/tests/hall.mjs` need both servers, Chrome, and `playwright-core` installed under `frontend/.checks`; [docs/EVENTS.md](docs/EVENTS.md) has their setup. The scripts can write screenshots to `docs/screens/`.

## Deployment and scope

The intended AWS route is Amplify-hosted Next.js → API Gateway → Express Step Functions → optional Bedrock parser → solver Lambda → explainer/verifier Lambda. `GET /init` routes directly to the solver Lambda. Set `NEXT_PUBLIC_API_URL` to the API URL output by the SAM stack when building the hosted frontend. [`amplify.yml`](amplify.yml) contains the frontend build steps.

Baithak is a hackathon prototype focused on the winter wedding seating problem. The [product requirements](docs/PRD.md), [system requirements](docs/SRS.md), and [V2 roadmap](docs/V2_BAITHAK_ROADMAP.md) discuss both implemented work and future concepts such as shared cloud event storage and mobile usher flows. The [venue scene notes](docs/VENUE_SCENE_DESIGN.md) cover the visual design.
